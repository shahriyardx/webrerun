package auth

import (
	"errors"
	"strings"
	"testing"
)

func TestPassword(t *testing.T) {
	hash, err := HashPassword("correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if !CheckPassword(hash, "correct horse") || CheckPassword(hash, "wrong horse") || CheckPassword("junk", "correct horse") {
		t.Fatal("password check")
	}
	for _, p := range []string{strings.Repeat("a", 7), strings.Repeat("a", 73)} {
		if _, err := HashPassword(p); !errors.Is(err, ErrPassword) {
			t.Errorf("%d bytes: %v", len(p), err)
		}
	}
	if _, err := HashPassword(strings.Repeat("a", 72)); err != nil {
		t.Error(err)
	}
}

func TestNormalizeEmail(t *testing.T) {
	if got, err := NormalizeEmail("  Owner@Example.TEST "); err != nil || got != "owner@example.test" {
		t.Fatalf("%q %v", got, err)
	}
	for _, bad := range []string{"", "no-at", "Name <a@example.test>", strings.Repeat("a", 250) + "@example.test"} {
		if _, err := NormalizeEmail(bad); err == nil || err.Error() != "enter a valid email address" {
			t.Errorf("%q: %v", bad, err)
		}
	}
}
