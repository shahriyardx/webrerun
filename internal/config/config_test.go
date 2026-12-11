package config

import (
	"strings"
	"testing"
)

func TestDefaults(t *testing.T) {
	c, err := Load()
	if err != nil || c.Role != "all" || c.Partitions != 16 || c.IngestRate != 20 || c.Addr != ":8080" || c.APIAddr != ":8081" || c.TrustProxy ||
		c.UIOrigin != "http://localhost:8080" || c.PublicIngestURL != "http://localhost:8080" {
		t.Fatalf("Load: %+v, %v", c, err)
	}
}

func TestIngestURLFollowsOrigin(t *testing.T) {
	t.Setenv("WR_UI_ORIGIN", "https://rerun.example.com")
	c, err := Load()
	if err != nil || c.PublicIngestURL != "https://rerun.example.com" {
		t.Fatalf("Load: %+v, %v", c, err)
	}
}

func TestBadOrigin(t *testing.T) {
	for _, origin := range []string{"https://rerun.example.com/app", "https://rerun.example.com/", "ftp://rerun.example.com", "rerun.example.com", "https://rerun.example.com?x=1",
		// Browsers drop default ports and lower-case the host in the Origin header.
		"https://rerun.example.com:443", "http://localhost:80", "https://Rerun.example.com"} {
		t.Setenv("WR_UI_ORIGIN", origin)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "WR_UI_ORIGIN") {
			t.Errorf("%q: %v", origin, err)
		}
	}
}

func TestBadNumber(t *testing.T) {
	t.Setenv("WR_PARTITIONS", "bad")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "WR_PARTITIONS") {
		t.Fatalf("Load error: %v", err)
	}
}
