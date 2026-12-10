package kv

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/nats-io/nats.go"
)

type SavedSearch struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Query string `json:"query"`
}

func (s *Store) ReadSavedSearches(ctx context.Context, user, project string) ([]SavedSearch, error) {
	reader, err := s.JS.Conn().JetStream()
	if err != nil {
		return nil, err
	}
	entry, err := reader.GetLastMsg("KV_wr_secrets", "$KV.wr_secrets.saved."+user+"."+project, nats.Context(ctx))
	if errors.Is(err, nats.ErrMsgNotFound) {
		return []SavedSearch{}, nil
	}
	if err != nil {
		return nil, err
	}
	var searches []SavedSearch
	err = json.Unmarshal(entry.Data, &searches)
	return searches, err
}

func (s *Store) WriteSavedSearches(ctx context.Context, user, project string, searches []SavedSearch) error {
	data, err := json.Marshal(searches)
	if err != nil {
		return err
	}
	_, err = s.secrets.Put(ctx, "saved."+user+"."+project, data)
	return err
}
