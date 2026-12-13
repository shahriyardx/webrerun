package web

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

// UI serves the dashboard built into web/dist.
func UI() http.Handler {
	files, _ := fs.Sub(dist, "dist")
	return serveUI(files)
}

// The replay draws the recorded page in a same-origin iframe that inherits
// this policy, so recorded images, media, fonts and inline styles must load:
// img-src, media-src and font-src allow http(s) (icon fonts otherwise show
// as their ligature text), style-src allows inline styles, and frame-src
// allows blob: frames.
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob: https: http:; media-src 'self' data: blob: https: http:; font-src 'self' data: https: http:; " +
	"connect-src 'self'; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

func serveUI(files fs.FS) http.Handler {
	index, indexErr := fs.ReadFile(files, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := path.Clean("/" + r.URL.Path)
		for _, prefix := range []string{"/api/", "/auth/", "/v1/"} {
			if strings.HasPrefix(p+"/", prefix) {
				http.NotFound(w, r)
				return
			}
		}
		if p == "/r.js" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		name := strings.TrimPrefix(p, "/")
		if info, err := fs.Stat(files, name); err == nil && info.Mode().IsRegular() && name != "index.html" {
			if strings.HasPrefix(name, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			http.ServeFileFS(w, r, files, name)
			return
		}
		// Hashed build files never fall back to HTML.
		if strings.HasPrefix(name, "assets/") {
			http.NotFound(w, r)
			return
		}
		if indexErr != nil {
			http.Error(w, "dashboard not built", http.StatusServiceUnavailable)
			return
		}
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		w.Write(index)
	})
}
