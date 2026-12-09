package writer

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	bolt "go.etcd.io/bbolt"
)

func (w *Writer) purge(ctx context.Context, project, sid string) error {
	// Serialize erasure with ClickHouse inserts and durable outbox transitions.
	w.indexMu.Lock()
	defer w.indexMu.Unlock()
	w.mu.Lock()
	defer w.mu.Unlock()

	key := project + "/" + sid
	if err := w.purgeIndex(ctx, key); err != nil {
		return err
	}
	delete(w.sessions, key)
	kept := w.pending[:0]
	keptDraft := 0
	for i, b := range w.pending {
		if b.key != key {
			kept = append(kept, b)
			if i < w.draftPending {
				keptDraft++
			}
			continue
		}
		_ = b.msg.Term()
		w.pendingBytes -= len(b.msg.Data())
		if i >= w.draftPending {
			for _, group := range b.rows {
				w.rowCount -= len(group)
				for _, row := range group {
					w.rowBytes -= rowSize(row)
				}
			}
		}
	}
	clear(w.pending[len(kept):])
	w.pending, w.draftPending = kept, keptDraft
	var result error
	for _, p := range w.parts[key] {
		p.closed = true
		result = errors.Join(result, w.removePart(p))
	}
	return result
}

func (w *Writer) purgeIndex(ctx context.Context, key string) error {
	updated := make(map[int]indexChunk)
	var removed []indexRow
	for i, chunk := range w.indexQueue {
		if !slices.ContainsFunc(chunk.Rows, func(r indexRow) bool { return r.Key == key }) {
			continue
		}
		if chunk.attempted {
			if err := w.index.CancelIndexInsert(ctx, chunk.Token); err != nil {
				return err
			}
		}
		chunk.Rows = slices.Clone(chunk.Rows)
		for j, row := range chunk.Rows {
			if row.Key == key {
				removed = append(removed, row)
				// Stable ordinals keep the receipts of all remaining rows valid.
				chunk.Rows[j] = indexRow{}
			}
		}
		updated[i] = chunk
	}
	var draft *indexDraft
	if w.draft != nil && slices.ContainsFunc(w.draft.Batches, func(b draftBatch) bool { return b.Key == key }) {
		draft = &indexDraft{ID: w.draft.ID}
		for _, batch := range w.draft.Batches {
			if batch.Key != key {
				draft.Batches = append(draft.Batches, batch)
				continue
			}
			for _, rows := range batch.Rows {
				removed = append(removed, rows...)
			}
		}
	}
	if draft == nil && len(updated) == 0 {
		return nil
	}
	if err := w.spool.Update(func(tx *bolt.Tx) error {
		state := tx.Bucket(indexState)
		queue := state.Bucket(readyIndex)
		for _, chunk := range updated {
			data, err := json.Marshal(chunk)
			if err != nil {
				return err
			}
			if err := queue.Put(chunk.id, data); err != nil {
				return err
			}
		}
		if draft != nil {
			data, err := json.Marshal(draft)
			if err != nil {
				return err
			}
			return state.Put(draftKey, data)
		}
		return nil
	}); err != nil {
		return err
	}
	for i, chunk := range updated {
		w.indexQueue[i] = chunk
	}
	if draft != nil {
		w.draft = draft
	}
	w.adjustIndexBudget(removed, -1)
	return nil
}
