package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/kv"
)

type emptyIssueIndex struct{ Index }

func (emptyIssueIndex) Query(context.Context, string, ch.Params, any) error { return nil }

func TestIssuesRequireProjectAccess(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	a.data.index = emptyIssueIndex{}
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, http.StatusCreated)
	project := issueTestProject(t, h, "Alpha")
	other := issueTestProject(t, h, "Beta")
	call(t, h, "POST", "/api/admins", "first", `{"email":"second@example.test","password":"test-password-2","role":"viewer","project_ids":["`+project+`"]}`, 201)
	path := "/api/issues/" + project
	unknown := strings.Repeat("a", 64)
	call(t, h, "GET", path, "", "", 401)
	call(t, h, "GET", path, "second", "", 200)
	call(t, h, "GET", "/api/issues/"+other, "second", "", 404)
	call(t, h, "PUT", path+"/"+unknown, "second", `{"status":"ignored"}`, 403)
	call(t, h, "PUT", path+"/invalid", "first", `{"status":"ignored"}`, 400)
	call(t, h, "PUT", path+"/"+unknown, "first", `{"status":"invalid"}`, 400)
	call(t, h, "PUT", path+"/"+unknown, "first", `{"status":"ignored"}`, 404)
}

func TestIssuesClickHouse(t *testing.T) {
	_, index, h := issueTestIndex(t)
	project := issueTestProject(t, h, "Alpha")
	other := issueTestProject(t, h, "Beta")
	begin := time.Now().UTC().Truncate(time.Millisecond).Add(-time.Hour)
	firstTS := begin.Add(time.Second)
	lastTS := begin.Add(5 * time.Second)
	s1 := ch.Key{Project: project, SID: "issue_session_0001"}
	s2 := ch.Key{Project: project, SID: "issue_session_0002"}
	s3 := ch.Key{Project: project, SID: "issue_session_0003"}
	s4 := ch.Key{Project: project, SID: "issue_session_0004"}
	sOther := ch.Key{Project: other, SID: "issue_session_0001"}
	issueTestInsert(t, index, "sessions",
		ch.Session{Key: s1, Start: ch.Date(begin), LastSeen: ch.Date(firstTS), UserID: "person"},
		ch.Session{Key: s2, Start: ch.Date(begin), LastSeen: ch.Date(lastTS), UserID: "person"},
		ch.Session{Key: s3, Start: ch.Date(begin), LastSeen: ch.Date(lastTS), Email: "SECOND@example.test"},
		ch.Session{Key: s4, Start: ch.Date(begin), LastSeen: ch.Date(lastTS)},
		ch.Session{Key: sOther, Start: ch.Date(begin), LastSeen: ch.Date(firstTS), UserID: "otherPerson"},
	)
	issueTestInsert(t, index, "logs",
		ch.Log{Key: s1, TS: ch.Date(firstTS), Level: "error", Message: "TypeError: cart failed\n    at /cart.js:10"},
		ch.Log{Key: s2, TS: ch.Date(lastTS), Level: "error", Message: "  TypeError: cart failed  \n    at /cart.js:14"},
		ch.Log{Key: s3, TS: ch.Date(lastTS.Add(-2 * time.Second)), Level: "error", Message: "TypeError: cart failed"},
		ch.Log{Key: s4, TS: ch.Date(lastTS.Add(-time.Second)), Level: "error", Message: "TypeError: cart failed"},
		ch.Log{Key: s1, TS: ch.Date(firstTS), Level: "warn", Message: "Excluded warning"},
		ch.Log{Key: sOther, TS: ch.Date(firstTS), Level: "error", Message: "TypeError: cart failed"},
	)
	path := "/api/issues/" + project
	get := func(expected string) issue {
		t.Helper()
		var result issueList
		body := call(t, h, "GET", path, "first", "", 200).Body
		if err := json.Unmarshal(body.Bytes(), &result); err != nil || len(result.Issues) != 1 || result.Issues[0].Status != expected {
			t.Fatalf("expected %s, got %s (%v)", expected, body, err)
		}
		return result.Issues[0]
	}
	row := get("open")
	if row.Message != "TypeError: cart failed" || row.FirstSeen != firstTS.UnixMilli() || row.LastSeen != lastTS.UnixMilli() || row.Occurrences != 4 || row.Sessions != 4 || row.AffectedUsers != 2 || row.SessionID != s2.SID || row.ReplayOffset != 5_000 {
		t.Fatalf("unexpected issue: %+v", row)
	}
	call(t, h, "POST", "/api/admins", "first", `{"email":"second@example.test","password":"test-password-2","role":"admin","project_ids":["`+project+`"]}`, 201)
	call(t, h, "PUT", "/api/issues/"+other+"/"+row.ID, "second", `{"status":"resolved"}`, 404)
	call(t, h, "PUT", path+"/"+row.ID, "second", `{"status":"resolved"}`, 204)
	get("resolved")
	issueTestInsert(t, index, "logs", ch.Log{Key: s1, TS: ch.Date(lastTS.Add(time.Second)), Level: "error", Message: "TypeError: cart failed"})
	get("open")
	call(t, h, "PUT", path+"/"+row.ID, "first", `{"status":"ignored"}`, 204)
	issueTestInsert(t, index, "logs", ch.Log{Key: s1, TS: ch.Date(lastTS.Add(2 * time.Second)), Level: "error", Message: "TypeError: cart failed"})
	get("ignored")
	call(t, h, "PUT", path+"/"+row.ID, "first", `{"status":"open"}`, 204)
	get("open")
	var result issueList
	body := call(t, h, "GET", "/api/issues/"+other, "first", "", 200).Body
	if err := json.Unmarshal(body.Bytes(), &result); err != nil || len(result.Issues) != 1 || result.Issues[0].ID != row.ID || result.Issues[0].Status != "open" || result.Issues[0].Occurrences != 1 {
		t.Fatalf("other project issue: %s (%v)", body, err)
	}
}

func TestIssueAlertsClickHouse(t *testing.T) {
	a, index, h := issueTestIndex(t)
	project := issueTestProject(t, h, "Alert shop")
	now := time.Now().UTC().Truncate(time.Millisecond)
	started := now.Add(-10 * time.Minute)
	s1 := ch.Key{Project: project, SID: "alert_session_0001"}
	issueTestInsert(t, index, "sessions", ch.Session{Key: s1, Start: ch.Date(now.Add(-time.Hour)), LastSeen: ch.Date(now)})
	spike := "Existing error"
	alreadyPresent := "Existing one-off"
	fresh := "New type <!channel>"
	rows := []any{
		ch.Log{Key: s1, TS: ch.Date(now.Add(-time.Minute)), Level: "error", Message: fresh},
		ch.Log{Key: s1, TS: ch.Date(now.Add(-20 * time.Minute)), Level: "error", Message: spike},
		ch.Log{Key: s1, TS: ch.Date(started.Add(-time.Second)), Level: "error", Message: alreadyPresent},
	}
	for i := range 10 {
		rows = append(rows, ch.Log{Key: s1, TS: ch.Date(now.Add(-time.Minute + time.Duration(i)*time.Second)), Level: "error", Message: spike})
	}
	issueTestInsert(t, index, "logs", rows...)
	var got []alertPayload
	var deliveredIDs []string
	var mu sync.Mutex
	sink := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("unexpected request: %s %v", r.Method, r.Header)
		}
		var p alertPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			t.Error(err)
		}
		mu.Lock()
		got = append(got, p)
		deliveredIDs = append(deliveredIDs, r.Header.Get("Idempotency-Key"))
		mu.Unlock()
		if p.Kind == "new_error" {
			w.WriteHeader(503)
		} else {
			w.WriteHeader(204)
		}
	}))
	defer sink.Close()

	first, err := NewAlerts(a.store, index, "https://replay.example.test", `{"`+project+`":"`+sink.URL+`?token=secret"}`)
	if err != nil {
		t.Fatal(err)
	}
	second, err := NewAlerts(a.store, index, "https://replay.example.test", `{"`+project+`":"`+sink.URL+`?token=secret"}`)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 5 {
		w := first
		if i%2 == 1 {
			w = second
		}
		w.check(t.Context(), started, now.Add(time.Duration(i)*time.Minute))
	}
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 4 || got[0].Kind != "error_spike" || got[0].Message != spike || got[0].RecentOccurrences != 10 || got[0].PreviousOccurrences != 1 {
		t.Fatalf("expected a spike and three attempts for the new issue, got %+v", got)
	}
	for i := 1; i < len(got); i++ {
		p := got[i]
		if p.Kind != "new_error" || p.Message != fresh || p.Project != project || p.ReplayURL != "https://replay.example.test/sessions/"+project+"/"+s1.SID+"?t=3540000" || strings.Contains(p.ReplayURL, "secret") {
			t.Fatalf("unexpected alert: %+v", p)
		}
		if deliveredIDs[i] == "" || deliveredIDs[i] != deliveredIDs[1] {
			t.Fatalf("retries need a stable idempotency key, got %v", deliveredIDs)
		}
	}
}

func TestIssueAlertsRejectInvalidDestinations(t *testing.T) {
	_, err := NewAlerts(nil, nil, "https://replay.example.test", `{"aa9900000001":"ftp://alerts.example.test/secret"}`)
	if err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("expected redacted configuration error, got %v", err)
	}
	_, err = NewAlerts(nil, nil, "javascript:alert(1)", `{"aa9900000001":"https://alerts.example.test/secret"}`)
	if err == nil {
		t.Fatal("accepted an invalid public replay origin")
	}
}

func issueTestProject(t *testing.T, h http.Handler, name string) string {
	t.Helper()
	body := call(t, h, "POST", "/api/projects", "first", `{"name":`+strconv.Quote(name)+`,"origins":["https://example.test"]}`, 201).Body
	var p kv.Project
	if err := json.Unmarshal(body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	return p.ID
}

func issueTestIndex(t *testing.T) (*API, *ch.Client, http.Handler) {
	t.Helper()
	address := os.Getenv("WR_TEST_CLICKHOUSE")
	if address == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	index, err := ch.Open(address)
	if err != nil {
		t.Fatal(err)
	}
	if err := index.Migrate(t.Context(), 30); err != nil {
		t.Fatal(err)
	}
	a, _, _ := testAPIInstance(t)
	a.data.index = index
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	return a, index, h
}

func issueTestInsert(t *testing.T, index *ch.Client, table string, rows ...any) {
	t.Helper()
	if err := index.Insert(t.Context(), table, rows); err != nil {
		t.Fatal(err)
	}
}
