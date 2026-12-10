package writer

import (
	"encoding/json"
	"math"
	"regexp"

	"webrerun/internal/ch"
	"webrerun/internal/model"
)

const (
	maxSignalProperties = 4096
	maxClickText        = 200
	maxSelector         = 256
)

var tagName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

// fraction reports whether v is a position on the page, from 0 to 1.
func fraction(v *float64) bool { return v != nil && *v >= 0 && *v <= 1 }

func signalRow(signal model.Signal, key ch.Key, start, ts string) (ch.Signal, bool) {
	if signal.Value < 0 || math.IsNaN(signal.Value) || math.IsInf(signal.Value, 0) {
		return ch.Signal{}, false
	}
	row := ch.Signal{Key: key, Start: start, TS: ts, Kind: signal.Kind, Properties: "{}", Value: signal.Value, X: -1, Y: -1}
	switch signal.Kind {
	case "click", "rage_click", "dead_click":
		row.Name = cut(signal.Name, maxClickText)
		row.URL = cut(signal.URL, maxURL)
		row.Selector = cut(signal.Selector, maxSelector)
		if tagName.MatchString(signal.Tag) {
			row.Tag = signal.Tag
		}
		if fraction(signal.X) && fraction(signal.Y) {
			row.X, row.Y = *signal.X, *signal.Y
		} else if signal.Kind == "click" {
			// Old recorders send rage and dead clicks without a position; a plain click always has one.
			return ch.Signal{}, false
		}
	case "custom_event":
		if !model.EventName.MatchString(signal.Name) {
			return ch.Signal{}, false
		}
		row.Name = signal.Name
		row.Properties = signalProperties(signal.Properties)
	case "lcp", "cls", "inp":
		if signal.PageTS <= 0 {
			return ch.Signal{}, false
		}
		row.PageTS = signal.PageTS
		row.URL = cut(signal.URL, maxURL)
	default:
		return ch.Signal{}, false
	}
	return row, true
}

func signalProperties(raw json.RawMessage) string {
	props := map[string]any{}
	if len(raw) > maxSignalProperties || json.Unmarshal(raw, &props) != nil || props == nil {
		return "{}"
	}
	for key, value := range props {
		switch value.(type) {
		case nil, bool, float64, string:
		default:
			delete(props, key)
		}
	}
	safe, err := json.Marshal(props)
	if err != nil || len(safe) > maxSignalProperties {
		return "{}"
	}
	return string(safe)
}
