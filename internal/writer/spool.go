package writer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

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

	Size            int64 `json:"-"`
	name            string
	file            *os.File
	rotated, closed bool
}

func (p *Part) close() {
	if p.file != nil {
		_ = p.file.Close()
		p.file = nil
	}
	p.closed = true
}

func (w *Writer) openPart(project, sid string, sessionStart, now time.Time) (*Part, error) {
	for start := now.UnixMilli(); ; start++ {
		name := sid + "." + strconv.FormatInt(start, 10)
		f, err := os.OpenFile(filepath.Join(w.dir, name+".gz"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if errors.Is(err, fs.ErrExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		p := &Part{Project: project, SID: sid, SessionStart: sessionStart.UnixMilli(), Start: start, name: name, file: f}
		if err := w.persist(p); err != nil {
			p.close()
			_ = os.Remove(filepath.Join(w.dir, name+".gz"))
			return nil, err
		}
		w.parts[name] = p
		return p, nil
	}
}

func (w *Writer) persist(p *Part) error {
	sidecar := filepath.Join(w.dir, p.name+".json")
	f, err := os.OpenFile(sidecar+".tmp", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(sidecar + ".tmp")
	err = json.NewEncoder(f).Encode(p)
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	if err = os.Rename(sidecar+".tmp", sidecar); err != nil {
		return err
	}
	dir, err := os.Open(w.dir)
	if err != nil {
		return err
	}
	return errors.Join(dir.Sync(), dir.Close())
}

func (w *Writer) syncPart(p *Part) error {
	if p.Committed != p.Size {
		if err := p.file.Sync(); err != nil {
			return err
		}
		old := p.Committed
		p.Committed = p.Size
		if err := w.persist(p); err != nil {
			p.Committed = old
			return err
		}
	}
	if p.rotated {
		p.close()
	}
	return nil
}

func (w *Writer) recover() error {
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
		if err != nil || json.Unmarshal(data, &p) != nil || !model.ProjectID.MatchString(p.Project) || !model.SessionID.MatchString(p.SID) ||
			name != fmt.Sprintf("%s.%d", p.SID, p.Start) || p.Committed < 0 || p.SessionStart <= 0 {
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
		if info.Size() != p.Committed {
			if err := os.Truncate(filepath.Join(w.dir, e.Name()), p.Committed); err != nil {
				return err
			}
		}
		p.Size, p.name, p.rotated, p.closed = p.Committed, name, true, true
		w.parts[name] = &p
		if p.Committed == 0 {
			continue
		}
		key := p.Project + "/" + p.SID
		s := w.sessions[key]
		if s == nil {
			s = &session{start: time.UnixMilli(p.SessionStart), last: info.ModTime()}
			w.sessions[key] = s
		}
		s.recoveredSeq, s.recovered, s.bytes = max(s.recoveredSeq, p.LastSeq), true, s.bytes+p.Committed
		if w.shared == nil {
			s.seq, s.seen = s.recoveredSeq, true
		}
		if info.ModTime().After(s.last) {
			s.last = info.ModTime()
		}
	}
	if w.shared != nil {
		// Record what is already on disk before consuming, so a redelivered batch
		// does not store its screen data twice, even after this session expires
		// here or its partition moves to another writer.
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		for key, s := range w.sessions {
			p := kv.RecordingProgress{Started: s.start.UnixMilli(), Bytes: s.bytes, Screen: s.recoveredSeq, Fresh: true}
			if err := w.shared.SaveProgress(ctx, strings.Replace(key, "/", ".", 1), p); err != nil {
				slog.Warn("save recovered recording progress", "session", key, "error", err)
			}
		}
	}
	return nil
}

func (w *Writer) Upload(ctx context.Context) error {
	w.uploadMu.Lock()
	defer w.uploadMu.Unlock()
	w.mu.Lock()
	var parts []*Part
	waiting := make(map[*Part]bool)
	for _, batch := range w.pending {
		if batch.part != nil {
			waiting[batch.part] = true
		}
	}
	for _, p := range w.parts {
		if p.closed && !waiting[p] {
			parts = append(parts, p)
		}
	}
	w.mu.Unlock()
	var result error
	for _, p := range parts {
		if ctx.Err() != nil {
			return errors.Join(result, ctx.Err())
		}
		if err := w.upload(ctx, p); err != nil && !errors.Is(err, kv.ErrBusy) {
			result = errors.Join(result, fmt.Errorf("%s: %w", p.name, err))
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
	if w.parts[p.name] != p {
		w.mu.Unlock()
		return nil
	}
	if deleted {
		defer w.mu.Unlock()
		return w.removePart(p)
	}
	w.mu.Unlock()
	if p.Committed > 0 {
		f, err := os.Open(filepath.Join(w.dir, p.name+".gz"))
		if err != nil {
			return err
		}
		err = w.blobs.Put(ctx, model.BlobKey(time.UnixMilli(p.SessionStart), p.Project, p.SID, p.Start), f, p.Committed)
		_ = f.Close()
		if err != nil {
			return err
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.removePart(p)
}

// removePart must be called with the spool mutex held.
func (w *Writer) removePart(p *Part) error {
	if err := os.Remove(filepath.Join(w.dir, p.name+".gz")); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := os.Remove(filepath.Join(w.dir, p.name+".json")); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	delete(w.parts, p.name)
	return nil
}
