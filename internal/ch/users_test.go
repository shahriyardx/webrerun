package ch

import (
	"os"
	"testing"
	"time"
)

func TestUsers(t *testing.T) {
	addr := os.Getenv("WR_TEST_CLICKHOUSE")
	if addr == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	c, err := Open(addr)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"users", "passkeys"} {
		if err := c.Exec(ctx, "TRUNCATE TABLE "+table, nil); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	a := User{ID: "a", Email: "a@example.test", PasswordHash: "h1", Role: "owner", ProjectIDs: []string{}, CreatedAt: now, UpdatedAt: now}
	b := User{ID: "b", Email: "b@example.test", PasswordHash: "h2", Role: "viewer", ProjectIDs: []string{"p1"}, CreatedAt: now.Add(time.Millisecond), UpdatedAt: now}
	for _, u := range []User{a, b} {
		if err := c.PutUser(ctx, u); err != nil {
			t.Fatal(err)
		}
	}
	b.Role, b.SessionEpoch, b.UpdatedAt = "admin", 3, now.Add(time.Millisecond)
	if err := c.PutUser(ctx, b); err != nil {
		t.Fatal(err)
	}
	a.Deleted, a.UpdatedAt = true, now.Add(time.Millisecond)
	if err := c.PutUser(ctx, a); err != nil {
		t.Fatal(err)
	}
	users, err := c.Users(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 1 || users[0].ID != "b" || users[0].Role != "admin" || users[0].SessionEpoch != 3 ||
		len(users[0].ProjectIDs) != 1 || !users[0].CreatedAt.Equal(b.CreatedAt) {
		t.Fatalf("users %+v", users)
	}

	p := Passkey{UserID: "b", CredentialID: "c1", Credential: `{"id":"x"}`, Name: "Laptop", CreatedAt: now, UpdatedAt: now}
	other := Passkey{UserID: "z", CredentialID: "c2", Credential: "{}", Name: "Phone", CreatedAt: now, UpdatedAt: now}
	gone := Passkey{UserID: "b", CredentialID: "c3", Credential: "{}", Name: "Old", CreatedAt: now, UpdatedAt: now}
	for _, k := range []Passkey{p, other, gone} {
		if err := c.PutPasskey(ctx, k); err != nil {
			t.Fatal(err)
		}
	}
	gone.Deleted, gone.UpdatedAt = true, now.Add(time.Millisecond)
	p.Name, p.UpdatedAt = "Work laptop", now.Add(time.Millisecond)
	for _, k := range []Passkey{gone, p} {
		if err := c.PutPasskey(ctx, k); err != nil {
			t.Fatal(err)
		}
	}
	keys, err := c.Passkeys(ctx, "b")
	if err != nil {
		t.Fatal(err)
	}
	if len(keys) != 1 || keys[0].CredentialID != "c1" || keys[0].Name != "Work laptop" || keys[0].Credential != `{"id":"x"}` {
		t.Fatalf("passkeys %+v", keys)
	}
	if all, err := c.Passkeys(ctx, ""); err != nil || len(all) != 2 {
		t.Fatalf("all passkeys %+v %v", all, err)
	}
}
