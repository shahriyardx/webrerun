// Package auth holds the sign-in building blocks: password hashing, signed
// cookies, the failed sign-in slow-down and the origin check.
package auth

import (
	"errors"
	"net/mail"
	"strings"

	"golang.org/x/crypto/bcrypt"
)

// PasswordCost is the bcrypt cost for new hashes. Tests lower it: at 12 the
// sign-in tests spend minutes hashing under the race detector.
var PasswordCost = 12

var (
	ErrPassword = errors.New("password must be 8 to 72 bytes")
	ErrEmail    = errors.New("enter a valid email address")
)

// NormalizeEmail trims and lower-cases an address and rejects anything that is
// not a plain address.
func NormalizeEmail(s string) (string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	address, err := mail.ParseAddress(s)
	if err != nil || address.Address != s || len(s) > 254 {
		return "", ErrEmail
	}
	return s, nil
}

// HashPassword rejects passwords bcrypt would cut instead of hashing them.
func HashPassword(p string) (string, error) {
	if len(p) < 8 || len(p) > 72 {
		return "", ErrPassword
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(p), PasswordCost)
	return string(hash), err
}

func CheckPassword(hash, p string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(p)) == nil
}
