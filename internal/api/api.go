package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"

	"webrerun/internal/auth"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

type retention interface {
	SetRetention(context.Context, int) error
}

type API struct {
	store     *kv.Store
	users     Users
	retention retention
	data      *Data
	opt       Options
	limiter   *auth.Limiter // per address and email, and per user
	ipLimiter *auth.Limiter // per address, across emails
	// Per account, across addresses. The high cap is a deliberate trade: it
	// stops distributed guessing, while locking a real user out still takes an
	// attacker 100 tries an hour.
	emailLimiter *auth.Limiter
	cache        userCache
	newID        func(email string) string

	webauthn    *webauthn.WebAuthn
	webauthnErr error

	protected *http.ServeMux // the /api routes; MCP tools call them in-process
}

func New(store *kv.Store, users Users, retention retention, data *Data, opt Options) *API {
	a := &API{store: store, users: users, retention: retention, data: data, opt: opt,
		limiter: auth.NewLimiter(10, signInWindow), ipLimiter: auth.NewLimiter(50, signInWindow),
		emailLimiter: auth.NewLimiter(100, time.Hour), newID: func(string) string { return randomID() }}
	a.webauthn, a.webauthnErr = newWebAuthn(opt.Origin)
	return a
}

// Handler serves /api/* and /auth/*, and /mcp, /oauth/* and /.well-known/* for AI tools.
func (a *API) Handler() http.Handler {
	protected := http.NewServeMux()
	protected.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, 200, actor(r.Context()))
	})
	protected.HandleFunc("PUT /api/me/password", a.changePassword)
	protected.HandleFunc("GET /api/me/passkeys", a.listPasskeys)
	protected.HandleFunc("DELETE /api/me/passkeys/{id}", a.deletePasskey)
	protected.HandleFunc("GET /api/me/connections", a.listConnections)
	protected.HandleFunc("DELETE /api/me/connections/{id}", a.deleteConnection)
	protected.HandleFunc("GET /api/oauth/client", a.connectInfo)
	protected.HandleFunc("POST /api/oauth/approve", a.approve)
	protected.HandleFunc("GET /api/meta", a.meta)
	protected.HandleFunc("GET /api/settings", ownerOnly(func(w http.ResponseWriter, r *http.Request) { httpx.JSON(w, 200, a.store.Settings()) }))
	protected.HandleFunc("PUT /api/settings", ownerOnly(a.putSettings))
	protected.HandleFunc("GET /api/projects", a.listProjects)
	protected.HandleFunc("POST /api/projects", ownerOnly(a.putProject))
	protected.HandleFunc("PUT /api/projects/{id}", projectOnly("id", true, a.putProject))
	protected.HandleFunc("DELETE /api/projects/{id}", ownerOnly(a.deleteProject))
	protected.HandleFunc("GET /api/admins", ownerOnly(a.listAdmins))
	protected.HandleFunc("POST /api/admins", ownerOnly(a.createAdmin))
	protected.HandleFunc("PUT /api/admins/{id}", ownerOnly(a.updateMember))
	protected.HandleFunc("PUT /api/admins/{id}/password", ownerOnly(a.resetPassword))
	protected.HandleFunc("DELETE /api/admins/{id}", ownerOnly(a.removeAdmin))
	protected.HandleFunc("GET /api/saved-searches/{project}", projectOnly("project", false, a.savedSearches))
	protected.HandleFunc("POST /api/saved-searches/{project}", projectOnly("project", false, a.savedSearches))
	protected.HandleFunc("DELETE /api/saved-searches/{project}/{id}", projectOnly("project", false, a.savedSearches))
	if a.data != nil {
		a.data.routes(protected)
		protected.HandleFunc("GET /api/issues/{project}", projectOnly("project", false, a.listIssues))
		protected.HandleFunc("PUT /api/issues/{project}/{id}", projectOnly("project", true, a.setIssueStatus))
	}
	protected.HandleFunc("/api/", notFound)
	a.protected = protected
	machine := withCORS(a.machineRoutes())

	public := http.NewServeMux()
	public.HandleFunc("GET /auth/setup", a.getSetup)
	public.HandleFunc("POST /auth/setup", a.setup)
	public.HandleFunc("POST /auth/login", a.login)
	public.HandleFunc("POST /auth/logout", a.logout)
	public.Handle("POST /auth/logout-everywhere", a.withSession(http.HandlerFunc(a.logoutEverywhere)))
	public.HandleFunc("POST /auth/passkey/login/begin", a.passkeyLoginBegin)
	public.HandleFunc("POST /auth/passkey/login/finish", a.passkeyLoginFinish)
	public.Handle("POST /auth/passkey/register/begin", a.withSession(http.HandlerFunc(a.passkeyRegisterBegin)))
	public.Handle("POST /auth/passkey/register/finish", a.withSession(http.HandlerFunc(a.passkeyRegisterFinish)))
	public.HandleFunc("/auth/", notFound)
	public.Handle("/api/", a.withSession(protected))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if isMachinePath(r.URL.Path) {
			machine.ServeHTTP(w, r)
			return
		}
		if !auth.SameOrigin(r, a.opt.Origin) {
			httpx.Error(w, 403, "cross-origin request rejected")
			return
		}
		public.ServeHTTP(w, r)
	})
}

type fault struct {
	status  int
	message string
}

func (f fault) Error() string { return f.message }

func reply(w http.ResponseWriter, err error) {
	var f fault
	switch {
	case errors.As(err, &f):
		httpx.Error(w, f.status, f.message)
	case errors.Is(err, errUnauthorized):
		httpx.Error(w, 401, errUnauthorized.Error())
	case errors.Is(err, kv.ErrNotFound):
		httpx.Error(w, 404, "not found")
	case errors.Is(err, errConflict):
		httpx.Error(w, 409, errConflict.Error())
	case errors.Is(err, kv.ErrBusy):
		httpx.Error(w, 409, kv.ErrBusy.Error())
	default:
		slog.Error("private API request failed", "error", err)
		httpx.Error(w, 500, "operation failed")
	}
}
