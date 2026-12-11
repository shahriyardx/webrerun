package auth

import (
	"net/http/httptest"
	"testing"
)

func TestSameOrigin(t *testing.T) {
	const origin = "https://rerun.example.test"
	for _, c := range []struct {
		method, header string
		want           bool
	}{
		{"GET", "", true},
		{"HEAD", "https://evil.test", true},
		{"POST", origin, true},
		{"POST", "", false},
		{"PUT", "https://evil.test", false},
		{"DELETE", "null", false},
	} {
		r := httptest.NewRequest(c.method, "/api/x", nil)
		if c.header != "" {
			r.Header.Set("Origin", c.header)
		}
		if got := SameOrigin(r, origin); got != c.want {
			t.Errorf("%s %q: %v", c.method, c.header, got)
		}
	}
}
