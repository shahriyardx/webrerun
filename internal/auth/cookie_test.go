package auth

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSessionCookie(t *testing.T) {
	s := NewSigner([]byte("key"))
	now := time.Now()
	v := Session{UserID: "u1", Epoch: 4, Expires: now.Add(time.Hour)}
	raw := s.Encode(v)
	got, err := s.Decode(raw, now)
	if err != nil || got.UserID != "u1" || got.Epoch != 4 || !got.Expires.Equal(v.Expires) {
		t.Fatalf("%+v %v", got, err)
	}
	payload, mac, _ := strings.Cut(raw, ".")
	other := s.Encode(Session{UserID: "u2", Epoch: 4, Expires: v.Expires})
	otherPayload, _, _ := strings.Cut(other, ".")
	for name, bad := range map[string]string{
		"tampered payload": otherPayload + "." + mac,
		"tampered mac":     payload + "." + mac[:len(mac)-2] + "AA",
		"no dot":           payload,
		"empty":            "",
		"other key":        NewSigner([]byte("other")).Encode(v),
	} {
		if _, err := s.Decode(bad, now); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, err := s.Decode(raw, now.Add(2*time.Hour)); !errors.Is(err, ErrInvalid) {
		t.Errorf("expired: %v", err)
	}
	// A sealed value is not a session, even though both use the same key.
	if _, err := s.Decode(s.Seal("passkey-login", []byte("{}"), v.Expires), now); !errors.Is(err, ErrInvalid) {
		t.Errorf("sealed value accepted as session: %v", err)
	}
}

func TestSeal(t *testing.T) {
	s := NewSigner([]byte("key"))
	now := time.Now()
	raw := s.Seal("passkey-login", []byte("challenge"), now.Add(5*time.Minute))
	if data, err := s.Open("passkey-login", raw, now); err != nil || string(data) != "challenge" {
		t.Fatalf("%q %v", data, err)
	}
	if _, err := s.Open("passkey-register:u1", raw, now); !errors.Is(err, ErrInvalid) {
		t.Errorf("wrong purpose: %v", err)
	}
	if _, err := s.Open("passkey-login", raw, now.Add(6*time.Minute)); !errors.Is(err, ErrInvalid) {
		t.Errorf("expired: %v", err)
	}
	if _, err := s.Open("passkey-login", s.Encode(Session{UserID: "u", Expires: now.Add(time.Hour)}), now); !errors.Is(err, ErrInvalid) {
		t.Errorf("session accepted as sealed value: %v", err)
	}
}

func TestCookieHelpers(t *testing.T) {
	w := httptest.NewRecorder()
	SetSession(w, "v", time.Now().Add(time.Hour), true)
	c := w.Result().Cookies()[0]
	if c.Name != CookieName || c.Value != "v" || !c.HttpOnly || !c.Secure || c.Path != "/" || c.SameSite != 2 {
		t.Fatalf("%+v", c)
	}
	w = httptest.NewRecorder()
	ClearSession(w, false)
	c = w.Result().Cookies()[0]
	if c.Name != CookieName || c.MaxAge >= 0 || c.Secure {
		t.Fatalf("%+v", c)
	}
}
