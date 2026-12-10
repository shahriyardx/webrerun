package api

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
	"webrerun/internal/testutil"
)

func TestWriterIndexSurvivesProcessCrash(t *testing.T) {
	binary, natsURL, chURL := os.Getenv("WR_TEST_WRITER_BINARY"), os.Getenv("WR_TEST_NATS_URL"), os.Getenv("WR_TEST_CLICKHOUSE")
	if binary == "" || natsURL == "" || chURL == "" {
		t.Skip("requires WR_TEST_WRITER_BINARY, WR_TEST_NATS_URL, and WR_TEST_CLICKHOUSE")
	}
	ctx := t.Context()
	nc, err := nats.Connect(natsURL)
	if err != nil {
		t.Fatal(err)
	}
	defer nc.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	store, err := kv.Open(ctx, js, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	project, err := store.PutProject(ctx, kv.Project{Name: "crash recovery", Origins: []string{"https://example.test"}, SampleRate: 100})
	if err != nil {
		t.Fatal(err)
	}
	defer store.DeleteProject(ctx, project.ID)
	index, err := ch.Open(chURL)
	if err != nil {
		t.Fatal(err)
	}
	stream, err := js.Stream(ctx, kv.Stream)
	if err != nil {
		t.Fatal(err)
	}

	// The proxy gives the test deterministic boundaries without failpoints in
	// the production writer. Startup schema requests always reach ClickHouse.
	upstream, err := url.Parse(chURL)
	if err != nil {
		t.Fatal(err)
	}
	databasePath := upstream.Path
	upstream.Path = ""
	spool, blobs := t.TempDir(), "file://"+t.TempDir()
	startWriter := func(blockAfterCommit bool) (<-chan struct{}, func()) {
		t.Helper()
		blocked := make(chan struct{}, 1)
		release := make(chan struct{})
		unblock := sync.OnceFunc(func() { close(release) })
		pause := func(r *http.Request) {
			select {
			case blocked <- struct{}{}:
			default:
			}
			select {
			case <-release:
			case <-r.Context().Done():
			}
		}
		proxy := httputil.NewSingleHostReverseProxy(upstream)
		proxy.ModifyResponse = func(res *http.Response) error {
			if blockAfterCommit && res.StatusCode == 200 && strings.HasPrefix(res.Request.URL.Query().Get("query"), "INSERT INTO logs ") {
				pause(res.Request)
				return fmt.Errorf("test intentionally drops the insert response")
			}
			return nil
		}
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			query := r.URL.Query()
			if strings.HasPrefix(query.Get("query"), "INSERT INTO logs ") {
				if !blockAfterCommit {
					pause(r)
					return
				}
				// Force recovery to use the stored index receipt even when
				// ClickHouse has no block-deduplication entry for this write.
				query.Set("deduplicate_insert", "disable")
				r.URL.RawQuery = query.Encode()
			}
			proxy.ServeHTTP(w, r)
		}))
		t.Cleanup(func() {
			unblock()
			server.Close()
		})
		proxyURL, err := url.Parse(server.URL)
		if err != nil {
			t.Fatal(err)
		}
		proxyURL.Path, proxyURL.User = databasePath, upstream.User
		kill := writerProcess(t, binary, "crash-"+project.ID, spool, natsURL, proxyURL.String(), blobs, 2)()
		return blocked, func() {
			kill(os.Kill)
			unblock()
		}
	}
	awaitInsert := func(blocked <-chan struct{}) {
		t.Helper()
		select {
		case <-blocked:
		case <-time.After(26 * time.Second):
			t.Fatal("writer did not attempt to index its durable recording")
		}
	}
	type counts struct {
		Logs, Network, Pages, Signals, SessionPages, Errors, Failed, Bytes uint64
	}
	indexed := func() counts {
		t.Helper()
		var rows []counts
		sql := `SELECT
 (SELECT count() FROM logs WHERE project_id={project:String}) AS Logs,
 (SELECT count() FROM network WHERE project_id={project:String}) AS Network,
 (SELECT count() FROM pageviews WHERE project_id={project:String}) AS Pages,
 (SELECT count() FROM signals WHERE project_id={project:String}) AS Signals,
 sum(pages) AS SessionPages, sum(errors) AS Errors, sum(failed) AS Failed, sum(bytes) AS Bytes
		FROM sessions WHERE project_id={project:String} SETTINGS max_threads = 1`
		if err := index.Query(ctx, sql, ch.Params{"project": project.ID}, &rows); err != nil {
			t.Fatal(err)
		}
		return rows[0]
	}

	before, kill := startWriter(false)
	sid, started := "crash_recording_"+project.ID, time.Now()
	screen := testutil.Gzip(`[{"type":2}]`)
	publish := func(seq int, id string) {
		t.Helper()
		meta := testutil.Gzip(fmt.Sprintf(`{"logs":[{"ts":%[1]d,"level":"error","message":"error"}],
 "network":[{"ts":%[1]d,"method":"GET","status":500}],"pages":[{"ts":%[1]d,"url":"https://example.test/"}],
 "signals":[{"ts":%[1]d,"kind":"custom_event","name":"checkout_started","properties":{"plan":"pro"}}]}`, started.UnixMilli()))
		msg := nats.NewMsg(model.Subject(sid, 2))
		msg.Data = append(bytes.Clone(meta), screen...)
		msg.Header.Set("Wr-Project", project.ID)
		msg.Header.Set("Wr-Seq", strconv.Itoa(seq))
		msg.Header.Set("Wr-Started", strconv.FormatInt(started.UnixMilli(), 10))
		msg.Header.Set("Wr-Meta-Len", strconv.Itoa(len(meta)))
		if _, err := js.PublishMsg(ctx, msg, jetstream.WithMsgID(project.ID+"."+id)); err != nil {
			t.Fatal(err)
		}
	}
	publish(0, "initial")
	awaitInsert(before)
	waitFor(t, 5*time.Second, func() bool {
		info, err := stream.Info(ctx)
		return err == nil && info.State.Msgs == 0
	})
	if got := indexed(); got != (counts{}) {
		t.Fatalf("ClickHouse changed before first crash: %+v", got)
	}
	kill()

	after, kill := startWriter(true)
	awaitInsert(after)
	if got := indexed(); got.Logs != 1 {
		t.Fatalf("expected the log to be committed before the second crash, got %+v", got)
	}
	kill()

	stop := writerProcess(t, binary, "crash-"+project.ID, spool, natsURL, chURL, blobs, 2)()
	defer stop(os.Interrupt)
	waitFor(t, 24*time.Second, func() bool {
		return indexed() == (counts{1, 1, 1, 1, 1, 1, 1, uint64(len(screen))})
	})
	publish(0, "redelivery")
	publish(1, "continuation")
	waitFor(t, 23*time.Second, func() bool {
		return indexed() == (counts{2, 2, 2, 2, 2, 2, 2, 2 * uint64(len(screen))})
	})
}
