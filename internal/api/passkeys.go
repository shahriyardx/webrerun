package api

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

const ceremonyLifetime = 5 * time.Minute

var errPasskey = fault{401, "passkey not accepted"}

func newWebAuthn(origin string) (*webauthn.WebAuthn, error) {
	u, err := url.Parse(origin)
	if err != nil {
		return nil, err
	}
	return webauthn.New(&webauthn.Config{RPID: u.Hostname(), RPDisplayName: "WebRerun", RPOrigins: []string{origin}})
}

// passkeyUser adapts a user and their stored credentials to go-webauthn.
type passkeyUser struct {
	user  ch.User
	creds []webauthn.Credential
}

func (p passkeyUser) WebAuthnID() []byte                         { return []byte(p.user.ID) }
func (p passkeyUser) WebAuthnName() string                       { return p.user.Email }
func (p passkeyUser) WebAuthnDisplayName() string                { return p.user.Email }
func (p passkeyUser) WebAuthnCredentials() []webauthn.Credential { return p.creds }

func (a *API) passkeyUser(r *http.Request, u ch.User) (passkeyUser, []ch.Passkey, error) {
	rows, err := a.users.Passkeys(r.Context(), u.ID)
	if err != nil {
		return passkeyUser{}, nil, err
	}
	p := passkeyUser{user: u}
	for _, row := range rows {
		var c webauthn.Credential
		if err := json.Unmarshal([]byte(row.Credential), &c); err == nil {
			p.creds = append(p.creds, c)
		}
	}
	return p, rows, nil
}

func (a *API) setChallenge(w http.ResponseWriter, purpose string, session *webauthn.SessionData) {
	data, _ := json.Marshal(session)
	http.SetCookie(w, &http.Cookie{Name: auth.ChallengeCookie, Value: a.opt.Signer.Seal(purpose, data, time.Now().Add(ceremonyLifetime)),
		Path: "/auth/passkey", MaxAge: int(ceremonyLifetime / time.Second), HttpOnly: true, Secure: a.secure(), SameSite: http.SameSiteStrictMode})
}

// takeChallenge reads and always clears the ceremony cookie. A cookie signed
// for another purpose (login vs. register, or another user) or older than five
// minutes is refused.
func (a *API) takeChallenge(w http.ResponseWriter, r *http.Request, purpose string) (webauthn.SessionData, bool) {
	http.SetCookie(w, &http.Cookie{Name: auth.ChallengeCookie, Path: "/auth/passkey", MaxAge: -1, HttpOnly: true, Secure: a.secure(), SameSite: http.SameSiteStrictMode})
	var session webauthn.SessionData
	c, err := r.Cookie(auth.ChallengeCookie)
	if err != nil {
		return session, false
	}
	data, err := a.opt.Signer.Open(purpose, c.Value, time.Now())
	if err != nil || json.Unmarshal(data, &session) != nil {
		return session, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	return session, true
}

func (a *API) passkeyLoginBegin(w http.ResponseWriter, r *http.Request) {
	if a.webauthnErr != nil {
		reply(w, a.webauthnErr)
		return
	}
	options, session, err := a.webauthn.BeginDiscoverableLogin()
	if err != nil {
		reply(w, err)
		return
	}
	a.setChallenge(w, "passkey-login", session)
	httpx.JSON(w, 200, options)
}

func (a *API) passkeyLoginFinish(w http.ResponseWriter, r *http.Request) {
	session, ok := a.takeChallenge(w, r, "passkey-login")
	if !ok || a.webauthnErr != nil {
		reply(w, errPasskey)
		return
	}
	ipKey := "ip:" + httpx.ClientIP(r, a.opt.TrustProxy)
	if !a.takeAttempts(ipKey) {
		reply(w, errTooMany)
		return
	}
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		a.limiter.Refund(ipKey)
		reply(w, err)
		return
	}
	var rows []ch.Passkey
	found, credential, err := a.webauthn.FinishPasskeyLogin(func(_, userHandle []byte) (webauthn.User, error) {
		u, ok := findUser(users, string(userHandle))
		if !ok {
			return nil, kv.ErrNotFound
		}
		p, stored, err := a.passkeyUser(r, u)
		rows = stored
		return p, err
	}, session, r)
	if err != nil {
		reply(w, errPasskey)
		return
	}
	a.limiter.Refund(ipKey)
	u := found.(passkeyUser).user
	// Keep the sign count and flags the authenticator just reported.
	id := base64.RawURLEncoding.EncodeToString(credential.ID)
	for _, row := range rows {
		if row.CredentialID == id {
			data, _ := json.Marshal(credential)
			row.Credential, row.UpdatedAt = string(data), later(row.UpdatedAt)
			if err := a.users.PutPasskey(r.Context(), row); err != nil {
				reply(w, err)
				return
			}
		}
	}
	m := toMember(u)
	if m.Access, err = a.access(u); err != nil {
		reply(w, err)
		return
	}
	a.startSession(w, u)
	httpx.JSON(w, 200, m)
}

func (a *API) currentUser(r *http.Request) (ch.User, error) {
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		return ch.User{}, err
	}
	u, ok := findUser(users, actor(r.Context()).ID)
	if !ok {
		return ch.User{}, errUnauthorized
	}
	return u, nil
}

func (a *API) passkeyRegisterBegin(w http.ResponseWriter, r *http.Request) {
	if a.webauthnErr != nil {
		reply(w, a.webauthnErr)
		return
	}
	u, err := a.currentUser(r)
	if err != nil {
		reply(w, err)
		return
	}
	p, _, err := a.passkeyUser(r, u)
	if err != nil {
		reply(w, err)
		return
	}
	options, session, err := a.webauthn.BeginRegistration(p,
		webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
		webauthn.WithExclusions(webauthn.Credentials(p.creds).CredentialDescriptors()))
	if err != nil {
		reply(w, err)
		return
	}
	a.setChallenge(w, "passkey-register:"+u.ID, session)
	httpx.JSON(w, 200, options)
}

type passkeyView struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}

func (a *API) passkeyRegisterFinish(w http.ResponseWriter, r *http.Request) {
	u, err := a.currentUser(r)
	if err != nil {
		reply(w, err)
		return
	}
	session, ok := a.takeChallenge(w, r, "passkey-register:"+u.ID)
	rejected := fault{400, errPasskey.message}
	if !ok || a.webauthnErr != nil {
		reply(w, rejected)
		return
	}
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" || utf8.RuneCountInString(name) > 64 {
		reply(w, fault{400, "passkey name must be 1 to 64 characters"})
		return
	}
	p, _, err := a.passkeyUser(r, u)
	if err != nil {
		reply(w, err)
		return
	}
	credential, err := a.webauthn.FinishRegistration(p, session, r)
	if err != nil {
		reply(w, rejected)
		return
	}
	data, err := json.Marshal(credential)
	if err != nil {
		reply(w, err)
		return
	}
	now := later(time.Time{})
	row := ch.Passkey{UserID: u.ID, CredentialID: base64.RawURLEncoding.EncodeToString(credential.ID), Credential: string(data),
		Name: name, CreatedAt: now, UpdatedAt: now}
	if err := a.users.PutPasskey(r.Context(), row); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 201, passkeyView{row.CredentialID, row.Name, row.CreatedAt})
}

func (a *API) listPasskeys(w http.ResponseWriter, r *http.Request) {
	rows, err := a.users.Passkeys(r.Context(), actor(r.Context()).ID)
	if err != nil {
		reply(w, err)
		return
	}
	out := make([]passkeyView, 0, len(rows))
	for _, row := range rows {
		out = append(out, passkeyView{row.CredentialID, row.Name, row.CreatedAt})
	}
	httpx.JSON(w, 200, out)
}

func (a *API) deletePasskey(w http.ResponseWriter, r *http.Request) {
	rows, err := a.users.Passkeys(r.Context(), actor(r.Context()).ID)
	if err != nil {
		reply(w, err)
		return
	}
	for _, row := range rows {
		if row.CredentialID == r.PathValue("id") {
			row.Deleted, row.UpdatedAt = true, later(row.UpdatedAt)
			if err := a.users.PutPasskey(r.Context(), row); err != nil {
				reply(w, err)
				return
			}
			w.WriteHeader(204)
			return
		}
	}
	reply(w, kv.ErrNotFound)
}
