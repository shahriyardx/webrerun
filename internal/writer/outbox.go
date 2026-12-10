package writer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
)

var (
	indexState    = []byte("index")
	spoolIdentity = []byte("identity")
	draftKey      = []byte("draft")
	readyIndex    = []byte("ready")
)

var indexTables = []string{"logs", "network", "pageviews", "signals", "sessions"}

type indexRow struct {
	Key   string
	Day   string
	Data  json.RawMessage
	Bytes int
	Until int64
}

type draftBatch struct {
	Key      string
	Progress kv.RecordingProgress
	Rows     map[string][]indexRow
}

type indexDraft struct {
	ID      string
	Batches []draftBatch
}

type indexChunk struct {
	Table, Day, Token string
	Rows              []indexRow
	id                []byte
	attempted         bool
}

func initOutbox(tx *bolt.Tx) error {
	state, err := tx.CreateBucketIfNotExists(indexState)
	if err != nil {
		return err
	}
	if state.Get(spoolIdentity) == nil {
		if err := state.Put(spoolIdentity, []byte(randomToken())); err != nil {
			return err
		}
	}
	_, err = state.CreateBucketIfNotExists(readyIndex)
	return err
}

func (w *Writer) loadOutbox() error {
	return w.spool.View(func(tx *bolt.Tx) error {
		state := tx.Bucket(indexState)
		w.spoolID = string(state.Get(spoolIdentity))
		if data := state.Get(draftKey); data != nil {
			var draft indexDraft
			if err := json.Unmarshal(data, &draft); err != nil {
				return fmt.Errorf("read index draft: %w", err)
			}
			w.draft = &draft
			for _, b := range draft.Batches {
				for _, rows := range b.Rows {
					w.adjustIndexBudget(rows, 1)
				}
			}
		}
		return state.Bucket(readyIndex).ForEach(func(key, data []byte) error {
			var chunk indexChunk
			if err := json.Unmarshal(data, &chunk); err != nil {
				return fmt.Errorf("read index chunk: %w", err)
			}
			chunk.id, chunk.attempted = slices.Clone(key), true
			w.indexQueue = append(w.indexQueue, chunk)
			w.adjustIndexBudget(chunk.Rows, 1)
			return nil
		})
	})
}

func draftFor(pending []pending) (indexDraft, error) {
	draft := indexDraft{ID: randomToken()}
	for _, p := range pending {
		if p.progress == nil {
			continue
		}
		batch := draftBatch{Key: p.key, Progress: *p.progress, Rows: make(map[string][]indexRow, len(p.rows))}
		for table, rows := range p.rows {
			group := make([]indexRow, 0, len(rows))
			for _, row := range rows {
				body, err := json.Marshal(row)
				if err != nil {
					return draft, err
				}
				group = append(group, indexRow{Key: p.key, Day: rowDay(row), Data: body, Bytes: rowSize(row), Until: p.progress.KeepUntil})
			}
			batch.Rows[table] = group
		}
		draft.Batches = append(draft.Batches, batch)
	}
	return draft, nil
}

func rowDay(row any) string {
	switch r := row.(type) {
	case ch.Session:
		return r.Start[:10]
	case ch.Log:
		return r.TS[:10]
	case ch.Network:
		return r.TS[:10]
	case ch.Page:
		return r.TS[:10]
	case ch.Signal:
		return r.Start[:10]
	default:
		panic("unsupported index row")
	}
}

// promoteDraft advances shared recording progress only once the draft is on
// disk. The winning sequences then become immutable ClickHouse chunks before
// their JetStream deliveries are acknowledged.
func (w *Writer) promoteDraft(ctx context.Context) error {
	draft := w.draft
	if draft == nil {
		return nil
	}
	type progress struct {
		key       string
		latest    kv.RecordingProgress
		sequences []uint64
		claim     kv.IndexClaim
		deleted   bool
		err       error
	}
	byKey := make(map[string]*progress)
	now := time.Now().UnixMilli()
	for _, batch := range draft.Batches {
		p := byKey[batch.Key]
		if p == nil {
			p = &progress{key: batch.Key, deleted: false}
			byKey[batch.Key] = p
		}
		if batch.Progress.KeepUntil <= now {
			continue
		}
		p.latest.Started = batch.Progress.Started
		p.latest.Seq = max(p.latest.Seq, batch.Progress.Seq)
		p.latest.Bytes = max(p.latest.Bytes, batch.Progress.Bytes)
		p.latest.KeepUntil = max(p.latest.KeepUntil, batch.Progress.KeepUntil)
		p.sequences = append(p.sequences, batch.Progress.Seq)
	}
	groups := make([]*progress, 0, len(byKey))
	for _, p := range byKey {
		if len(p.sequences) > 0 {
			groups = append(groups, p)
		}
	}
	if w.shared != nil {
		parallel(len(groups), func(i int) {
			p := groups[i]
			if p.deleted {
				return
			}
			call, cancel := context.WithTimeout(ctx, time.Second)
			defer cancel()
			if w.draftPending == 0 {
				project, sid, _ := strings.Cut(p.key, "/")
				p.deleted, p.err = w.shared.Deleted(call, project, sid)
			}
			if !p.deleted && p.err == nil {
				p.claim, p.err = w.shared.ClaimIndex(call, strings.Replace(p.key, "/", ".", 1), p.latest, w.spoolID, draft.ID, p.sequences)
			}
		})
	}
	for _, p := range groups {
		if p.err != nil {
			return p.err
		}
	}
	var chunks []indexChunk
	for _, table := range indexTables {
		byDay := make(map[string][]indexRow)
		for _, batch := range draft.Batches {
			p := byKey[batch.Key]
			if batch.Progress.KeepUntil > now && !p.deleted && (w.shared == nil || p.claim.Sequences.Contains(batch.Progress.Seq)) {
				for _, row := range batch.Rows[table] {
					byDay[row.Day] = append(byDay[row.Day], row)
				}
			}
		}
		days := make([]string, 0, len(byDay))
		for day := range byDay {
			days = append(days, day)
		}
		sort.Strings(days)
		for _, day := range days {
			for rows := range slices.Chunk(byDay[day], 2000) {
				chunks = append(chunks, indexChunk{Table: table, Day: day, Token: randomToken(), Rows: rows})
			}
		}
	}
	if err := w.spool.Update(func(tx *bolt.Tx) error {
		state := tx.Bucket(indexState)
		queue := state.Bucket(readyIndex)
		for i := range chunks {
			c := &chunks[i]
			seq, err := queue.NextSequence()
			if err != nil {
				return err
			}
			c.id = chunkKey(int64(seq))
			data, err := json.Marshal(c)
			if err != nil {
				return err
			}
			if err := queue.Put(c.id, data); err != nil {
				return err
			}
		}
		return state.Delete(draftKey)
	}); err != nil {
		return err
	}
	for _, b := range draft.Batches {
		for _, rows := range b.Rows {
			w.adjustIndexBudget(rows, -1)
		}
	}
	for _, c := range chunks {
		w.adjustIndexBudget(c.Rows, 1)
	}
	w.indexQueue = append(w.indexQueue, chunks...)
	for _, p := range w.pending[:w.draftPending] {
		_ = p.msg.Ack()
		w.pendingBytes -= len(p.msg.Data())
	}
	clear(w.pending[:w.draftPending])
	w.pending = w.pending[w.draftPending:]
	w.draft, w.draftPending = nil, 0
	return nil
}

func (w *Writer) adjustIndexBudget(rows []indexRow, sign int) {
	for _, r := range rows {
		if r.Data != nil {
			w.rowCount += sign
			w.rowBytes += sign * r.Bytes
		}
	}
}

func (w *Writer) drainIndex(ctx context.Context) {
	failed := make(map[string]bool)
	deleted := make(map[string]bool)
	checkedAt := time.Now()
	finished := make([][]byte, 0, len(w.indexQueue))
	for i := range w.indexQueue {
		c := &w.indexQueue[i]
		if failed[c.Table] {
			continue
		}
		if time.Since(checkedAt) >= 5*time.Second {
			clear(deleted)
			checkedAt = time.Now()
		}
		call, cancel := context.WithTimeout(ctx, 5*time.Second)
		if !w.indexRegistrationActive(call) {
			cancel()
			break
		}
		err := w.insertChunk(call, c, deleted)
		cancel()
		if err != nil {
			failed[c.Table] = true
			if ctx.Err() == nil {
				slog.Warn("index recording batch", "table", c.Table, "error", err)
			}
			continue
		}
		finished = append(finished, c.id)
	}
	if len(finished) == 0 {
		return
	}
	done := make(map[string]bool, len(finished))
	if err := w.spool.Update(func(tx *bolt.Tx) error {
		queue := tx.Bucket(indexState).Bucket(readyIndex)
		for _, id := range finished {
			if err := queue.Delete(id); err != nil {
				return err
			}
			done[string(id)] = true
		}
		return nil
	}); err != nil {
		slog.Warn("retire indexed recording batches", "error", err)
		return
	}
	kept := w.indexQueue[:0]
	for _, c := range w.indexQueue {
		if done[string(c.id)] {
			w.adjustIndexBudget(c.Rows, -1)
		} else {
			kept = append(kept, c)
		}
	}
	clear(w.indexQueue[len(kept):])
	w.indexQueue = kept

}

func (w *Writer) indexRegistrationActive(ctx context.Context) bool {
	b := w.balancer
	if b == nil {
		return true
	}
	// A deletion reaches registered writers and waits for their index lock.
	// Keep this writer discoverable until its insert attempt has finished.
	node, err := w.shared.Nodes.Get(ctx, b.id)
	if err != nil {
		return false
	}
	deadline, _ := ctx.Deadline()
	return string(node.Value()) == b.address && node.Created().Add(kv.WriterRegistrationTTL).After(deadline)
}

func (w *Writer) insertChunk(ctx context.Context, c *indexChunk, deleted map[string]bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !slices.ContainsFunc(c.Rows, func(r indexRow) bool { return r.Data != nil }) {
		return nil
	}
	if w.shared != nil {
		if err := w.checkIndexTombstones(ctx, c.Rows, deleted); err != nil {
			return err
		}
	}
	var receipts map[string]bool
	if c.attempted {
		if err := w.index.CancelIndexInsert(ctx, c.Token); err != nil {
			return err
		}
		var err error
		receipts, err = w.index.IndexReceipts(ctx, c.Table, c.Day, c.Token)
		if err != nil {
			return err
		}
	}
	rows := make([]any, 0, len(c.Rows))
	now := time.Now().UnixMilli()
	// Receipts survive the writer and ClickHouse's block deduplication window.
	for n, row := range c.Rows {
		id := c.Token + "/" + strconv.Itoa(n)
		if row.Data != nil && row.Until > now && !deleted[row.Key] && !receipts[id] {
			rows = append(rows, ch.WithIndexReceipt(row.Data, c.Table, id))
		}
	}
	if len(rows) == 0 {
		return nil
	}
	c.attempted = true
	return w.index.Insert(ch.WithDedupToken(ctx, c.Token), c.Table, rows)
}

func (w *Writer) checkIndexTombstones(ctx context.Context, rows []indexRow, cached map[string]bool) error {
	keys := make([]string, 0, len(rows))
	seen := make(map[string]bool)
	for _, row := range rows {
		_, checked := cached[row.Key]
		if row.Data != nil && !checked && !seen[row.Key] {
			seen[row.Key] = true
			keys = append(keys, row.Key)
		}
	}
	deleted := make([]bool, len(keys))
	errs := make([]error, len(keys))
	parallel(len(keys), func(i int) {
		project, sid, _ := strings.Cut(keys[i], "/")
		deleted[i], errs[i] = w.shared.Deleted(ctx, project, sid)
	})
	for i, key := range keys {
		if errs[i] == nil {
			cached[key] = deleted[i]
		}
	}
	return errors.Join(errs...)
}
