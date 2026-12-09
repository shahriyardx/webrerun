package writer

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mileusna/useragent"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type Index interface {
	Insert(context.Context, string, []any) error
}

type Writer struct {
	dir      string
	blobs    blob.Store
	index    Index
	settings func() kv.Settings
	shared   *kv.Store

	mu       sync.Mutex
	parts    map[string]*Part
	sessions map[string]*session
	pending  []pending
	rows     map[string][]any
	rowCount int
	rowBytes int
	chunks   map[string]chunk // in-flight ClickHouse insert per table, kept for exact retries
	uploadMu sync.Mutex
	indexMu  sync.Mutex
}

type session struct {
	progressLoaded, recovered bool
	recoveredSeq              uint64
	part                      *Part
	start, last               time.Time
	seq, blocked              uint64
	seen, blockedSet          bool
	bytes                     int64
}

type pending struct {
	key      string
	progress *kv.RecordingProgress
	msg      jetstream.Msg
	part     *Part
	rows     map[string][]any
}

func New(dir string, blobs blob.Store, index Index, settings func() kv.Settings, shared *kv.Store) (*Writer, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	w := &Writer{shared: shared, dir: dir, blobs: blobs, index: index, settings: settings, parts: map[string]*Part{}, sessions: map[string]*session{}, rows: map[string][]any{}, chunks: map[string]chunk{}}
	return w, w.recover()
}

func (w *Writer) Close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, p := range w.parts {
		p.close()
	}
}

func (w *Writer) Run(ctx context.Context, input <-chan jetstream.Msg) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case msg, ok := <-input:
			if !ok {
				return
			}
			w.accept(ctx, msg, time.Now())
		case now := <-tick.C:
			w.flush(ctx, now)
		case <-ctx.Done():
			final, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			w.flush(final, time.Now())
			return
		}
	}
}

func (w *Writer) RunUploads(ctx context.Context) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		if err := w.Upload(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("upload spool", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func metadata(b []byte) (model.Meta, error) {
	var m model.Meta
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return m, err
	}
	defer z.Close()
	data, err := io.ReadAll(io.LimitReader(z, model.MaxMeta+1))
	if err != nil {
		return m, err
	}
	if len(data) > model.MaxMeta {
		return m, errors.New("metadata exceeds limit")
	}
	return m, json.Unmarshal(data, &m)
}

func (w *Writer) accept(ctx context.Context, msg jetstream.Msg, now time.Time) {
	h, d := msg.Headers(), msg.Data()
	_, sid, _ := strings.Cut(strings.TrimPrefix(msg.Subject(), "rec."), ".")
	project := h.Get("Wr-Project")
	seq, se := strconv.ParseUint(h.Get("Wr-Seq"), 10, 53)
	start, te := strconv.ParseInt(h.Get("Wr-Started"), 10, 64)
	n, ne := strconv.Atoi(h.Get("Wr-Meta-Len"))
	settings := w.settings()
	if !model.SessionID.MatchString(sid) || !model.ProjectID.MatchString(project) || se != nil || te != nil || ne != nil ||
		start < now.Add(-settings.Retention()).UnixMilli() || start > now.Add(model.MaxClockSkew).UnixMilli() ||
		len(d) > model.MaxBatch || n < 2 || n > len(d)-2 || !model.GzipMagic(d[n:]) {
		_ = msg.Term()
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	key := project + "/" + sid
	s := w.sessions[key]
	started := time.UnixMilli(start)
	if s == nil {
		s = &session{start: started, last: now}
		w.sessions[key] = s
	}
	// retry NAKs this batch and holds back every later batch of the session, so a
	// later batch cannot advance the sequence and make this one look like a duplicate.
	retry := func() {
		if !s.blockedSet || seq < s.blocked {
			s.blocked, s.blockedSet = seq, true
		}
		s.last = now
		_ = msg.NakWithDelay(2 * time.Second)
	}
	if w.shared != nil {
		call, cancel := context.WithTimeout(ctx, time.Second)
		deleted, err := w.shared.Deleted(call, project, sid)
		cancel()
		if err != nil {
			retry()
			return
		}
		if deleted {
			_ = msg.Term()
			return
		}
	}
	if !s.progressLoaded && w.shared != nil {
		call, cancel := context.WithTimeout(ctx, time.Second)
		progress, found, err := w.shared.Progress(call, project, sid)
		cancel()
		if err != nil {
			retry()
			return
		}
		if found {
			s.start = time.UnixMilli(progress.Started)
			s.bytes = max(s.bytes, progress.Bytes)
			if !progress.Fresh {
				s.seq, s.seen = progress.Seq, true
			}
			// Screen data up to progress.Screen is already in a spool part on some node.
			if progress.Screen > s.recoveredSeq {
				s.recovered, s.recoveredSeq = true, progress.Screen
			}
		}
		s.progressLoaded = true
	}
	if !s.start.Equal(started) {
		_ = msg.Term()
		return
	}
	if s != nil && s.seen && seq <= s.seq {
		// Duplicates wait for the same durable write as the original batch.
		for i := len(w.pending) - 1; i >= 0; i-- {
			original := w.pending[i]
			if original.msg.Subject() == msg.Subject() && original.msg.Headers().Get("Wr-Project") == project &&
				original.msg.Headers().Get("Wr-Seq") == h.Get("Wr-Seq") {
				w.pending = append(w.pending, pending{msg: msg, key: key, part: original.part})
				return
			}
		}
		_ = msg.Ack()
		return
	}
	meta, err := metadata(d[:n])
	if err != nil || len(meta.Logs)+len(meta.Network)+len(meta.Pages) > model.MaxBatchRows {
		_ = msg.Term()
		return
	}
	if w.shared != nil {
		projectSettings, ok := w.shared.Project(project)
		if !ok || !projectSettings.NetworkBodies {
			for i := range meta.Network {
				meta.Network[i].RequestBody, meta.Network[i].ResponseBody = "", ""
			}
		}
	}
	if s.blockedSet && seq > s.blocked {
		_ = msg.NakWithDelay(2 * time.Second)
		return
	}
	stored := int64(0)
	events := d[n:]
	rows := makeRows(meta, project, sid, started, now, h.Get("Wr-UA"), 0)
	size := 0
	for _, group := range rows {
		for _, r := range group {
			size += rowSize(r)
		}
	}
	if w.rowCount+len(meta.Logs)+len(meta.Network)+len(meta.Pages)+1 > maxBufferedRows || w.rowBytes+size > maxBufferedBytes {
		retry()
		return
	}
	screenOnDisk := s.recovered && seq <= s.recoveredSeq
	capBytes := int64(settings.SessionMB) << 20
	if !screenOnDisk && s.bytes+int64(len(events)) > capBytes {
		// Once one batch is over the cap, store no more screen data for this session.
		// Storing a later, smaller batch would leave a hole that breaks the replay.
		s.bytes = capBytes
	}
	if !screenOnDisk && s.bytes+int64(len(events)) <= capBytes {
		if s.part != nil && (now.Sub(time.UnixMilli(s.part.Start)) >= time.Duration(settings.PartMinutes)*time.Minute ||
			s.part.Size+int64(len(events)) > int64(settings.PartMB)<<20) {
			w.rotate(s)
		}
		if s.part == nil {
			s.part, err = w.openPart(project, sid, started, now)
		}
		if err == nil {
			_, err = s.part.file.Write(events)
			if err != nil {
				if e := s.part.file.Truncate(s.part.Size); e != nil {
					slog.Error("truncate partial write", "error", e)
				}
				_, _ = s.part.file.Seek(0, io.SeekEnd)
			}
		}
		if err != nil {
			s.last = now
			s.blocked, s.blockedSet = seq, true
			slog.Warn("write spool", "error", err)
			_ = msg.NakWithDelay(2 * time.Second)
			return
		}
		stored = int64(len(events))
		s.part.Size += stored
		s.part.LastSeq = seq
	}
	indexedBytes := stored
	if screenOnDisk {
		indexedBytes = int64(len(events))
	}
	rows["sessions"][0] = withBytes(rows["sessions"][0], indexedBytes)
	for _, group := range rows {
		w.rowCount += len(group)
	}
	w.rowBytes += size
	var part *Part
	if stored > 0 {
		part = s.part
	}
	progress := &kv.RecordingProgress{Started: start, Seq: seq, Bytes: s.bytes + stored}
	w.pending = append(w.pending, pending{msg: msg, key: key, progress: progress, part: part, rows: rows})
	s.last, s.seq, s.seen, s.bytes, s.blockedSet = now, seq, true, s.bytes+stored, false
}

func (w *Writer) rotate(s *session) {
	p := s.part
	if p == nil {
		return
	}
	p.rotated = true
	if p.Committed == p.Size {
		p.close()
	}
	s.part = nil
}

func (w *Writer) flush(ctx context.Context, now time.Time) {
	w.indexMu.Lock()
	defer w.indexMu.Unlock()
	w.mu.Lock()
	syncResults := map[*Part]bool{}
	remaining := w.pending[:0]
	blocked := map[string]bool{}
	for _, batch := range w.pending {
		if blocked[batch.key] {
			remaining = append(remaining, batch)
			continue
		}
		if p := batch.part; p != nil {
			good, attempted := syncResults[p]
			if !attempted {
				err := w.syncPart(p)
				good = err == nil
				syncResults[p] = good
				if err != nil {
					slog.Warn("sync recording spool", "error", err)
				}
			}
			if !good {
				blocked[batch.key] = true
				remaining = append(remaining, batch)
				continue
			}
		}
		if w.shared != nil && batch.progress != nil {
			call, cancel := context.WithTimeout(ctx, time.Second)
			err := w.shared.SaveProgress(call, strings.Replace(batch.key, "/", ".", 1), *batch.progress)
			cancel()
			if err != nil {
				blocked[batch.key] = true
				remaining = append(remaining, batch)
				slog.Warn("save recording sequence", "error", err)
				continue
			}
		}
		_ = batch.msg.Ack()
		for name, group := range batch.rows {
			w.rows[name] = append(w.rows[name], group...)
		}
	}
	clear(w.pending[len(remaining):])
	w.pending = remaining
	settings := w.settings()
	for key, s := range w.sessions {
		if now.Sub(s.last) > settings.Idle()+time.Minute {
			w.rotate(s)
			delete(w.sessions, key)
		} else if s.part != nil && (now.Sub(time.UnixMilli(s.part.Start)) >= time.Duration(settings.PartMinutes)*time.Minute || s.part.Size >= int64(settings.PartMB)<<20) {
			w.rotate(s)
		}
	}
	w.mu.Unlock()

	// Run index writes outside the spool mutex so live playback stays available.
	for _, table := range []string{"logs", "network", "pageviews", "sessions"} {
		group := w.rows[table]
		for len(group) > 0 {
			// A timed-out insert may have been committed. Retry the same rows with the
			// same token, so ClickHouse drops the second copy.
			c, ok := w.chunks[table]
			if !ok {
				c = chunk{n: min(len(group), 2000), token: randomToken()}
				w.chunks[table] = c
			}
			call, cancel := context.WithTimeout(ch.WithDedupToken(ctx, c.token), 5*time.Second)
			err := w.index.Insert(call, table, group[:c.n])
			cancel()
			if err != nil {
				slog.Warn("index recording batch", "table", table, "error", err)
				break
			}
			delete(w.chunks, table)
			w.rowCount -= c.n
			for _, r := range group[:c.n] {
				w.rowBytes -= rowSize(r)
			}
			clear(group[:c.n])
			group = group[c.n:]
		}
		if len(group) == 0 {
			delete(w.rows, table)
		} else {
			w.rows[table] = group
		}
	}
}

func makeRows(m model.Meta, project, sid string, start, now time.Time, ua string, bytes int64) map[string][]any {
	key := ch.Key{Project: project, SID: sid}
	device := useragent.Parse(ua)
	kind := "desktop"
	switch {
	case device.Bot:
		kind = "bot"
	case device.Tablet:
		kind = "tablet"
	case device.Mobile:
		kind = "mobile"
	}
	row := ch.Session{Key: key, Start: ch.Date(start), LastSeen: ch.Date(now), UserID: cut(m.User.ID, 256), Name: cut(m.User.Name, 256), Email: cut(m.User.Email, 256),
		Browser: device.Name, OS: device.OS, Device: kind, Width: m.Width, Height: m.Height, Pages: uint64(len(m.Pages)), Bytes: uint64(bytes), URLs: []string{}}
	if row.UserID != "" {
		row.IDs = []string{row.UserID}
	}
	if row.Email != "" {
		row.Emails = []string{row.Email}
	}
	rows := map[string][]any{}
	clock := func(ms int64) string {
		if ms < start.UnixMilli() || ms > now.UnixMilli() {
			return ch.Date(now)
		}
		return ch.Date(time.UnixMilli(ms))
	}
	for _, log := range m.Logs {
		if log.Level == "error" {
			row.Errors++
		}
		rows["logs"] = append(rows["logs"], ch.Log{Key: key, TS: clock(log.TS), Level: log.Level, Message: cut(log.Message, maxMessage)})
	}
	for _, req := range m.Network {
		if req.Status == 0 || req.Status >= 400 {
			row.Failed++
		}
		rows["network"] = append(rows["network"], ch.Network{Key: key, TS: clock(req.TS), Method: cut(req.Method, 16), URL: cut(req.URL, maxURL), Status: req.Status,
			Duration: req.Duration, Size: req.Size, Error: cut(req.Error, maxMessage), RequestBody: cut(req.RequestBody, maxBody), ResponseBody: cut(req.ResponseBody, maxBody)})
	}
	seen := map[string]bool{}
	for _, page := range m.Pages {
		if page.URL != "" && !seen[page.URL] {
			row.URLs = append(row.URLs, cut(page.URL, maxURL))
			seen[page.URL] = true
		}
		rows["pageviews"] = append(rows["pageviews"], ch.Page{Key: key, TS: clock(page.TS), URL: cut(page.URL, maxURL), Title: cut(page.Title, maxMessage)})
	}
	if m.URL != "" && !seen[m.URL] {
		row.URLs = append(row.URLs, cut(m.URL, maxURL))
	}
	rows["sessions"] = []any{row}
	return rows
}

// Limits on text the server stores. The recorder already cuts to these sizes; the
// server cuts again because anyone with the public key can send a batch.
const (
	maxMessage       = 2_000
	maxURL           = 2_000
	maxBody          = 10_000
	maxBufferedRows  = 1_000_000
	maxBufferedBytes = 256 << 20 // ClickHouse retry buffer limit while ClickHouse is down
)

type chunk struct {
	n     int
	token string
}

func randomToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// cut shortens s to at most n bytes without splitting a UTF-8 character.
func cut(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return strings.ToValidUTF8(s[:n], "")
}

func withBytes(r any, b int64) any {
	row := r.(ch.Session)
	row.Bytes = uint64(b)
	return row
}

// rowSize estimates the memory a buffered row holds.
func rowSize(r any) int {
	switch v := r.(type) {
	case ch.Log:
		return 128 + len(v.Message)
	case ch.Network:
		return 128 + len(v.URL) + len(v.Error) + len(v.RequestBody) + len(v.ResponseBody)
	case ch.Page:
		return 128 + len(v.URL) + len(v.Title)
	case ch.Session:
		n := 512 + len(v.UserID) + len(v.Name) + len(v.Email)
		for _, u := range v.URLs {
			n += len(u)
		}
		return n
	}
	return 512
}
