package api

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"webrerun/internal/httpx"
	"webrerun/internal/model"
)

// timelineLine is one moment of a session in plain words, for AI tools that
// cannot watch a replay. At is milliseconds from the session start.
type timelineLine struct {
	At   int64  `json:"at_ms"`
	Kind string `json:"kind"`
	Text string `json:"text"`
}

const timelineMax = 400

// timeline merges pages, clicks, signals, console logs (source mapped) and
// requests into one ordered list. until_ms keeps only lines before that
// offset, and the last timelineMax lines are returned.
func (d *Data) timeline(w http.ResponseWriter, r *http.Request) {
	project, sid := r.PathValue("project"), r.PathValue("sid")
	until := int64(-1)
	if raw := r.URL.Query().Get("until_ms"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 0 {
			reply(w, fault{400, "until_ms must be a nonnegative number"})
			return
		}
		until = n
	}
	s, err := d.lookup(r.Context(), project, sid)
	if err != nil {
		reply(w, err)
		return
	}
	lines, err := d.timelineLines(r.Context(), project, sid, s.StartedAt)
	if err != nil {
		reply(w, err)
		return
	}
	if until >= 0 {
		lines = slices.DeleteFunc(lines, func(l timelineLine) bool { return l.At > until })
	}
	if len(lines) > timelineMax {
		lines = lines[len(lines)-timelineMax:]
	}
	httpx.JSON(w, 200, lines)
}

func (d *Data) timelineLines(ctx context.Context, project, sid string, start int64) ([]timelineLine, error) {
	p, err := sessionParams(project, sid)
	if err != nil {
		return nil, err
	}
	var pages []model.Page
	var logs []model.Log
	var requests []model.Request
	var signals []model.Signal
	for _, q := range []struct {
		sql string
		out any
	}{
		{"SELECT toUnixTimestamp64Milli(ts) AS ts, url, title FROM pageviews WHERE " + sessionKey + " ORDER BY ts LIMIT 25000", &pages},
		{"SELECT toUnixTimestamp64Milli(ts) AS ts, level, msg AS message FROM logs WHERE " + sessionKey + " ORDER BY ts LIMIT 25000", &logs},
		{"SELECT toUnixTimestamp64Milli(ts) AS ts, method, url, status, duration, error FROM network WHERE " + sessionKey + " ORDER BY ts LIMIT 25000", &requests},
		{"SELECT toUnixTimestamp64Milli(ts) AS ts, kind, name, value, url, selector FROM signals WHERE " + sessionKey + " ORDER BY ts LIMIT 25000", &signals},
	} {
		if err := d.index.Query(ctx, q.sql, p, q.out); err != nil {
			return nil, err
		}
	}
	d.applySourceMaps(ctx, project, logs)
	lines := make([]timelineLine, 0, len(pages)+len(logs)+len(requests)+len(signals))
	add := func(ts int64, kind, text string) {
		lines = append(lines, timelineLine{max(ts-start, 0), kind, text})
	}
	for _, pg := range pages {
		add(pg.TS, "page", "opened "+pg.URL+quoted(pg.Title))
	}
	for _, l := range logs {
		add(l.TS, "console", "console."+l.Level+": "+cmp.Or(l.MappedMessage, l.Message))
	}
	for _, rq := range requests {
		text := fmt.Sprintf("%s %s -> %d in %d ms", rq.Method, rq.URL, rq.Status, rq.Duration)
		if rq.Error != "" {
			text += " (" + rq.Error + ")"
		}
		add(rq.TS, "request", text)
	}
	for _, sg := range signals {
		switch sg.Kind {
		case "click", "rage_click", "dead_click":
			add(sg.TS, sg.Kind, strings.ReplaceAll(sg.Kind, "_", " ")+" on "+cmp.Or(strings.TrimSpace(quoted(sg.Name)), sg.Selector, "the page")+" at "+sg.URL)
		case "custom_event":
			add(sg.TS, "event", "event "+sg.Name)
		default:
			label := strings.ReplaceAll(sg.Kind, "_", " ")
			if sg.Name != "" && sg.Name != sg.Kind {
				label += " " + sg.Name
			}
			add(sg.TS, sg.Kind, fmt.Sprintf("%s %.4g", label, sg.Value))
		}
	}
	slices.SortStableFunc(lines, func(a, b timelineLine) int { return cmp.Compare(a.At, b.At) })
	return lines, nil
}

func quoted(s string) string {
	if s = strings.TrimSpace(s); s == "" {
		return ""
	}
	return " " + strconv.Quote(s)
}
