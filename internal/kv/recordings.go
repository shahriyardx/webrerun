package kv

import (
	"context"
	"encoding/json"
	"errors"
	"time"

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
	// Claims records the latest proposed checkpoint per spool. A writer finishes
	// one checkpoint locally before proposing another, so a restarted writer can
	// recover its original decision even if another writer has advanced Seq.
	Claims  map[string]IndexClaim `json:"index_claims,omitempty"`
	Indexed Sequences             `json:"indexed_sequences,omitempty"`
	// KeepUntil preserves in-flight ownership decisions for the lifetime of
	// the corresponding index work, even when the recording queue has expired.
	KeepUntil int64 `json:"keep_until,omitempty"`
}

type IndexClaim struct {
	Checkpoint string    `json:"checkpoint"`
	Sequences  Sequences `json:"sequences,omitempty"`
}

func (p RecordingProgress) IndexedSequences() Sequences {
	if p.Indexed != nil || p.Fresh {
		return p.Indexed
	}
	// Existing progress records used a high-water mark.
	return Sequences{{0, p.Seq}}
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
	_, err := s.saveProgress(ctx, key, p, "", "", nil)
	return err
}

// ClaimIndex assigns previously unclaimed sequences to one durable spool.
func (s *Store) ClaimIndex(ctx context.Context, key string, p RecordingProgress, spool, checkpoint string, sequences []uint64) (IndexClaim, error) {
	return s.saveProgress(ctx, key, p, spool, checkpoint, sequences)
}

func (s *Store) saveProgress(ctx context.Context, key string, p RecordingProgress, spool, checkpoint string, sequences []uint64) (IndexClaim, error) {
	var claim IndexClaim
	claim.Checkpoint = checkpoint
	p.KeepUntil = max(p.KeepUntil, time.UnixMilli(p.Started).Add(s.Settings().Retention()).UnixMilli())
	ttl := func(until int64) time.Duration {
		return max(36*time.Hour, time.Until(time.UnixMilli(until))+time.Hour).Round(time.Second)
	}
	entry, err := s.progress.Get(ctx, key)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		if spool != "" {
			for _, seq := range sequences {
				claim.Sequences = claim.Sequences.Add(seq)
			}
			p.Indexed = claim.Sequences
			p.Claims = map[string]IndexClaim{spool: claim}
		}
		data, _ := json.Marshal(p)
		_, err = s.progress.Create(ctx, key, data, jetstream.KeyTTL(ttl(p.KeepUntil)))
		return claim, err
	}
	if err != nil {
		return claim, err
	}
	var old RecordingProgress
	if err := json.Unmarshal(entry.Value(), &old); err != nil {
		return claim, err
	}
	if old.Started != p.Started {
		return claim, errors.New("session start changed while saving recording progress")
	}
	merged := RecordingProgress{Started: p.Started, Seq: max(p.Seq, old.Seq), Bytes: max(p.Bytes, old.Bytes),
		Screen: max(p.Screen, old.Screen), Fresh: p.Fresh && old.Fresh, Claims: old.Claims, Indexed: old.Indexed,
		KeepUntil: max(p.KeepUntil, old.KeepUntil)}
	if spool != "" {
		if saved, ok := old.Claims[spool]; ok && saved.Checkpoint == checkpoint {
			return saved, nil
		}
		merged.Indexed = old.IndexedSequences()
		for _, seq := range sequences {
			if !merged.Indexed.Contains(seq) {
				merged.Indexed = merged.Indexed.Add(seq)
				claim.Sequences = claim.Sequences.Add(seq)
			}
		}
		if merged.Claims == nil {
			merged.Claims = make(map[string]IndexClaim)
		}
		merged.Claims[spool] = claim
	} else if merged.Seq == old.Seq && merged.Bytes == old.Bytes && merged.Screen == old.Screen &&
		merged.Fresh == old.Fresh && merged.KeepUntil == old.KeepUntil {
		return claim, nil
	}
	data, _ := json.Marshal(merged)
	// KeyValue.Update has no per-key TTL option. Use the same expected
	// subject revision with a JetStream publish that carries the deadline.
	_, err = s.JS.Publish(ctx, "$KV.wr_progress."+key, data,
		jetstream.WithExpectStream("KV_wr_progress"), jetstream.WithExpectLastSequencePerSubject(entry.Revision()),
		jetstream.WithMsgTTL(ttl(merged.KeepUntil)))
	return claim, err
}
