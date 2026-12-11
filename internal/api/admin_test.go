package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"webrerun/internal/auth"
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
	users := newMemUsers()
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(state.Close)
	r := &retentionSpy{}
	a := New(state, users, r, &Data{index: &dataIndex{}, settings: state.Settings},
		Options{Origin: testOrigin, IngestURL: "http://ingest.test", Signer: testSigner})
	// Readable ids let tests address users by the part of their email before "@".
	a.newID = func(email string) string { id, _, _ := strings.Cut(email, "@"); return id }
	return a, r, &users.reads
}

const testOrigin = "http://rerun.test"

var testSigner = auth.NewSigner([]byte("test-session-key"))

// testCookie signs a session for a user whose epoch was never raised.
func testCookie(id string) string {
	return testSigner.Encode(auth.Session{UserID: id, IssuedAt: time.Now(), Expires: time.Now().Add(time.Hour)})
}

func call(t *testing.T, h http.Handler, method, path, identity, body string, want int) *httptest.ResponseRecorder {
	t.Helper()
	cookie := ""
	if identity != "" {
		cookie = testCookie(identity)
	}
	return send(t, h, method, path, cookie, body, want)
}

// send makes a same-origin request with a raw session cookie value.
func send(t *testing.T, h http.Handler, method, path, cookie, body string, want int) *httptest.ResponseRecorder {
	t.Helper()
	var data io.Reader
	if body != "" {
		data = strings.NewReader(body)
	}
	r := httptest.NewRequest(method, path, data)
	r.Header.Set("Origin", testOrigin)
	if cookie != "" {
		r.AddCookie(&http.Cookie{Name: auth.CookieName, Value: cookie})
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
const secondOwner = `{"email":"second@example.test","password":"test-password-2","role":"owner"}`

func TestUsersCached(t *testing.T) {
	h, _, count := testAPI(t)
	call(t, h, "GET", "/api/me", "", "", 401)
	call(t, h, "GET", "/api/me", "forged", "", 401)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/auth/setup", "", first, 409)
	n := *count
	for range 2 {
		w := call(t, h, "GET", "/api/me", "first", "", 200)
		if !strings.Contains(w.Body.String(), "first@example.test") {
			t.Fatal(w.Body.String())
		}
	}
	if *count-n > 1 {
		t.Errorf("user store got %d reads", *count-n)
	}
}

func TestAdmins(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "DELETE", "/api/admins/first", "first", "", 409)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 409)
	call(t, h, "DELETE", "/api/admins/first", "second", "", 204)
	call(t, h, "GET", "/api/me", "first", "", 401)
	call(t, h, "DELETE", "/api/admins/second", "second", "", 409)
}

func TestPutSettingsChangesRetention(t *testing.T) {
	h, r, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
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

func TestNewMemberNeedsRole(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	// A body without a role must not quietly create an owner.
	call(t, h, "POST", "/api/admins", "first", second, 400)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
}

func TestMembersShowWhenTheyWereAdded(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
	var members []struct {
		ID        string    `json:"id"`
		CreatedAt time.Time `json:"created_at"`
	}
	if err := json.Unmarshal(call(t, h, "GET", "/api/admins", "first", "", 200).Body.Bytes(), &members); err != nil {
		t.Fatal(err)
	}
	if len(members) != 2 {
		t.Fatalf("members = %d, want 2", len(members))
	}
	for _, m := range members {
		if m.CreatedAt.IsZero() || time.Since(m.CreatedAt) > time.Minute {
			t.Fatalf("member %s created_at = %v, want the time it was added", m.ID, m.CreatedAt)
		}
	}
}
