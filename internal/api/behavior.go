package api

import (
	"context"
	"encoding/json"
	"net/http"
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

// clickDevices maps the click map's device switch to sessions.device values.
// Headless browsers ("bot") draw the desktop layout, so they count as desktop.
var clickDevices = map[string]string{"desktop": `device IN ('desktop', 'bot')`, "mobile": `device IN ('mobile', 'tablet')`}

type clickPoint struct {
	Kind string  `json:"kind"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	N    int     `json:"n"`
}

type clickElement struct {
	Text     string `json:"text"`
	Selector string `json:"selector"`
	Tag      string `json:"tag"`
	Clicks   int    `json:"clicks"`
	Rage     int    `json:"rage"`
	Dead     int    `json:"dead"`
}

// clickMap reads the click, rage click and dead click rows recorded on one page path.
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
	device := r.URL.Query().Get("device")
	if device == "" {
		device = "desktop"
	}
	sessions, ok := clickDevices[device]
	if !ok {
		reply(w, fault{400, "choose desktop or mobile"})
		return
	}
	params["path"] = path
	where := signalStart + ` AND kind IN ('click', 'rage_click', 'dead_click') AND x >= 0 AND url != ''
		AND ` + pagePathSQL + ` = {path:String}
		AND session_id IN (SELECT session_id FROM sessions WHERE project_id = {project:String}
			AND started_at >= ` + fromMS + ` AND started_at < ` + toMS + ` AND ` + sessions + `)`
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()

	var totals []struct {
		Clicks   int    `json:"clicks"`
		Sessions int    `json:"sessions"`
		Rage     int    `json:"rage"`
		Dead     int    `json:"dead"`
		Latest   string `json:"latest"`
		LatestTS int64  `json:"latest_ts"`
	}
	if err := d.index.Query(ctx, `SELECT countIf(kind = 'click') AS clicks, uniqExactIf(session_id, kind = 'click') AS sessions,
		countIf(kind = 'rage_click') AS rage, countIf(kind = 'dead_click') AS dead,
		argMaxIf(session_id, ts, kind = 'click') AS latest, toUnixTimestamp64Milli(maxIf(ts, kind = 'click')) AS latest_ts`+where, params, &totals); err != nil {
		reply(w, err)
		return
	}
	result := struct {
		Clicks   int            `json:"clicks"`
		Sessions int            `json:"sessions"`
		Rage     int            `json:"rage"`
		Dead     int            `json:"dead"`
		Points   []clickPoint   `json:"points"`
		Elements []clickElement `json:"elements"`
		// Snapshot is the session whose latest click on the page gives the page picture.
		Snapshot *struct {
			Session string `json:"session"`
			TS      int64  `json:"ts"`
		} `json:"snapshot,omitempty"`
	}{Points: []clickPoint{}, Elements: []clickElement{}}
	if len(totals) == 0 || totals[0].Clicks+totals[0].Rage+totals[0].Dead == 0 {
		httpx.JSON(w, 200, result)
		return
	}
	t := totals[0]
	result.Clicks, result.Sessions, result.Rage, result.Dead = t.Clicks, t.Sessions, t.Rage, t.Dead
	if t.Clicks > 0 {
		result.Snapshot = &struct {
			Session string `json:"session"`
			TS      int64  `json:"ts"`
		}{t.Latest, t.LatestTS}
	}
	if err := d.index.Query(ctx, `SELECT kind, round(x, 3) AS x, round(y, 3) AS y, count() AS n`+where+`
		GROUP BY kind, x, y ORDER BY n DESC LIMIT 20000`, params, &result.Points); err != nil {
		reply(w, err)
		return
	}
	if err := d.index.Query(ctx, `SELECT name AS text, selector, tag, countIf(kind = 'click') AS clicks,
		countIf(kind = 'rage_click') AS rage, countIf(kind = 'dead_click') AS dead`+where+`
		GROUP BY text, selector, tag ORDER BY clicks DESC, rage + dead DESC, text LIMIT 15`, params, &result.Elements); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, result)
}
