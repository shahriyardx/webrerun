package ch

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"time"
)

// Users and passkeys are small, so every change writes a new row and reads use
// FINAL. The row with the newest updated_at wins.
var accountTables = []string{`CREATE TABLE IF NOT EXISTS users (
	id String,
	email String,
	password_hash String,
	role LowCardinality(String),
	project_ids Array(String),
	session_epoch UInt32,
	deleted UInt8,
	created_at DateTime64(3),
	updated_at DateTime64(3)
) ENGINE = ReplacingMergeTree(updated_at) ORDER BY id`,
	`CREATE TABLE IF NOT EXISTS passkeys (
	user_id String,
	credential_id String,
	credential String,
	name String,
	deleted UInt8,
	created_at DateTime64(3),
	updated_at DateTime64(3)
) ENGINE = ReplacingMergeTree(updated_at) ORDER BY (user_id, credential_id)`}

// Times travel as RFC 3339 in both directions, and booleans as JSON bools.
const (
	readSettings  = " SETTINGS date_time_output_format = 'iso'"
	writeSettings = " SETTINGS date_time_input_format = 'best_effort', input_format_json_read_bools_as_numbers = 1"
)

type User struct {
	ID           string    `json:"id"`
	Email        string    `json:"email"`
	PasswordHash string    `json:"password_hash"`
	Role         string    `json:"role"`
	ProjectIDs   []string  `json:"project_ids"`
	SessionEpoch uint32    `json:"session_epoch"`
	Deleted      bool      `json:"deleted"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type Passkey struct {
	UserID       string    `json:"user_id"`
	CredentialID string    `json:"credential_id"`
	Credential   string    `json:"credential"` // go-webauthn Credential JSON
	Name         string    `json:"name"`
	Deleted      bool      `json:"deleted"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

func (c *Client) migrateAccounts(ctx context.Context) error {
	for _, sql := range accountTables {
		if err := c.Exec(ctx, sql, nil); err != nil {
			return fmt.Errorf("create account table: %w", err)
		}
	}
	return nil
}

// Users returns the current rows of every user that is not deleted.
func (c *Client) Users(ctx context.Context) ([]User, error) {
	var rows []User
	err := c.Query(ctx, "SELECT * EXCEPT (deleted) FROM users FINAL WHERE deleted = 0 ORDER BY created_at, id"+readSettings, nil, &rows)
	return rows, err
}

// PutUser writes a new version of a user. The caller sets a newer UpdatedAt.
func (c *Client) PutUser(ctx context.Context, u User) error {
	if u.ProjectIDs == nil {
		u.ProjectIDs = []string{}
	}
	return c.putRow(ctx, "users", u)
}

// Passkeys returns the current passkeys of one user, or of all users when
// userID is empty.
func (c *Client) Passkeys(ctx context.Context, userID string) ([]Passkey, error) {
	var rows []Passkey
	err := c.Query(ctx, `SELECT * EXCEPT (deleted) FROM passkeys FINAL
		WHERE deleted = 0 AND ({user:String} = '' OR user_id = {user:String}) ORDER BY created_at, credential_id`+readSettings,
		Params{"user": userID}, &rows)
	return rows, err
}

func (c *Client) PutPasskey(ctx context.Context, p Passkey) error {
	return c.putRow(ctx, "passkeys", p)
}

func (c *Client) putRow(ctx context.Context, table string, row any) error {
	data, err := json.Marshal(row)
	if err != nil {
		return err
	}
	body, err := c.request(ctx, "INSERT INTO "+table+writeSettings+" FORMAT JSONEachRow", nil, bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer body.Close()
	_, err = io.Copy(io.Discard, body)
	return err
}
