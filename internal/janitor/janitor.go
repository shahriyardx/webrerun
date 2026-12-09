package janitor

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"webrerun/internal/blob"
	"webrerun/internal/kv"
)

type Janitor struct {
	store *kv.Store
	blobs blob.Store
}

func New(store *kv.Store, blobs blob.Store) *Janitor { return &Janitor{store, blobs} }

func (j *Janitor) RunOnce(ctx context.Context, now time.Time) error {
	return j.store.WithLease(ctx, "retention", func(ctx context.Context) error {
		settings, err := j.store.ReadSettings(ctx)
		if err != nil {
			return err
		}
		cutoff := now.UTC().Truncate(24*time.Hour).AddDate(0, 0, -settings.RetentionDays)
		dirs, err := j.blobs.Dirs(ctx, "rec/")
		if err != nil {
			return err
		}
		for _, prefix := range dirs {
			day, err := time.Parse(time.DateOnly, strings.TrimSuffix(strings.TrimPrefix(prefix, "rec/"), "/"))
			if err == nil && day.Before(cutoff) {
				if err := j.blobs.DeletePrefix(ctx, prefix); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func (j *Janitor) Run(ctx context.Context) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		if err := j.RunOnce(ctx, time.Now()); err != nil && !errors.Is(err, kv.ErrBusy) && ctx.Err() == nil {
			slog.Warn("recording retention", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
