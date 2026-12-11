package api

import (
	"context"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
	"webrerun/internal/httpx"
)

func (a *API) secure() bool { return strings.HasPrefix(a.opt.Origin, "https://") }

func (a *API) startSession(w http.ResponseWriter, u ch.User) {
	now := time.Now()
	expires := now.Add(auth.SessionLifetime)
	auth.SetSession(w, a.opt.Signer.Encode(auth.Session{UserID: u.ID, Epoch: u.SessionEpoch, IssuedAt: now, Expires: expires}), expires, a.secure())
}

// signedIn returns the caller from a valid wr_session cookie. A cookie for a
// removed user or from before the user's last epoch raise is rejected.
func (a *API) signedIn(r *http.Request) (member, error) {
	cookie, err := r.Cookie(auth.CookieName)
	if err != nil {
		return member{}, errUnauthorized
	}
	session, err := a.opt.Signer.Decode(cookie.Value, time.Now())
	if err != nil {
		return member{}, errUnauthorized
	}
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		return member{}, err
	}
	u, ok := findUser(users, session.UserID)
	if !ok || u.SessionEpoch != session.Epoch {
		return member{}, errUnauthorized
	}
	m := toMember(u)
	if m.Access, err = a.access(u); err != nil {
		return member{}, err
	}
	return m, nil
}

func (a *API) withSession(next http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		m, err := a.signedIn(r)
		if err != nil {
			reply(w, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, m)))
	}
}

var (
	errWrongLogin = fault{401, "wrong email or password"}
	errTooMany    = fault{429, "too many attempts, try again later"}
	dummyHash     = sync.OnceValue(func() string { h, _ := auth.HashPassword("not a real password"); return h })
	signInWindow  = 15 * time.Minute
)

type attempt struct {
	limiter *auth.Limiter
	key     string
}

// take reserves one sign-in attempt on every limiter, or none.
func take(attempts ...attempt) bool {
	now := time.Now()
	for i, at := range attempts {
		if !at.limiter.Take(at.key, now) {
			refund(attempts[:i]...)
			return false
		}
	}
	return true
}

func refund(attempts ...attempt) {
	for _, at := range attempts {
		at.limiter.Refund(at.key)
	}
}

func (a *API) ipAttempt(r *http.Request) attempt {
	return attempt{a.ipLimiter, "ip:" + limitAddress(httpx.ClientIP(r, a.opt.TrustProxy))}
}

// limitAddress groups IPv6 clients by /64: one host usually holds a whole /64,
// so counting single addresses would give it endless fresh attempts.
func limitAddress(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil || addr.Is4() {
		return ip
	}
	prefix, _ := addr.Prefix(64)
	return prefix.String()
}

func (a *API) login(w http.ResponseWriter, r *http.Request) {
	var in credentials
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	email, _ := auth.NormalizeEmail(in.Email)
	if email == "" {
		email = strings.ToLower(strings.TrimSpace(in.Email))
	}
	// Failures count per (address, email), so nobody can lock a user out from
	// another address, and per address with a higher limit to slow spraying.
	ip := a.ipAttempt(r)
	pair := attempt{a.limiter, "ipemail:" + strings.TrimPrefix(ip.key, "ip:") + "|" + email}
	account := attempt{a.emailLimiter, "email:" + email}
	if !take(ip, pair, account) {
		reply(w, errTooMany)
		return
	}
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		refund(ip, pair, account)
		reply(w, err)
		return
	}
	var found ch.User
	for _, u := range users {
		if u.Email == email {
			found = u
		}
	}
	hash := found.PasswordHash
	if found.ID == "" {
		hash = dummyHash() // same bcrypt cost whether or not the email exists
	}
	if !auth.CheckPassword(hash, in.Password) || found.ID == "" {
		reply(w, errWrongLogin)
		return
	}
	refund(ip, account)
	a.limiter.Reset(pair.key)
	a.startSession(w, found)
	m := toMember(found)
	if m.Access, err = a.access(found); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, m)
}

func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	auth.ClearSession(w, a.secure())
	w.WriteHeader(204)
}

func (a *API) logoutEverywhere(w http.ResponseWriter, r *http.Request) {
	_, err := a.changeUser(r.Context(), actor(r.Context()).ID, false, func(_ []ch.User, u *ch.User) error {
		u.SessionEpoch++
		return nil
	})
	if err != nil {
		reply(w, err)
		return
	}
	auth.ClearSession(w, a.secure())
	w.WriteHeader(204)
}

func (a *API) changePassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	id := actor(r.Context()).ID
	key := attempt{a.limiter, "user:" + id}
	if !take(key) {
		reply(w, errTooMany)
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		refund(key)
		reply(w, err)
		return
	}
	u, err := a.changeUser(r.Context(), id, false, func(_ []ch.User, u *ch.User) error {
		if !auth.CheckPassword(u.PasswordHash, in.Current) {
			return fault{401, "current password is wrong"}
		}
		u.PasswordHash = hash
		u.SessionEpoch++
		return nil
	})
	if err != nil {
		reply(w, err)
		return
	}
	a.limiter.Reset(key.key)
	a.startSession(w, u)
	w.WriteHeader(204)
}

func (a *API) meta(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, 200, map[string]any{"ingest_url": a.opt.IngestURL, "ui_origin": a.opt.Origin, "trust_proxy": a.opt.TrustProxy})
}

func notFound(w http.ResponseWriter, r *http.Request) { httpx.Error(w, 404, "not found") }
