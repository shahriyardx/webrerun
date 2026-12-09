package ingest

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"webrerun/internal/kv"
	"webrerun/internal/model"
	"webrerun/internal/testutil"
)

const sid = "test_session_012345"

func fixture(t *testing.T) (*kv.Store, kv.Project, http.Handler) {
	t.Helper()
	s, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	p, err := s.PutProject(t.Context(), kv.Project{Name: "demo", Origins: []string{"https://example.com"}, MaskInputs: true, SampleRate: 100})
	if err != nil {
		t.Fatal(err)
	}
	return s, p, New(s, 16, 20, false, []byte("/* recorder */"))
}

func post(h http.Handler, key, session, origin string, seq int, start int64, metaLen int, body []byte) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", fmt.Sprintf("/v1/ingest?k=%s&s=%s&n=%d&m=%d&t=%d", key, session, seq, metaLen, start), bytes.NewReader(body))
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestIngestRejects(t *testing.T) {
	s, p, h := fixture(t)
	m := testutil.Gzip("{}")
	b := append(bytes.Clone(m), testutil.Gzip("[]")...)
	now := time.Now().Add(-time.Second).UnixMilli()
	for _, tc := range []struct {
		name, key, sid, origin string
		start                  int64
		data                   []byte
		want                   int
	}{
		{"key", "bad", sid, p.Origins[0], now, b, 404},
		{"origin", p.Key, sid, "https://other.test", now, b, 403},
		{"no origin", p.Key, sid, "", now, b, 403},
		{"sid", p.Key, "x", p.Origins[0], now, b, 400},
		{"gzip", p.Key, sid, p.Origins[0], now, make([]byte, len(b)), 400},
		{"future", p.Key, sid, p.Origins[0], time.Now().Add(model.MaxClockSkew + time.Minute).UnixMilli(), b, 400},
		{"large", p.Key, sid, p.Origins[0], now, append(bytes.Clone(b), make([]byte, model.MaxBatch)...), 413},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if r := post(h, tc.key, tc.sid, tc.origin, 1, tc.start, len(m), tc.data); r.Code != tc.want {
				t.Fatalf("%d: %s", r.Code, r.Body.String())
			}
		})
	}
	stream, err := s.JS.Stream(t.Context(), kv.Stream)
	if err != nil {
		t.Fatal(err)
	}
	info, err := stream.Info(t.Context())
	if err != nil || info.State.Msgs != 0 {
		t.Fatalf("published invalid batch: %v %v", info, err)
	}
}

func TestDuplicateMsgIDDropped(t *testing.T) {
	s, p, h := fixture(t)
	m := testutil.Gzip("{}")
	b := append(bytes.Clone(m), testutil.Gzip("[]")...)
	now := time.Now().Add(-time.Second).UnixMilli()
	for range 2 {
		if r := post(h, p.Key, sid, p.Origins[0], 1, now, len(m), b); r.Code != 202 {
			t.Fatalf("%d: %s", r.Code, r.Body.String())
		}
	}
	stream, err := s.JS.Stream(t.Context(), kv.Stream)
	if err != nil {
		t.Fatal(err)
	}
	info, err := stream.Info(t.Context())
	if err != nil || info.State.Msgs != 1 {
		t.Fatalf("state %v %v", info, err)
	}
	msg, err := stream.GetMsg(t.Context(), info.State.FirstSeq)
	if err != nil || msg.Subject != model.Subject(sid, 16) || msg.Header.Get("Wr-Project") != p.ID || msg.Header.Get("Wr-Seq") != "1" {
		t.Fatalf("message %v %v", msg, err)
	}
}

func TestRateLimit(t *testing.T) {
	s, p, _ := fixture(t)
	h := New(s, 16, 0.001, false, nil)
	m := testutil.Gzip("{}")
	b := append(bytes.Clone(m), testutil.Gzip("[]")...)
	for seq := range 101 {
		r := post(h, p.Key, sid, p.Origins[0], seq, time.Now().UnixMilli(), len(m), b)
		want := 202
		if seq == 100 {
			want = 429
		}
		if r.Code != want {
			t.Fatalf("seq %d: %d, want %d", seq, r.Code, want)
		}
	}
}

func TestSameOriginConfig(t *testing.T) {
	_, p, h := fixture(t)
	req := httptest.NewRequest("GET", "https://example.com/v1/config?k="+p.Key, nil)
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("same-origin config %d: %s", rec.Code, rec.Body.String())
	}
}

func TestFastBrowserClockAccepted(t *testing.T) {
	_, p, h := fixture(t)
	m := testutil.Gzip("{}")
	b := append(bytes.Clone(m), testutil.Gzip("[]")...)
	// A visitor clock a minute fast must not lose the first batch (the full snapshot).
	if r := post(h, p.Key, sid, p.Origins[0], 0, time.Now().Add(time.Minute).UnixMilli(), len(m), b); r.Code != 202 {
		t.Fatalf("%d: %s", r.Code, r.Body.String())
	}
}
