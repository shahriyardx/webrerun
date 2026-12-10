package api

import (
	"context"
	"crypto/rand"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

func (a *API) savedSearches(w http.ResponseWriter, r *http.Request) {
	user, project := actor(r.Context()).ID, r.PathValue("project")
	if !identityID.MatchString(user) || !model.ProjectID.MatchString(project) {
		reply(w, kv.ErrNotFound)
		return
	}
	if r.Method == http.MethodGet {
		searches, err := a.store.ReadSavedSearches(r.Context(), user, project)
		if err != nil {
			reply(w, err)
			return
		}
		httpx.JSON(w, 200, searches)
		return
	}
	var input kv.SavedSearch
	if r.Method == http.MethodPost {
		if err := httpx.ReadJSON(w, r, &input); err != nil {
			reply(w, fault{400, err.Error()})
			return
		}
		input.Name = strings.TrimSpace(input.Name)
		query, err := url.ParseQuery(input.Query)
		if err != nil || len(input.Query) > 4096 || len(input.Name) < 1 || len(input.Name) > 80 {
			reply(w, fault{400, "provide a name and valid session filters"})
			return
		}
		query.Del("cursor")
		query.Set("project", project)
		if _, _, err := sessionSearch(query, time.Now()); err != nil {
			reply(w, err)
			return
		}
		input.ID, input.Query = rand.Text(), query.Encode()
	}
	err := a.store.WithLease(r.Context(), "saved."+user+"."+project, func(ctx context.Context) error {
		items, err := a.store.ReadSavedSearches(ctx, user, project)
		if err != nil {
			return err
		}
		if r.Method == http.MethodPost {
			if len(items) >= 40 {
				return fault{409, "remove a saved search before adding another"}
			}
			items = append(items, input)
		} else {
			index := slices.IndexFunc(items, func(item kv.SavedSearch) bool { return item.ID == r.PathValue("id") })
			if index < 0 {
				return kv.ErrNotFound
			}
			items = slices.Delete(items, index, index+1)
		}
		return a.store.WriteSavedSearches(ctx, user, project, items)
	})
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}
