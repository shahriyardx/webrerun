package kv

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/nats-io/nats.go/jetstream"
)

type IssueState struct {
	Status   string `json:"status"`
	LastSeen int64  `json:"last_seen"`
}

func (s *Store) IssueState(ctx context.Context, project, id string) (IssueState, error) {
	var state IssueState
	entry, err := s.issues.Get(ctx, project+"."+id)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	err = json.Unmarshal(entry.Value(), &state)
	return state, err
}

func (s *Store) SetIssueState(ctx context.Context, project, id string, state IssueState) error {
	key := project + "." + id
	if state.Status == "open" {
		return s.issues.Delete(ctx, key)
	}
	data, _ := json.Marshal(state)
	_, err := s.issues.Put(ctx, key, data)
	return err
}

type AlertAttempt struct {
	Count int   `json:"count"`
	Since int64 `json:"since"`
	Last  int64 `json:"last"`
	Sent  bool  `json:"sent"`
}

func (s *Store) ReadAlertAttempt(ctx context.Context, key string) (AlertAttempt, uint64, error) {
	var state AlertAttempt
	entry, err := s.alerts.Get(ctx, key)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return state, 0, nil
	}
	if err != nil {
		return state, 0, err
	}
	err = json.Unmarshal(entry.Value(), &state)
	return state, entry.Revision(), err
}

func (s *Store) SaveAlertAttempt(ctx context.Context, key string, state AlertAttempt, rev uint64) (uint64, error) {
	data, _ := json.Marshal(state)
	if rev == 0 {
		return s.alerts.Create(ctx, key, data)
	}
	return s.alerts.Update(ctx, key, data, rev)
}
