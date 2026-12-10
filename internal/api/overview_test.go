package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/kv"
)

func TestOverviewRejectsInvalidScope(t *testing.T) {
	d := &Data{}
	mux := http.NewServeMux()
	d.routes(mux)
	for _, query := range []string{"", "?project=invalid", "?project=aa9900000000&days=365"} {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, overviewAsOwner("/api/overview"+query))
		if response.Code != http.StatusBadRequest {
			t.Errorf("%q returned %d, want 400", query, response.Code)
		}
	}
}

func overviewAsOwner(path string) *http.Request {
	request := httptest.NewRequest("GET", path, nil)
	return request.WithContext(context.WithValue(request.Context(), identityKey{}, member{Access: ownerAccess()}))
}

func TestOverviewClickHouse(t *testing.T) {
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
	const project, other = "aa9900000001", "aa9900000002"
	for _, table := range []string{"sessions", "logs", "network", "pageviews"} {
		clear := func(ctx context.Context) error {
			return index.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE project_id IN ({p:String},{other:String}) SETTINGS mutations_sync=1", ch.Params{"p": project, "other": other})
		}
		if err := clear(ctx); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			cleanup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if err := clear(cleanup); err != nil {
				t.Error(err)
			}
		})
	}
	now := time.Now().UTC()
	a, b := now.Add(-time.Minute), now.Add(-2*time.Hour)
	sessionA := ch.Key{Project: project, SID: "overview_session_a"}
	sessionB := ch.Key{Project: project, SID: "overview_session_b"}
	sessionC := ch.Key{Project: project, SID: "overview_session_c"}
	sessionPrev := ch.Key{Project: project, SID: "overview_previous"}
	sessionOther := ch.Key{Project: other, SID: "overview_other"}
	insert := func(table string, rows ...any) {
		t.Helper()
		if err := index.Insert(ctx, table, rows); err != nil {
			t.Fatal(err)
		}
	}
	insert("sessions",
		ch.Session{Key: sessionA, Start: ch.Date(a), LastSeen: ch.Date(a.Add(10 * time.Second)), UserID: "sam", Browser: "Chrome", Errors: 1, Bytes: 100, Pages: 1, URLs: []string{"/checkout"}},
		ch.Session{Key: sessionA, Start: ch.Date(a), LastSeen: ch.Date(a.Add(30 * time.Second)), UserID: "sam", Browser: "Chrome", Errors: 1, Bytes: 50},
		ch.Session{Key: sessionB, Start: ch.Date(b), LastSeen: ch.Date(b.Add(time.Minute)), UserID: "sam", Browser: "Safari", Errors: 1, Bytes: 300, Pages: 2},
		ch.Session{Key: sessionC, Start: ch.Date(b), LastSeen: ch.Date(b.Add(2 * time.Minute))},
		ch.Session{Key: sessionPrev, Start: ch.Date(now.Add(-8 * 24 * time.Hour)), LastSeen: ch.Date(now.Add(-8 * 24 * time.Hour)), Email: "old@example.test"},
		ch.Session{Key: sessionOther, Start: ch.Date(a), LastSeen: ch.Date(a), Browser: "Chrome", Bytes: 200},
	)
	insert("logs",
		ch.Log{Key: sessionA, TS: ch.Date(a), Level: "error", Message: "checkout failed"},
		ch.Log{Key: sessionA, TS: ch.Date(a), Level: "error", Message: "checkout failed"},
		ch.Log{Key: sessionB, TS: ch.Date(b), Level: "error", Message: "checkout failed"},
		ch.Log{Key: sessionC, TS: ch.Date(b), Level: "info", Message: "excluded"},
		ch.Log{Key: sessionOther, TS: ch.Date(a), Level: "error", Message: "excluded"},
	)
	insert("network",
		ch.Network{Key: sessionA, TS: ch.Date(a), Status: 404},
		ch.Network{Key: sessionA, TS: ch.Date(a), Status: 0},
		ch.Network{Key: sessionB, TS: ch.Date(b), Status: 200},
		ch.Network{Key: sessionOther, TS: ch.Date(a), Status: 500},
	)
	insert("pageviews",
		ch.Page{Key: sessionA, TS: ch.Date(a), URL: "https://store.example.test/checkout?step=1"},
		ch.Page{Key: sessionB, TS: ch.Date(b), URL: "https://store.example.test/checkout#details"},
		ch.Page{Key: sessionB, TS: ch.Date(b), URL: "https://store.example.test"},
		ch.Page{Key: sessionOther, TS: ch.Date(a), URL: "https://other.example.test/excluded"},
	)

	d := &Data{index: index, settings: kv.DefaultSettings}
	mux := http.NewServeMux()
	d.routes(mux)
	get := func(query string, out any) {
		t.Helper()
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, overviewAsOwner("/api/overview?"+query))
		if response.Code != 200 {
			t.Fatalf("overview returned %d: %s", response.Code, response.Body.String())
		}
		if err := json.Unmarshal(response.Body.Bytes(), out); err != nil {
			t.Fatal(err)
		}
	}
	var data struct {
		From, To          int64
		Current, Previous struct {
			Sessions, Pageviews uint64
			Users               uint64 `json:"unique_users"`
			Identified          uint64 `json:"identified_sessions"`
			Errors              uint64 `json:"error_sessions"`
			Failed              uint64 `json:"failed_requests"`
			Network             uint64 `json:"network_requests"`
			Duration            uint64 `json:"median_duration_ms"`
		}
		Hourly []struct {
			Hour     int64
			Sessions uint64
		}
		TopErrors []struct {
			Message  string
			Sessions uint64
		} `json:"top_errors"`
		Browsers []struct {
			Browser  string
			Sessions uint64
		}
		Pages []struct {
			URL   string
			Views uint64
		}
		Storage struct {
			Screen   uint64 `json:"screen_bytes"`
			Index    uint64 `json:"index_bytes"`
			Sessions uint64 `json:"retained_sessions"`
		}
		Recent              []Session
		Live                uint64 `json:"live_sessions"`
		ComparisonAvailable bool   `json:"comparison_available"`
	}
	get("project="+project+"&days=7", &data)
	current := data.Current
	if current.Sessions != 3 || current.Users != 1 || current.Identified != 2 || current.Errors != 2 ||
		current.Failed != 2 || current.Network != 3 || current.Pageviews != 3 || current.Duration != 60_000 {
		t.Errorf("current metrics: %+v", current)
	}
	if !data.ComparisonAvailable || data.Previous.Sessions != 1 || data.Previous.Users != 1 {
		t.Errorf("previous metrics: %+v (available: %v)", data.Previous, data.ComparisonAvailable)
	}
	if len(data.Hourly) < 168 || len(data.Hourly) > 169 || data.Hourly[0].Hour%time.Hour.Milliseconds() != 0 {
		t.Fatalf("expected padded hourly buckets, got %d", len(data.Hourly))
	}
	var chartTotal uint64
	for i, hour := range data.Hourly {
		chartTotal += hour.Sessions
		if i > 0 && hour.Hour-data.Hourly[i-1].Hour != time.Hour.Milliseconds() {
			t.Errorf("hourly gap at %d", i)
		}
	}
	if chartTotal != current.Sessions {
		t.Errorf("chart total: %d", chartTotal)
	}
	if len(data.TopErrors) != 1 || data.TopErrors[0].Message != "checkout failed" || data.TopErrors[0].Sessions != 2 {
		t.Errorf("top errors: %+v", data.TopErrors)
	}
	if len(data.Pages) != 2 || data.Pages[0].URL != "/checkout" || data.Pages[0].Views != 2 || data.Pages[1].URL != "/" {
		t.Errorf("pages: %+v", data.Pages)
	}
	if len(data.Browsers) != 3 || data.Browsers[2].Browser != "Unknown" {
		t.Errorf("browser share: %+v", data.Browsers)
	}
	if data.Storage.Screen < 650 || data.Storage.Index == 0 || data.Storage.Sessions < 5 {
		t.Errorf("storage: %+v", data.Storage)
	}
	if data.Live != 1 || len(data.Recent) != 3 || !data.Recent[0].Live || data.Recent[0].Errors != 2 || data.Recent[0].SID != sessionA.SID {
		t.Errorf("recent sessions: %+v, live %d", data.Recent, data.Live)
	}

	get("project="+project+"&days=30", &data)
	if data.ComparisonAvailable || data.Previous.Sessions != 0 {
		t.Errorf("comparison should be unavailable outside retention: %+v", data.Previous)
	}
	var empty map[string]json.RawMessage
	get("project=aa9900000003&days=1", &empty)
	for _, key := range []string{"browsers", "top_errors", "pages", "recent"} {
		if string(empty[key]) != "[]" {
			t.Errorf("empty %s = %s", key, empty[key])
		}
	}

	request := httptest.NewRequest("GET", "/api/overview?project="+project, nil)
	viewer := member{Access: kv.Access{Role: kv.Viewer, ProjectIDs: []string{project}}}
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request.WithContext(context.WithValue(request.Context(), identityKey{}, viewer)))
	var scoped map[string]json.RawMessage
	if err := json.Unmarshal(response.Body.Bytes(), &scoped); err != nil || response.Code != 200 {
		t.Fatalf("scoped overview: %d %s", response.Code, response.Body.String())
	}
	if _, exists := scoped["storage"]; exists {
		t.Error("scoped overview included installation storage")
	}
}
