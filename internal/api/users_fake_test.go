package api

import (
	"context"
	"slices"
	"sync"

	"webrerun/internal/ch"
)

// memUsers stands in for the ClickHouse user tables: the newest row wins.
type memUsers struct {
	mu       sync.Mutex
	reads    int
	err      error // returned by Users when set
	users    map[string]ch.User
	passkeys map[[2]string]ch.Passkey
	// onPasskeys, when set, runs at the start of every Passkeys read. Tests use
	// it to change data in the middle of a request.
	onPasskeys func()
}

func newMemUsers() *memUsers {
	return &memUsers{users: map[string]ch.User{}, passkeys: map[[2]string]ch.Passkey{}}
}

func (m *memUsers) Users(context.Context) ([]ch.User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.reads++
	if m.err != nil {
		return nil, m.err
	}
	out := []ch.User{}
	for _, u := range m.users {
		if !u.Deleted {
			u.ProjectIDs = slices.Clone(u.ProjectIDs)
			out = append(out, u)
		}
	}
	slices.SortFunc(out, func(a, b ch.User) int { return a.CreatedAt.Compare(b.CreatedAt) })
	return out, nil
}

func (m *memUsers) PutUser(_ context.Context, u ch.User) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if old, ok := m.users[u.ID]; !ok || !u.UpdatedAt.Before(old.UpdatedAt) {
		m.users[u.ID] = u
	}
	return nil
}

func (m *memUsers) Passkeys(_ context.Context, userID string) ([]ch.Passkey, error) {
	if hook := m.onPasskeys; hook != nil {
		hook()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []ch.Passkey{}
	for _, p := range m.passkeys {
		if !p.Deleted && (userID == "" || p.UserID == userID) {
			out = append(out, p)
		}
	}
	slices.SortFunc(out, func(a, b ch.Passkey) int { return a.CreatedAt.Compare(b.CreatedAt) })
	return out, nil
}

func (m *memUsers) PutPasskey(_ context.Context, p ch.Passkey) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := [2]string{p.UserID, p.CredentialID}
	if old, ok := m.passkeys[key]; !ok || !p.UpdatedAt.Before(old.UpdatedAt) {
		m.passkeys[key] = p
	}
	return nil
}
