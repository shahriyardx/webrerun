package kv

import (
	"context"
	"encoding/json"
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

// RecordingProgress tracks the most recent durable batch after ownership changes.
type RecordingProgress struct {
	Started int64  `json:"started"`
	Seq     uint64 `json:"seq"`
	Bytes   int64  `json:"bytes"`
	// Screen is the last batch whose screen data is in a spool part on some node.
	// A redelivered batch at or below it still writes its rows, but not its screen data.
	Screen uint64 `json:"screen,omitempty"`
	// Fresh means no batch has been acknowledged yet, so Seq carries no meaning.
	Fresh bool `json:"fresh,omitempty"`
}

func (s *Store) Progress(ctx context.Context, project, sid string) (RecordingProgress, bool, error) {
	var p RecordingProgress
	entry, err := s.progress.Get(ctx, project+"."+sid)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return p, false, nil
	}
	if err != nil {
		return p, false, err
	}
	err = json.Unmarshal(entry.Value(), &p)
	return p, err == nil, err
}

func (s *Store) SaveProgress(ctx context.Context, key string, p RecordingProgress) error {
	entry, err := s.progress.Get(ctx, key)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		data, _ := json.Marshal(p)
		_, err = s.progress.Create(ctx, key, data)
		return err
	}
	if err != nil {
		return err
	}
	var old RecordingProgress
	if err := json.Unmarshal(entry.Value(), &old); err != nil {
		return err
	}
	if old.Started != p.Started {
		return errors.New("session start changed while saving recording progress")
	}
	merged := RecordingProgress{Started: p.Started, Seq: max(p.Seq, old.Seq), Bytes: max(p.Bytes, old.Bytes),
		Screen: max(p.Screen, old.Screen), Fresh: p.Fresh && old.Fresh}
	if merged == old {
		return nil
	}
	data, _ := json.Marshal(merged)
	_, err = s.progress.Update(ctx, key, data, entry.Revision())
	return err
}
