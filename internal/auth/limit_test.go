package auth

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestLimiter(t *testing.T) {
	l := NewLimiter(10, 15*time.Minute)
	now := time.Now()
	for i := range 10 {
		if !l.Take("ip:1", now) {
			t.Fatalf("attempt %d refused", i+1)
		}
	}
	if l.Take("ip:1", now) || !l.Take("ip:2", now) {
		t.Fatal("11th attempt allowed or other key refused")
	}
	l.Refund("ip:1")
	if !l.Take("ip:1", now) || l.Take("ip:1", now) {
		t.Fatal("refund gave back other than one attempt")
	}
	if !l.Take("ip:1", now.Add(15*time.Minute+time.Second)) {
		t.Fatal("still refused after the window")
	}
	for range 10 {
		l.Take("email:a", now)
	}
	l.Reset("email:a")
	if !l.Take("email:a", now) {
		t.Fatal("refused after reset")
	}
}

func TestLimiterConcurrent(t *testing.T) {
	l := NewLimiter(10, 15*time.Minute)
	now := time.Now()
	var ok atomic.Int32
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			if l.Take("email:a", now) {
				ok.Add(1)
			}
		})
	}
	wg.Wait()
	if ok.Load() != 10 {
		t.Fatalf("%d of 50 concurrent attempts allowed", ok.Load())
	}
}
