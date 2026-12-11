package api

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
	"github.com/go-webauthn/webauthn/webauthn"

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
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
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
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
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

// softKey is a software authenticator holding one discoverable P-256 credential.
type softKey struct {
	id   []byte
	user string
	key  *ecdsa.PrivateKey
}

func newSoftKey(t *testing.T, store *memUsers, user string) softKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	point, _ := key.PublicKey.Bytes() // 0x04 || X || Y
	cose, err := webauthncbor.Marshal(webauthncose.EC2PublicKeyData{
		PublicKeyData: webauthncose.PublicKeyData{KeyType: int64(webauthncose.EllipticKey), Algorithm: int64(webauthncose.AlgES256)},
		Curve:         int64(webauthncose.P256), XCoord: point[1:33], YCoord: point[33:],
	})
	if err != nil {
		t.Fatal(err)
	}
	k := softKey{id: []byte("credential-" + user), user: user, key: key}
	data, _ := json.Marshal(webauthn.Credential{ID: k.id, PublicKey: cose, AttestationType: "none"})
	now := time.Now().UTC().Truncate(time.Millisecond)
	store.PutPasskey(t.Context(), ch.Passkey{UserID: user, CredentialID: base64.RawURLEncoding.EncodeToString(k.id),
		Credential: string(data), Name: "Soft key", CreatedAt: now, UpdatedAt: now})
	return k
}

// assert signs the login challenge the way a browser authenticator would.
func (k softKey) assert(t *testing.T, challenge string, counter uint32) string {
	t.Helper()
	return k.assertFlags(t, challenge, counter, 0x05) // user present and verified
}

// assertFlags signs with the given authenticator data flags.
func (k softKey) assertFlags(t *testing.T, challenge string, counter uint32, flags byte) string {
	t.Helper()
	b64 := base64.RawURLEncoding.EncodeToString
	client, _ := json.Marshal(map[string]string{"type": "webauthn.get", "challenge": challenge, "origin": testOrigin})
	rp := sha256.Sum256([]byte("rerun.test"))
	authData := append(rp[:], flags)
	authData = binary.BigEndian.AppendUint32(authData, counter)
	clientHash := sha256.Sum256(client)
	digest := sha256.Sum256(append(slices.Clone(authData), clientHash[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, k.key, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"response": map[string]string{"clientDataJSON": b64(client), "authenticatorData": b64(authData), "signature": b64(sig), "userHandle": b64([]byte(k.user))}})
	return string(body)
}

func beginPasskeyLogin(t *testing.T, h http.Handler) (challenge, cookie string) {
	t.Helper()
	w := ceremony(t, h, "/auth/passkey/login/begin", "", "", "", 200)
	var options struct {
		PublicKey struct{ Challenge string } `json:"publicKey"`
	}
	json.Unmarshal(w.Body.Bytes(), &options)
	return options.PublicKey.Challenge, challengeCookie(t, w).Value
}

func TestPasskeyLogin(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	store := a.users.(*memUsers)
	k := newSoftKey(t, store, "first")
	challenge, cookie := beginPasskeyLogin(t, h)
	w := ceremony(t, h, "/auth/passkey/login/finish", "", cookie, k.assert(t, challenge, 7), 200)
	if !strings.Contains(w.Body.String(), `"email":"first@example.test"`) {
		t.Fatal(w.Body.String())
	}
	send(t, h, "GET", "/api/me", sessionCookie(t, w), "", 200)
	keys, _ := store.Passkeys(t.Context(), "first")
	var saved webauthn.Credential
	if json.Unmarshal([]byte(keys[0].Credential), &saved); saved.Authenticator.SignCount != 7 {
		t.Fatalf("sign count not saved: %+v", saved.Authenticator)
	}
	// The same challenge cannot be used twice: the cookie was cleared.
	ceremony(t, h, "/auth/passkey/login/finish", "", "", k.assert(t, challenge, 8), 401)
}

func TestRemovedPasskeyCannotSignIn(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
	store := a.users.(*memUsers)
	k := newSoftKey(t, store, "first")
	challenge, cookie := beginPasskeyLogin(t, h)
	// Warm the user cache, then remove the passkey between begin and finish.
	call(t, h, "GET", "/api/me", "first", "", 200)
	call(t, h, "DELETE", "/api/me/passkeys/"+base64.RawURLEncoding.EncodeToString(k.id), "first", "", 204)
	ceremony(t, h, "/auth/passkey/login/finish", "", cookie, k.assert(t, challenge, 1), 401)
	if keys, _ := store.Passkeys(t.Context(), "first"); len(keys) != 0 {
		t.Fatalf("removed passkey came back: %+v", keys)
	}

	// A removed user cannot sign in with their passkey either.
	other := newSoftKey(t, store, "second")
	challenge, cookie = beginPasskeyLogin(t, h)
	call(t, h, "GET", "/api/me", "second", "", 200)
	call(t, h, "DELETE", "/api/admins/second", "first", "", 204)
	ceremony(t, h, "/auth/passkey/login/finish", "", cookie, other.assert(t, challenge, 1), 401)
}

func TestAddingPasskeyNeedsRecentSignIn(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	old := testSigner.Encode(auth.Session{UserID: "first", IssuedAt: time.Now().Add(-11 * time.Minute), Expires: time.Now().Add(time.Hour)})
	send(t, h, "GET", "/api/me", old, "", 200)
	for _, path := range []string{"/auth/passkey/register/begin", "/auth/passkey/register/finish?name=Laptop"} {
		w := send(t, h, "POST", path, old, "{}", 401)
		if !strings.Contains(w.Body.String(), "sign in again to add a passkey") {
			t.Fatal(w.Body.String())
		}
	}
	fresh := sessionCookie(t, call(t, h, "POST", "/auth/login", "", first, 200))
	send(t, h, "POST", "/auth/passkey/register/begin", fresh, "", 200)
}

func TestOwnerResetRemovesPasskeys(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h := a.Handler()
	call(t, h, "POST", "/auth/setup", "", first, 201)
	call(t, h, "POST", "/api/admins", "first", secondOwner, 201)
	store := a.users.(*memUsers)
	newSoftKey(t, store, "second")
	call(t, h, "PUT", "/api/admins/second/password", "first", `{"password":"new-password-9"}`, 204)
	if keys, _ := store.Passkeys(t.Context(), "second"); len(keys) != 0 {
		t.Fatalf("passkeys survived the reset: %+v", keys)
	}
}

func TestPasskeysRequireUserVerification(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h, store := a.Handler(), a.users.(*memUsers)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	w := ceremony(t, h, "/auth/passkey/login/begin", "", "", "", 200)
	if !strings.Contains(w.Body.String(), `"userVerification":"required"`) {
		t.Fatalf("login options do not require user verification: %s", w.Body.String())
	}
	w = ceremony(t, h, "/auth/passkey/register/begin", "first", "", "", 200)
	if !strings.Contains(w.Body.String(), `"userVerification":"required"`) {
		t.Fatalf("register options do not require user verification: %s", w.Body.String())
	}
	key := newSoftKey(t, store, "first")
	challenge, cookie := beginPasskeyLogin(t, h)
	// A touch without a PIN or biometric (user present, not verified) is refused.
	ceremony(t, h, "/auth/passkey/login/finish", "", cookie, key.assertFlags(t, challenge, 1, 0x01), 401)
}

func TestBadPasskeyNameKeepsTheCeremony(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	mine := challengeCookie(t, ceremony(t, h, "/auth/passkey/register/begin", "first", "", "", 200)).Value
	w := ceremony(t, h, "/auth/passkey/register/finish?name=", "first", mine, "{}", 400)
	for _, c := range w.Result().Cookies() {
		if c.Name == "wr_webauthn" {
			t.Fatalf("a bad name cleared the ceremony cookie: %+v", c)
		}
	}
}

// register builds a "none" attestation for the registration challenge, the way
// a browser authenticator would.
func (k softKey) register(t *testing.T, challenge string) string {
	t.Helper()
	b64 := base64.RawURLEncoding.EncodeToString
	client, _ := json.Marshal(map[string]string{"type": "webauthn.create", "challenge": challenge, "origin": testOrigin})
	point, _ := k.key.PublicKey.Bytes()
	cose, err := webauthncbor.Marshal(webauthncose.EC2PublicKeyData{
		PublicKeyData: webauthncose.PublicKeyData{KeyType: int64(webauthncose.EllipticKey), Algorithm: int64(webauthncose.AlgES256)},
		Curve:         int64(webauthncose.P256), XCoord: point[1:33], YCoord: point[33:],
	})
	if err != nil {
		t.Fatal(err)
	}
	rp := sha256.Sum256([]byte("rerun.test"))
	authData := append(rp[:], 0x45)                       // user present, verified, attested credential data
	authData = binary.BigEndian.AppendUint32(authData, 0) // sign count
	authData = append(authData, make([]byte, 16)...)      // AAGUID
	authData = binary.BigEndian.AppendUint16(authData, uint16(len(k.id)))
	authData = append(append(authData, k.id...), cose...)
	attestation, err := webauthncbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": authData})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"response": map[string]string{"clientDataJSON": b64(client), "attestationObject": b64(attestation)}})
	return string(body)
}

func TestPasskeyRegistration(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h, store := a.Handler(), a.users.(*memUsers)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	k := softKey{id: []byte("new-key"), user: "first", key: key}
	w := ceremony(t, h, "/auth/passkey/register/begin", "first", "", "", 200)
	var options struct {
		PublicKey struct{ Challenge string } `json:"publicKey"`
	}
	json.Unmarshal(w.Body.Bytes(), &options)
	ceremony(t, h, "/auth/passkey/register/finish?name=Laptop", "first", challengeCookie(t, w).Value, k.register(t, options.PublicKey.Challenge), 201)
	if keys, _ := store.Passkeys(t.Context(), "first"); len(keys) != 1 || keys[0].Name != "Laptop" {
		t.Fatalf("passkey not saved: %+v", keys)
	}
}

func TestPasskeyRegistrationLosesToReset(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	h, store := a.Handler(), a.users.(*memUsers)
	call(t, h, "POST", "/auth/setup", "", first, 201)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	k := softKey{id: []byte("late-key"), user: "first", key: key}
	w := ceremony(t, h, "/auth/passkey/register/begin", "first", "", "", 200)
	var options struct {
		PublicKey struct{ Challenge string } `json:"publicKey"`
	}
	json.Unmarshal(w.Body.Bytes(), &options)
	// The account is reset (sign-out counter raised) after the session check but
	// before the passkey is saved, as an owner reset racing the ceremony would.
	store.onPasskeys = func() {
		store.onPasskeys = nil
		store.mu.Lock()
		u := store.users["first"]
		u.SessionEpoch++
		u.UpdatedAt = u.UpdatedAt.Add(time.Millisecond)
		store.users["first"] = u
		store.mu.Unlock()
	}
	ceremony(t, h, "/auth/passkey/register/finish?name=Late", "first", challengeCookie(t, w).Value, k.register(t, options.PublicKey.Challenge), 401)
	if keys, _ := store.Passkeys(t.Context(), "first"); len(keys) != 0 {
		t.Fatalf("a passkey was added after the reset: %+v", keys)
	}
}
