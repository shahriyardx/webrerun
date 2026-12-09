package kv

import (
	"context"
	"errors"

	"github.com/nats-io/nats.go/jetstream"
)

func (s *Store) MarkDeleted(ctx context.Context, project, sid string) error {
	_, err := s.deleted.Create(ctx, project+"."+sid, []byte("1"))
	if errors.Is(err, jetstream.ErrKeyExists) {
		return nil
	}
	return err
}

func (s *Store) Deleted(ctx context.Context, project, sid string) (bool, error) {
	_, err := s.deleted.Get(ctx, project+"."+sid)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return false, nil
	}
	return err == nil, err
}

func (s *Store) WithRecordingLease(ctx context.Context, project, sid string, work func(context.Context) error) error {
	return s.WithLease(ctx, "recording."+project+"."+sid, work)
}
