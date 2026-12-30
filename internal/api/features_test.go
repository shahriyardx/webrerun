package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

func TestFunnelCountsOrderedJourneys(t *testing.T) {
	addr := os.Getenv("WR_TEST_CLICKHOUSE")
	if addr == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	index, err := ch.Open(addr)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := index.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	project := "aabbccfff023"
	defer index.Exec(ctx, "ALTER TABLE pageviews DELETE WHERE project_id = {project:String} SETTINGS mutations_sync=1", ch.Params{"project": project})
	now := time.Now().Add(-time.Minute)
	var pages []any
	add := func(sid, path string, ms int) {
		pages = append(pages, ch.Page{Key: ch.Key{Project: project, SID: sid}, TS: ch.Date(now.Add(time.Duration(ms) * time.Millisecond)), URL: "https://example.test" + path})
	}
	add("completed_session", "/products", 1)
	add("completed_session", "/cart", 2)
	add("completed_session", "/checkout?plan=pro", 3)
	add("dropped_session_one", "/cart", 1)
	add("dropped_session_one", "/products", 2)
	add("dropped_session_one", "/cart", 2)
	add("dropped_session_two", "/products", 3)
	add("dropped_session_two", "/cart", 4)
	if err := index.Insert(ctx, "pageviews", pages); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/api/analytics/funnel?project="+project+"&step=/products&step=/cart&step=/checkout", nil)
	w := httptest.NewRecorder()
	(&Data{index: index}).funnel(w, r)
	var steps []struct {
		Reached, Dropped int
		Replays          []string
	}
	if err := json.Unmarshal(w.Body.Bytes(), &steps); err != nil || w.Code != 200 || len(steps) != 3 {
		t.Fatalf("funnel: %d %s (%v)", w.Code, w.Body.String(), err)
	}
	if steps[0].Reached != 3 || steps[0].Dropped != 1 || steps[0].Replays[0] != "dropped_session_one" ||
		steps[1].Reached != 2 || steps[1].Dropped != 1 || steps[2].Reached != 1 {
		t.Fatalf("unexpected funnel: %+v", steps)
	}
}

func TestClickMapClickHouse(t *testing.T) {
	addr := os.Getenv("WR_TEST_CLICKHOUSE")
	if addr == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	index, err := ch.Open(addr)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := index.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	project := "aabbccfff024"
	for _, table := range []string{"signals", "sessions"} {
		defer index.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE project_id = {project:String} SETTINGS mutations_sync=1", ch.Params{"project": project})
	}
	now := time.Now().Add(-time.Minute)
	start := ch.Date(now)
	key := func(sid string) ch.Key { return ch.Key{Project: project, SID: sid} }
	sessions := []any{
		ch.Session{Key: key("desktop_one"), Start: start, LastSeen: start, Device: "desktop"},
		ch.Session{Key: key("desktop_two"), Start: start, LastSeen: start, Device: "bot"},
		ch.Session{Key: key("phone_one"), Start: start, LastSeen: start, Device: "mobile"},
	}
	click := func(sid, kind, page, text, selector string, x, y float64, ms int) ch.Signal {
		return ch.Signal{Key: key(sid), Start: start, TS: ch.Date(now.Add(time.Duration(ms) * time.Millisecond)), Kind: kind,
			Name: text, Selector: selector, Tag: "button", URL: "https://shop.test" + page, X: x, Y: y, Properties: "{}"}
	}
	signals := []any{
		click("desktop_one", "click", "/cart", "Apply", "form.promo > button", 0.5, 0.5, 1),
		click("desktop_one", "click", "/cart?coupon=1", "Apply", "form.promo > button", 0.5001, 0.5, 2),
		click("desktop_one", "rage_click", "/cart", "Apply", "form.promo > button", 0.5, 0.5, 2),
		click("desktop_two", "click", "/cart", "Checkout", "a.cta", 0.2, 0.8, 5),
		click("desktop_two", "dead_click", "/cart", "", "", -1, -1, 6),
		click("desktop_two", "click", "/other", "Apply", "form.promo > button", 0.5, 0.5, 7),
		click("phone_one", "click", "/cart", "Apply", "form.promo > button", 0.4, 0.4, 8),
		ch.Signal{Key: key("desktop_one"), Start: start, TS: start, Kind: "custom_event", Name: "Apply", URL: "https://shop.test/cart", X: 0.5, Y: 0.5, Properties: "{}"},
	}
	for table, rows := range map[string][]any{"sessions": sessions, "signals": signals} {
		if err := index.Insert(ctx, table, rows); err != nil {
			t.Fatal(err)
		}
	}
	type result struct {
		Clicks, Sessions, Rage, Dead int
		Points                       []struct {
			Kind string
			X, Y float64
			N    int
		}
		Elements []struct {
			Text, Selector, Tag string
			Clicks, Rage, Dead  int
		}
		Snapshot *struct {
			Session string
			TS      int64
		}
	}
	get := func(query string) (int, result) {
		w := httptest.NewRecorder()
		(&Data{index: index}).clickMap(w, httptest.NewRequest("GET", "/api/analytics/click-map?project="+project+query, nil))
		var got result
		if w.Code == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
		}
		return w.Code, got
	}

	code, desktop := get("&path=/cart")
	if code != 200 || desktop.Clicks != 3 || desktop.Sessions != 2 || desktop.Rage != 1 || desktop.Dead != 0 {
		t.Fatalf("desktop totals: %d %+v", code, desktop)
	}
	if len(desktop.Elements) != 2 || desktop.Elements[0].Text != "Apply" || desktop.Elements[0].Clicks != 2 || desktop.Elements[0].Rage != 1 ||
		desktop.Elements[0].Selector != "form.promo > button" || desktop.Elements[0].Tag != "button" || desktop.Elements[1].Text != "Checkout" {
		t.Errorf("elements: %+v", desktop.Elements)
	}
	points := map[string]int{}
	for _, p := range desktop.Points {
		points[fmt.Sprintf("%s %.3f %.3f", p.Kind, p.X, p.Y)] = p.N
	}
	if len(points) != 3 || points["click 0.500 0.500"] != 2 || points["click 0.200 0.800"] != 1 || points["rage_click 0.500 0.500"] != 1 {
		t.Errorf("points: %v", points)
	}
	if desktop.Snapshot == nil || desktop.Snapshot.Session != "desktop_two" || desktop.Snapshot.TS != now.Add(5*time.Millisecond).UnixMilli() {
		t.Errorf("snapshot: %+v", desktop.Snapshot)
	}

	if code, mobile := get("&path=/cart&device=mobile"); code != 200 || mobile.Clicks != 1 || mobile.Snapshot == nil || mobile.Snapshot.Session != "phone_one" {
		t.Errorf("mobile: %d %+v", code, mobile)
	}
	if code, none := get("&path=/nowhere"); code != 200 || none.Clicks != 0 || none.Snapshot != nil || none.Points == nil || none.Elements == nil {
		t.Errorf("empty page: %d %+v", code, none)
	}
	for _, bad := range []string{"&path=/cart&device=watch", "&path=cart", ""} {
		if code, _ := get(bad); code != 400 {
			t.Errorf("%q gave %d", bad, code)
		}
	}
}

func TestNotesAndSavedSearches(t *testing.T) {
	app, _, _ := testAPIInstance(t)
	store, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	app.data.blobs, app.data.shared = store, app.store
	h := app.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	var project kv.Project
	if err := json.Unmarshal(call(t, h, "POST", "/api/projects", "first",
		`{"name":"Recording","origins":["https://example.test"]}`, 201).Body.Bytes(), &project); err != nil {
		t.Fatal(err)
	}
	sid, started := "features_test_session", time.Now().Add(-time.Hour)
	app.data.index = &dataIndex{sessions: []Session{{Key: ch.Key{Project: project.ID, SID: sid},
		StartedAt: started.UnixMilli(), LastSeen: started.Add(time.Second).UnixMilli()}}}
	path := "/api/sessions/" + project.ID + "/" + sid
	call(t, h, "POST", path+"/notes", "first", `{"text":"Review checkout","offset_ms":250}`, 204)
	result := call(t, h, "GET", path+"/notes", "first", "", 200).Body.String()
	if !strings.Contains(result, "Review checkout") || !strings.Contains(result, "first@example.test") {
		t.Fatal(result)
	}
	call(t, h, "DELETE", path, "first", "", 204)
	if _, err := store.Get(t.Context(), model.BlobPrefix(started, project.ID, sid)+"notes.json"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("notes survived recording deletion: %v", err)
	}
	saved := "/api/saved-searches/" + project.ID
	call(t, h, "POST", saved, "first", `{"name":"Checkout","query":"browser=Safari&errors=true"}`, 204)
	var searches []kv.SavedSearch
	if err := json.Unmarshal(call(t, h, "GET", saved, "first", "", 200).Body.Bytes(), &searches); err != nil || len(searches) != 1 {
		t.Fatalf("saved searches: %+v (%v)", searches, err)
	}
	query, _ := url.ParseQuery(searches[0].Query)
	if query.Get("project") != project.ID || query.Get("browser") != "Safari" {
		t.Fatalf("saved filters: %s", searches[0].Query)
	}
	call(t, h, "POST", "/api/admins", "first", `{"email":"second@example.test","password":"test-password-2","role":"viewer","project_ids":["`+project.ID+`"]}`, 201)
	if got := call(t, h, "GET", saved, "second", "", 200).Body.String(); strings.TrimSpace(got) != "[]" {
		t.Fatalf("another member saw saved searches: %s", got)
	}
	call(t, h, "DELETE", saved+"/"+searches[0].ID, "first", "", 204)
}

func TestSourceMapUsesExactCompiledURL(t *testing.T) {
	b, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	const project = "abababab1234"
	const script = "https://example.test/assets/index.js?v=2"
	data, err := stripSources([]byte(`{"version":3,"sources":["src/main.ts"],"names":[],"mappings":"AAIE","sourcesContent":["private content"]}`), 0)
	if err != nil || strings.Contains(string(data), "private content") {
		t.Fatalf("map sanitization: %s (%v)", data, err)
	}
	if err := b.Put(t.Context(), sourceMapPrefix(project, script)+"map.json", strings.NewReader(string(data)), int64(len(data))); err != nil {
		t.Fatal(err)
	}
	logs := []model.Log{
		{Level: "error", Message: "TypeError\n  at fn (" + script + ":1:1)"},
		{Level: "error", Message: "TypeError\n  at fn (https://example.test/assets/index.js?v=1:1:1)"},
		// Firefox and Safari frames, after the message line.
		{Level: "error", Message: "TypeError: cart failed\nfn@" + script + ":1:1"},
	}
	(&Data{blobs: b}).applySourceMaps(t.Context(), project, logs)
	if !strings.Contains(logs[0].MappedMessage, "src/main.ts:5:3") || logs[1].MappedMessage != "" ||
		!strings.HasPrefix(logs[2].MappedMessage, "TypeError: cart failed\n") || !strings.Contains(logs[2].MappedMessage, "src/main.ts:5:3") {
		t.Fatalf("mapped logs: %+v", logs)
	}
}
