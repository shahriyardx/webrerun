package httpx

import (
	"container/list"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

func ClientIP(r *http.Request, trust bool) string {
	if trust {
		values := r.Header.Values("X-Forwarded-For")
		if len(values) > 0 {
			last := values[len(values)-1]
			last = last[strings.LastIndex(last, ",")+1:]
			if addr, err := netip.ParseAddr(strings.TrimSpace(last)); err == nil {
				return addr.Unmap().String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		return addr.Unmap().String()
	}
	return host
}

type ipLimit struct {
	ip      string
	limiter *rate.Limiter
	seen    time.Time
}

type Limiter struct {
	mu       sync.Mutex
	ips      map[string]*list.Element
	recency  list.List
	limit    rate.Limit
	capacity int
}

func NewLimiter(rps float64) *Limiter {
	return &Limiter{limit: rate.Limit(rps), ips: make(map[string]*list.Element), capacity: 200_000}
}

func (l *Limiter) Allow(ip string) bool {
	if addr, err := netip.ParseAddr(ip); err == nil && addr.Is6() && !addr.Is4In6() {
		ip = netip.PrefixFrom(addr, 64).Masked().String()
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	for oldest := l.recency.Back(); oldest != nil && now.Sub(oldest.Value.(*ipLimit).seen) > 5*time.Minute; oldest = l.recency.Back() {
		l.evict(oldest)
	}
	item := l.ips[ip]
	if item == nil {
		if len(l.ips) >= l.capacity {
			l.evict(l.recency.Back())
		}
		item = l.recency.PushFront(&ipLimit{ip: ip, limiter: rate.NewLimiter(l.limit, 100)})
		l.ips[ip] = item
	} else {
		l.recency.MoveToFront(item)
	}
	entry := item.Value.(*ipLimit)
	entry.seen = now
	return entry.limiter.AllowN(now, 1)
}

func (l *Limiter) evict(item *list.Element) {
	delete(l.ips, item.Value.(*ipLimit).ip)
	l.recency.Remove(item)
}

func ReadJSON(w http.ResponseWriter, r *http.Request, out any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(out); err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	if dec.Decode(new(any)) != io.EOF {
		return fmt.Errorf("expected one JSON value")
	}
	return nil
}

func JSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func Error(w http.ResponseWriter, status int, message string) {
	JSON(w, status, map[string]string{"error": message})
}
