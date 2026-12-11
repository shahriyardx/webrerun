package kv

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/nats-io/nats.go/jetstream"
)

var ErrBusy = errors.New("operation already in progress")

// WithLease keeps a shared operation exclusive and cancels it if ownership is lost.
func (s *Store) WithLease(ctx context.Context, name string, work func(context.Context) error) error {
	key := "job." + name
	token := []byte(randomHex(16))
	revision, err := s.Leases.Create(ctx, key, token)
	if errors.Is(err, jetstream.ErrKeyExists) {
		return ErrBusy
	}
	if err != nil {
		return err
	}
	run, cancel := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() {
		tick := time.NewTicker(5 * time.Second)
		defer tick.Stop()
		var err error
		defer func() {
			call, stop := context.WithTimeout(context.Background(), 2*time.Second)
			defer stop()
			_ = s.Leases.Delete(call, key, jetstream.LastRevision(revision))
			done <- err
		}()
		for {
			select {
			case <-run.Done():
				return
			case <-tick.C:
				call, stop := context.WithTimeout(run, 3*time.Second)
				next, e := s.Leases.Update(call, key, token, revision)
				stop()
				if e != nil {
					if run.Err() == nil {
						err = e
						cancel()
					}
					return
				}
				revision = next
			}
		}
	}()
	result := work(run)
	cancel()
	return errors.Join(result, <-done)
}

func (s *Store) HasOnce(ctx context.Context, name string) (bool, error) {
	_, err := s.secrets.Get(ctx, "once."+name)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return false, nil
	}
	return err == nil, err
}

func (s *Store) ReadSettings(ctx context.Context) (Settings, error) {
	entry, err := s.settings.Get(ctx, "global")
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return DefaultSettings(), nil
	}
	if err != nil {
		return Settings{}, err
	}
	var settings Settings
	if err := json.Unmarshal(entry.Value(), &settings); err != nil {
		return settings, err
	}
	return settings, settings.Validate()
}
