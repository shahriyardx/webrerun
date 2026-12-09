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
	bolt "go.etcd.io/bbolt"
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
	spool    *bolt.DB

	mu           sync.Mutex
	parts        map[string]map[int64]*Part
	sessions     map[string]*session
	pending      []pending
	pendingBytes int
	rows         map[string][]any
	rowCount     int
	rowBytes     int
	chunks       map[string]chunk // in-flight ClickHouse insert per table, kept for exact retries
	uploadMu     sync.Mutex
	indexMu      sync.Mutex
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
	key         string
	progress    *kv.RecordingProgress
	msg         jetstream.Msg
	part        *Part
	rows        map[string][]any
	metaLen     int
	offset, end int64
}

func New(dir string, blobs blob.Store, index Index, settings func() kv.Settings, shared *kv.Store) (*Writer, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	spool, err := openSpool(dir)
	if err != nil {
		return nil, err
	}
	w := &Writer{shared: shared, dir: dir, blobs: blobs, index: index, settings: settings, spool: spool, parts: map[string]map[int64]*Part{}, sessions: map[string]*session{}, rows: map[string][]any{}, chunks: map[string]chunk{}}
	if err := w.recover(); err != nil {
		_ = spool.Close()
		return nil, err
	}
	return w, nil
}

func (w *Writer) Close() { _ = w.spool.Close() }

func (w *Writer) Seal() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, s := range w.sessions {
		w.rotate(s)
	}
}

func (w *Writer) Run(ctx context.Context, input <-chan jetstream.Msg) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var messages [128]jetstream.Msg
	batchesSinceFlush := 0
	for {
		select {
		case msg, ok := <-input:
			if !ok {
				w.flush(ctx, time.Now())
				return
			}
			batch := append(messages[:0], msg)
			batchBytes := len(msg.Data())
		drain:
			for len(batch) < len(messages) && batchBytes < 8<<20 {
				select {
				case next, open := <-input:
					if !open {
						break drain
					}
					batch = append(batch, next)
					batchBytes += len(next.Data())
				default:
					break drain
				}
			}
			flushBytes := w.acceptBatch(ctx, time.Now(), batch)
			batchesSinceFlush += len(batch)
			clear(batch)
			if flushBytes || batchesSinceFlush >= 4096 {
				w.flush(ctx, time.Now())
				batchesSinceFlush = 0
			}
		case now := <-tick.C:
			w.flush(ctx, now)
			batchesSinceFlush = 0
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

type incomingBatch struct {
	msg          jetstream.Msg
	key, project string
	sid          string
	seq          uint64
	start        int64
	metaLen      int
	loadProgress bool
	progress     kv.RecordingProgress
	found        bool
	deleted      bool
	err          error
}

func (w *Writer) acceptBatch(ctx context.Context, now time.Time, messages []jetstream.Msg) bool {
	settings := w.settings()
	w.mu.Lock()
	defer w.mu.Unlock()
	batches := make([]incomingBatch, 0, len(messages))
	for _, msg := range messages {
		h, d := msg.Headers(), msg.Data()
		_, sid, _ := strings.Cut(strings.TrimPrefix(msg.Subject(), "rec."), ".")
		project := h.Get("Wr-Project")
		seq, se := strconv.ParseUint(h.Get("Wr-Seq"), 10, 53)
		start, te := strconv.ParseInt(h.Get("Wr-Started"), 10, 64)
		n, ne := strconv.Atoi(h.Get("Wr-Meta-Len"))
		if !model.SessionID.MatchString(sid) || !model.ProjectID.MatchString(project) || se != nil || te != nil || ne != nil ||
			start < now.Add(-settings.Retention()).UnixMilli() || start > now.Add(model.MaxClockSkew).UnixMilli() ||
			len(d) > model.MaxBatch || n < 2 || n > len(d)-2 || !model.GzipMagic(d[n:]) {
			_ = msg.Term()
			continue
		}
		key := project + "/" + sid
		s := w.sessions[key]
		batches = append(batches, incomingBatch{msg: msg, key: key, project: project, sid: sid, seq: seq, start: start, metaLen: n,
			loadProgress: s == nil || !s.progressLoaded})
	}
	if w.shared != nil {
		// Read shared state concurrently. Apply deliveries in input order while
		// still holding the spool lock so a local purge cannot race these reads.
		parallel(len(batches), func(i int) {
			b := &batches[i]
			call, cancel := context.WithTimeout(ctx, time.Second)
			defer cancel()
			b.deleted, b.err = w.shared.Deleted(call, b.project, b.sid)
			if b.err == nil && !b.deleted && b.loadProgress {
				b.progress, b.found, b.err = w.shared.Progress(call, b.project, b.sid)
			}
		})
	}
	before := w.pendingBytes
	for _, b := range batches {
		w.acceptPrepared(b, now, settings)
	}
	return w.pendingBytes > before && w.pendingBytes >= 16<<20
}

func (w *Writer) acceptPrepared(batch incomingBatch, now time.Time, settings kv.Settings) {
	msg, project, sid, seq, start, n := batch.msg, batch.project, batch.sid, batch.seq, batch.start, batch.metaLen
	h, d := msg.Headers(), msg.Data()
	key := batch.key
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
	if batch.err != nil {
		retry()
		return
	}
	if batch.deleted {
		_ = msg.Term()
		return
	}
	if !s.progressLoaded && w.shared != nil {
		if progress := batch.progress; batch.found {
			s.start = time.UnixMilli(progress.Started)
			s.bytes = max(s.bytes, progress.Bytes)
			if !progress.Fresh {
				s.seq, s.seen = progress.Seq, true
			}
			// Screen data up to progress.Screen is already in a spool part on some node.
			if progress.Screen > s.recoveredSeq || !s.recovered && progress.Fresh && progress.Bytes > 0 {
				s.recovered, s.recoveredSeq = true, progress.Screen
			}
		}
		s.progressLoaded = true
	}
	if !s.start.Equal(started) {
		_ = msg.Term()
		return
	}
	if s.seen && seq <= s.seq {
		// Duplicates wait for the same durable write as the original batch.
		for i := len(w.pending) - 1; i >= 0; i-- {
			original := w.pending[i]
			if original.msg.Subject() == msg.Subject() && original.msg.Headers().Get("Wr-Project") == project &&
				original.msg.Headers().Get("Wr-Seq") == h.Get("Wr-Seq") {
				if w.pendingBytes+len(d) > maxPendingBytes {
					_ = msg.NakWithDelay(2 * time.Second)
					return
				}
				w.pending = append(w.pending, pending{msg: msg, key: key, part: original.part, end: original.end})
				w.pendingBytes += len(d)
				return
			}
		}
		_ = msg.Ack()
		return
	}
	if w.pendingBytes+len(d) > maxPendingBytes {
		retry()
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
			s.part = w.openPart(project, sid, started, now)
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
	p := pending{msg: msg, key: key, progress: progress, part: part, rows: rows}
	if part != nil {
		p.metaLen, p.offset, p.end = n, part.Size-stored, part.Size
	}
	w.pending = append(w.pending, p)
	w.pendingBytes += len(d)
	s.last, s.seq, s.seen, s.bytes, s.blockedSet = now, seq, true, s.bytes+stored, false
}

func (w *Writer) rotate(s *session) {
	p := s.part
	if p == nil {
		return
	}
	p.closed = true
	s.part = nil
}

func (w *Writer) flush(ctx context.Context, now time.Time) {
	w.indexMu.Lock()
	defer w.indexMu.Unlock()
	w.mu.Lock()
	w.checkpoint(now)
	ready := w.savePendingProgress(ctx)
	remaining := w.pending[:0]
	for i, batch := range w.pending {
		if !ready[i] {
			remaining = append(remaining, batch)
			continue
		}
		w.pendingBytes -= len(batch.msg.Data())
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

func (w *Writer) savePendingProgress(ctx context.Context) []bool {
	type sessionBatches struct {
		key      string
		indexes  []int
		progress *kv.RecordingProgress
		blocked  bool
	}
	byKey := make(map[string]*sessionBatches)
	var groups []*sessionBatches
	for i, b := range w.pending {
		s := byKey[b.key]
		if s == nil {
			s = &sessionBatches{key: b.key}
			byKey[b.key] = s
			groups = append(groups, s)
		}
		if b.part != nil && b.end > b.part.Committed {
			s.blocked = true
		}
		if !s.blocked {
			s.indexes = append(s.indexes, i)
			if b.progress != nil {
				s.progress = b.progress
			}
		}
	}
	ready := make([]bool, len(w.pending))
	parallel(len(groups), func(i int) {
		s := groups[i]
		if w.shared != nil && s.progress != nil {
			call, cancel := context.WithTimeout(ctx, time.Second)
			err := w.shared.SaveProgress(call, strings.Replace(s.key, "/", ".", 1), *s.progress)
			cancel()
			if err != nil {
				slog.Warn("save recording sequence", "error", err)
				return
			}
		}
		for _, j := range s.indexes {
			_ = w.pending[j].msg.Ack()
			ready[j] = true
		}
	})
	return ready
}

func parallel(count int, work func(int)) {
	if count <= 1 {
		if count == 1 {
			work(0)
		}
		return
	}
	var group sync.WaitGroup
	workers := min(count, 32)
	for worker := range workers {
		group.Go(func() {
			for i := worker; i < count; i += workers {
				work(i)
			}
		})
	}
	group.Wait()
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
	maxPendingBytes  = 64 << 20  // Full JetStream messages retained until the next checkpoint.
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
