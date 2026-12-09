package writer

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/testutil"
)

const testSID = "webrerun_session_123"
const testProject = "aabbccddee00"

type index struct {
	inserted map[string]int
	fail     bool
}

func (i *index) Insert(_ context.Context, table string, rows []any) error {
	if i.fail {
		return errors.New("database unavailable")
	}
	i.inserted[table] += len(rows)
	return nil
}

type delivery struct {
	jetstream.Msg
	hdr                       nats.Header
	data                      []byte
	acked, terminated, nacked bool
}

func (d *delivery) Subject() string                  { return "rec.0." + testSID }
func (d *delivery) Headers() nats.Header             { return d.hdr }
func (d *delivery) Data() []byte                     { return d.data }
func (d *delivery) Ack() error                       { d.acked = true; return nil }
func (d *delivery) Term() error                      { d.terminated = true; return nil }
func (d *delivery) NakWithDelay(time.Duration) error { d.nacked = true; return nil }

func batch(now time.Time, seq int) *delivery {
	meta := testutil.Gzip(`{"logs":[{"level":"error","message":"test"}],"url":"https://example.com"}`)
	h := make(nats.Header)
	h.Set("Wr-Project", testProject)
	h.Set("Wr-Started", fmt.Sprint(now.UnixMilli()))
	h.Set("Wr-Seq", fmt.Sprint(seq))
	h.Set("Wr-Meta-Len", fmt.Sprint(len(meta)))
	return &delivery{hdr: h, data: append(bytes.Clone(meta), testutil.Gzip("[]")...)}
}

func testWriter(t *testing.T) (*Writer, blob.Store, *index) {
	t.Helper()
	s, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	i := &index{inserted: map[string]int{}}
	w, err := New(t.TempDir(), s, i, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.Close)
	return w, s, i
}

func TestRedeliveredSeqSkipped(t *testing.T) {
	w, _, i := testWriter(t)
	now := time.Now()
	a, b := batch(now, 1), batch(now, 1)
	w.accept(t.Context(), a, now)
	w.accept(t.Context(), b, now)
	if a.acked || b.acked {
		t.Fatal("ack before fsync")
	}
	w.flush(t.Context(), now)
	if !a.acked || !b.acked || i.inserted["sessions"] != 1 || i.inserted["logs"] != 1 {
		t.Fatalf("acks/index %v %v %+v", a.acked, b.acked, i)
	}
}

func TestLeftoverUploadedOnStart(t *testing.T) {
	w, s, i := testWriter(t)
	now := time.Now()
	w.accept(t.Context(), batch(now, 1), now)
	w.flush(t.Context(), now)
	w.Close()
	next, err := New(w.dir, s, i, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	if err := next.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	list, err := s.List(t.Context(), "rec/")
	if err != nil || len(list) != 1 {
		t.Fatalf("uploaded %v %v", list, err)
	}
	left, err := os.ReadDir(w.dir)
	if err != nil || len(left) != 0 {
		t.Fatalf("leftover %v %v", left, err)
	}
}

func TestNewPartNeverOverwrites(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	a, err := w.openPart(testProject, testSID, now, now)
	if err != nil {
		t.Fatal(err)
	}
	b, err := w.openPart(testProject, testSID, now, now)
	if err != nil {
		t.Fatal(err)
	}
	if a.Start == b.Start {
		t.Fatal("duplicate part name")
	}
}

func TestClickHouseRetry(t *testing.T) {
	w, _, i := testWriter(t)
	i.fail = true
	now := time.Now()
	a := batch(now, 1)
	w.accept(t.Context(), a, now)
	w.flush(t.Context(), now)
	if !a.acked || i.inserted["sessions"] != 0 {
		t.Fatal("flush ordering failed")
	}
	i.fail = false
	w.flush(t.Context(), now)
	if i.inserted["sessions"] != 1 || i.inserted["logs"] != 1 {
		t.Fatalf("rows lost: %+v", i)
	}
}

func TestRotationIdleAndCap(t *testing.T) {
	w, _, i := testWriter(t)
	s := kv.DefaultSettings()
	s.PartMinutes, s.PartMB, s.SessionMB = 5, 1, 2
	w.settings = func() kv.Settings { return s }
	now := time.Now()
	w.accept(t.Context(), batch(now, 1), now)
	state := w.sessions[testProject+"/"+testSID]
	first := state.part
	w.flush(t.Context(), now.Add(5*time.Minute))
	if state.part != nil || !first.closed {
		t.Fatal("part did not rotate on time")
	}
	w.accept(t.Context(), batch(now, 2), now.Add(5*time.Minute))
	second := state.part
	second.Size = 1 << 20
	w.flush(t.Context(), now.Add(5*time.Minute))
	if state.part != nil || !second.closed {
		t.Fatal("part did not rotate on size")
	}
	state.bytes = 2 << 20
	w.accept(t.Context(), batch(now, 3), now.Add(5*time.Minute))
	w.flush(t.Context(), now.Add(5*time.Minute))
	if state.part != nil || i.inserted["logs"] != 3 {
		t.Fatal("cap suppressed metadata or added another part")
	}
	w.flush(t.Context(), now.Add(12*time.Minute))
	if len(w.sessions) != 0 {
		t.Fatal("idle session did not close")
	}
}

func TestDeletedSpoolNeverUploads(t *testing.T) {
	w, store, _ := testWriter(t)
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	w.shared = state
	now := time.Now()
	w.accept(t.Context(), batch(now, 1), now)
	w.flush(t.Context(), now)
	w.Close()
	if err := state.MarkDeleted(t.Context(), testProject, testSID); err != nil {
		t.Fatal(err)
	}
	if err := w.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	objects, err := store.List(t.Context(), "rec/")
	if err != nil || len(objects) != 0 {
		t.Fatalf("deleted session was uploaded: %v, %v", objects, err)
	}
	again := batch(now, 2)
	w.accept(t.Context(), again, now)
	if !again.terminated {
		t.Fatal("a late batch resurrected the deleted session")
	}
}

func TestProgressSurvivesWriterHandoff(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	w, store, _ := testWriter(t)
	w.shared = state
	now := time.Now()
	original := batch(now, 7)
	w.accept(t.Context(), original, now)
	w.flush(t.Context(), now)
	wantBytes := w.sessions[testProject+"/"+testSID].bytes
	w.Close()
	if err := w.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	i := &index{inserted: map[string]int{}}
	next, err := New(t.TempDir(), store, i, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	again := batch(now, 7)
	next.accept(t.Context(), again, now)
	next.flush(t.Context(), now)
	s := next.sessions[testProject+"/"+testSID]
	if !again.acked || i.inserted["sessions"] != 0 || s == nil || s.bytes != wantBytes {
		t.Fatalf("handoff replayed a duplicate or lost its size: %v %v %+v", again.acked, i, s)
	}
}

func TestWriterEnforcesNetworkBodySetting(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	p, err := state.PutProject(t.Context(), kv.Project{Name: "test", Origins: []string{"https://example.com"}, SampleRate: 100})
	if err != nil {
		t.Fatal(err)
	}
	w, _, _ := testWriter(t)
	w.shared = state
	now := time.Now()
	d := batch(now, 1)
	d.hdr.Set("Wr-Project", p.ID)
	meta := testutil.Gzip(`{"network":[{"request_body":"discard me","response_body":"discard me","status":200}]}`)
	d.data = append(bytes.Clone(meta), testutil.Gzip("[]")...)
	d.hdr.Set("Wr-Meta-Len", fmt.Sprint(len(meta)))
	w.accept(t.Context(), d, now)
	if len(w.pending) != 1 {
		t.Fatal("batch was not queued")
	}
	row := w.pending[0].rows["network"][0].(ch.Network)
	if row.RequestBody != "" || row.ResponseBody != "" {
		t.Fatal("network bodies recorded while disabled")
	}
}

func TestCapStopsAllLaterScreenData(t *testing.T) {
	w, _, _ := testWriter(t)
	s := kv.DefaultSettings()
	s.SessionMB = 1
	w.settings = func() kv.Settings { return s }
	now := time.Now()
	w.accept(t.Context(), batch(now, 1), now)
	w.flush(t.Context(), now)
	state := w.sessions[testProject+"/"+testSID]
	size := state.part.Size
	state.bytes = 1<<20 - 100
	big := batch(now, 2)
	big.data = append(big.data, make([]byte, 1000)...) // over the cap
	w.accept(t.Context(), big, now)
	w.accept(t.Context(), batch(now, 3), now) // small enough to fit, but must not
	w.flush(t.Context(), now)
	if state.part.Size != size || !big.acked {
		t.Fatalf("screen data stored after the cap: size %d -> %d", size, state.part.Size)
	}
}

func TestOversizedBatchTerminated(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	logs := bytes.Repeat([]byte(`{},`), 50_001)
	meta := testutil.Gzip(`{"logs":[` + string(logs[:len(logs)-1]) + `]}`)
	d := batch(now, 1)
	d.hdr.Set("Wr-Meta-Len", fmt.Sprint(len(meta)))
	d.data = append(meta, testutil.Gzip("[]")...)
	w.accept(t.Context(), d, now)
	if !d.terminated {
		t.Fatal("a batch over the row limit was not dropped")
	}
}

func TestRecoveredScreenNotStoredTwiceAfterHandoff(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	store, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	// Writer A syncs batch 7 to disk, then crashes before saving progress.
	dir := t.TempDir()
	a, err := New(dir, store, &index{inserted: map[string]int{}}, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	a.accept(t.Context(), batch(now, 7), now)
	a.flush(t.Context(), now)
	a.Close()
	// A restarts and records what is on its disk.
	restarted, err := New(dir, store, &index{inserted: map[string]int{}}, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	// The partition moved: writer B gets the redelivery of batch 7.
	i := &index{inserted: map[string]int{}}
	b, err := New(t.TempDir(), store, i, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	again := batch(now, 7)
	b.accept(t.Context(), again, now)
	b.flush(t.Context(), now)
	if !again.acked || len(b.parts) != 0 || i.inserted["logs"] != 1 {
		t.Fatalf("redelivery stored screen data twice or lost its rows: acked=%v parts=%d %+v", again.acked, len(b.parts), i)
	}
}
