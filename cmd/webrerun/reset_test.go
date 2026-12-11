package main

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"webrerun/internal/ch"
)

type fakeAccounts struct {
	users    []ch.User
	passkeys []ch.Passkey
}

func (f *fakeAccounts) Users(context.Context) ([]ch.User, error) { return f.users, nil }
func (f *fakeAccounts) PutUser(_ context.Context, u ch.User) error {
	for i := range f.users {
		if f.users[i].ID == u.ID {
			f.users[i] = u
			return nil
		}
	}
	f.users = append(f.users, u)
	return nil
}
func (f *fakeAccounts) Passkeys(context.Context, string) ([]ch.Passkey, error) {
	return f.passkeys, nil
}
func (f *fakeAccounts) PutPasskey(_ context.Context, p ch.Passkey) error {
	f.passkeys = nil // the fake only tracks that removal happened
	return nil
}

func newPassword(t *testing.T, out string) string {
	t.Helper()
	fields := strings.Fields(out)
	return fields[len(fields)-1]
}

func TestResetPassword(t *testing.T) {
	now := time.Now().UTC()
	store := &fakeAccounts{
		users:    []ch.User{{ID: "o1", Email: "owner@example.test", Role: "owner", SessionEpoch: 2, UpdatedAt: now.Add(time.Hour)}},
		passkeys: []ch.Passkey{{UserID: "o1", CredentialID: "c"}},
	}
	var out bytes.Buffer
	if err := resetPassword(t.Context(), store, " Owner@Example.TEST ", &out); err != nil {
		t.Fatal(err)
	}
	u := store.users[0]
	if u.SessionEpoch != 3 || !u.UpdatedAt.After(now.Add(time.Hour)) || store.passkeys != nil {
		t.Fatalf("%+v %+v", u, store.passkeys)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(newPassword(t, out.String()))); err != nil {
		t.Fatalf("printed password does not match: %q", out.String())
	}

	if err := resetPassword(t.Context(), store, "nobody@example.test", &out); err == nil || !strings.Contains(err.Error(), "no user") {
		t.Fatalf("missing user: %v", err)
	}
}

func TestResetPasswordCreatesMissingOwner(t *testing.T) {
	store := &fakeAccounts{users: []ch.User{{ID: "v1", Email: "viewer@example.test", Role: "viewer"}}}
	var out bytes.Buffer
	if err := resetPassword(t.Context(), store, "new-owner@example.test", &out); err != nil {
		t.Fatal(err)
	}
	if len(store.users) != 2 || store.users[1].Role != "owner" || store.users[1].Email != "new-owner@example.test" ||
		!strings.Contains(out.String(), "created the owner") {
		t.Fatalf("%+v %q", store.users, out.String())
	}
}
