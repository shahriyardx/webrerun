package web_test

import (
	"bytes"
	"net/http/httptest"
	"testing"

	"webrerun/internal/ingest"
	"webrerun/web"
)

func TestRecorder(t *testing.T) {
	handler := ingest.New(nil, 16, 20, false, web.Recorder())
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/r.js", nil))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "public, max-age=3600" || w.Header().Get("Content-Type") != "application/javascript; charset=utf-8" {
		t.Fatalf("recorder headers: %d %v", w.Code, w.Header())
	}
	if !bytes.Contains(w.Body.Bytes(), []byte("CompressionStream")) || !bytes.Contains(w.Body.Bytes(), []byte("rrwebRecord")) {
		t.Fatal("recording bundle incomplete")
	}
}
