package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

type retention interface {
	SetRetention(context.Context, int) error
}

type API struct {
	store     *kv.Store
	auth      *Kratos
	retention retention
	data      *Data
}

func New(store *kv.Store, auth *Kratos, retention retention, data *Data) *API {
	return &API{store: store, auth: auth, retention: retention, data: data}
}

type identityKey struct{}

func (a *API) Handler() http.Handler {
	protected := http.NewServeMux()
	protected.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, 200, r.Context().Value(identityKey{}))
	})
	protected.HandleFunc("GET /api/settings", func(w http.ResponseWriter, r *http.Request) { httpx.JSON(w, 200, a.store.Settings()) })
	protected.HandleFunc("PUT /api/settings", a.putSettings)
	protected.HandleFunc("GET /api/projects", func(w http.ResponseWriter, r *http.Request) { httpx.JSON(w, 200, a.store.Projects()) })
	protected.HandleFunc("POST /api/projects", a.putProject)
	protected.HandleFunc("PUT /api/projects/{id}", a.putProject)
	protected.HandleFunc("DELETE /api/projects/{id}", a.deleteProject)
	protected.HandleFunc("GET /api/admins", a.listAdmins)
	protected.HandleFunc("POST /api/admins", a.createAdmin)
	protected.HandleFunc("DELETE /api/admins/{id}", a.removeAdmin)
	if a.data != nil {
		a.data.routes(protected)
	}

	public := http.NewServeMux()
	public.HandleFunc("GET /api/setup", a.getSetup)
	public.HandleFunc("POST /api/setup", a.setup)
	public.Handle("/api/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(cookieName)
		if err != nil {
			reply(w, errUnauthorized)
			return
		}
		id, err := a.auth.Whoami(r.Context(), cookie.Value)
		if err != nil {
			reply(w, err)
			return
		}
		protected.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, id)))
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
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
	case errors.Is(err, errSecondFactor):
		httpx.JSON(w, 403, map[string]string{"error": errSecondFactor.Error(), "code": "aal2_required"})
	case errors.Is(err, errUnauthorized):
		httpx.Error(w, 401, errUnauthorized.Error())
	case errors.Is(err, errAuthService):
		httpx.Error(w, 502, errAuthService.Error())
	case errors.Is(err, kv.ErrNotFound):
		httpx.Error(w, 404, "not found")
	case errors.Is(err, errConflict):
		httpx.Error(w, 409, errConflict.Error())
	case errors.Is(err, errInvalidIdentity):
		httpx.Error(w, 400, errInvalidIdentity.Error())
	case errors.Is(err, kv.ErrBusy):
		httpx.Error(w, 409, kv.ErrBusy.Error())
	default:
		slog.Error("private API request failed", "error", err)
		httpx.Error(w, 500, "operation failed")
	}
}
