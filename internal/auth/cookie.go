package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

const (
	CookieName      = "wr_session"
	ChallengeCookie = "wr_webauthn"
	SessionLifetime = 30 * 24 * time.Hour
)

var ErrInvalid = errors.New("invalid or expired token")

type Session struct {
	UserID   string
	Epoch    uint32
	IssuedAt time.Time // when the user last proved who they are
	Expires  time.Time
}

type Signer struct{ key []byte }

func NewSigner(key []byte) *Signer { return &Signer{key: key} }

var b64 = base64.RawURLEncoding

// The purpose is part of the MAC, so a value signed for one use cannot be
// replayed as another.
func (s *Signer) mac(purpose, payload string) []byte {
	m := hmac.New(sha256.New, s.key)
	m.Write([]byte(purpose))
	m.Write([]byte{0})
	m.Write([]byte(payload))
	return m.Sum(nil)
}

type envelope struct {
	Data    []byte `json:"d,omitempty"`
	Expires int64  `json:"x"` // Unix milliseconds
}

func (s *Signer) Seal(purpose string, data []byte, expires time.Time) string {
	raw, _ := json.Marshal(envelope{data, expires.UnixMilli()})
	payload := b64.EncodeToString(raw)
	return payload + "." + b64.EncodeToString(s.mac(purpose, payload))
}

func (s *Signer) Open(purpose, raw string, now time.Time) ([]byte, error) {
	payload, sig, ok := strings.Cut(raw, ".")
	mac, err := b64.DecodeString(sig)
	if !ok || err != nil || !hmac.Equal(mac, s.mac(purpose, payload)) {
		return nil, ErrInvalid
	}
	data, err := b64.DecodeString(payload)
	var e envelope
	if err != nil || json.Unmarshal(data, &e) != nil || now.UnixMilli() >= e.Expires {
		return nil, ErrInvalid
	}
	return e.Data, nil
}

func (s *Signer) Encode(v Session) string {
	data, _ := json.Marshal(v)
	return s.Seal("session", data, v.Expires)
}

func (s *Signer) Decode(raw string, now time.Time) (Session, error) {
	var v Session
	data, err := s.Open("session", raw, now)
	if err != nil || json.Unmarshal(data, &v) != nil || v.UserID == "" {
		return Session{}, ErrInvalid
	}
	return v, nil
}

func SetSession(w http.ResponseWriter, value string, expires time.Time, secure bool) {
	http.SetCookie(w, &http.Cookie{Name: CookieName, Value: value, Path: "/", Expires: expires,
		HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode})
}

func ClearSession(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, &http.Cookie{Name: CookieName, Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode})
}
