package kv_test

import (
	"strings"
	"testing"

	"webrerun/internal/kv"
	"webrerun/internal/testutil"
)

func TestStore(t *testing.T) {
	js := testutil.JetStream(t)
	a, err := kv.Open(t.Context(), js, 1)
	if err != nil {
		t.Fatal(err)
	}
	b, err := kv.Open(t.Context(), js, 1)
	if err != nil {
		t.Fatal(err)
	}
	s := a.Settings()
	s.RetentionDays = 0
	if a.PutSettings(t.Context(), s) == nil {
		t.Fatal("invalid retention accepted")
	}
	p, err := a.PutProject(t.Context(), kv.Project{Name: "Demo", Origins: []string{"https://example.com"}, SampleRate: 100, MaskInputs: true})
	if err != nil {
		t.Fatal(err)
	}
	testutil.Eventually(t, func() bool { _, ok := b.ProjectByKey(p.Key); return ok })
	key := p.Key
	p.Key = strings.Repeat("a", 24)
	p, err = a.PutProject(t.Context(), p)
	if err != nil || p.Key != key {
		t.Fatalf("changed key: %+v %v", p, err)
	}
	p.ID = strings.Repeat("b", 12)
	if _, err := a.PutProject(t.Context(), p); err != kv.ErrNotFound {
		t.Fatal(err)
	}
	x, err := a.Secret(t.Context(), "internal")
	if err != nil {
		t.Fatal(err)
	}
	y, err := b.Secret(t.Context(), "internal")
	if err != nil || x == "" || x != y {
		t.Fatalf("shared secret failed: %v", err)
	}
	first, err := a.Once(t.Context(), "setup")
	if !first || err != nil {
		t.Fatalf("first: %t %v", first, err)
	}
	first, err = b.Once(t.Context(), "setup")
	if first || err != nil {
		t.Fatalf("second: %t %v", first, err)
	}
}
