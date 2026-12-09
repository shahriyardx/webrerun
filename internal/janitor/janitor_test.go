package janitor

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"webrerun/internal/blob"
	"webrerun/internal/kv"
	"webrerun/internal/testutil"
)

func TestRunOnceDeletesOldDays(t *testing.T) {
	store, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	data, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer data.Close()
	now := time.Date(2026, 12, 9, 15, 0, 0, 0, time.UTC)
	old, recent := "rec/2026-11-08/part.gz", "rec/2026-11-09/part.gz"
	for _, key := range []string{old, recent, "rec/other/part.gz"} {
		if err := data.Put(t.Context(), key, strings.NewReader("a"), 1); err != nil {
			t.Fatal(err)
		}
	}
	j := New(store, data)
	err = store.WithLease(t.Context(), "retention", func(ctx context.Context) error {
		err := j.RunOnce(ctx, now)
		if !errors.Is(err, kv.ErrBusy) {
			t.Errorf("lease contention: %v", err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if rows, err := data.List(t.Context(), "rec/"); err != nil || len(rows) != 3 {
		t.Fatalf("lease ignored: %v %v", rows, err)
	}
	if err := j.RunOnce(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	rows, err := data.List(t.Context(), "rec/")
	if err != nil || len(rows) != 2 || rows[0].Key != recent {
		t.Fatalf("retention: %v %v", rows, err)
	}
}
