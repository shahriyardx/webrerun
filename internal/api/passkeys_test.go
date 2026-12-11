package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
)

// ceremony sends a passkey request with an optional wr_webauthn cookie value.
func ceremony(t *testing.T, h http.Handler, path, session, challenge, body string, want int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest("POST", path, strings.NewReader(body))
	r.Header.Set("Origin", testOrigin)
	if session != "" {
		r.AddCookie(&http.Cookie{Name: auth.CookieName, Value: testCookie(session)})
	}
	if challenge != "" {
		r.AddCookie(&http.Cookie{Name: auth.ChallengeCookie, Value: challenge})
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s: %d, want %d: %s", path, w.Code, want, w.Body.String())
	}
	return w
}

func challengeCookie(t *testing.T, w *httptest.ResponseRecorder) *http.Cookie {
	t.Helper()
	for _, c := range w.Result().Cookies() {
		if c.Name == auth.ChallengeCookie {
			return c
		}
	}
	t.Fatal("no challenge cookie")
	return nil
}

func TestPasskeyLoginChallenge(t *testing.T) {
	h, _, _ := testAPI(t)
	w := ceremony(t, h, "/auth/passkey/login/begin", "", "", "", 200)
	var options struct {
		PublicKey struct {
			Challenge string `json:"challenge"`
			RPID      string `json:"rpId"`
		} `json:"publicKey"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &options); err != nil || options.PublicKey.RPID != "rerun.test" || options.PublicKey.Challenge == "" {
		t.Fatalf("%s %v", w.Body.String(), err)
	}
	c := challengeCookie(t, w)
	if c.Path != "/auth/passkey" || !c.HttpOnly || c.MaxAge != 300 {
		t.Fatalf("cookie %+v", c)
	}

	expired := testSigner.Seal("passkey-login", []byte(`{"challenge":"x"}`), time.Now().Add(-time.Second))
	register := testSigner.Seal("passkey-register:first", []byte(`{"challenge":"x"}`), time.Now().Add(time.Minute))
	for _, bad := range []string{"", "junk", expired, register} {
		w := ceremony(t, h, "/auth/passkey/login/finish", "", bad, "{}", 401)
		if !strings.Contains(w.Body.String(), "passkey not accepted") || challengeCookie(t, w).MaxAge >= 0 {
			t.Fatalf("finish did not reject and clear: %s", w.Body.String())
		}
	}
	// A real challenge with a bogus credential is still refused.
	ceremony(t, h, "/auth/passkey/login/finish", "", c.Value, `{"id":"AAAA","rawId":"AAAA","type":"public-key","response":{}}`, 401)
}

func TestPasskeyRegisterChallenge(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", second, 201)
	ceremony(t, h, "/auth/passkey/register/begin", "", "", "", 401)
	w := ceremony(t, h, "/auth/passkey/register/begin", "first", "", "", 200)
	var options struct {
		PublicKey struct {
			RP                     struct{ ID string }   `json:"rp"`
			User                   struct{ Name string } `json:"user"`
			AuthenticatorSelection struct {
				ResidentKey string `json:"residentKey"`
			} `json:"authenticatorSelection"`
		} `json:"publicKey"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &options); err != nil || options.PublicKey.RP.ID != "rerun.test" ||
		options.PublicKey.User.Name != "first@example.test" || options.PublicKey.AuthenticatorSelection.ResidentKey != "required" {
		t.Fatalf("%s %v", w.Body.String(), err)
	}
	mine := challengeCookie(t, w).Value
	login := testSigner.Seal("passkey-login", []byte(`{"challenge":"x"}`), time.Now().Add(time.Minute))
	path := "/auth/passkey/register/finish?name=Laptop"
	ceremony(t, h, path, "", mine, "{}", 401)
	for _, bad := range []string{"", login} {
		ceremony(t, h, path, "first", bad, "{}", 400)
	}
	// Another user's ceremony is refused.
	ceremony(t, h, path, "second", mine, "{}", 400)
	for _, name := range []string{"", strings.Repeat("a", 65)} {
		ceremony(t, h, "/auth/passkey/register/finish?name="+name, "first", mine, "{}", 400)
	}
	ceremony(t, h, path, "first", mine, `{"id":"AAAA","rawId":"AAAA","type":"public-key","response":{}}`, 400)
}

func TestListAndDeletePasskeys(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", second, 201)
	store := a.users.(*memUsers)
	now := time.Now().UTC().Truncate(time.Millisecond)
	for _, p := range []ch.Passkey{
		{UserID: "first", CredentialID: "one", Credential: "{}", Name: "Laptop", CreatedAt: now, UpdatedAt: now},
		{UserID: "second", CredentialID: "two", Credential: "{}", Name: "Phone", CreatedAt: now, UpdatedAt: now},
	} {
		store.PutPasskey(t.Context(), p)
	}
	var list []map[string]any
	if err := json.Unmarshal(call(t, h, "GET", "/api/me/passkeys", "first", "", 200).Body.Bytes(), &list); err != nil ||
		len(list) != 1 || list[0]["id"] != "one" || list[0]["name"] != "Laptop" || len(list[0]) != 3 {
		t.Fatalf("%v %v", list, err)
	}
	if _, err := time.Parse(time.RFC3339, list[0]["created_at"].(string)); err != nil {
		t.Fatal(err)
	}
	call(t, h, "DELETE", "/api/me/passkeys/two", "first", "", 404)
	call(t, h, "DELETE", "/api/me/passkeys/one", "first", "", 204)
	call(t, h, "DELETE", "/api/me/passkeys/one", "first", "", 404)
	if got := call(t, h, "GET", "/api/me/passkeys", "first", "", 200).Body.String(); strings.TrimSpace(got) != "[]" {
		t.Fatal(got)
	}
	call(t, h, "DELETE", "/api/admins/second", "first", "", 204)
	if keys, _ := store.Passkeys(t.Context(), "second"); len(keys) != 0 {
		t.Fatalf("removed user kept passkeys %+v", keys)
	}
}
