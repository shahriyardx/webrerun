package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"

	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/model"
)

const signalStart = ` FROM signals WHERE project_id = {project:String} AND started_at >= ` + fromMS + ` AND started_at < ` + toMS

// slowSignals matches Web Vitals rated poor by web.dev thresholds.
const slowSignals = `(kind = 'lcp' AND value > 4000) OR (kind = 'cls' AND value > 0.25) OR (kind = 'inp' AND value > 500)`

func signalFilters(query url.Values, params ch.Params) (string, error) {
	where := ""
	predicate := func(condition string) {
		where += ` AND (started_at, session_id) IN (SELECT started_at, session_id` + signalStart + ` AND (` + condition + `))`
	}
	for _, filter := range []struct{ key, condition string }{
		{"rage_clicks", `kind = 'rage_click'`},
		{"dead_clicks", `kind = 'dead_click'`},
		{"slow", slowSignals},
	} {
		if value := query.Get(filter.key); value != "" {
			on, err := strconv.ParseBool(value)
			if err != nil {
				return "", fault{400, "invalid " + filter.key + " filter"}
			}
			if on {
				predicate(filter.condition)
			}
		}
	}
	if event := query.Get("event"); event != "" {
		if !model.EventName.MatchString(event) {
			return "", fault{400, "invalid custom event name"}
		}
		params["event"] = event
		predicate(`kind = 'custom_event' AND name = {event:String}`)
	}
	return where, nil
}

func (d *Data) signals(w http.ResponseWriter, r *http.Request) {
	p, err := sessionParams(r.PathValue("project"), r.PathValue("sid"))
	if err != nil {
		reply(w, err)
		return
	}
	var rows []struct {
		model.Signal
		Encoded string `json:"encoded_properties"`
	}
	if err := d.index.Query(r.Context(), `SELECT toUnixTimestamp64Milli(ts) AS ts, kind, name,
		properties AS encoded_properties, value, page_ts, url
		FROM signals WHERE `+sessionKey+` AND kind != 'click' ORDER BY ts LIMIT 25000`, p, &rows); err != nil {
		reply(w, err)
		return
	}
	signals := make([]model.Signal, 0, len(rows))
	for _, row := range rows {
		props := json.RawMessage(row.Encoded)
		if len(props) == 0 || props[0] != '{' || !json.Valid(props) {
			props = json.RawMessage("{}")
		}
		row.Signal.Properties = props
		signals = append(signals, row.Signal)
	}
	httpx.JSON(w, 200, signals)
}
