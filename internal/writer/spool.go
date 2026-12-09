package writer

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type Part struct {
	Project      string `json:"project"`
	SID          string `json:"sid"`
	SessionStart int64  `json:"session_start"`
	Start        int64  `json:"start"`
	Committed    int64  `json:"committed"`
	LastSeq      uint64 `json:"last_seq"`
	Updated      int64  `json:"updated,omitempty"`

	Size           int64 `json:"-"`
	legacyName     string
	closed, stored bool
	readers        int
}

var spoolParts = []byte("parts")
var partMetadata = []byte("meta")

func openSpool(dir string) (*bolt.DB, error) {
	db, err := bolt.Open(filepath.Join(dir, "spool.db"), 0600, &bolt.Options{Timeout: time.Second})
	if err != nil {
		return nil, err
	}
	err = db.Update(func(tx *bolt.Tx) error {
		if _, err := tx.CreateBucketIfNotExists(spoolParts); err != nil {
			return err
		}
		return initOutbox(tx)
	})
	if err == nil {
		// The database syncs its contents, and the parent directory owns its name.
		parent, openErr := os.Open(dir)
		err = openErr
		if openErr == nil {
			err = errors.Join(parent.Sync(), parent.Close())
		}
	}
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func (p *Part) sessionKey() string { return p.Project + "/" + p.SID }

func (p *Part) storageKey() []byte {
	return []byte(p.sessionKey() + "/" + strconv.FormatInt(p.Start, 10))
}

func (w *Writer) trackPart(p *Part) {
	key := p.sessionKey()
	if w.parts[key] == nil {
		w.parts[key] = make(map[int64]*Part)
	}
	w.parts[key][p.Start] = p
}

func (w *Writer) openPart(project, sid string, sessionStart, now time.Time) *Part {
	start := now.UnixMilli()
	for w.parts[project+"/"+sid][start] != nil {
		start++
	}
	p := &Part{Project: project, SID: sid, SessionStart: sessionStart.UnixMilli(), Start: start}
	w.trackPart(p)
	return p
}

func chunkKey(offset int64) []byte {
	var key [8]byte
	binary.BigEndian.PutUint64(key[:], uint64(offset))
	return key[:]
}

// checkpoint commits screen data and its corresponding index draft together.
func (w *Writer) checkpoint(now time.Time) {
	if w.draft != nil || len(w.pending) == 0 {
		return
	}
	draft, err := draftFor(w.pending)
	if err != nil {
		slog.Error("encode recording index draft", "error", err)
		return
	}
	encoded, err := json.Marshal(draft)
	if err != nil {
		slog.Error("encode recording index draft", "error", err)
		return
	}
	changed := make(map[*Part]int64)
	for _, b := range w.pending {
		if b.metaLen != 0 && b.offset >= b.part.Committed {
			changed[b.part] = b.part.Size
		}
	}
	err = w.spool.Update(func(tx *bolt.Tx) error {
		parts := tx.Bucket(spoolParts)
		buckets := make(map[*Part]*bolt.Bucket, len(changed))
		for p, size := range changed {
			bucket, err := parts.CreateBucketIfNotExists(p.storageKey())
			if err != nil {
				return err
			}
			buckets[p] = bucket
			meta := *p
			meta.Committed, meta.Updated = size, now.UnixMilli()
			data, err := json.Marshal(&meta)
			if err != nil {
				return err
			}
			if err := bucket.Put(partMetadata, data); err != nil {
				return err
			}
		}
		for _, b := range w.pending {
			if b.metaLen == 0 || b.offset < b.part.Committed {
				continue
			}
			if err := buckets[b.part].Put(chunkKey(b.offset), b.msg.Data()[b.metaLen:]); err != nil {
				return err
			}
		}
		return tx.Bucket(indexState).Put(draftKey, encoded)
	})
	if err != nil {
		slog.Warn("checkpoint recording spool", "error", err)
		return
	}
	for p, size := range changed {
		p.Committed, p.Updated = size, now.UnixMilli()
	}
	w.draft, w.draftPending = &draft, len(w.pending)
}

func validPart(p *Part) bool {
	return model.ProjectID.MatchString(p.Project) && model.SessionID.MatchString(p.SID) &&
		p.Start > 0 && p.SessionStart > 0 && p.Committed >= 0
}

func (w *Writer) recover() error {
	if err := w.spool.View(func(tx *bolt.Tx) error {
		return tx.Bucket(spoolParts).ForEachBucket(func(key []byte) error {
			var p Part
			data := tx.Bucket(spoolParts).Bucket(key).Get(partMetadata)
			if err := json.Unmarshal(data, &p); err != nil || !validPart(&p) || !bytes.Equal(key, p.storageKey()) {
				return fmt.Errorf("invalid metadata for spool part %q", key)
			}
			w.recoverPart(&p, time.UnixMilli(p.Updated))
			return nil
		})
	}); err != nil {
		return err
	}
	if err := w.recoverLegacy(); err != nil {
		return err
	}
	if w.shared != nil {
		// Acknowledged progress and durable screen bytes may be at different
		// sequences when a writer stops between the spool commit and its ACK.
		keys := make([]string, 0, len(w.sessions))
		for key := range w.sessions {
			keys = append(keys, key)
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		parallel(len(keys), func(i int) {
			key := keys[i]
			s := w.sessions[key]
			p := kv.RecordingProgress{Started: s.start.UnixMilli(), Bytes: s.bytes, Screen: s.recoveredSeq, Fresh: true}
			if err := w.shared.SaveProgress(ctx, strings.Replace(key, "/", ".", 1), p); err != nil {
				slog.Warn("save recovered recording progress", "session", key, "error", err)
			}
		})
	}
	return nil
}

func (w *Writer) recoverPart(p *Part, last time.Time) {
	p.Size, p.closed = p.Committed, true
	w.trackPart(p)
	if p.Committed == 0 {
		return
	}
	key := p.sessionKey()
	s := w.sessions[key]
	if s == nil {
		s = &session{start: time.UnixMilli(p.SessionStart)}
		w.sessions[key] = s
	}
	s.recoveredSeq, s.recovered, s.bytes = max(s.recoveredSeq, p.LastSeq), true, s.bytes+p.Committed
	if w.shared == nil {
		s.accepted = kv.Sequences{{0, s.recoveredSeq}}
	}
	if last.After(s.last) {
		s.last = last
	}
}

// recoverLegacy keeps v0.1.0 spool parts readable until their normal upload.
func (w *Writer) recoverLegacy() error {
	files, err := os.ReadDir(w.dir)
	if err != nil {
		return err
	}
	for _, e := range files {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".gz") {
			continue
		}
		name := strings.TrimSuffix(e.Name(), ".gz")
		data, err := os.ReadFile(filepath.Join(w.dir, name+".json"))
		if errors.Is(err, fs.ErrNotExist) {
			info, statErr := e.Info()
			if statErr == nil && info.Size() == 0 {
				_ = os.Remove(filepath.Join(w.dir, e.Name()))
				continue
			}
		}
		var p Part
		if err != nil || json.Unmarshal(data, &p) != nil || !validPart(&p) || name != fmt.Sprintf("%s.%d", p.SID, p.Start) {
			slog.Warn("preserving spool with invalid sidecar", "part", name)
			continue
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		if info.Size() < p.Committed {
			return fmt.Errorf("spool %s is shorter than its synced size", name)
		}
		if info.Size() > p.Committed {
			if err := os.Truncate(filepath.Join(w.dir, e.Name()), p.Committed); err != nil {
				return err
			}
		}
		p.legacyName = name
		w.recoverPart(&p, info.ModTime())
	}
	return nil
}

func (w *Writer) Upload(ctx context.Context) error {
	w.uploadMu.Lock()
	defer w.uploadMu.Unlock()
	w.mu.Lock()
	var parts []*Part
	waiting := make(map[*Part]bool)
	for _, b := range w.pending {
		if b.part != nil {
			waiting[b.part] = true
		}
	}
	for _, sessionParts := range w.parts {
		for _, p := range sessionParts {
			if p.closed && !waiting[p] && (!p.stored || p.readers == 0) {
				parts = append(parts, p)
			}
		}
	}
	w.mu.Unlock()
	var result error
	for _, p := range parts {
		if ctx.Err() != nil {
			return errors.Join(result, ctx.Err())
		}
		if err := w.upload(ctx, p); err != nil && !errors.Is(err, kv.ErrBusy) {
			result = errors.Join(result, fmt.Errorf("%s/%d: %w", p.sessionKey(), p.Start, err))
		}
	}
	return result
}

func (w *Writer) upload(ctx context.Context, p *Part) error {
	if w.shared == nil {
		return w.uploadPart(ctx, p, false)
	}
	return w.shared.WithRecordingLease(ctx, p.Project, p.SID, func(ctx context.Context) error {
		deleted, err := w.shared.Deleted(ctx, p.Project, p.SID)
		if err != nil {
			return err
		}
		return w.uploadPart(ctx, p, deleted)
	})
}

func (w *Writer) uploadPart(ctx context.Context, p *Part, deleted bool) error {
	w.mu.Lock()
	if w.parts[p.sessionKey()][p.Start] != p {
		w.mu.Unlock()
		return nil
	}
	if deleted {
		defer w.mu.Unlock()
		return w.removePart(p)
	}
	committed, stored := p.Committed, p.stored
	w.mu.Unlock()
	if committed > 0 && !stored {
		r, err := w.partReader(p, committed)
		if err != nil {
			return err
		}
		err = w.blobs.Put(ctx, model.BlobKey(time.UnixMilli(p.SessionStart), p.Project, p.SID, p.Start), r, committed)
		_ = r.Close()
		if err != nil {
			return err
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	p.stored = true
	if p.readers > 0 {
		return nil
	}
	return w.removePart(p)
}

func (w *Writer) partReader(p *Part, size int64) (io.ReadCloser, error) {
	if p.legacyName != "" {
		f, err := os.Open(filepath.Join(w.dir, p.legacyName+".gz"))
		if err != nil {
			return nil, err
		}
		return &spoolFile{Reader: io.NewSectionReader(f, 0, size), Closer: f}, nil
	}
	return &spoolReader{db: w.spool, key: p.storageKey(), left: size}, nil
}

type spoolFile struct {
	io.Reader
	io.Closer
}

type spoolReader struct {
	db           *bolt.DB
	key          []byte
	buffer       []byte
	offset, left int64
}

func (r *spoolReader) Read(dst []byte) (int, error) {
	if len(dst) == 0 {
		return 0, nil
	}
	if len(r.buffer) == 0 {
		if r.left == 0 {
			return 0, io.EOF
		}
		// Keep the database transaction short even when the replay client is slow.
		if err := r.db.View(func(tx *bolt.Tx) error {
			b := tx.Bucket(spoolParts).Bucket(r.key)
			if b == nil {
				return fs.ErrNotExist
			}
			data := b.Get(chunkKey(r.offset))
			if len(data) == 0 || int64(len(data)) > r.left {
				return io.ErrUnexpectedEOF
			}
			n := copy(dst, data)
			r.buffer = bytes.Clone(data[n:])
			r.offset += int64(len(data))
			r.left -= int64(len(data))
			dst = dst[:n]
			return nil
		}); err != nil {
			return 0, err
		}
		return len(dst), nil
	}
	n := copy(dst, r.buffer)
	r.buffer = r.buffer[n:]
	return n, nil
}

func (r *spoolReader) Close() error { return nil }

// removePart must be called with the spool mutex held.
func (w *Writer) removePart(p *Part) error {
	if p.legacyName != "" {
		for _, suffix := range []string{".gz", ".json"} {
			if err := os.Remove(filepath.Join(w.dir, p.legacyName+suffix)); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
	} else if p.Committed > 0 {
		if err := w.spool.Update(func(tx *bolt.Tx) error {
			return tx.Bucket(spoolParts).DeleteBucket(p.storageKey())
		}); err != nil {
			return err
		}
	}
	key := p.sessionKey()
	delete(w.parts[key], p.Start)
	if len(w.parts[key]) == 0 {
		delete(w.parts, key)
	}
	return nil
}
