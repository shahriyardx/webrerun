package writer

import (
	"encoding/json"
	"math"

	"webrerun/internal/ch"
	"webrerun/internal/model"
)

const maxSignalProperties = 4096

func signalRow(signal model.Signal, key ch.Key, start, ts string) (ch.Signal, bool) {
	if signal.Value < 0 || math.IsNaN(signal.Value) || math.IsInf(signal.Value, 0) {
		return ch.Signal{}, false
	}
	row := ch.Signal{Key: key, Start: start, TS: ts, Kind: signal.Kind, Properties: "{}", Value: signal.Value}
	switch signal.Kind {
	case "rage_click", "dead_click":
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
