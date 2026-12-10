package kv

import "testing"

func TestRecordingRulesLimitCapture(t *testing.T) {
	rules := RecordingRules{RecordingMode: "on_error", RequireIdentity: true, RequireConsent: true, PathPrefixes: []string{"/checkout"}}
	for _, fixture := range []struct {
		url                                  string
		identified, consent, triggered, want bool
	}{
		{"https://example.test/checkout/order", true, true, true, true},
		{"https://example.test/checkout", true, true, true, true},
		{"https://example.test/checkout-preview", true, true, true, false},
		{"https://example.test/checkout", true, false, true, false},
		{"https://example.test/checkout", false, true, true, false},
		{"https://example.test/checkout", true, true, false, false},
	} {
		if got := rules.AllowsRecording(fixture.url, fixture.identified, fixture.consent, fixture.triggered); got != fixture.want {
			t.Errorf("rules for %+v returned %t", fixture, got)
		}
	}
}
