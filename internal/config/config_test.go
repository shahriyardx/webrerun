package config

import (
	"strings"
	"testing"
)

func TestDefaults(t *testing.T) {
	c, err := Load()
	if err != nil || c.Role != "all" || c.Partitions != 16 || c.IngestRate != 20 || c.Addr != ":8080" || c.APIAddr != ":8081" || c.TrustProxy {
		t.Fatalf("Load: %+v, %v", c, err)
	}
}

func TestBadNumber(t *testing.T) {
	t.Setenv("WR_PARTITIONS", "bad")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "WR_PARTITIONS") {
		t.Fatalf("Load error: %v", err)
	}
}
