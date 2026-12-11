package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"time"

	"webrerun/internal/auth"
	"webrerun/internal/ch"
	"webrerun/internal/config"
)

type accounts interface {
	Users(ctx context.Context) ([]ch.User, error)
	PutUser(ctx context.Context, u ch.User) error
	Passkeys(ctx context.Context, userID string) ([]ch.Passkey, error)
	PutPasskey(ctx context.Context, p ch.Passkey) error
}

// runResetPassword is `webrerun reset-password <email>`.
func runResetPassword(ctx context.Context, args []string, out io.Writer) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: webrerun reset-password <email>")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	index, err := ch.Open(cfg.ClickHouseURL)
	if err != nil {
		return err
	}
	return resetPassword(ctx, index, args[0], out)
}

// resetPassword sets a new random password, signs the user out everywhere and
// removes their passkeys. When no owner exists, the user is made the owner,
// or created as the owner if the email is new, so an install can always be
// recovered from the command line.
func resetPassword(ctx context.Context, store accounts, email string, out io.Writer) error {
	email, err := auth.NormalizeEmail(email)
	if err != nil {
		return err
	}
	users, err := store.Users(ctx)
	if err != nil {
		return err
	}
	hasOwner := false
	var target *ch.User
	for i, u := range users {
		hasOwner = hasOwner || u.Role == "owner"
		if u.Email == email {
			target = &users[i]
		}
	}
	secret := make([]byte, 20)
	rand.Read(secret)
	password := hex.EncodeToString(secret)
	hash, err := auth.HashPassword(password)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	switch {
	case target != nil:
		u := *target
		u.PasswordHash, u.SessionEpoch = hash, u.SessionEpoch+1
		u.UpdatedAt = newer(now, u.UpdatedAt)
		if !hasOwner {
			u.Role, u.ProjectIDs = "owner", []string{}
			fmt.Fprintf(out, "No owner existed, so %s is now the owner.\n", email)
		}
		if err := store.PutUser(ctx, u); err != nil {
			return err
		}
		keys, err := store.Passkeys(ctx, u.ID)
		if err != nil {
			return err
		}
		for _, k := range keys {
			k.Deleted, k.UpdatedAt = true, newer(now, k.UpdatedAt)
			if err := store.PutPasskey(ctx, k); err != nil {
				return err
			}
		}
	case !hasOwner:
		u := ch.User{ID: rand.Text(), Email: email, PasswordHash: hash, Role: "owner", ProjectIDs: []string{}, CreatedAt: now, UpdatedAt: now}
		if err := store.PutUser(ctx, u); err != nil {
			return err
		}
		fmt.Fprintf(out, "No owner existed, so this created the owner %s.\n", email)
	default:
		return fmt.Errorf("no user has the email %s", email)
	}
	fmt.Fprintf(out, "New password for %s: %s\n", email, password)
	return nil
}

// newer keeps a rewritten row ahead of the row it replaces.
func newer(now, previous time.Time) time.Time {
	if next := previous.Add(time.Millisecond); now.Before(next) {
		return next
	}
	return now
}
