package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Role, Addr, APIAddr, NATSURL, ClickHouseURL, BlobURL, SpoolDir string
	NodeID, InternalURL                                            string
	UIOrigin, PublicIngestURL, AlertWebhooks                       string
	AlertEmails, AlertSMTPURL, AlertEmailFrom                      string
	NATSReplicas, Partitions                                       int
	IngestRate                                                     float64
	TrustProxy                                                     bool
}

func env(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return fallback
}

func Load() (Config, error) {
	host, _ := os.Hostname()
	c := Config{
		Role: env("WR_ROLE", "all"), Addr: env("WR_ADDR", ":8080"), APIAddr: env("WR_API_ADDR", ":8081"),
		NATSURL: env("WR_NATS_URL", "nats://127.0.0.1:4222"), ClickHouseURL: env("WR_CLICKHOUSE_URL", "http://default:@127.0.0.1:8123/webrerun"),
		BlobURL: env("WR_BLOB_URL", "file:///var/lib/webrerun/blobs"), SpoolDir: env("WR_SPOOL_DIR", "/var/lib/webrerun/spool"),
		NodeID: env("WR_NODE_ID", host), InternalURL: env("WR_INTERNAL_URL", "http://127.0.0.1:8081"),
		UIOrigin: env("WR_UI_ORIGIN", "http://localhost:8080"), AlertWebhooks: env("WR_ALERT_WEBHOOKS", ""),
		AlertEmails: env("WR_ALERT_EMAILS", ""), AlertSMTPURL: env("WR_ALERT_SMTP_URL", ""), AlertEmailFrom: env("WR_ALERT_EMAIL_FROM", ""),
	}
	c.PublicIngestURL = env("WR_PUBLIC_INGEST_URL", c.UIOrigin)
	switch c.Role {
	case "all", "ingest", "writer", "api":
	default:
		return c, fmt.Errorf("WR_ROLE must be all, ingest, writer, or api")
	}
	var err error
	c.NATSReplicas, err = strconv.Atoi(env("WR_NATS_REPLICAS", "1"))
	if err != nil || (c.NATSReplicas != 1 && c.NATSReplicas != 3 && c.NATSReplicas != 5) {
		return c, fmt.Errorf("WR_NATS_REPLICAS must be 1, 3, or 5")
	}
	c.Partitions, err = strconv.Atoi(env("WR_PARTITIONS", "16"))
	if err != nil || c.Partitions < 1 {
		return c, fmt.Errorf("WR_PARTITIONS must be a positive integer")
	}
	c.IngestRate, err = strconv.ParseFloat(env("WR_INGEST_RATE", "20"), 64)
	if err != nil || !(c.IngestRate > 0 && c.IngestRate <= 1e9) {
		return c, fmt.Errorf("WR_INGEST_RATE must be a finite positive rate up to 1e9")
	}
	c.TrustProxy, err = strconv.ParseBool(env("WR_TRUST_PROXY", "false"))
	if err != nil {
		return c, fmt.Errorf("WR_TRUST_PROXY must be a boolean")
	}
	for key, value := range map[string]string{"WR_ADDR": c.Addr, "WR_API_ADDR": c.APIAddr} {
		if _, _, err := net.SplitHostPort(value); err != nil {
			return c, fmt.Errorf("%s must be a host:port address", key)
		}
	}
	for key, value := range map[string]string{"WR_CLICKHOUSE_URL": c.ClickHouseURL, "WR_INTERNAL_URL": c.InternalURL} {
		u, err := url.Parse(value)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			return c, fmt.Errorf("%s must be an HTTP URL", key)
		}
	}
	for _, address := range strings.Split(c.NATSURL, ",") {
		u, err := url.Parse(strings.TrimSpace(address))
		if err != nil || u.Host == "" || (u.Scheme != "nats" && u.Scheme != "tls" && u.Scheme != "ws" && u.Scheme != "wss") {
			return c, fmt.Errorf("WR_NATS_URL must contain NATS URLs")
		}
	}
	// The dashboard origin is compared byte for byte with the Origin header and
	// gives the passkey relying party ID, so it must be a bare origin.
	if u, err := url.Parse(c.UIOrigin); err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil || u.Opaque != "" ||
		u.Host != strings.ToLower(u.Host) || (u.Scheme == "https" && u.Port() == "443") || (u.Scheme == "http" && u.Port() == "80") {
		return c, fmt.Errorf("WR_UI_ORIGIN must be an http(s) origin such as https://rerun.example.com, with no path, no default port and a lower-case host")
	}
	if u, err := url.Parse(c.PublicIngestURL); err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return c, fmt.Errorf("WR_PUBLIC_INGEST_URL must be an HTTP URL")
	}
	u, err := url.Parse(c.BlobURL)
	if err != nil || (u.Scheme != "file" && u.Scheme != "s3") ||
		(u.Scheme == "file" && (u.Host != "" || !strings.HasPrefix(u.Path, "/"))) ||
		(u.Scheme == "s3" && (u.Host == "" || strings.Trim(u.Path, "/") == "")) {
		return c, fmt.Errorf("WR_BLOB_URL must be a file:// or s3:// URL")
	}
	if c.NodeID == "" || c.SpoolDir == "" {
		return c, fmt.Errorf("WR_NODE_ID and WR_SPOOL_DIR must be nonempty")
	}
	return c, nil
}
