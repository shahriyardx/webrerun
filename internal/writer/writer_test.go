package writer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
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

func (i *index) IndexReceipts(context.Context, string, string, string) (map[string]bool, error) {
	return nil, nil
}

func (i *index) CancelIndexInsert(context.Context, string) error { return nil }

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

func (w *Writer) accept(ctx context.Context, msg jetstream.Msg, now time.Time) {
	w.acceptBatch(ctx, now, []jetstream.Msg{msg})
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
	if len(next.parts) != 0 {
		t.Fatal("uploaded part remained in spool")
	}
}

func TestLegacySpoolStillReplaysAndUploads(t *testing.T) {
	now := time.Now()
	dir := t.TempDir()
	name := filepath.Join(dir, fmt.Sprintf("%s.%d", testSID, now.UnixMilli()))
	want := testutil.Gzip(`[{"type":2}]`)
	meta, err := json.Marshal(Part{Project: testProject, SID: testSID, SessionStart: now.UnixMilli(),
		Start: now.UnixMilli(), LastSeq: 1, Committed: int64(len(want))})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name+".json", meta, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name+".gz", append(bytes.Clone(want), []byte("uncommitted")...), 0600); err != nil {
		t.Fatal(err)
	}
	store, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	w, err := New(dir, store, &index{}, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	r, _ := w.openLive(testProject, testSID, now.UnixMilli())
	if r == nil {
		t.Fatal("legacy spool part is unavailable")
	}
	got, err := io.ReadAll(r)
	r.Close()
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("legacy replay differs: %v", err)
	}
	if err := w.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	objects, err := store.List(t.Context(), "rec/")
	if err != nil || len(objects) != 1 || objects[0].Size != int64(len(want)) {
		t.Fatalf("legacy archive differs: %v %v", objects, err)
	}
}

func TestLiveReaderKeepsItsCheckpointAcrossAppendAndUpload(t *testing.T) {
	w, store, _ := testWriter(t)
	now := time.Now()
	first, second := batch(now, 1), batch(now, 2)
	w.accept(t.Context(), first, now)
	w.flush(t.Context(), now)
	p := w.sessions[testProject+"/"+testSID].part
	r, size := w.openLive(testProject, testSID, p.Start)
	if r == nil {
		t.Fatal("checkpoint unavailable to live replay")
	}
	defer r.Close()
	w.accept(t.Context(), second, now)
	w.flush(t.Context(), now)
	w.Seal()
	if err := w.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	objects, err := store.List(t.Context(), "rec/")
	if err != nil || len(objects) != 1 || objects[0].Size != 2*size {
		t.Fatalf("archive did not progress during live replay: %v %v", objects, err)
	}
	want := testutil.Gzip("[]")
	data, err := io.ReadAll(r)
	if err != nil || size != int64(len(want)) || !bytes.Equal(data, want) {
		t.Fatalf("live reader lost its checkpoint: %d bytes, %v", len(data), err)
	}
	r.Close()
	if err := w.Upload(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(w.parts) != 0 {
		t.Fatal("archived part remained after the final reader closed")
	}
}

func TestRecoveryDiscardsPartWithoutCheckpoint(t *testing.T) {
	w, store, idx := testWriter(t)
	now := time.Now()
	msg := batch(now, 1)
	w.accept(t.Context(), msg, now)
	w.Close()

	restarted, err := New(w.dir, store, idx, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	if msg.acked || len(restarted.parts) != 0 {
		t.Fatal("an uncheckpointed part survived a restart")
	}
	retry := batch(now, 1)
	restarted.accept(t.Context(), retry, now)
	restarted.flush(t.Context(), now)
	if !retry.acked || idx.inserted["sessions"] != 1 {
		t.Fatal("redelivery did not restore the uncheckpointed batch")
	}
}

func TestFailedCheckpointLeavesBothPartsUnavailable(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	a, b := batch(now, 1), batch(now, 2)
	w.accept(t.Context(), a, now)
	s := w.sessions[testProject+"/"+testSID]
	w.rotate(s)
	w.accept(t.Context(), b, now)
	second := s.part
	if err := w.spool.Close(); err != nil {
		t.Fatal(err)
	}
	w.flush(t.Context(), now)
	if a.acked || b.acked || second.Committed != 0 {
		t.Fatal("a later part committed past a failed checkpoint")
	}
}

func TestScreenHeavyBatchesRespectPendingByteBudget(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	data := make([]byte, model.MaxBatch)
	copy(data, batch(now, 0).data)
	capacity := maxPendingBytes / len(data)
	for seq := 0; seq <= capacity; seq++ {
		d := batch(now, seq)
		d.data = data
		w.accept(t.Context(), d, now)
		if d.nacked != (seq == capacity) {
			t.Fatalf("batch %d had unexpected backpressure: %v", seq, d.nacked)
		}
	}
	if len(w.pending) != capacity || w.pendingBytes != capacity*len(data) {
		t.Fatalf("retained %d batches and %d bytes", len(w.pending), w.pendingBytes)
	}
}

func TestNewPartNeverOverwrites(t *testing.T) {
	w, _, _ := testWriter(t)
	now := time.Now()
	a := w.openPart(testProject, testSID, now, now)
	b := w.openPart(testProject, testSID, now, now)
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
	w.Seal()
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
	w.Seal()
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

func TestFlushCheckpointsProgressOnceForMultipleBatches(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	w, _, i := testWriter(t)
	w.shared = state
	now := time.Now()
	a, b := batch(now, 0), batch(now, 1)
	w.accept(t.Context(), a, now)
	w.accept(t.Context(), b, now)
	w.flush(t.Context(), now)

	bucket, err := state.JS.KeyValue(t.Context(), "wr_progress")
	if err != nil {
		t.Fatal(err)
	}
	entry, err := bucket.Get(t.Context(), testProject+"."+testSID)
	if err != nil {
		t.Fatal(err)
	}
	p, found, err := state.Progress(t.Context(), testProject, testSID)
	if err != nil || !found || p.Seq != 1 || entry.Revision() != 1 {
		t.Fatalf("expected one checkpoint covering both batches: %+v, revision %d, %v", p, entry.Revision(), err)
	}
	if !a.acked || !b.acked || i.inserted["sessions"] != 2 {
		t.Fatal("the checkpoint did not release both batches to the index")
	}
}

func TestLaterWriterDoesNotClaimAnEarlierUnseenBatch(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	first, _, earlyIndex := testWriter(t)
	second, _, lateIndex := testWriter(t)
	first.shared, second.shared = state, state
	now := time.Now()
	early, late := batch(now, 0), batch(now, 1)
	first.accept(t.Context(), early, now)
	first.checkpoint(now)
	second.accept(t.Context(), late, now)
	second.flush(t.Context(), now)
	first.flush(t.Context(), now)
	if !early.acked || !late.acked || earlyIndex.inserted["logs"] != 1 || lateIndex.inserted["logs"] != 1 {
		t.Fatalf("handoff lost a batch: early=%+v late=%+v", earlyIndex, lateIndex)
	}
}

func TestClaimSurvivesCrashBeforeOutboxPromotion(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	first, blobs, recoveredIndex := testWriter(t)
	second, _, lateIndex := testWriter(t)
	first.shared, second.shared = state, state
	now := time.Now()
	early := batch(now, 0)
	first.accept(t.Context(), early, now)
	first.checkpoint(now)
	b := first.draft.Batches[0]
	claim, err := state.ClaimIndex(t.Context(), testProject+"."+testSID, b.Progress, first.spoolID, first.draft.ID, []uint64{0})
	if err != nil || !claim.Sequences.Contains(0) {
		t.Fatalf("shared claim was not recorded: %+v, %v", claim, err)
	}
	first.Close()
	second.accept(t.Context(), batch(now, 0), now)
	second.accept(t.Context(), batch(now, 1), now)
	second.flush(t.Context(), now)
	restarted, err := New(first.dir, blobs, recoveredIndex, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	restarted.flush(t.Context(), now)
	if recoveredIndex.inserted["logs"] != 1 || lateIndex.inserted["logs"] != 1 {
		t.Fatalf("recovery lost or duplicated a claimed batch: recovered=%+v late=%+v", recoveredIndex, lateIndex)
	}
}

func TestPurgeRemovesOneSessionFromDurableIndexQueue(t *testing.T) {
	w, blobs, idx := testWriter(t)
	idx.fail = true
	now := time.Now()
	erased, kept := batch(now, 0), batch(now, 0)
	kept.hdr.Set("Wr-Project", "112233445566")
	w.accept(t.Context(), erased, now)
	w.accept(t.Context(), kept, now)
	w.flush(t.Context(), now)
	if !erased.acked || !kept.acked {
		t.Fatal("failed inserts did not leave acknowledged work in the durable queue")
	}
	if err := w.purge(t.Context(), testProject, testSID); err != nil {
		t.Fatal(err)
	}
	w.Close()
	idx.fail = false
	restarted, err := New(w.dir, blobs, idx, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	restarted.flush(t.Context(), now)
	if idx.inserted["sessions"] != 1 || idx.inserted["logs"] != 1 {
		t.Fatalf("queue erasure lost or resurrected a session: %+v", idx)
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
	for _, seq := range []int{0, 7} {
		t.Run(fmt.Sprint(seq), func(t *testing.T) { checkRecoveredScreenAfterHandoff(t, seq) })
	}
}

func checkRecoveredScreenAfterHandoff(t *testing.T, seq int) {
	t.Helper()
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
	// Writer A commits the spool and stops before saving shared progress.
	dir := t.TempDir()
	a, err := New(dir, store, &index{inserted: map[string]int{}}, kv.DefaultSettings, nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	a.accept(t.Context(), batch(now, seq), now)
	a.checkpoint(now)
	a.Close()
	// A restarts and records what is on its disk.
	restarted, err := New(dir, store, &index{inserted: map[string]int{}}, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	// The partition moved and writer B receives the batch again.
	i := &index{inserted: map[string]int{}}
	b, err := New(t.TempDir(), store, i, kv.DefaultSettings, state)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	again := batch(now, seq)
	b.accept(t.Context(), again, now)
	b.flush(t.Context(), now)
	if !again.acked || len(b.parts) != 0 || i.inserted["logs"] != 1 {
		t.Fatalf("redelivery stored screen data twice or lost its rows: acked=%v parts=%d %+v", again.acked, len(b.parts), i)
	}
}

func TestWriterEnforcesRecordingRulesBeforePersisting(t *testing.T) {
	state, err := kv.Open(t.Context(), testutil.JetStream(t), 1)
	if err != nil {
		t.Fatal(err)
	}
	defer state.Close()
	project, err := state.PutProject(t.Context(), kv.Project{
		Name: "Checkout", Origins: []string{"https://example.com"}, SampleRate: 100,
		RecordingRules: kv.RecordingRules{RecordingMode: "on_error", RequireConsent: true,
			RequireIdentity: true, PathPrefixes: []string{"/checkout"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	w, _, _ := testWriter(t)
	w.shared = state
	now := time.Now()
	send := func(payload string) *delivery {
		d := batch(now, 1)
		d.hdr.Set("Wr-Project", project.ID)
		meta := testutil.Gzip(payload)
		d.hdr.Set("Wr-Meta-Len", fmt.Sprint(len(meta)))
		d.data = append(bytes.Clone(meta), testutil.Gzip("[]")...)
		w.accept(t.Context(), d, now)
		return d
	}
	for _, payload := range []string{
		`{"url":"https://example.com/checkout","user":{"id":"customer"},"capture_trigger":true}`,
		`{"url":"https://example.com/checkout","user":{"id":"customer"},"consent":true}`,
		`{"url":"https://example.com/cart","user":{"id":"customer"},"consent":true,"capture_trigger":true}`,
		`{"url":"https://example.com/checkout","consent":true,"capture_trigger":true}`,
	} {
		if !send(payload).terminated || len(w.pending) != 0 {
			t.Fatalf("writer accepted a disallowed batch: %s", payload)
		}
	}
	if send(`{"url":"https://example.com/checkout/order","user":{"id":"customer"},"consent":true,"capture_trigger":true}`).terminated ||
		len(w.pending) != 1 {
		t.Fatal("writer rejected an eligible triggered batch")
	}
}
