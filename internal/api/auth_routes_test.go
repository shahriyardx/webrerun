package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"webrerun/internal/auth"
)

// sessionCookie returns the wr_session value a response set, or "" if it cleared it.
func sessionCookie(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	for _, c := range w.Result().Cookies() {
		if c.Name == auth.CookieName {
			if c.MaxAge < 0 {
				return ""
			}
			if !c.HttpOnly || c.Path != "/" || c.SameSite != http.SameSiteLaxMode || c.Secure {
				t.Fatalf("cookie attributes %+v", c)
			}
			return c.Value
		}
	}
	t.Fatal("no session cookie in response")
	return ""
}

func TestSetupOnce(t *testing.T) {
	h, _, _ := testAPI(t)
	if got := call(t, h, "GET", "/auth/setup", "", "", 200).Body.String(); !strings.Contains(got, `"needed":true`) {
		t.Fatal(got)
	}
	call(t, h, "POST", "/auth/setup", "", `{"email":"bad","password":"test-password-1"}`, 400)
	call(t, h, "POST", "/auth/setup", "", `{"email":"first@example.test","password":"short"}`, 400)
	w := call(t, h, "POST", "/auth/setup", "", `{"email":" First@Example.TEST ","password":"test-password-1"}`, 201)
	var m member
	if err := json.Unmarshal(w.Body.Bytes(), &m); err != nil || m.ID != "first" || m.Traits.Email != "first@example.test" || m.Role != "owner" || m.ProjectIDs == nil {
		t.Fatalf("%s %v", w.Body.String(), err)
	}
	send(t, h, "GET", "/api/me", sessionCookie(t, w), "", 200)
	call(t, h, "POST", "/auth/setup", "", second, 409)
	if got := call(t, h, "GET", "/auth/setup", "", "", 200).Body.String(); !strings.Contains(got, `"needed":false`) {
		t.Fatal(got)
	}
}

func TestSetupRace(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	a.newID = func(string) string { return randomID() }
	h := a.Handler()
	var wg sync.WaitGroup
	codes := make(chan int, 8)
	for i := range 8 {
		wg.Go(func() {
			r := httptest.NewRequest("POST", "/auth/setup", strings.NewReader(`{"email":"owner`+string(rune('a'+i))+`@example.test","password":"test-password-1"}`))
			r.Header.Set("Origin", testOrigin)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			codes <- w.Code
		})
	}
	wg.Wait()
	close(codes)
	created := 0
	for code := range codes {
		if code == 201 {
			created++
		} else if code != 409 {
			t.Errorf("setup gave %d", code)
		}
	}
	if users, _ := a.users.Users(t.Context()); created != 1 || len(users) != 1 {
		t.Fatalf("%d setups succeeded, %d users", created, len(users))
	}
}

func TestLogin(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	w := call(t, h, "POST", "/auth/login", "", `{"email":"FIRST@example.test","password":"test-password-1"}`, 200)
	if !strings.Contains(w.Body.String(), `"email":"first@example.test"`) {
		t.Fatal(w.Body.String())
	}
	cookie := sessionCookie(t, w)
	send(t, h, "GET", "/api/me", cookie, "", 200)

	w = call(t, h, "POST", "/auth/login", "", `{"email":"first@example.test","password":"wrong-password"}`, 401)
	if !strings.Contains(w.Body.String(), "wrong email or password") {
		t.Fatal(w.Body.String())
	}
	for range 9 {
		call(t, h, "POST", "/auth/login", "", `{"email":"first@example.test","password":"wrong-password"}`, 401)
	}
	w = call(t, h, "POST", "/auth/login", "", first, 429)
	if !strings.Contains(w.Body.String(), "too many attempts, try again later") {
		t.Fatal(w.Body.String())
	}

	w = send(t, h, "POST", "/auth/logout", cookie, "", 204)
	if sessionCookie(t, w) != "" {
		t.Fatal("logout kept the cookie")
	}
}

func TestLoginUnknownEmail(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	for _, body := range []string{`{"email":"nobody@example.test","password":"test-password-1"}`, `{"email":"bad","password":"x"}`} {
		if got := call(t, h, "POST", "/auth/login", "", body, 401).Body.String(); !strings.Contains(got, "wrong email or password") {
			t.Fatal(got)
		}
	}
}

func TestLogoutEverywhere(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	one := sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200))
	two := sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200))
	call(t, h, "POST", "/auth/logout-everywhere", "", "", 401)
	if sessionCookie(t, send(t, h, "POST", "/auth/logout-everywhere", one, "", 204)) != "" {
		t.Fatal("cookie kept")
	}
	send(t, h, "GET", "/api/me", one, "", 401)
	send(t, h, "GET", "/api/me", two, "", 401)
	send(t, h, "GET", "/api/me", sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200)), "", 200)
}

func TestForgedAndStaleCookies(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
	cookie := sessionCookie(t, call(t, h, "POST", "/auth/login", "", second, 200))
	payload, _, _ := strings.Cut(cookie, ".")
	expired := testSigner.Encode(auth.Session{UserID: "first", Expires: time.Now().Add(-time.Second)})
	oldEpoch := testSigner.Encode(auth.Session{UserID: "first", Epoch: 7, Expires: time.Now().Add(time.Hour)})
	otherKey := auth.NewSigner([]byte("other")).Encode(auth.Session{UserID: "first", Expires: time.Now().Add(time.Hour)})
	for _, bad := range []string{"forged", payload + ".AAAA", expired, oldEpoch, otherKey} {
		for _, path := range []string{"/api/me", "/api/projects", "/api/admins", "/api/sessions?project=aa0000000000"} {
			send(t, h, "GET", path, bad, "", 401)
		}
	}
	send(t, h, "GET", "/api/me", cookie, "", 200)
	call(t, h, "DELETE", "/api/admins/second", "first", "", 204)
	send(t, h, "GET", "/api/me", cookie, "", 401)
	call(t, h, "POST", "/auth/login", "", second, 401)
}

func TestChangePassword(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	mine := sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200))
	other := sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200))
	send(t, h, "PUT", "/api/me/password", mine, `{"current":"wrong-password","password":"new-password-1"}`, 401)
	send(t, h, "PUT", "/api/me/password", mine, `{"current":"test-password-1","password":"short"}`, 400)
	w := send(t, h, "PUT", "/api/me/password", mine, `{"current":"test-password-1","password":"new-password-1"}`, 204)
	fresh := sessionCookie(t, w)
	send(t, h, "GET", "/api/me", fresh, "", 200)
	send(t, h, "GET", "/api/me", mine, "", 401)
	send(t, h, "GET", "/api/me", other, "", 401)
	call(t, h, "POST", "/auth/login", "", first, 401)
	call(t, h, "POST", "/auth/login", "", `{"email":"first@example.test","password":"new-password-1"}`, 200)
}

func TestOwnerResetsPassword(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", `{"email":"second@example.test","password":"test-password-2","role":"viewer","project_ids":[]}`, 201)
	theirs := sessionCookie(t, call(t, h, "POST", "/auth/login", "", second, 200))
	call(t, h, "PUT", "/api/admins/first/password", "second", `{"password":"new-password-9"}`, 403)
	call(t, h, "PUT", "/api/admins/nobody/password", "first", `{"password":"new-password-9"}`, 404)
	call(t, h, "PUT", "/api/admins/second/password", "first", `{"password":"short"}`, 400)
	call(t, h, "PUT", "/api/admins/second/password", "first", `{"password":"new-password-9"}`, 204)
	send(t, h, "GET", "/api/me", theirs, "", 401)
	call(t, h, "POST", "/auth/login", "", second, 401)
	call(t, h, "POST", "/auth/login", "", `{"email":"second@example.test","password":"new-password-9"}`, 200)
}

func TestCrossOriginRejected(t *testing.T) {
	h, _, _ := testAPI(t)
	for _, origin := range []string{"", "https://evil.test"} {
		for _, path := range []string{"/auth/setup", "/auth/login", "/api/projects"} {
			r := httptest.NewRequest("POST", path, strings.NewReader(first))
			if origin != "" {
				r.Header.Set("Origin", origin)
			}
			r.AddCookie(&http.Cookie{Name: auth.CookieName, Value: testCookie("first")})
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != 403 || !strings.Contains(w.Body.String(), "cross-origin request rejected") {
				t.Errorf("%q %s: %d %s", origin, path, w.Code, w.Body.String())
			}
		}
	}
	call(t, h, "GET", "/auth/setup", "", "", 200)
}

func TestMetaAndUnknownRoutes(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "GET", "/api/meta", "", "", 401)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	var meta map[string]any
	if err := json.Unmarshal(call(t, h, "GET", "/api/meta", "first", "", 200).Body.Bytes(), &meta); err != nil ||
		meta["ingest_url"] != "http://ingest.test" || meta["ui_origin"] != testOrigin || meta["trust_proxy"] != false || len(meta) != 3 {
		t.Fatalf("%v %v", meta, err)
	}
	for _, path := range []string{"/api/nope", "/auth/nope"} {
		w := call(t, h, "GET", path, "first", "", 404)
		if !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
			t.Errorf("%s: %s", path, w.Header().Get("Content-Type"))
		}
	}
}

func TestSetupStaysClosed(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	store := a.users.(*memUsers)
	store.err = errors.New("ClickHouse down")
	call(t, h, "GET", "/auth/setup", "", "", 500)
	call(t, h, "POST", "/auth/setup", "", first, 500)
	store.err = nil
	call(t, h, "POST", "/auth/setup", "", first, 201)
	// Losing the users table must not reopen setup to the next visitor.
	store.mu.Lock()
	clear(store.users)
	store.mu.Unlock()
	a.invalidateUsers()
	if got := call(t, h, "GET", "/auth/setup", "", "", 200).Body.String(); !strings.Contains(got, `"needed":false`) {
		t.Fatal(got)
	}
	call(t, h, "POST", "/auth/setup", "", second, 409)
}

// loginFrom signs in from a given client address.
func loginFrom(h http.Handler, ip, body string) int {
	r := httptest.NewRequest("POST", "/auth/login", strings.NewReader(body))
	r.Header.Set("Origin", testOrigin)
	r.RemoteAddr = ip + ":4000"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code
}

func TestLoginSlowDownPerAddress(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	wrong := `{"email":"first@example.test","password":"wrong-password"}`
	for range 10 {
		if code := loginFrom(h, "198.51.100.1", wrong); code != 401 {
			t.Fatalf("wrong password gave %d", code)
		}
	}
	if code := loginFrom(h, "198.51.100.1", first); code != 429 {
		t.Fatalf("attacker address gave %d", code)
	}
	// The owner signing in from elsewhere is not locked out.
	if code := loginFrom(h, "198.51.100.2", first); code != 200 {
		t.Fatalf("other address gave %d", code)
	}

	// Spraying many emails from one address is stopped at 50.
	var wg sync.WaitGroup
	codes := make(chan int, 60)
	for i := range 60 {
		wg.Go(func() {
			codes <- loginFrom(h, "198.51.100.3", `{"email":"user`+strconv.Itoa(i)+`@example.test","password":"wrong-password"}`)
		})
	}
	wg.Wait()
	close(codes)
	count := map[int]int{}
	for code := range codes {
		count[code]++
	}
	if count[401] != 50 || count[429] != 10 {
		t.Fatalf("spray results %v", count)
	}
}

func TestLoginCapPerAccount(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	wrong := `{"email":"first@example.test","password":"wrong-password"}`
	var wg sync.WaitGroup
	codes := make(chan int, 100)
	for i := range 100 {
		wg.Go(func() { codes <- loginFrom(h, "203.0.113."+strconv.Itoa(i), wrong) })
	}
	wg.Wait()
	close(codes)
	for code := range codes {
		if code != 401 {
			t.Fatalf("failure %d", code)
		}
	}
	if code := loginFrom(h, "198.51.100.200", first); code != 429 {
		t.Fatalf("101st attempt from a new address gave %d", code)
	}
}

func TestLoginSlowDownCoversIPv6Network(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	wrong := `{"email":"first@example.test","password":"wrong-password"}`
	// One host usually holds a whole /64, so each guess from a new address in it
	// must still count against the same limit.
	for i := 1; i <= 10; i++ {
		if code := loginFrom(h, fmt.Sprintf("[2001:db8:1:2::%x]", i), wrong); code != 401 {
			t.Fatalf("guess %d gave %d", i, code)
		}
	}
	if code := loginFrom(h, "[2001:db8:1:2::ff]", wrong); code != 429 {
		t.Fatalf("a new address in the same /64 gave %d, want 429", code)
	}
	if code := loginFrom(h, "[2001:db8:1:3::1]", wrong); code != 401 {
		t.Fatalf("another /64 gave %d, want 401", code)
	}
}

func TestSetupClosedAfterUpgrade(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	// v0.2.0 set this flag when its owner was created. After the upgrade the
	// users table is empty, but the install is not new: web setup stays closed
	// so the first visitor cannot claim it. `webrerun reset-password` creates
	// the owner instead.
	if _, err := a.store.Once(t.Context(), "setup"); err != nil {
		t.Fatal(err)
	}
	if got := call(t, h, "GET", "/auth/setup", "", "", 200).Body.String(); !strings.Contains(got, `"needed":false`) {
		t.Fatal(got)
	}
	call(t, h, "POST", "/auth/setup", "", first, 409)
}
