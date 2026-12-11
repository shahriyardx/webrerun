package auth

import (
	"sync"
	"time"
)

type window struct {
	start time.Time
	fails int
}

// Limiter counts failed sign-ins per key in fixed windows, in memory.
// ponytail: no cap on distinct keys inside one window; add an LRU cap if a
// spray of random emails ever shows up in memory use.
type Limiter struct {
	mu        sync.Mutex
	max       int
	window    time.Duration
	keys      map[string]window
	nextSweep time.Time
}

func NewLimiter(max int, w time.Duration) *Limiter {
	return &Limiter{max: max, window: w, keys: map[string]window{}}
}

func (l *Limiter) Blocked(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	w, ok := l.keys[key]
	return ok && now.Sub(w.start) < l.window && w.fails >= l.max
}

func (l *Limiter) Fail(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.After(l.nextSweep) {
		for k, w := range l.keys {
			if now.Sub(w.start) >= l.window {
				delete(l.keys, k)
			}
		}
		l.nextSweep = now.Add(l.window)
	}
	w := l.keys[key]
	if now.Sub(w.start) >= l.window {
		w = window{start: now}
	}
	w.fails++
	l.keys[key] = w
}

func (l *Limiter) Reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.keys, key)
}
