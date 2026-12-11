package api

import (
	"os"
	"testing"

	"golang.org/x/crypto/bcrypt"

	"webrerun/internal/auth"
)

// Production hashes use bcrypt cost 12. The sign-in tests hash hundreds of
// passwords, which at that cost took most of CI's 10 minute test limit.
func TestMain(m *testing.M) {
	auth.PasswordCost = bcrypt.MinCost
	os.Exit(m.Run())
}
