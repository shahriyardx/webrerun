package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"testing"
	"time"

	"webrerun/internal/model"
)

func TestBrowserShapedPayload(t *testing.T) {
	now := time.UnixMilli(1796822400000)
	metaLen, body, err := payload(now, 0, "http://localhost:8090", 1)
	if err != nil || metaLen < 2 || metaLen >= len(body) {
		t.Fatalf("payload %d/%d: %v", metaLen, len(body), err)
	}
	decode := func(data []byte, out any) {
		t.Helper()
		z, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		defer z.Close()
		if err := json.NewDecoder(z).Decode(out); err != nil {
			t.Fatal(err)
		}
		if _, err := io.Copy(io.Discard, z); err != nil {
			t.Fatal(err)
		}
	}
	var m model.Meta
	decode(body[:metaLen], &m)
	if len(m.Logs) != 1 || len(m.Network) != 1 || len(m.Pages) != 1 || m.User.ID == "" {
		t.Fatalf("meta %+v", m)
	}
	var events []struct {
		Type      int
		Timestamp int64
	}
	decode(body[metaLen:], &events)
	if len(events) < 3 || events[0].Type != 4 || events[1].Type != 2 || events[0].Timestamp != now.UnixMilli() {
		t.Fatalf("events %+v", events)
	}
}

func TestNearestRank(t *testing.T) {
	times := make([]time.Duration, 100)
	for i := range times {
		times[i] = time.Duration(i+1) * time.Millisecond
	}
	if p := percentile(times, 99); p != 99*time.Millisecond {
		t.Errorf("p99 = %v", p)
	}
	if p := percentile(times[:1], 99); p != time.Millisecond {
		t.Errorf("single p99 = %v", p)
	}
}
