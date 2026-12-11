package auth

import (
	"sync"
	"time"
)

type window struct {
	start time.Time
	tries int
}

// Limiter counts sign-in attempts per key in fixed windows, in memory.
// Take reserves an attempt before the password check, so parallel requests
// cannot all pass a check before any failure is recorded.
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

// Take returns false when key is at the limit, and otherwise counts one attempt.
func (l *Limiter) Take(key string, now time.Time) bool {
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
	if w.tries >= l.max {
		return false
	}
	w.tries++
	l.keys[key] = w
	return true
}

// Refund gives back one attempt, for a sign-in that succeeded.
func (l *Limiter) Refund(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if w, ok := l.keys[key]; ok && w.tries > 0 {
		w.tries--
		l.keys[key] = w
	}
}

func (l *Limiter) Reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.keys, key)
}
