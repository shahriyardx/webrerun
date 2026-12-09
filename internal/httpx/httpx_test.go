package httpx

import (
	"fmt"
	"testing"
)

func TestLimiterEvictsLeastRecentlyUsedVisitor(t *testing.T) {
	l := NewLimiter(0.001)
	l.capacity = 2
	for range 100 {
		l.Allow("203.0.113.1")
	}
	l.Allow("203.0.113.2")
	if l.Allow("203.0.113.1") {
		t.Fatal("first limit was not exhausted")
	}
	if !l.Allow("203.0.113.3") {
		t.Fatal("a full table refused a new visitor")
	}
	if _, ok := l.ips["203.0.113.2"]; ok || l.Allow("203.0.113.1") {
		t.Fatal("eviction did not preserve the recently used limit")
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
