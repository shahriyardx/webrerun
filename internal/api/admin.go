package api

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"regexp"
	"strings"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

type Data struct{}

func (*Data) routes(*http.ServeMux) {}

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func readCredentials(w http.ResponseWriter, r *http.Request) (credentials, error) {
	var in credentials
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		return in, fault{400, err.Error()}
	}
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	address, err := mail.ParseAddress(in.Email)
	if err != nil || address.Address != in.Email || len(in.Email) > 254 {
		return in, fault{400, "enter a valid email address"}
	}
	if len(in.Password) < 8 || len(in.Password) > 1024 {
		return in, fault{400, "password must be 8 to 1024 bytes"}
	}
	return in, nil
}

func (a *API) getSetup(w http.ResponseWriter, r *http.Request) {
	ids, err := a.auth.identities(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, map[string]bool{"needed": len(ids) == 0})
}

func (a *API) setup(w http.ResponseWriter, r *http.Request) {
	in, err := readCredentials(w, r)
	if err != nil {
		reply(w, err)
		return
	}
	var result Identity
	err = a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		ids, err := a.auth.identities(ctx)
		if err != nil {
			return err
		}
		if len(ids) != 0 {
			return fault{409, "setup is already complete"}
		}
		done, err := a.store.HasOnce(ctx, "setup")
		if err != nil {
			return err
		}
		if done {
			return fault{409, "setup is already complete"}
		}
		result, err = a.auth.create(ctx, in.Email, in.Password)
		if err != nil {
			return err
		}
		_, err = a.store.Once(ctx, "setup")
		return err
	})
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 201, result)
}

func (a *API) listAdmins(w http.ResponseWriter, r *http.Request) {
	ids, err := a.auth.identities(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, ids)
}

func (a *API) createAdmin(w http.ResponseWriter, r *http.Request) {
	in, err := readCredentials(w, r)
	if err != nil {
		reply(w, err)
		return
	}
	var result Identity
	err = a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		var err error
		result, err = a.auth.create(ctx, in.Email, in.Password)
		return err
	})
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 201, result)
}

var identityID = regexp.MustCompile("^[A-Za-z0-9_-]{1,64}$")

func (a *API) removeAdmin(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !identityID.MatchString(id) {
		reply(w, kv.ErrNotFound)
		return
	}
	err := a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		ids, err := a.auth.identities(ctx)
		if err != nil {
			return err
		}
		for _, admin := range ids {
			if admin.ID != id {
				continue
			}
			if len(ids) == 1 {
				return fault{409, "the last administrator cannot be removed"}
			}
			return a.auth.remove(ctx, id)
		}
		return kv.ErrNotFound
	})
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}

func (a *API) putSettings(w http.ResponseWriter, r *http.Request) {
	var next kv.Settings
	if err := httpx.ReadJSON(w, r, &next); err != nil {
		httpx.Error(w, 400, err.Error())
		return
	}
	if err := next.Validate(); err != nil {
		httpx.Error(w, 400, err.Error())
		return
	}
	err := a.store.WithLease(r.Context(), "settings", func(ctx context.Context) error {
		old, err := a.store.ReadSettings(ctx)
		if err != nil {
			return err
		}
		if a.retention != nil && next.RetentionDays != old.RetentionDays {
			if err := a.retention.SetRetention(ctx, next.RetentionDays); err != nil {
				return errors.Join(err, a.retention.SetRetention(ctx, old.RetentionDays))
			}
			if err := a.store.PutSettings(ctx, next); err != nil {
				return errors.Join(err, a.retention.SetRetention(ctx, old.RetentionDays))
			}
			return nil
		}
		return a.store.PutSettings(ctx, next)
	})
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, next)
}

func (a *API) putProject(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p := kv.Project{ID: id, MaskInputs: true, SampleRate: 100}
	if id != "" {
		existing, ok := a.store.Project(id)
		if !ok {
			reply(w, kv.ErrNotFound)
			return
		}
		p = existing
	}
	var in struct {
		Name          *string   `json:"name"`
		Origins       *[]string `json:"origins"`
		SampleRate    *float64  `json:"sample_rate"`
		MaskInputs    *bool     `json:"mask_inputs"`
		NetworkBodies *bool     `json:"network_bodies"`
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		httpx.Error(w, 400, err.Error())
		return
	}
	if in.Name != nil {
		p.Name = *in.Name
	}
	if in.Origins != nil {
		p.Origins = *in.Origins
	}
	if in.SampleRate != nil {
		p.SampleRate = *in.SampleRate
	}
	if in.MaskInputs != nil {
		p.MaskInputs = *in.MaskInputs
	}
	if in.NetworkBodies != nil {
		p.NetworkBodies = *in.NetworkBodies
	}
	if err := p.Validate(); err != nil {
		httpx.Error(w, 400, err.Error())
		return
	}
	p, err := a.store.PutProject(r.Context(), p)
	if err != nil {
		reply(w, err)
		return
	}
	status := 200
	if id == "" {
		status = 201
	}
	httpx.JSON(w, status, p)
}

func (a *API) deleteProject(w http.ResponseWriter, r *http.Request) {
	if err := a.store.DeleteProject(r.Context(), r.PathValue("id")); err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}
