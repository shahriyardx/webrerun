package api

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"net"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
	"webrerun/internal/testutil"
	"webrerun/internal/writer"
)

func TestWriterProcessFailover(t *testing.T) {
	binary, natsURL, chURL, s3URL := os.Getenv("WR_TEST_WRITER_BINARY"), os.Getenv("WR_TEST_NATS_URL"), os.Getenv("WR_TEST_CLICKHOUSE"), os.Getenv("WR_TEST_S3")
	if binary == "" || natsURL == "" || chURL == "" || s3URL == "" {
		t.Skip("requires WR_TEST_WRITER_BINARY, WR_TEST_NATS_URL, WR_TEST_CLICKHOUSE, and WR_TEST_S3")
	}
	ctx := t.Context()
	conn, err := nats.Connect(natsURL)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	js, err := jetstream.New(conn)
	if err != nil {
		t.Fatal(err)
	}
	store, err := kv.Open(ctx, js, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	key, err := store.Secret(ctx, "internal")
	if err != nil {
		t.Fatal(err)
	}
	p, err := store.PutProject(ctx, kv.Project{Name: "writer failover", Origins: []string{"https://example.test"}, SampleRate: 100})
	if err != nil {
		t.Fatal(err)
	}
	defer store.DeleteProject(ctx, p.ID)
	index, err := ch.Open(chURL)
	if err != nil {
		t.Fatal(err)
	}
	blobs, err := blob.Open(s3URL)
	if err != nil {
		t.Fatal(err)
	}
	defer blobs.Close()

	const partitions = 2
	startA := writerProcess(t, binary, "a-"+p.ID, t.TempDir(), natsURL, chURL, s3URL, partitions)
	stopA := startA()
	owns := func(part int, name string) bool {
		entry, err := store.Leases.Get(ctx, writer.LeaseKey(part))
		return err == nil && string(entry.Value()) == base64.RawURLEncoding.EncodeToString([]byte(name+"-"+p.ID))
	}
	waitFor(t, 22*time.Second, func() bool { return owns(0, "a") && owns(1, "a") })
	startB := writerProcess(t, binary, "b-"+p.ID, t.TempDir(), natsURL, chURL, s3URL, partitions)
	startB()
	waitFor(t, 20*time.Second, func() bool { return owns(0, "a") && owns(1, "b") })
	sid := "failover_" + p.ID
	for model.Partition(sid, partitions) != 0 {
		sid += "1"
	}
	started := time.Now()
	prefix := model.BlobPrefix(started, p.ID, sid)
	defer blobs.DeletePrefix(ctx, prefix)
	publish := func(seq int, id string) {
		meta := testutil.Gzip(fmt.Sprintf(`{"logs":[{"level":"info","message":"batch %d"}]}`, seq))
		events := testutil.Gzip(fmt.Sprintf(`[{"sequence":%d}]`, seq))
		m := nats.NewMsg(model.Subject(sid, partitions))
		m.Data = append(bytes.Clone(meta), events...)
		m.Header.Set("Wr-Project", p.ID)
		m.Header.Set("Wr-Seq", strconv.Itoa(seq))
		m.Header.Set("Wr-Meta-Len", strconv.Itoa(len(meta)))
		m.Header.Set("Wr-Started", strconv.FormatInt(started.UnixMilli(), 10))
		if _, err := js.PublishMsg(ctx, m, jetstream.WithMsgID(p.ID+"."+id)); err != nil {
			t.Fatal(err)
		}
	}
	d := NewData(store, blobs, index, key, partitions)
	recorded := func(logs uint64) bool {
		var rows []struct{ Count uint64 }
		err := index.Query(ctx, "SELECT count() AS Count FROM logs WHERE project_id = {project:String}", ch.Params{"project": p.ID}, &rows)
		return err == nil && len(rows) == 1 && rows[0].Count == logs
	}
	publish(0, "initial")
	waitFor(t, 10*time.Second, func() bool { return recorded(1) })
	stopA(os.Kill)
	waitFor(t, 25*time.Second, func() bool { return owns(0, "b") })
	publish(0, "redelivery")
	publish(1, "continuation")
	waitFor(t, 10*time.Second, func() bool { return recorded(2) })

	// The killed process's acknowledged part lives on its persistent spool.
	// Restart it to recover the part into shared object storage.
	startA()
	waitFor(t, 15*time.Second, func() bool {
		objects, err := blobs.List(ctx, prefix)
		return err == nil && len(objects) > 0
	})
	waitFor(t, 15*time.Second, func() bool {
		req := httptest.NewRequest("GET", "/", nil)
		req.SetPathValue("project", p.ID)
		req.SetPathValue("sid", sid)
		res := httptest.NewRecorder()
		d.events(res, req)
		return res.Code == 200 && res.Body.String() == `[{"sequence":0},{"sequence":1}]`
	})
}

func writerProcess(t *testing.T, binary, name, spool, natsURL, chURL, s3URL string, partitions int) func() func(os.Signal) {
	t.Helper()
	ls, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ls.Addr().String()
	ls.Close()
	return func() func(os.Signal) {
		log, err := os.CreateTemp(t.TempDir(), "writer-*.log")
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(binary)
		cmd.Env = append(os.Environ(), "WR_ROLE=writer", "WR_NODE_ID="+name, "WR_API_ADDR="+addr, "WR_INTERNAL_URL=http://"+addr,
			"WR_SPOOL_DIR="+spool, "WR_NATS_URL="+natsURL, "WR_CLICKHOUSE_URL="+chURL, "WR_BLOB_URL="+s3URL, "WR_PARTITIONS="+strconv.Itoa(partitions))
		cmd.Stdout, cmd.Stderr = log, log
		if err := cmd.Start(); err != nil {
			log.Close()
			t.Fatal(err)
		}
		exited := make(chan struct{})
		go func() {
			_ = cmd.Wait()
			close(exited)
		}()
		stopped := false
		stop := func(signal os.Signal) {
			if stopped {
				return
			}
			stopped = true
			_ = cmd.Process.Signal(signal)
			select {
			case <-exited:
			case <-time.After(25 * time.Second):
				_ = cmd.Process.Kill()
				<-exited
			}
			_ = log.Close()
		}
		t.Cleanup(func() {
			stop(os.Interrupt)
			if t.Failed() {
				b, _ := os.ReadFile(log.Name())
				t.Logf("%s: %s", name, strings.TrimSpace(string(b)))
			}
		})
		return stop
	}
}

func waitFor(t *testing.T, limit time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(limit)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("condition did not become true within", limit)
}
