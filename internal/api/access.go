package api

import (
	"context"
	"net/http"
	"slices"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type identityKey struct{}

type member struct {
	Identity
	kv.Access
	CreatedAt time.Time `json:"created_at,omitzero"`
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

// access returns a user's role and the projects that still exist, or
// errUnauthorized for a row without a known role.
func (a *API) access(u ch.User) (kv.Access, error) {
	access := toMember(u).Access
	switch access.Role {
	case kv.Owner:
		return access, nil
	case kv.Admin, kv.Viewer:
		access.ProjectIDs = slices.DeleteFunc(slices.Clone(access.ProjectIDs), func(id string) bool {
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
