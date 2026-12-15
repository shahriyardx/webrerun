package api

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"regexp"
	"time"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func readCredentials(w http.ResponseWriter, r *http.Request) (credentials, error) {
	var in credentials
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		return in, fault{400, err.Error()}
	}
	return validateCredentials(in)
}

func validateCredentials(in credentials) (credentials, error) {
	email, err := auth.NormalizeEmail(in.Email)
	if err != nil {
		return in, fault{400, err.Error()}
	}
	in.Email = email
	if len(in.Password) < 8 || len(in.Password) > 72 {
		return in, fault{400, auth.ErrPassword.Error()}
	}
	return in, nil
}

func hashPassword(p string) (string, error) {
	hash, err := auth.HashPassword(p)
	if errors.Is(err, auth.ErrPassword) {
		return "", fault{400, err.Error()}
	}
	return hash, err
}

func (a *API) newUser(email, hash string, access kv.Access) ch.User {
	now := later(time.Time{})
	return ch.User{ID: a.newID(email), Email: email, PasswordHash: hash, Role: string(access.Role),
		ProjectIDs: access.ProjectIDs, CreatedAt: now, UpdatedAt: now}
}

// setupDone is the one-time flag set by the first setup. It keeps setup closed
// even if the users table is later lost; `webrerun reset-password` recovers.
const setupDone = "setup-users"

// setupDoneV2 is the flag v0.2.0 set when its owner was created. An upgraded
// install has no users in ClickHouse yet, but it is not new: web setup stays
// closed so the first visitor cannot claim it, and the owner is created with
// `webrerun reset-password <email>`.
const setupDoneV2 = "setup"

// setupNeeded is true only when no user exists and setup never ran.
func (a *API) setupNeeded(ctx context.Context, users []ch.User) (bool, error) {
	if len(users) != 0 {
		return false, nil
	}
	for _, flag := range []string{setupDone, setupDoneV2} {
		done, err := a.store.HasOnce(ctx, flag)
		if err != nil || done {
			return false, err
		}
	}
	return true, nil
}

func (a *API) getSetup(w http.ResponseWriter, r *http.Request) {
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	needed, err := a.setupNeeded(r.Context(), users)
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, map[string]bool{"needed": needed})
}

var errSetupDone = fault{409, "setup is already complete"}

func (a *API) setup(w http.ResponseWriter, r *http.Request) {
	in, err := readCredentials(w, r)
	if err != nil {
		reply(w, err)
		return
	}
	// Refuse cheaply before hashing; the lease below makes the real decision.
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	if needed, err := a.setupNeeded(r.Context(), users); err != nil || !needed {
		reply(w, cmp.Or(err, error(errSetupDone)))
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		reply(w, err)
		return
	}
	owner := a.newUser(in.Email, hash, ownerAccess())
	err = a.writeUsers(r.Context(), func(ctx context.Context, users []ch.User) error {
		if needed, err := a.setupNeeded(ctx, users); err != nil || !needed {
			return cmp.Or(err, error(errSetupDone))
		}
		if err := a.users.PutUser(ctx, owner); err != nil {
			return err
		}
		_, err := a.store.Once(ctx, setupDone)
		return err
	})
	if err != nil {
		reply(w, err)
		return
	}
	a.startSession(w, owner)
	httpx.JSON(w, 201, toMember(owner))
}

func (a *API) listAdmins(w http.ResponseWriter, r *http.Request) {
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	result := make([]member, 0, len(users))
	for _, u := range users {
		result = append(result, toMember(u))
	}
	httpx.JSON(w, 200, result)
}

func (a *API) createAdmin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		credentials
		kv.Access
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	creds, err := validateCredentials(in.credentials)
	if err != nil {
		reply(w, err)
		return
	}
	access, err := a.validateAccess(in.Access)
	if err != nil {
		reply(w, err)
		return
	}
	hash, err := hashPassword(creds.Password)
	if err != nil {
		reply(w, err)
		return
	}
	u := a.newUser(creds.Email, hash, access)
	err = a.ownerWrite(r.Context(), func(ctx context.Context, users []ch.User) error {
		for _, other := range users {
			if other.Email == u.Email || other.ID == u.ID {
				return errConflict
			}
		}
		return a.users.PutUser(ctx, u)
	})
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 201, toMember(u))
}

var identityID = regexp.MustCompile("^[A-Za-z0-9_-]{1,64}$")

// changeUser applies change to one user's current row and writes it back.
func (a *API) changeUser(ctx context.Context, id string, owner bool, change func([]ch.User, *ch.User) error) (ch.User, error) {
	if !identityID.MatchString(id) {
		return ch.User{}, kv.ErrNotFound
	}
	var result ch.User
	write := a.writeUsers
	if owner {
		write = a.ownerWrite
	}
	err := write(ctx, func(ctx context.Context, users []ch.User) error {
		u, ok := findUser(users, id)
		if !ok {
			return kv.ErrNotFound
		}
		if err := change(users, &u); err != nil {
			return err
		}
		stamp(&u)
		result = u
		return a.users.PutUser(ctx, u)
	})
	return result, err
}

func (a *API) updateMember(w http.ResponseWriter, r *http.Request) {
	var in kv.Access
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	access, err := a.validateAccess(in)
	if err != nil {
		reply(w, err)
		return
	}
	u, err := a.changeUser(r.Context(), r.PathValue("id"), true, func(users []ch.User, u *ch.User) error {
		if access.Role != kv.Owner && !canRemoveOwner(users, u.ID) {
			return fault{409, "the last owner cannot be demoted"}
		}
		u.Role, u.ProjectIDs = string(access.Role), access.ProjectIDs
		return nil
	})
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, toMember(u))
}

func (a *API) removeAdmin(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, err := a.changeUser(r.Context(), id, true, func(users []ch.User, u *ch.User) error {
		if !canRemoveOwner(users, id) {
			return fault{409, "the last owner cannot be removed"}
		}
		u.Deleted = true
		return nil
	})
	if err != nil {
		reply(w, err)
		return
	}
	// The user row is already gone, so a failure here leaves only unusable
	// passkeys behind; report it so the owner can retry.
	if err := a.removePasskeys(r.Context(), id); err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}

func (a *API) removePasskeys(ctx context.Context, userID string) error {
	keys, err := a.users.Passkeys(ctx, userID)
	if err != nil {
		return err
	}
	for _, k := range keys {
		k.Deleted, k.UpdatedAt = true, later(k.UpdatedAt)
		if err := a.users.PutPasskey(ctx, k); err != nil {
			return err
		}
	}
	return nil
}

func (a *API) resetPassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Password string `json:"password"`
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		reply(w, err)
		return
	}
	u, err := a.changeUser(r.Context(), r.PathValue("id"), true, func(_ []ch.User, u *ch.User) error {
		u.PasswordHash = hash
		u.SessionEpoch++
		return nil
	})
	if err != nil {
		reply(w, err)
		return
	}
	// A reset recovers a taken-over account, so passkeys an intruder may have
	// added go too.
	if err := a.removePasskeys(r.Context(), u.ID); err != nil {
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
		Name                 *string   `json:"name"`
		Origins              *[]string `json:"origins"`
		SampleRate           *float64  `json:"sample_rate"`
		MaskInputs           *bool     `json:"mask_inputs"`
		NetworkBodies        *bool     `json:"network_bodies"`
		OtherSiteRequests    *bool     `json:"other_site_requests"`
		RecordingMode        *string   `json:"recording_mode"`
		RequireIdentity      *bool     `json:"require_identity"`
		RequireConsent       *bool     `json:"require_consent"`
		PathPrefixes         *[]string `json:"path_prefixes"`
		BackendSessionHeader *bool     `json:"backend_session_header"`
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
	if in.OtherSiteRequests != nil {
		p.OtherSiteRequests = *in.OtherSiteRequests
	}
	if in.RecordingMode != nil {
		p.RecordingMode = *in.RecordingMode
	}
	if in.RequireIdentity != nil {
		p.RequireIdentity = *in.RequireIdentity
	}
	if in.RequireConsent != nil {
		p.RequireConsent = *in.RequireConsent
	}
	if in.PathPrefixes != nil {
		p.PathPrefixes = *in.PathPrefixes
	}
	if in.BackendSessionHeader != nil {
		p.BackendSessionHeader = *in.BackendSessionHeader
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
