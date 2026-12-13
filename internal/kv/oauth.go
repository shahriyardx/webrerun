package kv

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/nats-io/nats.go/jetstream"
)

// OAuth state for AI tools that connect over MCP lives in the wr_oauth bucket:
// client.<id> for registered tools, code.<hash> for one-time sign-in codes
// (they expire on their own) and grant.<id> for each connection.

type OAuthClient struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	RedirectURIs []string  `json:"redirect_uris"`
	CreatedAt    time.Time `json:"created_at"`
}

type OAuthCode struct {
	ClientID    string   `json:"client_id"`
	UserID      string   `json:"user_id"`
	Epoch       uint32   `json:"epoch"`
	Scopes      []string `json:"scopes"`
	RedirectURI string   `json:"redirect_uri"`
	Challenge   string   `json:"challenge"`
}

// OAuthGrant is one connected tool. Only hashes of its tokens are kept.
type OAuthGrant struct {
	ID             string    `json:"id"`
	ClientID       string    `json:"client_id"`
	ClientName     string    `json:"client_name"`
	UserID         string    `json:"user_id"`
	Epoch          uint32    `json:"epoch"`
	Scopes         []string  `json:"scopes"`
	CreatedAt      time.Time `json:"created_at"`
	LastUsed       time.Time `json:"last_used"`
	AccessHash     string    `json:"access_hash"`
	AccessExpires  time.Time `json:"access_expires"`
	RefreshHash    string    `json:"refresh_hash"`
	RefreshExpires time.Time `json:"refresh_expires"`
}

const OAuthCodeLifetime = 10 * time.Minute

func (s *Store) PutOAuthClient(ctx context.Context, c OAuthClient) error {
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = s.oauth.Create(ctx, "client."+c.ID, data)
	return err
}

func (s *Store) OAuthClient(ctx context.Context, id string) (OAuthClient, error) {
	var c OAuthClient
	_, err := s.getJSON(ctx, "client."+id, &c)
	return c, err
}

func (s *Store) PutOAuthCode(ctx context.Context, hash string, c OAuthCode) error {
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = s.oauth.Create(ctx, "code."+hash, data, jetstream.KeyTTL(OAuthCodeLifetime))
	return err
}

// TakeOAuthCode returns a code once: a second use of the same code fails.
func (s *Store) TakeOAuthCode(ctx context.Context, hash string) (OAuthCode, error) {
	var c OAuthCode
	rev, err := s.getJSON(ctx, "code."+hash, &c)
	if err != nil {
		return c, err
	}
	if err := s.oauth.Purge(ctx, "code."+hash, jetstream.LastRevision(rev)); err != nil {
		return OAuthCode{}, ErrNotFound
	}
	return c, nil
}

func (s *Store) OAuthGrant(ctx context.Context, id string) (OAuthGrant, uint64, error) {
	var g OAuthGrant
	rev, err := s.getJSON(ctx, "grant."+id, &g)
	return g, rev, err
}

// PutOAuthGrant creates a grant (rev 0) or replaces revision rev, so two token
// refreshes cannot both win.
func (s *Store) PutOAuthGrant(ctx context.Context, g OAuthGrant, rev uint64) error {
	data, err := json.Marshal(g)
	if err != nil {
		return err
	}
	if rev == 0 {
		_, err = s.oauth.Create(ctx, "grant."+g.ID, data)
	} else {
		_, err = s.oauth.Update(ctx, "grant."+g.ID, data, rev)
	}
	if errors.Is(err, jetstream.ErrKeyExists) {
		return ErrBusy
	}
	return err
}

func (s *Store) DeleteOAuthGrant(ctx context.Context, id string) error {
	return s.oauth.Purge(ctx, "grant."+id)
}

// OAuthGrants lists every connection of one user.
func (s *Store) OAuthGrants(ctx context.Context, user string) ([]OAuthGrant, error) {
	keys, err := s.oauth.ListKeysFiltered(ctx, "grant.>")
	if err != nil {
		return nil, err
	}
	grants := []OAuthGrant{}
	for key := range keys.Keys() {
		var g OAuthGrant
		if _, err := s.getJSON(ctx, key, &g); err != nil {
			if errors.Is(err, ErrNotFound) {
				continue
			}
			return nil, err
		}
		if g.UserID == user {
			grants = append(grants, g)
		}
	}
	return grants, nil
}

func (s *Store) getJSON(ctx context.Context, key string, out any) (uint64, error) {
	entry, err := s.oauth.Get(ctx, key)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	return entry.Revision(), json.Unmarshal(entry.Value(), out)
}
