package api

import (
	"context"
	"crypto/rand"
	"errors"
	"sync"
	"time"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
)

// Users stores accounts and passkeys. ClickHouse in production.
type Users interface {
	Users(ctx context.Context) ([]ch.User, error)
	PutUser(ctx context.Context, u ch.User) error
	Passkeys(ctx context.Context, userID string) ([]ch.Passkey, error)
	PutPasskey(ctx context.Context, p ch.Passkey) error
}

type Options struct {
	Origin     string // WR_UI_ORIGIN
	IngestURL  string // WR_PUBLIC_INGEST_URL
	TrustProxy bool
	Signer     *auth.Signer
}

var (
	errUnauthorized = errors.New("authentication required")
	errConflict     = errors.New("identity already exists")
)

// Identity keeps the JSON shape the dashboard already reads.
type Identity struct {
	ID     string `json:"id"`
	Traits struct {
		Email string `json:"email"`
	} `json:"traits"`
}

func randomID() string { return rand.Text() }

func toMember(u ch.User) member {
	m := member{Access: kv.Access{Role: kv.Role(u.Role), ProjectIDs: u.ProjectIDs}, CreatedAt: u.CreatedAt}
	m.ID, m.Traits.Email = u.ID, u.Email
	if m.ProjectIDs == nil {
		m.ProjectIDs = []string{}
	}
	return m
}

func findUser(users []ch.User, id string) (ch.User, bool) {
	for _, u := range users {
		if u.ID == id {
			return u, true
		}
	}
	return ch.User{}, false
}

// stamp gives a changed row an updated_at newer than the row it replaces, so
// the ReplacingMergeTree keeps it even if two writes share a millisecond.
func stamp(u *ch.User) {
	u.UpdatedAt = later(u.UpdatedAt)
}

func later(previous time.Time) time.Time {
	now := time.Now().UTC().Truncate(time.Millisecond)
	if next := previous.Add(time.Millisecond); now.Before(next) {
		return next
	}
	return now
}

// The user list is read once per request burst. Writes through this API
// clear the cache; other API nodes see a change within the cache lifetime.
type userCache struct {
	mu    sync.Mutex
	users []ch.User
	at    time.Time
	gen   uint64
}

const userCacheLifetime = 5 * time.Second

func (a *API) cachedUsers(ctx context.Context) ([]ch.User, error) {
	c := &a.cache
	c.mu.Lock()
	if c.users != nil && time.Since(c.at) < userCacheLifetime {
		users := c.users
		c.mu.Unlock()
		return users, nil
	}
	gen := c.gen
	c.mu.Unlock()
	users, err := a.users.Users(ctx)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	if gen == c.gen { // a write since the read started makes this list stale
		c.users, c.at = users, time.Now()
	}
	c.mu.Unlock()
	return users, nil
}

func (a *API) invalidateUsers() {
	a.cache.mu.Lock()
	a.cache.users = nil
	a.cache.gen++
	a.cache.mu.Unlock()
}

// writeUsers runs a change under the cluster-wide "admins" lease with a fresh
// user list. ClickHouse has no unique constraint; the lease is what keeps two
// setups or two users with one email from racing, and the insert is
// synchronous, so the next holder of the lease reads it.
func (a *API) writeUsers(ctx context.Context, change func(context.Context, []ch.User) error) error {
	defer a.invalidateUsers()
	return a.store.WithLease(ctx, "admins", func(ctx context.Context) error {
		users, err := a.users.Users(ctx)
		if err != nil {
			return err
		}
		return change(ctx, users)
	})
}

// ownerWrite is writeUsers for owner actions; it re-checks the caller's role
// inside the lease.
func (a *API) ownerWrite(ctx context.Context, change func(context.Context, []ch.User) error) error {
	id := actor(ctx).ID
	return a.writeUsers(ctx, func(ctx context.Context, users []ch.User) error {
		if u, ok := findUser(users, id); !ok || u.Role != string(kv.Owner) {
			return fault{403, "owner access required"}
		}
		return change(ctx, users)
	})
}

func canRemoveOwner(users []ch.User, target string) bool {
	if u, _ := findUser(users, target); u.Role != string(kv.Owner) {
		return true
	}
	for _, u := range users {
		if u.ID != target && u.Role == string(kv.Owner) {
			return true
		}
	}
	return false
}
