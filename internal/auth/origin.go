package auth

import "net/http"

// SameOrigin blocks cross-site writes: a mutating request must carry an
// Origin header equal to the dashboard origin.
func SameOrigin(r *http.Request, origin string) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	return r.Header.Get("Origin") == origin
}
