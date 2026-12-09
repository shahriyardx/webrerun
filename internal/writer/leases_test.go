package writer

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/kv"
	"webrerun/internal/testutil"
)

func TestFairShareAndFailover(t *testing.T) {
	s, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	input := make(chan jetstream.Msg, 16)
	a := NewBalancer(s, "a", "http://writer-a:8081", 16, input)
	b := NewBalancer(s, "b", "http://writer-b:8081", 16, input)
	ctx := t.Context()
	defer a.stop()
	if err := a.tick(ctx); err != nil {
		t.Fatal(err)
	}
	if len(a.owned) != 16 {
		t.Fatalf("a owns %d", len(a.owned))
	}
	if err := b.tick(ctx); err != nil {
		t.Fatal(err)
	}
	if err := a.tick(ctx); err != nil {
		t.Fatal(err)
	}
	if err := b.tick(ctx); err != nil {
		t.Fatal(err)
	}
	if len(a.owned) != 8 || len(b.owned) != 8 {
		t.Fatalf("a=%d b=%d", len(a.owned), len(b.owned))
	}
	b.stop()
	if err := a.tick(ctx); err != nil {
		t.Fatal(err)
	}
	if len(a.owned) != 16 {
		t.Fatalf("a did not recover partitions: %d", len(a.owned))
	}
}

func TestLiveParts(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	w.accept(t.Context(), batch(now, 1), now)
	w.flush(t.Context(), now)
	h := w.LiveHandler("test-secret")
	for _, tc := range []struct {
		key, project string
		want         int
	}{
		{"", testProject, 401}, {"test-secret", testProject, 200}, {"test-secret", "111111111111", 200},
	} {
		req := httptest.NewRequest("GET", "/internal/live/"+testSID+"?project="+tc.project, nil)
		req.Header.Set("Wr-Internal-Key", tc.key)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Fatalf("%d, want %d", rec.Code, tc.want)
		}
		if tc.project != testProject && rec.Body.String() != "[]\n" {
			t.Fatalf("cross-project recording: %s", rec.Body.String())
		}
	}
}

func TestLiveDeletionPurgesPendingSpoolAndRows(t *testing.T) {
	w, _, index := testWriter(t)
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	w.shared = state
	now := time.Now()
	pending := batch(now, 1)
	w.accept(t.Context(), pending, now)
	h := w.LiveHandler("internal-key")
	request := func(want int) {
		req := httptest.NewRequest("DELETE", "/internal/live/"+testSID+"?project="+testProject, nil)
		req.Header.Set("Wr-Internal-Key", "internal-key")
		res := httptest.NewRecorder()
		h.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("status %d wanted %d", res.Code, want)
		}
	}
	request(409)
	if err := state.MarkDeleted(t.Context(), testProject, testSID); err != nil {
		t.Fatal(err)
	}
	request(204)
	w.flush(t.Context(), now)
	if !pending.terminated || len(w.parts) != 0 || index.inserted["sessions"] != 0 {
		t.Fatal("spool or index state survived")
	}
}

func TestLiveHandlerReportsSessionWithoutParts(t *testing.T) {
	w, _, _ := testWriter(t)
	w.sessions[testProject+"/"+testSID] = &session{last: time.Now(), bytes: int64(w.settings().SessionMB) << 20}
	req := httptest.NewRequest("GET", "/internal/live/"+testSID+"?project="+testProject, nil)
	req.Header.Set("Wr-Internal-Key", "internal")
	res := httptest.NewRecorder()
	w.LiveHandler("internal").ServeHTTP(res, req)
	if res.Code != 200 || res.Header().Get(LiveSessionHeader) != "true" || res.Body.String() != "[]\n" {
		t.Fatalf("live session without parts: HTTP %d %v %s", res.Code, res.Header(), res.Body.String())
	}
}
