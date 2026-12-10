package api

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/model"
)

func analyticsScope(r *http.Request) (ch.Params, int64, error) {
	project := r.URL.Query().Get("project")
	if !model.ProjectID.MatchString(project) {
		return nil, 0, fault{400, "invalid project id"}
	}
	days := int64(7)
	switch r.URL.Query().Get("days") {
	case "", "7":
	case "1":
		days = 1
	case "30":
		days = 30
	default:
		return nil, 0, fault{400, "choose 1, 7, or 30 days"}
	}
	to := time.Now().UTC()
	return ch.Params{"project": project, "from": ch.Millis(to.AddDate(0, 0, -int(days)).UnixMilli()), "to": ch.Millis(to.UnixMilli())},
		days * 24 * time.Hour.Milliseconds(), nil
}

func analyticsPath(value string) bool {
	return len(value) > 0 && len(value) <= 512 && strings.HasPrefix(value, "/") &&
		!strings.HasPrefix(value, "//") && !strings.ContainsAny(value, "?#\\ \t\r\n")
}

const pagePathSQL = `if(startsWith(url, '/'), cutQueryStringAndFragment(url), if(path(url) = '', '/', path(url)))`

func (d *Data) funnel(w http.ResponseWriter, r *http.Request) {
	params, window, err := analyticsScope(r)
	if err != nil {
		reply(w, err)
		return
	}
	steps := r.URL.Query()["step"]
	if len(steps) < 2 || len(steps) > 8 {
		reply(w, fault{400, "provide between two and eight page paths"})
		return
	}
	predicates := make([]string, len(steps))
	for i, step := range steps {
		if !analyticsPath(step) {
			reply(w, fault{400, "each step must be a page path"})
			return
		}
		key := strconv.Itoa(i)
		params["step"+key] = step
		predicates[i] = "page_path = {step" + key + ":String}"
	}
	params["window"] = strconv.FormatInt(window, 10)
	sql := `SELECT depth, count() AS sessions, groupArraySorted(30)(tuple(-last_at, sid)) AS sample
		FROM (SELECT session_id AS sid, max(toUnixTimestamp64Milli(ts)) AS last_at,
		  windowFunnel({window:UInt64}, 'strict_increase')(toUInt64(toUnixTimestamp64Milli(ts)), ` + strings.Join(predicates, ", ") + `) AS depth
		  FROM (SELECT session_id, ts, ` + pagePathSQL + ` AS page_path FROM pageviews
		    WHERE project_id = {project:String} AND ts >= ` + fromMS + ` AND ts < ` + toMS + `)
		  WHERE ` + strings.Join(predicates, " OR ") + ` GROUP BY sid HAVING depth > 0)
		GROUP BY depth`
	var groups []struct {
		Depth    int                  `json:"depth"`
		Sessions int                  `json:"sessions"`
		Sample   [][2]json.RawMessage `json:"sample"`
	}
	if err := d.index.Query(r.Context(), sql, params, &groups); err != nil {
		reply(w, err)
		return
	}
	type result struct {
		Path    string   `json:"path"`
		Reached int      `json:"reached"`
		Dropped int      `json:"dropped"`
		Replays []string `json:"replays"`
	}
	results := make([]result, len(steps))
	for i, step := range steps {
		results[i] = result{Path: step, Replays: []string{}}
	}
	for _, group := range groups {
		if group.Depth < 1 || group.Depth > len(steps) {
			continue
		}
		for i := range group.Depth {
			results[i].Reached += group.Sessions
		}
		if group.Depth == len(steps) {
			continue
		}
		drop := &results[group.Depth-1]
		drop.Dropped = group.Sessions
		for _, entry := range group.Sample {
			var sid string
			if json.Unmarshal(entry[1], &sid) == nil && model.SessionID.MatchString(sid) {
				drop.Replays = append(drop.Replays, sid)
			}
		}
	}
	httpx.JSON(w, 200, results)
}

const mapColumns, mapRows = 20, 12

type clickGrid [mapRows][mapColumns]int

type clickEvent struct {
	Type int   `json:"type"`
	TS   int64 `json:"timestamp"`
	Data struct {
		Source int     `json:"source"`
		Type   int     `json:"type"`
		X      float64 `json:"x"`
		Y      float64 `json:"y"`
		Width  float64 `json:"width"`
		Height float64 `json:"height"`
	} `json:"data"`
}

func accumulateClicks(events []clickEvent, pages []model.Page, path string, width, height float64, grid *clickGrid) int {
	if len(pages) == 0 {
		return 0
	}
	clicks, page := 0, -1
	for _, event := range events {
		for page+1 < len(pages) && pages[page+1].TS <= event.TS {
			page++
		}
		data := event.Data
		if event.Type == 4 || (event.Type == 3 && data.Source == 4) {
			width, height = data.Width, data.Height
		}
		if page < 0 || event.Type != 3 || data.Source != 2 || data.Type != 2 || width <= 0 || height <= 0 {
			continue
		}
		pageURL, err := url.Parse(pages[page].URL)
		if err != nil || (pageURL.EscapedPath() != path && !(path == "/" && pageURL.Path == "")) {
			continue
		}
		if data.X < 0 || data.Y < 0 || data.X > width || data.Y > height {
			continue
		}
		x := min(mapColumns-1, int(float64(mapColumns)*data.X/width))
		y := min(mapRows-1, int(float64(mapRows)*data.Y/height))
		grid[y][x]++
		clicks++
	}
	return clicks
}

func (d *Data) clickMap(w http.ResponseWriter, r *http.Request) {
	params, _, err := analyticsScope(r)
	if err != nil {
		reply(w, err)
		return
	}
	path := r.URL.Query().Get("path")
	if !analyticsPath(path) {
		reply(w, fault{400, "provide a page path"})
		return
	}
	params["path"] = path
	var sessions []Session
	const where = `project_id = {project:String} AND started_at >= ` + fromMS + ` AND started_at < ` + toMS
	sql := sessionBase + where + groupSessions + ` WHERE arrayExists(url -> ` + pagePathSQL + ` = {path:String}, urls)` + sessionOrder + ` LIMIT 12`
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	if err := d.index.Query(ctx, sql, params, &sessions); err != nil {
		reply(w, err)
		return
	}
	result := struct {
		Grid     clickGrid `json:"grid"`
		Clicks   int       `json:"clicks"`
		Sessions int       `json:"sessions"`
		Sample   int       `json:"sample"`
	}{Sample: len(sessions)}
	for _, session := range sessions {
		var pages []model.Page
		p, _ := sessionParams(session.Project, session.SID)
		if err := d.index.Query(ctx, `SELECT toUnixTimestamp64Milli(ts) AS ts, url FROM pageviews WHERE `+
			sessionKey+` ORDER BY ts LIMIT 2000`, p, &pages); err != nil || len(pages) == 0 {
			continue
		}
		parts, err := d.replayParts(ctx, session)
		if err != nil || len(parts) == 0 {
			continue
		}
		var events []clickEvent
		for _, part := range parts[:min(len(parts), 2)] {
			reader, err := d.openPart(ctx, part)
			if err != nil {
				continue
			}
			compressed, err := gzip.NewReader(io.LimitReader(reader, 2<<20))
			if err == nil {
				decoder := json.NewDecoder(io.LimitReader(compressed, 8<<20))
				for len(events) < 50_000 {
					var segment []clickEvent
					if err := decoder.Decode(&segment); err != nil {
						break
					}
					events = append(events, segment...)
				}
				compressed.Close()
			}
			reader.Close()
		}
		if len(events) > 0 {
			result.Sessions++
			result.Clicks += accumulateClicks(events, pages, path, float64(session.Width), float64(session.Height), &result.Grid)
		}
	}
	httpx.JSON(w, 200, result)
}
