package httpx

import (
	"fmt"
	"testing"
	"time"
)

func TestLimiterNeverLocksOutNewVisitors(t *testing.T) {
	l := NewLimiter(0.001)
	for i := range 200_000 {
		l.ips[fmt.Sprint(i)] = ipLimit{seen: time.Now()}
	}
	if !l.Allow("203.0.113.9") {
		t.Fatal("a full table refused a new visitor")
	}
}

func TestLimiterGroupsIPv6By64(t *testing.T) {
	l := NewLimiter(0.001)
	for i := range 100 {
		l.Allow(fmt.Sprintf("2001:db8::%x", i+1))
	}
	if l.Allow("2001:db8::ffff") {
		t.Fatal("addresses in one /64 got separate limits")
	}
}
