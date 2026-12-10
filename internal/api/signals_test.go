package api

import (
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

func TestSignalFiltersParameterizeNames(t *testing.T) {
	params := url.Values{"project": {"aabb00112233"}, "event": {"checkout:started"}, "rage_clicks": {"true"}, "dead_clicks": {"true"}, "slow": {"true"}}
	sql, binds, err := sessionSearch(params, time.Now())
	if err != nil || !strings.Contains(sql, "{event:String}") || binds["event"] != "checkout:started" || strings.Contains(sql, "checkout:started") {
		t.Fatalf("query = %q, binds = %v, err = %v", sql, binds, err)
	}
	for _, value := range []string{"rage_click", "dead_click", "lcp", "inp", "cls"} {
		if !strings.Contains(sql, "'"+value+"'") {
			t.Errorf("missing signal %q", value)
		}
	}
	params.Set("event", "bad event ' OR 1=1")
	if _, _, err := sessionSearch(params, time.Now()); err == nil {
		t.Error("invalid event name was accepted")
	}
}

func TestSignalSearchClickHouse(t *testing.T) {
	address := os.Getenv("WR_TEST_CLICKHOUSE")
	if address == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	ctx := t.Context()
	index, err := ch.Open(address)
	if err != nil {
		t.Fatal(err)
	}
	if err := index.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}

	const project = "aabbffffff81"
	const other = "aabbffffff82"
	now := time.Now().UTC().Add(-time.Minute)
	insert := func(table string, rows ...any) {
		t.Helper()
		if err := index.Insert(ctx, table, rows); err != nil {
			t.Fatal(err)
		}
	}
	for _, table := range []string{"signals", "sessions"} {
		defer index.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE project_id IN ({p:String}, {other:String}) SETTINGS mutations_sync=1", ch.Params{"p": project, "other": other})
	}
	rage := ch.Key{Project: project, SID: "rage_recording_01"}
	dead := ch.Key{Project: project, SID: "dead_recording_02"}
	for _, key := range []ch.Key{rage, dead, {Project: other, SID: dead.SID}} {
		insert("sessions", ch.Session{Key: key, Start: ch.Date(now), LastSeen: ch.Date(now)})
	}
	makeSignal := func(p, sid, kind, name string, value float64) map[string]any {
		return map[string]any{"project_id": p, "session_id": sid, "started_at": ch.Date(now), "ts": ch.Date(now.Add(time.Second)),
			"kind": kind, "name": name, "properties": `{"plan":"pro"}`, "value": value,
			"page_ts": now.UnixMilli(), "url": "https://store.example.test/checkout"}
	}
	insert("signals",
		makeSignal(project, rage.SID, "rage_click", "", 0),
		makeSignal(project, rage.SID, "custom_event", "checkout_started", 0),
		makeSignal(project, rage.SID, "lcp", "", 4000),
		makeSignal(project, dead.SID, "dead_click", "", 0),
		makeSignal(project, dead.SID, "inp", "", 501),
		makeSignal(other, dead.SID, "custom_event", "checkout_started", 0),
	)

	d := &Data{index: index, settings: kv.DefaultSettings}
	for filter, session := range map[string]string{
		"rage_clicks=true&event=checkout_started": rage.SID,
		"dead_clicks=true&slow=true":              dead.SID,
		"event=checkout_started":                  rage.SID,
		"slow=true":                               dead.SID,
	} {
		w := httptest.NewRecorder()
		d.search(w, httptest.NewRequest("GET", "/api/sessions?project="+project+"&"+filter, nil))
		var result struct{ Sessions []Session }
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Sessions) != 1 || result.Sessions[0].SID != session {
			t.Fatalf("%s: %d %s (%v)", filter, w.Code, w.Body.String(), err)
		}
	}

	request := httptest.NewRequest("GET", "/api/sessions/"+project+"/"+rage.SID+"/signals", nil)
	request.SetPathValue("project", project)
	request.SetPathValue("sid", rage.SID)
	w := httptest.NewRecorder()
	d.signals(w, request)
	var signals []model.Signal
	if err := json.Unmarshal(w.Body.Bytes(), &signals); err != nil || w.Code != 200 || len(signals) != 3 {
		t.Fatalf("signals response: %d %s (%v)", w.Code, w.Body.String(), err)
	}
	var found bool
	for _, signal := range signals {
		if signal.Kind == "custom_event" {
			found = signal.Name == "checkout_started" && string(signal.Properties) == `{"plan":"pro"}`
		}
	}
	if !found {
		t.Error("custom event did not preserve its structured properties")
	}
}
