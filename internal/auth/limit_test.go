package auth

import (
	"testing"
	"time"
)

func TestLimiter(t *testing.T) {
	l := NewLimiter(10, 15*time.Minute)
	now := time.Now()
	for range 9 {
		l.Fail("ip:1", now)
	}
	if l.Blocked("ip:1", now) {
		t.Fatal("blocked after 9")
	}
	l.Fail("ip:1", now)
	if !l.Blocked("ip:1", now) || l.Blocked("ip:2", now) {
		t.Fatal("not blocked after 10")
	}
	if l.Blocked("ip:1", now.Add(15*time.Minute+time.Second)) {
		t.Fatal("still blocked after the window")
	}
	for range 10 {
		l.Fail("email:a", now)
	}
	l.Reset("email:a")
	if l.Blocked("email:a", now) {
		t.Fatal("blocked after reset")
	}
}
