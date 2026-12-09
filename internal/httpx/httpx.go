package httpx

import (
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
	limiter *rate.Limiter
	seen    time.Time
}

type Limiter struct {
	mu        sync.Mutex
	ips       map[string]ipLimit
	limit     rate.Limit
	nextSweep time.Time
}

func NewLimiter(rps float64) *Limiter {
	return &Limiter{limit: rate.Limit(rps), ips: make(map[string]ipLimit)}
}

func (l *Limiter) Allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if !now.Before(l.nextSweep) {
		for addr, entry := range l.ips {
			if now.Sub(entry.seen) > 5*time.Minute {
				delete(l.ips, addr)
			}
		}
		l.nextSweep = now.Add(time.Minute)
	}
	// One IPv6 user usually owns a whole /64, so count the /64 as one client.
	if addr, err := netip.ParseAddr(ip); err == nil && addr.Is6() && !addr.Is4In6() {
		ip = netip.PrefixFrom(addr, 64).Masked().String()
	}
	entry, ok := l.ips[ip]
	if !ok {
		if len(l.ips) >= 200000 {
			// Full: forget a random client instead of refusing every new visitor.
			// ponytail: random eviction; an LRU list if attackers can exploit it.
			for k := range l.ips {
				delete(l.ips, k)
				break
			}
		}
		entry.limiter = rate.NewLimiter(l.limit, 100)
	}
	entry.seen = now
	l.ips[ip] = entry
	return entry.limiter.AllowN(now, 1)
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
