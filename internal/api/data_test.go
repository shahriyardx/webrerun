package api

import (
	"bytes"
	"context"
	"io"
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
	"webrerun/internal/testutil"
	"webrerun/internal/writer"
)

func TestFilters(t *testing.T) {
	keys := []string{"user", "url", "log", "browser", "os", "errors", "failed", "min_seconds", "from", "to"}
	q := url.Values{"project": {"aabb00112233"}, "user": {"' OR 1=1"}, "url": {"example"}, "log": {"a_b%c"}, "browser": {"Chromium"}, "os": {"Linux"}, "errors": {"true"}, "failed": {"true"}, "min_seconds": {"6"}, "from": {"2026-12-01"}, "to": {"2026-12-09"}}
	sql, p, err := sessionSearch(q, time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range keys {
		if key == "errors" || key == "failed" {
			continue
		}
		if !strings.Contains(sql, "{"+key+":") || p[key] == "" {
			t.Errorf("missing %s", key)
		}
	}
	if strings.Contains(sql, q.Get("user")) || strings.Contains(sql, q.Get("log")) {
		t.Fatal("user input in SQL")
	}
	cur := encodeCursor(Session{StartedAt: 1760000000000, Key: ch.Key{SID: "test_session_12345"}})
	q.Set("cursor", cur)
	sql, p, err = sessionSearch(q, time.Now())
	if err != nil || !strings.Contains(sql, "cursor_time") || p["cursor_sid"] != "test_session_12345" {
		t.Fatalf("cursor %s %v %v", sql, p, err)
	}
}

func TestBrokenMemberSkipped(t *testing.T) {
	a := testutil.Gzip(`[{"timestamp":1}]`)
	b := testutil.Gzip(`[{"timestamp":2}]`)
	b[len(b)-8] ^= 0xff
	c := testutil.Gzip(`[{"timestamp":3}]`)
	result := bytes.Buffer{}
	count := 0
	if err := writeMembers(t.Context(), &result, bytes.NewReader(bytes.Join([][]byte{a, b, c}, nil)), &count); err != nil {
		t.Fatal(err)
	}
	if result.String() != `{"timestamp":1},{"timestamp":3}` {
		t.Fatalf("events %s", result.String())
	}
}

type dataIndex struct {
	sessions  []Session
	mutations int
}

func (x *dataIndex) Query(_ context.Context, _ string, _ ch.Params, out any) error {
	dst := out.(*[]Session)
	*dst = x.sessions
	return nil
}
func (x *dataIndex) Exec(_ context.Context, _ string, _ ch.Params) error { x.mutations++; return nil }

func TestDeleteLiveAndUser(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	s, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	start := time.Now().Add(-time.Hour)
	project, sid := "aabb00112233", "test_session_12345"
	index := &dataIndex{sessions: []Session{{Key: ch.Key{Project: project, SID: sid}, StartedAt: start.UnixMilli(), LastSeen: time.Now().UnixMilli()}}}
	d := &Data{blobs: s, index: index, settings: kv.DefaultSettings}
	liveErr := d.deleteSession(t.Context(), index.sessions[0])
	if f, ok := liveErr.(fault); !ok || f.status != 409 {
		t.Fatalf("live deletion: %v", liveErr)
	}
	index.sessions[0].LastSeen = start.UnixMilli()
	key := model.BlobKey(start, project, sid, start.UnixMilli())
	if err := s.Put(t.Context(), key, strings.NewReader("abc"), 3); err != nil {
		t.Fatal(err)
	}
	res, err := d.deleteUser(t.Context(), project, "", "user@example.test")
	if err != nil || res.Deleted != 1 || index.mutations != 5 {
		t.Fatalf("deleted %+v %d %v", res, index.mutations, err)
	}
	files, err := s.List(t.Context(), model.BlobPrefix(start, project, sid))
	if err != nil || len(files) != 0 {
		t.Fatalf("leftovers %v %v", files, err)
	}
}

type testLive struct {
	part remotePart
	data []byte
}

func (l testLive) list(context.Context, string, string) []remotePart { return []remotePart{l.part} }
func (l testLive) open(context.Context, remotePart) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(l.data)), nil
}

func TestLiveAndStoredPartsMerge(t *testing.T) {
	s, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	start := time.Now().Add(-time.Minute)
	p, id := "aabb00112233", "test_session_12345"
	first, second := start.UnixMilli(), start.Add(time.Second).UnixMilli()
	z := testutil.Gzip(`[{"timestamp":2}]`)
	if err := s.Put(t.Context(), model.BlobKey(start, p, id, second), bytes.NewReader(z), int64(len(z))); err != nil {
		t.Fatal(err)
	}
	index := &dataIndex{sessions: []Session{{Key: ch.Key{Project: p, SID: id}, StartedAt: first}}}
	d := &Data{blobs: s, index: index, settings: kv.DefaultSettings, writers: testLive{remotePart{LivePart: writer.LivePart{Start: first, Size: 10}}, testutil.Gzip(`[{"timestamp":1}]`)}}
	req := httptest.NewRequest("GET", "/api/sessions/"+p+"/"+id+"/events", nil)
	req.SetPathValue("project", p)
	req.SetPathValue("sid", id)
	res := httptest.NewRecorder()
	d.events(res, req)
	if res.Code != 200 || res.Body.String() != `[{"timestamp":1},{"timestamp":2}]` {
		t.Fatalf("%d %s", res.Code, res.Body.String())
	}
}

func TestSessionQueryClickHouse(t *testing.T) {
	address := os.Getenv("WR_TEST_CLICKHOUSE")
	if address == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	ctx := t.Context()
	c, err := ch.Open(address)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	project, sid := "aabbffffff11", "test_session_search"
	now := time.Now()
	key := ch.Key{Project: project, SID: sid}
	date := ch.Date(now.Add(-10 * time.Second))
	row := ch.Session{Key: key, Start: date, LastSeen: ch.Date(now), UserID: "example-id", Email: "test@example.com", Errors: 1, Failed: 1, Browser: "Chromium", OS: "Linux", URLs: []string{"https://example.com"}}
	for table, rows := range map[string][]any{"sessions": {row}, "logs": {ch.Log{Key: key, TS: date, Level: "error", Message: "example a_b%c"}}} {
		if err := c.Insert(ctx, table, rows); err != nil {
			t.Fatal(err)
		}
		defer c.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE project_id = {project:String} SETTINGS mutations_sync=1", ch.Params{"project": project})
	}
	query, p, err := sessionSearch(url.Values{"project": {project}, "user": {"example"}, "log": {"a_b%c"}, "url": {"example.com"}, "errors": {"true"}, "failed": {"true"}, "browser": {"Chromium"}, "os": {"Linux"}, "min_seconds": {"1"}}, now)
	if err != nil {
		t.Fatal(err)
	}
	var rows []Session
	if err := c.Query(ctx, query, p, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].SID != sid {
		t.Fatalf("search: %+v", rows)
	}
}

func (testLive) purge(context.Context, string, string) error { return nil }

func TestDeleteUserMatchesEarlierIdentity(t *testing.T) {
	address := os.Getenv("WR_TEST_CLICKHOUSE")
	if address == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	ctx := t.Context()
	c, err := ch.Open(address)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	s, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	start := time.Now().Add(-time.Hour)
	project, sid := "aabb00ff1122", "test_session_identity_switch"
	key := ch.Key{Project: project, SID: sid}
	rowA := ch.Session{Key: key, Start: ch.Date(start), LastSeen: ch.Date(start), UserID: "account-a", Email: "a@example.test", IDs: []string{"account-a"}, Emails: []string{"a@example.test"}, URLs: []string{}}
	rowB := ch.Session{Key: key, Start: ch.Date(start), LastSeen: ch.Date(start), UserID: "account-z", Email: "z@example.test", IDs: []string{"account-z"}, Emails: []string{"z@example.test"}, URLs: []string{}}
	if err := c.Insert(ctx, "sessions", []any{rowA, rowB}); err != nil {
		t.Fatal(err)
	}
	defer c.Exec(ctx, "ALTER TABLE sessions DELETE WHERE project_id={project:String} SETTINGS mutations_sync=1", ch.Params{"project": project})
	d := &Data{blobs: s, index: c, settings: kv.DefaultSettings}
	result, err := d.deleteUser(ctx, project, "", "a@example.test")
	if err != nil || result.Deleted != 1 {
		t.Fatalf("older user identity was missed: %+v %v", result, err)
	}
}

func (testLive) active(context.Context, string, string) bool { return true }
