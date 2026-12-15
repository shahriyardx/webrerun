package api

import (
	"fmt"
	"net/http"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type overviewMetrics struct {
	Sessions           uint64 `json:"sessions"`
	UniqueUsers        uint64 `json:"unique_users"`
	IdentifiedSessions uint64 `json:"identified_sessions"`
	ErrorSessions      uint64 `json:"error_sessions"`
	FailedRequests     uint64 `json:"failed_requests"`
	NetworkRequests    uint64 `json:"network_requests"`
	MedianDurationMS   uint64 `json:"median_duration_ms"`
	Pageviews          uint64 `json:"pageviews"`
}

type overviewHour struct {
	Hour          int64  `json:"hour"`
	Sessions      uint64 `json:"sessions"`
	ErrorSessions uint64 `json:"error_sessions"`
}

type overviewError struct {
	Message  string `json:"message"`
	Sessions uint64 `json:"sessions"`
}

type overviewBrowser struct {
	Browser  string `json:"browser"`
	Sessions uint64 `json:"sessions"`
}

type overviewPage struct {
	URL   string `json:"url"`
	Views uint64 `json:"views"`
}

type overviewStorage struct {
	ScreenBytes     uint64 `json:"screen_bytes"`
	IndexBytes      uint64 `json:"index_bytes"`
	Sessions        uint64 `json:"retained_sessions"`
	OldestStartedAt int64  `json:"oldest_started_at"`
}

type overviewData struct {
	From                int64             `json:"from"`
	To                  int64             `json:"to"`
	ComparisonAvailable bool              `json:"comparison_available"`
	Current             overviewMetrics   `json:"current"`
	Previous            overviewMetrics   `json:"previous"`
	Hourly              []overviewHour    `json:"hourly"`
	TopErrors           []overviewError   `json:"top_errors"`
	Browsers            []overviewBrowser `json:"browsers"`
	Pages               []overviewPage    `json:"pages"`
	Storage             *overviewStorage  `json:"storage,omitempty"`
	Recent              []Session         `json:"recent"`
	LiveSessions        uint64            `json:"live_sessions"`
}

const (
	overviewProject = `project_id = {project:String}`
	overviewStart   = `fromUnixTimestamp64Milli({previous:Int64}, 'UTC')`
	overviewGroup   = ` GROUP BY project_id, started_at, session_id`
	overviewEvents  = overviewProject + ` AND ts >= ` + fromMS + ` AND ts < ` + toMS

	// Deduplicate indexed batches by the same recording key as the search API.
	overviewSessionsSQL = `SELECT toUInt8(started_at >= ` + fromMS + `) AS current_period,
		count() AS sessions, uniqExactIf(identity, identity != '') AS unique_users,
		countIf(identity != '') AS identified_sessions, countIf(errors > 0) AS error_sessions,
		toUInt64(quantileExactInclusive(0.5)(duration_ms)) AS median_duration_ms,
		sum(pages) AS pageviews, countIf(last >= fromUnixTimestamp64Milli({live:Int64}, 'UTC')) AS live
		FROM (SELECT started_at, max(last_seen) AS last,
			greatest(0, dateDiff('millisecond', started_at, max(last_seen))) AS duration_ms,
			multiIf(max(user_id) != '', concat('id:', max(user_id)),
				max(email) != '', concat('email:', lowerUTF8(max(email))), '') AS identity,
			sum(errors) AS errors, sum(pages) AS pages
		FROM sessions WHERE ` + overviewProject + ` AND started_at >= ` + overviewStart + ` AND started_at < ` + toMS +
		overviewGroup + `) GROUP BY current_period SETTINGS optimize_aggregation_in_order = 1`

	overviewNetworkSQL = `SELECT toUInt8(ts >= ` + fromMS + `) AS current_period,
		count() AS network_requests, countIf(status = 0 OR status >= 400) AS failed_requests
		FROM network WHERE ` + overviewProject + ` AND ts >= ` + overviewStart + ` AND ts < ` + toMS + `
		GROUP BY current_period`

	overviewHourlySQL = `SELECT toUnixTimestamp64Milli(toDateTime64(toStartOfHour(started_at, 'UTC'), 3, 'UTC')) AS hour,
		count() AS sessions, countIf(errors > 0) AS error_sessions
		FROM (SELECT started_at, sum(errors) AS errors FROM sessions
		WHERE ` + overviewProject + ` AND started_at >= ` + fromMS + ` AND started_at < ` + toMS +
		overviewGroup + `) GROUP BY hour ORDER BY hour SETTINGS optimize_aggregation_in_order = 1`

	// Grouped like Issues (first line of the message), so resolved and ignored
	// issues can be left out; extra rows leave room for the ones skipped.
	overviewErrorsSQL = `SELECT ` + issueFingerprint + ` AS id, title AS message, uniqExact(session_id) AS sessions,
		toUnixTimestamp64Milli(max(ts)) AS last_seen
		FROM (SELECT session_id, ts, trimBoth(splitByChar('\n', msg)[1]) AS title
			FROM logs WHERE ` + overviewEvents + ` AND level = 'error')
		WHERE title != '' GROUP BY title ORDER BY sessions DESC, title LIMIT 100`

	overviewBrowsersSQL = `SELECT browser_name AS browser, count() AS sessions
		FROM (SELECT if(max(browser) = '', 'Unknown', max(browser)) AS browser_name
		FROM sessions WHERE ` + overviewProject + ` AND started_at >= ` + fromMS + ` AND started_at < ` + toMS +
		overviewGroup + `) GROUP BY browser_name ORDER BY sessions DESC, browser_name SETTINGS optimize_aggregation_in_order = 1`

	overviewPagesSQL = `SELECT page_path AS url, count() AS views
		FROM (SELECT if(startsWith(url, '/'), cutQueryStringAndFragment(url),
			if(path(url) = '', '/', path(url))) AS page_path
		FROM pageviews WHERE ` + overviewEvents + ` AND url != '')
		GROUP BY page_path ORDER BY views DESC, page_path LIMIT 5`

	// Compressed payload bytes come from the writer's index. ClickHouse parts
	// are shared by projects, so both storage figures cover the installation.
	overviewStorageSQL = `SELECT sum(screen_bytes) AS screen_bytes, count() AS retained_sessions,
		if(count() = 0, 0, toUnixTimestamp64Milli(min(started_at))) AS oldest_started_at,
		(SELECT sum(bytes_on_disk) FROM system.parts WHERE database = currentDatabase() AND active
			AND table IN ('sessions', 'logs', 'network', 'pageviews', 'signals')) AS index_bytes
		FROM (SELECT started_at, sum(bytes) AS screen_bytes FROM sessions
		GROUP BY project_id, started_at, session_id) SETTINGS optimize_aggregation_in_order = 1`

	overviewRecentSQL = sessionBase + overviewProject + ` AND started_at >= ` + fromMS + ` AND started_at < ` + toMS +
		groupSessions + sessionOrder + ` LIMIT 6 SETTINGS optimize_aggregation_in_order = 1`
)

func (d *Data) overview(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	project := query.Get("project")
	if !model.ProjectID.MatchString(project) {
		reply(w, fault{400, "invalid project id"})
		return
	}
	days := 7
	switch query.Get("days") {
	case "", "7":
	case "1":
		days = 1
	case "30":
		days = 30
	default:
		reply(w, fault{400, "days must be 1, 7, or 30"})
		return
	}

	now := time.Now().UTC().Truncate(time.Millisecond)
	from := now.AddDate(0, 0, -days)
	settings := d.settings()
	live := now.Add(-settings.Idle() - time.Minute).UnixMilli()
	data := overviewData{
		From: from.UnixMilli(), To: now.UnixMilli(),
		ComparisonAvailable: settings.RetentionDays >= 2*days,
	}
	previous := from
	if data.ComparisonAvailable {
		previous = from.AddDate(0, 0, -days)
	}
	params := ch.Params{
		"project": project, "from": ch.Millis(data.From), "to": ch.Millis(data.To),
		"previous": ch.Millis(previous.UnixMilli()), "live": ch.Millis(live),
	}

	var summaries []struct {
		overviewMetrics
		Current uint8  `json:"current_period"`
		Live    uint64 `json:"live"`
	}
	var network []struct {
		Current uint8  `json:"current_period"`
		Total   uint64 `json:"network_requests"`
		Failed  uint64 `json:"failed_requests"`
	}
	var topErrors []struct {
		overviewError
		ID       string `json:"id"`
		LastSeen int64  `json:"last_seen"`
	}
	var hours []overviewHour
	var storage []overviewStorage
	type overviewQuery struct {
		name string
		sql  string
		out  any
	}
	queries := []overviewQuery{
		{"session metrics", overviewSessionsSQL, &summaries},
		{"network metrics", overviewNetworkSQL, &network},
		{"hourly activity", overviewHourlySQL, &hours},
		{"top errors", overviewErrorsSQL, &topErrors},
		{"browser share", overviewBrowsersSQL, &data.Browsers},
		{"top pages", overviewPagesSQL, &data.Pages},
		{"recent sessions", overviewRecentSQL, &data.Recent},
	}
	if actor(r.Context()).Role == kv.Owner {
		queries = append(queries, overviewQuery{"storage", overviewStorageSQL, &storage})
	}
	for _, q := range queries {
		if err := d.index.Query(r.Context(), q.sql, params, q.out); err != nil {
			reply(w, fmt.Errorf("overview %s: %w", q.name, err))
			return
		}
	}

	data.TopErrors = []overviewError{}
	for _, row := range topErrors {
		if len(data.TopErrors) == 5 {
			break
		}
		if d.shared != nil {
			state, err := d.shared.IssueState(r.Context(), project, row.ID)
			if err != nil {
				reply(w, err)
				return
			}
			if effectiveIssueStatus(state, row.LastSeen) != "open" {
				continue
			}
		}
		data.TopErrors = append(data.TopErrors, row.overviewError)
	}

	periods := [2]*overviewMetrics{&data.Previous, &data.Current}
	for _, row := range summaries {
		*periods[row.Current] = row.overviewMetrics
		if row.Current == 1 {
			data.LiveSessions = row.Live
		}
	}
	for _, row := range network {
		period := periods[row.Current]
		period.NetworkRequests, period.FailedRequests = row.Total, row.Failed
	}
	for i := range data.Recent {
		data.Recent[i].Live = data.Recent[i].LastSeen >= live
	}
	if len(storage) > 0 {
		data.Storage = &storage[0]
	}

	// ClickHouse only returns populated buckets. Preserve gaps in the chart
	// by returning zeroes for every UTC hour intersecting the requested range.
	data.Hourly = make([]overviewHour, 0, days*24+1)
	for hour := from.Truncate(time.Hour); hour.Before(now); hour = hour.Add(time.Hour) {
		bucket := overviewHour{Hour: hour.UnixMilli()}
		if len(hours) > 0 && hours[0].Hour == bucket.Hour {
			bucket, hours = hours[0], hours[1:]
		}
		data.Hourly = append(data.Hourly, bucket)
	}

	httpx.JSON(w, 200, data)
}
