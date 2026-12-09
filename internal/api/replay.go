package api

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
	"webrerun/internal/writer"
)

type remotePart struct {
	writer.LivePart
	URL string
}

type liveSource interface {
	list(context.Context, string, string) []remotePart
	active(context.Context, string, string) bool
	open(context.Context, remotePart) (io.ReadCloser, error)
	purge(context.Context, string, string) error
}

type liveWriters struct {
	store      *kv.Store
	key        string
	partitions int
	http       *http.Client
}

func (l *liveWriters) list(ctx context.Context, project, sid string) []remotePart {
	parts, _ := l.scan(ctx, project, sid)
	return parts
}

func (l *liveWriters) active(ctx context.Context, project, sid string) bool {
	parts, live := l.scan(ctx, project, sid)
	return live || len(parts) > 0
}

func (l *liveWriters) scan(ctx context.Context, project, sid string) ([]remotePart, bool) {
	wait, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	nodes, err := l.store.Nodes.Keys(wait)
	if err != nil {
		return nil, false
	}
	owner := ""
	if lease, err := l.store.Leases.Get(wait, writer.LeaseKey(model.Partition(sid, l.partitions))); err == nil {
		owner = string(lease.Value())
	}
	// The current owner may have moved while its predecessor is still uploading.
	list := make([]remotePart, 0)
	live := false
	var wg sync.WaitGroup
	var mu sync.Mutex
	limit := make(chan struct{}, 8)
	if idx := slices.Index(nodes, owner); idx > 0 {
		nodes[0], nodes[idx] = nodes[idx], nodes[0]
	}
	for _, id := range nodes {
		select {
		case limit <- struct{}{}:
		case <-wait.Done():
			wg.Wait()
			return list, live
		}
		wg.Go(func() {
			defer func() { <-limit }()
			node, err := l.store.Nodes.Get(wait, id)
			if err != nil {
				return
			}
			base := strings.TrimRight(string(node.Value()), "/") + "/internal/live/" + sid
			q := url.Values{"project": {project}}
			res, err := l.getResponse(wait, base+"?"+q.Encode())
			if err != nil {
				return
			}
			defer res.Body.Close()
			if res.Header.Get(writer.LiveSessionHeader) == "true" {
				mu.Lock()
				live = true
				mu.Unlock()
			}
			var parts []writer.LivePart
			if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&parts); err != nil {
				return
			}
			var found []remotePart
			for _, p := range parts {
				if p.Start <= 0 || p.Size <= 0 {
					continue
				}
				q.Set("part", strconv.FormatInt(p.Start, 10))
				found = append(found, remotePart{p, base + "?" + q.Encode()})
			}
			mu.Lock()
			list = append(list, found...)
			mu.Unlock()
		})
	}
	wg.Wait()
	return list, live
}

func (l *liveWriters) purge(ctx context.Context, project, sid string) error {
	call, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	nodes, err := l.store.Nodes.Keys(call)
	if errors.Is(err, jetstream.ErrNoKeysFound) {
		return nil
	}
	if err != nil {
		return err
	}
	q := url.Values{"project": {project}}
	var group sync.WaitGroup
	var mu sync.Mutex
	var result error
	for _, id := range nodes {
		group.Go(func() {
			if err := l.purgeNode(call, id, sid, q.Encode()); err != nil {
				mu.Lock()
				result = errors.Join(result, err)
				mu.Unlock()
			}
		})
	}
	group.Wait()
	return result
}

func (l *liveWriters) purgeNode(ctx context.Context, id, sid, query string) error {
	node, err := l.store.Nodes.Get(ctx, id)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	address := strings.TrimRight(string(node.Value()), "/") + "/internal/live/" + sid + "?" + query
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, address, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Wr-Internal-Key", l.key)
	res, err := l.http.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != 204 {
		return fmt.Errorf("purge writer spool: HTTP %d", res.StatusCode)
	}
	return nil
}

func (l *liveWriters) getResponse(ctx context.Context, address string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Wr-Internal-Key", l.key)
	res, err := l.http.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != 200 {
		res.Body.Close()
		if res.StatusCode == 404 {
			return nil, fs.ErrNotExist
		}
		return nil, fmt.Errorf("live writer HTTP %d", res.StatusCode)
	}
	return res, nil
}

func (l *liveWriters) open(ctx context.Context, p remotePart) (io.ReadCloser, error) {
	res, err := l.getResponse(ctx, p.URL)
	if err != nil {
		return nil, err
	}
	return res.Body, nil
}

type replayPart struct {
	start  int64
	key    string
	live   *remotePart
	stored bool
}

func (d *Data) replayParts(ctx context.Context, s Session) ([]replayPart, error) {
	start := time.UnixMilli(s.StartedAt)
	parts := map[int64]replayPart{}
	if d.writers != nil {
		for _, p := range d.writers.list(ctx, s.Project, s.SID) {
			old := parts[p.Start]
			if old.live == nil || old.live.Size < p.Size {
				parts[p.Start] = replayPart{p.Start, model.BlobKey(start, s.Project, s.SID, p.Start), &p, false}
			}
		}
	}
	stored, err := d.blobs.List(ctx, model.BlobPrefix(start, s.Project, s.SID))
	if err != nil {
		return nil, err
	}
	for _, obj := range stored {
		base := path.Base(obj.Key)
		if !strings.HasSuffix(base, ".gz") {
			continue
		}
		stamp, err := strconv.ParseInt(strings.TrimSuffix(base, ".gz"), 10, 64)
		if err != nil || stamp <= 0 {
			continue
		}
		p := parts[stamp]
		parts[stamp] = replayPart{stamp, obj.Key, p.live, true}
	}
	ordered := make([]replayPart, 0, len(parts))
	for _, p := range parts {
		ordered = append(ordered, p)
	}
	slices.SortFunc(ordered, func(a, b replayPart) int {
		if a.start < b.start {
			return -1
		}
		if a.start > b.start {
			return 1
		}
		return 0
	})
	return ordered, nil
}

func (d *Data) openPart(ctx context.Context, p replayPart) (io.ReadCloser, error) {
	if p.stored {
		r, err := d.blobs.Get(ctx, p.key)
		if err == nil || p.live == nil {
			return r, err
		}
	}
	r, err := d.writers.open(ctx, *p.live)
	if err == nil {
		return r, nil
	}
	return d.blobs.Get(ctx, p.key)
}

func (d *Data) events(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	s, err := d.lookup(ctx, r.PathValue("project"), r.PathValue("sid"))
	if err != nil {
		reply(w, err)
		return
	}
	parts, err := d.replayParts(ctx, s)
	if err != nil {
		reply(w, err)
		return
	}
	var first io.ReadCloser
	if len(parts) > 0 {
		first, err = d.openPart(ctx, parts[0])
		if err != nil {
			httpx.Error(w, 502, "recording storage unavailable")
			return
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := io.WriteString(w, "["); err != nil {
		if first != nil {
			first.Close()
		}
		return
	}
	count := 0
	for idx, p := range parts {
		source := first
		if idx != 0 {
			source, err = d.openPart(ctx, p)
			if err != nil {
				slog.Warn("open replay part", "start", p.start, "error", err)
				return
			}
		}
		err = writeMembers(ctx, w, source, &count)
		source.Close()
		if err != nil {
			slog.Warn("stream replay part", "start", p.start, "error", err)
			return
		}
		_ = http.NewResponseController(w).Flush()
	}
	_, _ = io.WriteString(w, "]")
}

func writeMembers(ctx context.Context, w io.Writer, source io.Reader, count *int) error {
	input := bufio.NewReaderSize(source, 32<<10)
	magic := []byte{0x1f, 0x8b, 0x08}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		header, err := input.Peek(3)
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if !bytes.Equal(header, magic) {
			_, _ = input.Discard(1)
			continue
		}
		z, err := gzip.NewReader(input)
		if err != nil {
			continue
		}
		z.Multistream(false)
		data, err := io.ReadAll(io.LimitReader(z, maxReplayMember+1))
		z.Close()
		if err != nil || len(data) > maxReplayMember {
			continue
		}
		var events []json.RawMessage
		if json.Unmarshal(data, &events) != nil {
			continue
		}
		for _, event := range events {
			if *count >= maxReplayEvents {
				return errors.New("recording has too many events")
			}
			if *count > 0 {
				if _, err := io.WriteString(w, ","); err != nil {
					return err
				}
			}
			if _, err := w.Write(event); err != nil {
				return err
			}
			*count++
		}
	}
}
