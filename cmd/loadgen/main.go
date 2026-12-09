// Command loadgen measures WebRerun ingest using synthetic, browser-shaped batches.
package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"time"

	"webrerun/internal/model"
)

type result struct {
	elapsed time.Duration
	status  string
}

type benchmark struct {
	ingest            url.URL
	origin, key       string
	sessions, batches int
	interval, target  time.Duration
	forwardedClients  bool
}

func main() {
	flagSet := flag.NewFlagSet("loadgen", flag.ExitOnError)
	address := flagSet.String("url", "http://localhost:8080", "public WebRerun ingest origin")
	origin := flagSet.String("origin", "http://localhost:8090", "allowed recording origin")
	sessions := flagSet.Int("sessions", 1000, "number of concurrent browser sessions")
	batches := flagSet.Int("batches", 6, "batches per session")
	interval := flagSet.Duration("interval", 10*time.Second, "time between each session's batches")
	target := flagSet.Duration("p99", 200*time.Millisecond, "p99 latency threshold")
	proxy := flagSet.Bool("simulate-proxy", false, "simulate distinct client addresses through a trusted proxy on loopback")
	flagSet.Parse(os.Args[1:])
	u, err := url.Parse(*address)
	key := os.Getenv("WR_PROJECT_KEY")
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || !model.ProjectKey.MatchString(key) ||
		*sessions <= 0 || *sessions > 100_000 || *batches <= 0 || *batches > 1000 || *interval <= 0 || *interval > time.Hour || *target <= 0 {
		fmt.Fprintln(os.Stderr, "Specify a valid ingest URL and load settings, and put the project key in WR_PROJECT_KEY.")
		os.Exit(2)
	}
	host := u.Hostname()
	if *proxy && host != "localhost" && !net.ParseIP(host).IsLoopback() {
		fmt.Fprintln(os.Stderr, "Proxy simulation requires a loopback destination.")
		os.Exit(2)
	}
	u.Path, u.RawPath, u.RawQuery, u.Fragment = "/v1/ingest", "", "", ""
	cfg := benchmark{*u, *origin, key, *sessions, *batches, *interval, *target, *proxy}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := cfg.run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func (b benchmark) run(ctx context.Context) error {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConns = 256
	transport.MaxIdleConnsPerHost = 256
	transport.MaxConnsPerHost = 512
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var clients sync.WaitGroup
	results := make(chan result, min(b.sessions, 1024))
	start := time.Now()
	for i := range b.sessions {
		clients.Go(func() {
			delay := b.interval * time.Duration(i) / time.Duration(b.sessions)
			b.session(ctx, client, i, start.Add(delay), results)
		})
	}
	go func() { clients.Wait(); close(results) }()
	timings := make([]time.Duration, 0, min(b.sessions*b.batches, 100_000))
	failures := map[string]int{}
	for r := range results {
		if r.status == "" {
			timings = append(timings, r.elapsed)
		} else {
			failures[r.status]++
		}
	}
	slices.Sort(timings)
	totalFailures := b.sessions*b.batches - len(timings)
	p99 := percentile(timings, 99)
	fmt.Printf("sessions=%d accepted=%d failures=%d elapsed=%s p50=%s p95=%s p99=%s max=%s\n",
		b.sessions, len(timings), totalFailures, time.Since(start).Round(time.Millisecond),
		percentile(timings, 50), percentile(timings, 95), p99, percentile(timings, 100))
	if len(failures) > 0 {
		fmt.Printf("failure categories: %v\n", failures)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if totalFailures > 0 {
		return errors.New("one or more requests failed")
	}
	if p99 >= b.target {
		return fmt.Errorf("p99 %s did not meet the %s target", p99, b.target)
	}
	return nil
}

func (b benchmark) session(ctx context.Context, client *http.Client, i int, start time.Time, results chan<- result) {
	var bytes [16]byte
	rand.Read(bytes[:])
	sid := hex.EncodeToString(bytes[:])
	for seq := range b.batches {
		deadline := start.Add(time.Duration(seq) * b.interval)
		timer := time.NewTimer(time.Until(deadline))
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		n, body, err := payload(time.Now(), seq, b.origin, i)
		if err != nil {
			results <- result{status: "encode"}
			continue
		}
		results <- b.send(ctx, client, i, sid, seq, start.UnixMilli(), n, body)
	}
}

func (b benchmark) send(ctx context.Context, client *http.Client, i int, sid string, seq int, start int64, metaLen int, body []byte) result {
	u := b.ingest
	u.RawQuery = url.Values{"k": {b.key}, "s": {sid}, "n": {strconv.Itoa(seq)}, "m": {strconv.Itoa(metaLen)}, "t": {strconv.FormatInt(start, 10)}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.String(), bytes.NewReader(body))
	if err != nil {
		return result{status: "build request"}
	}
	req.Header.Set("Content-Type", "text/plain")
	req.Header.Set("Origin", b.origin)
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
	if b.forwardedClients {
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("198.%d.%d.%d", 18+(i>>16), byte(i>>8), byte(i)))
	}
	begin := time.Now()
	res, err := client.Do(req)
	elapsed := time.Since(begin)
	if err != nil {
		return result{elapsed, "transport"}
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
	if res.StatusCode != http.StatusAccepted {
		return result{elapsed, http.StatusText(res.StatusCode)}
	}
	return result{elapsed, ""}
}

func percentile(sorted []time.Duration, percent int) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	return sorted[(len(sorted)*percent+99)/100-1]
}

type event struct {
	Type      int   `json:"type"`
	Timestamp int64 `json:"timestamp"`
	Data      any   `json:"data"`
}

var gzipPool = sync.Pool{New: func() any {
	z, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return z
}}

func payload(now time.Time, seq int, origin string, visitor int) (int, []byte, error) {
	ts := now.UnixMilli()
	page := origin + "/demo"
	meta := model.Meta{
		URL: page, Title: "load test fixture", Width: 1440, Height: 900,
		User:    model.User{ID: fmt.Sprintf("load-user-%d", visitor), Name: "Load Test"},
		Logs:    []model.Log{{TS: ts, Level: "info", Message: "Synthetic browser interaction"}},
		Network: []model.Request{{TS: ts, Method: "GET", URL: origin + "/demo/data", Status: 200, Duration: 25, Size: 4096}},
	}
	events := []event{}
	if seq == 0 {
		meta.Pages = []model.Page{{TS: ts, URL: page, Title: meta.Title}}
		document := map[string]any{"type": 0, "id": 1, "childNodes": []any{
			map[string]any{"type": 2, "id": 2, "tagName": "html", "attributes": map[string]string{}, "childNodes": []any{
				map[string]any{"type": 2, "id": 3, "tagName": "body", "attributes": map[string]string{}, "childNodes": []any{
					map[string]any{"type": 3, "id": 4, "textContent": "WebRerun load test"},
				}},
			}},
		}}
		events = append(events, event{4, ts, map[string]any{"href": page, "width": 1440, "height": 900}},
			event{2, ts, map[string]any{"node": document, "initialOffset": map[string]int{"top": 0, "left": 0}}})
	}
	events = append(events, event{3, ts, map[string]any{"source": 2, "type": 2, "id": 3, "x": 150 + visitor%100, "y": 200}})
	var out bytes.Buffer
	z := gzipPool.Get().(*gzip.Writer)
	defer func() {
		z.Reset(io.Discard)
		gzipPool.Put(z)
	}()
	z.Reset(&out)
	if err := json.NewEncoder(z).Encode(meta); err != nil {
		return 0, nil, err
	}
	if err := z.Close(); err != nil {
		return 0, nil, err
	}
	length := out.Len()
	z.Reset(&out)
	if err := json.NewEncoder(z).Encode(events); err != nil {
		return 0, nil, err
	}
	if err := z.Close(); err != nil {
		return 0, nil, err
	}
	return length, out.Bytes(), nil
}
