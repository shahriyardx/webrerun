package kv

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"
)

type Settings struct {
	IdleMinutes   int `json:"idle_minutes"`
	RetentionDays int `json:"retention_days"`
	PartMinutes   int `json:"part_minutes"`
	PartMB        int `json:"part_mb"`
	SessionMB     int `json:"session_mb"`
}

func DefaultSettings() Settings { return Settings{5, 30, 30, 50, 200} }

func (s Settings) Idle() time.Duration      { return time.Duration(s.IdleMinutes) * time.Minute }
func (s Settings) Retention() time.Duration { return time.Duration(s.RetentionDays) * 24 * time.Hour }

func (s Settings) Validate() error {
	for _, f := range []struct {
		name            string
		value, min, max int
	}{
		{"idle_minutes", s.IdleMinutes, 1, 120}, {"retention_days", s.RetentionDays, 1, 3650},
		{"part_minutes", s.PartMinutes, 5, 240}, {"part_mb", s.PartMB, 1, 500}, {"session_mb", s.SessionMB, 1, 5000},
	} {
		if f.value < f.min || f.value > f.max {
			return fmt.Errorf("%s must be between %d and %d", f.name, f.min, f.max)
		}
	}
	return nil
}

type Project struct {
	ID            string   `json:"id"`
	Key           string   `json:"key"`
	Name          string   `json:"name"`
	Origins       []string `json:"origins"`
	SampleRate    float64  `json:"sample_rate"`
	MaskInputs    bool     `json:"mask_inputs"`
	NetworkBodies bool     `json:"network_bodies"`
	// OtherSiteRequests records requests to websites other than the page's own
	// (analytics, ad trackers). Off by default: they are dropped when written.
	OtherSiteRequests bool `json:"other_site_requests"`
	RecordingRules
}

type RecordingRules struct {
	RecordingMode        string   `json:"recording_mode,omitempty"`
	RequireIdentity      bool     `json:"require_identity"`
	RequireConsent       bool     `json:"require_consent"`
	PathPrefixes         []string `json:"path_prefixes,omitempty"`
	BackendSessionHeader bool     `json:"backend_session_header"`
}

func (rules RecordingRules) AllowsRecording(address string, identified, consent, triggered bool) bool {
	if (rules.RequireIdentity && !identified) || (rules.RequireConsent && !consent) ||
		(rules.RecordingMode == "on_error" && !triggered) {
		return false
	}
	if len(rules.PathPrefixes) == 0 {
		return true
	}
	u, err := url.Parse(address)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return false
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	for _, prefix := range rules.PathPrefixes {
		if prefix == "/" || path == prefix || strings.HasPrefix(path, prefix+"/") {
			return true
		}
	}
	return false
}

func (rules *RecordingRules) validate() error {
	switch rules.RecordingMode {
	case "", "all", "on_error":
	default:
		return fmt.Errorf("recording mode must be all or on_error")
	}
	if len(rules.PathPrefixes) > 50 {
		return fmt.Errorf("provide at most 50 recording paths")
	}
	rules.PathPrefixes = slices.Clone(rules.PathPrefixes)
	for i, raw := range rules.PathPrefixes {
		path := strings.TrimSpace(raw)
		if len(path) > 512 || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") ||
			strings.ContainsAny(path, "?#\\ \t\r\n") {
			return fmt.Errorf("recording paths must begin with / and contain no query or fragment")
		}
		if path != "/" {
			path = strings.TrimRight(path, "/")
		}
		rules.PathPrefixes[i] = path
	}
	return nil
}

func (p Project) AllowsOrigin(origin string) bool {
	for _, allowed := range p.Origins {
		if allowed == origin {
			return true
		}
	}
	return false
}

func (p *Project) Validate() error {
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" || len(p.Name) > 128 {
		return fmt.Errorf("name must be 1 to 128 bytes")
	}
	if !(p.SampleRate >= 0 && p.SampleRate <= 100) {
		return fmt.Errorf("sample_rate must be between 0 and 100")
	}
	if len(p.Origins) == 0 || len(p.Origins) > 100 {
		return fmt.Errorf("provide 1 to 100 allowed origins")
	}
	for _, origin := range p.Origins {
		u, err := url.Parse(origin)
		if err != nil || len(origin) > 2048 || (u.Scheme != "http" && u.Scheme != "https") ||
			u.Hostname() == "" || u.User != nil || origin != u.Scheme+"://"+u.Host {
			return fmt.Errorf("invalid origin %q; use an HTTP origin without a path", origin)
		}
	}
	return p.RecordingRules.validate()
}
