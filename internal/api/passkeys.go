package api

import (
	"context"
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
	options, session, err := a.webauthn.BeginDiscoverableLogin(
		// A passkey replaces the password, so it must prove the user (PIN or biometric), not just a touch.
		webauthn.WithUserVerification(protocol.VerificationRequired))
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
	ip := a.ipAttempt(r)
	if !take(ip) {
		reply(w, errTooMany)
		return
	}
	// Read users and passkeys fresh, not from the cache, so a removal that
	// just happened is honored.
	users, err := a.users.Users(r.Context())
	if err != nil {
		refund(ip)
		reply(w, err)
		return
	}
	found, credential, err := a.webauthn.FinishPasskeyLogin(func(_, userHandle []byte) (webauthn.User, error) {
		u, ok := findUser(users, string(userHandle))
		if !ok {
			return nil, kv.ErrNotFound
		}
		p, _, err := a.passkeyUser(r, u)
		return p, err
	}, session, r)
	if err != nil {
		reply(w, errPasskey)
		return
	}
	u := found.(passkeyUser).user
	// Save the sign count and flags the authenticator reported. Under the lease,
	// re-read the user and passkey: if either was removed during the ceremony,
	// refuse the sign-in rather than write the row back to life.
	id := base64.RawURLEncoding.EncodeToString(credential.ID)
	data, err := json.Marshal(credential)
	if err != nil {
		reply(w, err)
		return
	}
	err = a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		users, err := a.users.Users(ctx)
		if err != nil {
			return err
		}
		if current, ok := findUser(users, u.ID); !ok || current.SessionEpoch != u.SessionEpoch {
			return errPasskey
		}
		rows, err := a.users.Passkeys(ctx, u.ID)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if row.CredentialID == id {
				row.Credential, row.UpdatedAt = string(data), later(row.UpdatedAt)
				return a.users.PutPasskey(ctx, row)
			}
		}
		return errPasskey
	})
	if err != nil {
		reply(w, err)
		return
	}
	refund(ip)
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

var errStaleSession = fault{401, "sign in again to add a passkey"}

// recentSignIn limits adding a passkey to a session that signed in within the
// last 10 minutes, so a stolen or long-lived cookie cannot plant a passkey.
func (a *API) recentSignIn(r *http.Request) error {
	c, err := r.Cookie(auth.CookieName)
	if err != nil {
		return errUnauthorized
	}
	s, err := a.opt.Signer.Decode(c.Value, time.Now())
	if err != nil {
		return errUnauthorized
	}
	if time.Since(s.IssuedAt) > recentSignInWindow {
		return errStaleSession
	}
	return nil
}

const recentSignInWindow = 10 * time.Minute

func (a *API) passkeyRegisterBegin(w http.ResponseWriter, r *http.Request) {
	if a.webauthnErr != nil {
		reply(w, a.webauthnErr)
		return
	}
	if err := a.recentSignIn(r); err != nil {
		reply(w, err)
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
		webauthn.WithAuthenticatorSelection(protocol.AuthenticatorSelection{UserVerification: protocol.VerificationRequired}),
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
	if err := a.recentSignIn(r); err != nil {
		reply(w, err)
		return
	}
	u, err := a.currentUser(r)
	if err != nil {
		reply(w, err)
		return
	}
	// Check the name first, so a typo does not use up the ceremony.
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" || utf8.RuneCountInString(name) > 64 {
		reply(w, fault{400, "passkey name must be 1 to 64 characters"})
		return
	}
	session, ok := a.takeChallenge(w, r, "passkey-register:"+u.ID)
	rejected := fault{400, errPasskey.message}
	if !ok || a.webauthnErr != nil {
		reply(w, rejected)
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
	// Save under the lease that owner resets and removals take, and only if the
	// account was not reset or removed while the ceremony ran.
	err = a.writeUsers(r.Context(), func(ctx context.Context, users []ch.User) error {
		if fresh, ok := findUser(users, u.ID); !ok || fresh.SessionEpoch != u.SessionEpoch {
			return errUnauthorized
		}
		return a.users.PutPasskey(ctx, row)
	})
	if err != nil {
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
	// The same lease as the sign-count update in passkeyLoginFinish, so a sign-in
	// that is finishing cannot write the removed passkey back.
	err := a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		rows, err := a.users.Passkeys(ctx, actor(ctx).ID)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if row.CredentialID == r.PathValue("id") {
				row.Deleted, row.UpdatedAt = true, later(row.UpdatedAt)
				return a.users.PutPasskey(ctx, row)
			}
		}
		return kv.ErrNotFound
	})
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}
