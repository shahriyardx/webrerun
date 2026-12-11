package web

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestUI(t *testing.T) {
	h := serveUI(fstest.MapFS{
		"index.html":         {Data: []byte("<!doctype html><div id=root></div>")},
		"assets/app-1a2b.js": {Data: []byte("console.log(1)")},
		"favicon.svg":        {Data: []byte("<svg/>")},
	})
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}
	w := get("/assets/app-1a2b.js")
	if w.Code != 200 || w.Body.String() != "console.log(1)" || !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("asset: %d %v", w.Code, w.Header())
	}
	if w := get("/favicon.svg"); w.Code != 200 || w.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("file: %d %v", w.Code, w.Header())
	}
	for _, path := range []string{"/", "/index.html", "/sessions/abc/def?t=5", "/settings", "/assets/missing.js/../../login"} {
		w := get(path)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "id=root") || w.Header().Get("Cache-Control") != "no-cache" ||
			!strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") ||
			w.Header().Get("X-Frame-Options") != "DENY" || w.Header().Get("Content-Type") != "text/html; charset=utf-8" {
			t.Fatalf("%s: %d %v %q", path, w.Code, w.Header(), w.Body.String())
		}
	}
	for _, path := range []string{"/api/x", "/auth/x", "/v1/ingest", "/r.js", "/assets/missing.js"} {
		if w := get(path); w.Code != 404 || strings.Contains(w.Body.String(), "id=root") {
			t.Errorf("%s: %d %q", path, w.Code, w.Body.String())
		}
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/settings", nil))
	if w.Code != 405 {
		t.Errorf("POST: %d", w.Code)
	}
}

func TestUINotBuilt(t *testing.T) {
	w := httptest.NewRecorder()
	serveUI(fstest.MapFS{".gitkeep": {}}).ServeHTTP(w, httptest.NewRequest("GET", "/sessions", nil))
	if w.Code != 503 || !strings.Contains(w.Body.String(), "dashboard not built") {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
}

func TestEmbeddedUI(t *testing.T) {
	// The repository ships only web/dist/.gitkeep; a build adds index.html.
	w := httptest.NewRecorder()
	UI().ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 200 && w.Code != 503 {
		t.Fatalf("%d", w.Code)
	}
}
