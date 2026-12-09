package writer

import (
	"errors"

	"webrerun/internal/ch"
)

func (w *Writer) purge(project, sid string) error {
	// Wait for a concurrent index insert before clearing the pending rows.
	w.indexMu.Lock()
	defer w.indexMu.Unlock()
	w.mu.Lock()
	defer w.mu.Unlock()

	key := project + "/" + sid
	delete(w.sessions, key)
	pending := w.pending[:0]
	for _, b := range w.pending {
		if b.key == key {
			_ = b.msg.Term()
			w.pendingBytes -= len(b.msg.Data())
			for _, group := range b.rows {
				w.rowCount -= len(group)
				for _, row := range group {
					w.rowBytes -= rowSize(row)
				}
			}
		} else {
			pending = append(pending, b)
		}
	}
	clear(w.pending[len(pending):])
	w.pending = pending
	for table, rows := range w.rows {
		kept := rows[:0]
		for _, row := range rows {
			if r, ok := row.(interface{ RecordingKey() ch.Key }); ok && r.RecordingKey() == (ch.Key{Project: project, SID: sid}) {
				w.rowCount--
				w.rowBytes -= rowSize(row)
			} else {
				kept = append(kept, row)
			}
		}
		clear(rows[len(kept):])
		if len(kept) == 0 {
			delete(w.rows, table)
		} else {
			w.rows[table] = kept
		}
	}
	var result error
	for _, p := range w.parts[key] {
		p.closed = true
		result = errors.Join(result, w.removePart(p))
	}
	return result
}
