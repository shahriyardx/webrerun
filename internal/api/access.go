package api

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type identityKey struct{}

type member struct {
	Identity
	kv.Access
}

func actor(ctx context.Context) member {
	value, _ := ctx.Value(identityKey{}).(member)
	return value
}

func ownerOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if actor(r.Context()).Role != kv.Owner {
			reply(w, fault{403, "owner access required"})
			return
		}
		next(w, r)
	}
}

func checkProject(r *http.Request, project string, write bool) error {
	m := actor(r.Context())
	if !m.Allows(project) {
		return kv.ErrNotFound
	}
	if write && m.Role == kv.Viewer {
		return fault{403, "project administration required"}
	}
	return nil
}

// An empty path key scopes list requests by their project query parameter.
func projectOnly(pathKey string, write bool, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		project := r.PathValue(pathKey)
		if pathKey == "" {
			project = r.URL.Query().Get("project")
		}
		if err := checkProject(r, project, write); err != nil {
			reply(w, err)
			return
		}
		next(w, r)
	}
}

func (a *API) listProjects(w http.ResponseWriter, r *http.Request) {
	m := actor(r.Context())
	projects := a.store.Projects()
	allowed := make([]kv.Project, 0, len(projects))
	for _, project := range projects {
		if m.Allows(project.ID) {
			if m.Role == kv.Viewer {
				project.Key = ""
			}
			allowed = append(allowed, project)
		}
	}
	httpx.JSON(w, 200, allowed)
}

func ownerAccess() kv.Access {
	return kv.Access{Role: kv.Owner, ProjectIDs: []string{}}
}

// On upgrade, keep the installation-wide permissions held by existing
// accounts. The snapshot excludes accounts created after access is initialized.
func (a *API) loadMembers(ctx context.Context) (kv.Members, uint64, error) {
	members, revision, err := a.store.ReadMembers(ctx)
	if !errors.Is(err, kv.ErrNotFound) {
		return members, revision, err
	}
	ids, err := a.auth.identities(ctx)
	if err != nil {
		return nil, 0, err
	}
	members = make(kv.Members, len(ids))
	for _, id := range ids {
		members[id.ID] = ownerAccess()
	}
	revision, err = a.store.PutMembers(ctx, members, 0)
	if err != nil {
		// Another request may have initialized access while we read Kratos.
		if saved, current, readErr := a.store.ReadMembers(ctx); readErr == nil {
			return saved, current, nil
		}
	}
	return members, revision, err
}

func (a *API) readAccess(ctx context.Context, identityID string) (kv.Access, error) {
	members, _, err := a.loadMembers(ctx)
	if err != nil {
		return kv.Access{}, err
	}
	access := members[identityID]
	switch access.Role {
	case kv.Owner:
		return access, nil
	case kv.Admin, kv.Viewer:
		access.ProjectIDs = slices.DeleteFunc(access.ProjectIDs, func(id string) bool {
			_, exists := a.store.Project(id)
			return !exists
		})
		return access, nil
	default:
		return kv.Access{}, errUnauthorized
	}
}

func (a *API) validateAccess(access kv.Access) (kv.Access, error) {
	switch access.Role {
	case kv.Owner:
		return ownerAccess(), nil
	case kv.Admin, kv.Viewer:
	default:
		return kv.Access{}, fault{400, "role must be owner, admin, or viewer"}
	}
	ids := make([]string, 0, len(access.ProjectIDs))
	for _, id := range access.ProjectIDs {
		if !model.ProjectID.MatchString(id) {
			return kv.Access{}, fault{400, "invalid project id"}
		}
		if _, ok := a.store.Project(id); !ok {
			return kv.Access{}, fault{400, "project does not exist"}
		}
		ids = append(ids, id)
	}
	slices.Sort(ids)
	access.ProjectIDs = slices.Compact(ids)
	return access, nil
}

func (a *API) changeMembers(r *http.Request, change func(context.Context, kv.Members, uint64) error) error {
	id := actor(r.Context()).ID
	return a.store.WithLease(r.Context(), "admins", func(ctx context.Context) error {
		members, revision, err := a.store.ReadMembers(ctx)
		if err != nil {
			return err
		}
		if members[id].Role != kv.Owner {
			return fault{403, "owner access required"}
		}
		return change(ctx, members, revision)
	})
}

func canRemoveOwner(members kv.Members, ids []Identity, target string) bool {
	if members[target].Role != kv.Owner {
		return true
	}
	for _, id := range ids {
		if id.ID != target && members[id.ID].Role == kv.Owner {
			return true
		}
	}
	return false
}
