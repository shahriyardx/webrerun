package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"webrerun/internal/kv"
	"webrerun/internal/testutil"
)

type retentionSpy struct{ days int }

func (s *retentionSpy) SetRetention(_ context.Context, d int) error { s.days = d; return nil }

func testAPI(t *testing.T) (http.Handler, *retentionSpy, *int) {
	t.Helper()
	a, retention, count := testAPIInstance(t)
	return a.Handler(), retention, count
}

func testAPIInstance(t *testing.T) (*API, *retentionSpy, *int) {
	t.Helper()
	admins := map[string]string{}
	whoami := 0
	k := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/sessions/whoami":
			whoami++
			c, err := r.Cookie(cookieName)
			if err == nil && c.Value == "step-up" {
				w.WriteHeader(403)
				io.WriteString(w, `{"error":{"id":"session_aal2_required"}}`)
				return
			}
			if err != nil || admins[c.Value] == "" {
				w.WriteHeader(401)
				return
			}
			json.NewEncoder(w).Encode(map[string]any{"active": true, "identity": map[string]any{"id": c.Value, "traits": map[string]string{"email": admins[c.Value]}}})
		case r.URL.Path == "/admin/identities" && r.Method == "GET":
			out := []map[string]any{}
			for id, email := range admins {
				out = append(out, map[string]any{"id": id, "traits": map[string]string{"email": email}})
			}
			json.NewEncoder(w).Encode(out)
		case r.URL.Path == "/admin/identities" && r.Method == "POST":
			var v struct{ Traits struct{ Email string } }
			json.NewDecoder(r.Body).Decode(&v)
			email := v.Traits.Email
			id := strings.Split(email, "@")[0]
			if admins[id] != "" {
				w.WriteHeader(409)
				return
			}
			admins[id] = email
			w.WriteHeader(201)
			json.NewEncoder(w).Encode(map[string]any{"id": id, "traits": map[string]string{"email": email}})
		case strings.HasSuffix(r.URL.Path, "/sessions"):
			w.WriteHeader(204)
		case r.Method == "DELETE":
			delete(admins, strings.TrimPrefix(r.URL.Path, "/admin/identities/"))
			w.WriteHeader(204)
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(k.Close)
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(state.Close)
	r := &retentionSpy{}
	a := New(state, NewKratos(k.URL, k.URL), r, &Data{index: &dataIndex{}, settings: state.Settings})
	return a, r, &whoami
}

func call(t *testing.T, h http.Handler, method, path, identity, body string, want int) *httptest.ResponseRecorder {
	t.Helper()
	var data io.Reader
	if body != "" {
		data = strings.NewReader(body)
	}
	r := httptest.NewRequest(method, path, data)
	if identity != "" {
		r.AddCookie(&http.Cookie{Name: cookieName, Value: identity})
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s %s: %d, want %d: %s", method, path, w.Code, want, w.Body.String())
	}
	return w
}

const first = `{"email":"first@example.test","password":"test-password-1"}`
const second = `{"email":"second@example.test","password":"test-password-2"}`

func TestWhoamiCached(t *testing.T) {
	h, _, count := testAPI(t)
	call(t, h, "GET", "/api/me", "", "", 401)
	call(t, h, "GET", "/api/me", "forged", "", 401)
	call(t, h, "POST", "/api/setup", "", first, 201)
	call(t, h, "POST", "/api/setup", "", first, 409)
	n := *count
	for range 2 {
		w := call(t, h, "GET", "/api/me", "first", "", 200)
		if !strings.Contains(w.Body.String(), "first@example.test") {
			t.Fatal(w.Body.String())
		}
	}
	if *count != n+1 {
		t.Errorf("Kratos got %d calls", *count-n)
	}
}

func TestAdmins(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/api/setup", "", first, 201)
	call(t, h, "DELETE", "/api/admins/first", "first", "", 409)
	call(t, h, "POST", "/api/admins", "first", second, 201)
	call(t, h, "POST", "/api/admins", "first", second, 409)
	call(t, h, "DELETE", "/api/admins/first", "second", "", 204)
	call(t, h, "GET", "/api/me", "first", "", 401)
	call(t, h, "DELETE", "/api/admins/second", "second", "", 409)
}

func TestPutSettingsChangesRetention(t *testing.T) {
	h, r, _ := testAPI(t)
	call(t, h, "POST", "/api/setup", "", first, 201)
	call(t, h, "PUT", "/api/settings", "first", `{"idle_minutes":5,"retention_days":19,"part_minutes":30,"part_mb":50,"session_mb":200}`, 200)
	if r.days != 19 {
		t.Fatalf("TTL is %d", r.days)
	}
	w := call(t, h, "POST", "/api/projects", "first", `{"name":"Example","origins":["https://example.com"]}`, 201)
	if !strings.Contains(w.Body.String(), `"sample_rate":100`) || !strings.Contains(w.Body.String(), `"mask_inputs":true`) {
		t.Fatal(w.Body.String())
	}
	call(t, h, "POST", "/api/projects", "first", `{"name":"Example","origins":["https://example.com/path"]}`, 400)
}

func TestSecondFactorRequired(t *testing.T) {
	h, _, _ := testAPI(t)
	w := call(t, h, "GET", "/api/me", "step-up", "", 403)
	if !strings.Contains(w.Body.String(), "aal2_required") {
		t.Fatalf("missing step-up response code: %s", w.Body.String())
	}
}
