package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type Index interface {
	Query(context.Context, string, ch.Params, any) error
	Exec(context.Context, string, ch.Params) error
}

type Data struct {
	shared   *kv.Store
	blobs    blob.Store
	index    Index
	settings func() kv.Settings
	writers  liveSource
}

func NewData(store *kv.Store, blobs blob.Store, index Index, internalKey string, partitions int) *Data {
	return &Data{shared: store, blobs: blobs, index: index, settings: store.Settings, writers: &liveWriters{store: store, key: internalKey, partitions: partitions,
		http: &http.Client{Timeout: 2 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}}
}

func (d *Data) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/sessions", projectOnly("", false, d.search))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}", projectOnly("project", false, d.summary))
	mux.HandleFunc("DELETE /api/sessions/{project}/{sid}", projectOnly("project", true, d.removeSession))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/events", projectOnly("project", false, d.events))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/logs", projectOnly("project", false, d.details("logs", "level, msg AS message", func() any { return new([]model.Log) })))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/network", projectOnly("project", false, d.network))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/pages", projectOnly("project", false, d.details("pageviews", "url, title", func() any { return new([]model.Page) })))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/signals", projectOnly("project", false, d.signals))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/timeline", projectOnly("project", false, d.timeline))
	mux.HandleFunc("GET /api/sessions/{project}/{sid}/notes", projectOnly("project", false, d.notes))
	mux.HandleFunc("POST /api/sessions/{project}/{sid}/notes", projectOnly("project", true, d.notes))
	mux.HandleFunc("DELETE /api/sessions/{project}/{sid}/notes/{id}", projectOnly("project", true, d.notes))
	mux.HandleFunc("PUT /api/projects/{project}/source-maps", projectOnly("project", true, d.sourceMap))
	mux.HandleFunc("DELETE /api/projects/{project}/source-maps", projectOnly("project", true, d.sourceMap))
	mux.HandleFunc("POST /api/users/delete", d.removeUser)
	mux.HandleFunc("GET /api/stats", ownerOnly(d.stats))
	mux.HandleFunc("GET /api/overview", projectOnly("", false, d.overview))
	mux.HandleFunc("GET /api/analytics/funnel", projectOnly("", false, d.funnel))
	mux.HandleFunc("GET /api/analytics/click-map", projectOnly("", false, d.clickMap))
}

type Session struct {
	ch.Key
	StartedAt int64    `json:"started_at"`
	LastSeen  int64    `json:"last_seen"`
	UserID    string   `json:"user_id"`
	Name      string   `json:"name"`
	Email     string   `json:"email"`
	Browser   string   `json:"browser"`
	OS        string   `json:"os"`
	Device    string   `json:"device"`
	Width     uint32   `json:"width"`
	Height    uint32   `json:"height"`
	Pages     uint64   `json:"pages"`
	Errors    uint64   `json:"errors"`
	Failed    uint64   `json:"failed"`
	Bytes     uint64   `json:"bytes"`
	URLs      []string `json:"urls"`
	Live      bool     `json:"live"`
}

const sessionColumns = `project_id, session_id, toUnixTimestamp64Milli(started_at) AS started_at_ms,
	toUnixTimestamp64Milli(max(last_seen)) AS last_seen_ms, max(user_id) AS user_id,
	max(name) AS name, max(email) AS email, max(browser) AS browser, max(os) AS os,
	groupUniqArrayArray(user_ids) AS user_ids, groupUniqArrayArray(user_emails) AS user_emails,
	max(device) AS device, max(width) AS width, max(height) AS height,
	sum(pages) AS pages, sum(errors) AS errors, sum(failed) AS failed,
	sum(bytes) AS bytes, groupUniqArrayArray(urls) AS urls`

const sessionBase = `SELECT project_id, session_id, started_at_ms AS started_at, last_seen_ms AS last_seen,
	user_id, name, email, browser, os, device, width, height, pages, errors, failed, bytes, urls
	FROM (SELECT ` + sessionColumns + ` FROM sessions WHERE `

const groupSessions = ` GROUP BY project_id, started_at, session_id)`
const sessionOrder = ` ORDER BY started_at DESC, session_id DESC`
const sessionKey = `project_id = {project:String} AND session_id = {sid:String}`
// maxSessionOffset bounds offsets into a session (one year), so they cannot overflow a date.
const maxSessionOffset = 365 * 24 * 3600 * 1000

const fromMS = `fromUnixTimestamp64Milli({from:Int64}, 'UTC')`
const toMS = `fromUnixTimestamp64Milli({to:Int64}, 'UTC')`

type cursor struct {
	Time int64  `json:"t"`
	SID  string `json:"s"`
}

func encodeCursor(s Session) string {
	data, _ := json.Marshal(cursor{s.StartedAt, s.SID})
	return base64.RawURLEncoding.EncodeToString(data)
}

func applyCursor(raw string, p ch.Params) (string, error) {
	if raw == "" {
		return "", nil
	}
	if len(raw) > 256 {
		return "", fault{400, "invalid cursor"}
	}
	data, err := base64.RawURLEncoding.DecodeString(raw)
	var c cursor
	if err != nil || json.Unmarshal(data, &c) != nil || c.Time <= 0 || !model.SessionID.MatchString(c.SID) {
		return "", fault{400, "invalid cursor"}
	}
	p["cursor_time"], p["cursor_sid"] = ch.Millis(c.Time), c.SID
	return ` AND (started_at, session_id) < (fromUnixTimestamp64Milli({cursor_time:Int64}, 'UTC'), {cursor_sid:String})`, nil
}

func sessionSearch(q url.Values, now time.Time) (string, ch.Params, error) {
	project := q.Get("project")
	if !model.ProjectID.MatchString(project) {
		return "", nil, fault{400, "invalid project id"}
	}
	from, to := now.AddDate(0, 0, -7), now.Add(time.Second)
	for _, field := range []struct {
		name   string
		target *time.Time
	}{{"from", &from}, {"to", &to}} {
		if text := q.Get(field.name); text != "" {
			t, err := time.Parse(time.DateOnly, text)
			if err != nil {
				return "", nil, fault{400, "dates must use YYYY-MM-DD"}
			}
			if field.name == "to" {
				t = t.AddDate(0, 0, 1)
			}
			*field.target = t
		}
	}
	if !from.Before(to) {
		return "", nil, fault{400, "start date must be before the end date"}
	}
	p := ch.Params{"project": project, "from": ch.Millis(from.UnixMilli()), "to": ch.Millis(to.UnixMilli())}
	where := `project_id = {project:String} AND started_at >= ` + fromMS + ` AND started_at < ` + toMS
	paging, err := applyCursor(q.Get("cursor"), p)
	if err != nil {
		return "", nil, err
	}
	where += paging
	signals, err := signalFilters(q, p)
	if err != nil {
		return "", nil, err
	}
	where += signals
	filters := []string{}
	for _, filter := range []struct{ name, sql string }{
		{"user", `(positionCaseInsensitiveUTF8(user_id,{user:String}) > 0 OR positionCaseInsensitiveUTF8(name,{user:String}) > 0 OR positionCaseInsensitiveUTF8(email,{user:String}) > 0 OR arrayExists(identity -> positionCaseInsensitiveUTF8(identity,{user:String}) > 0, arrayConcat(user_ids,user_emails)))`},
		{"url", `arrayExists(url -> positionCaseInsensitiveUTF8(url,{url:String}) > 0, urls)`},
		{"browser", `lowerUTF8(browser) = lowerUTF8({browser:String})`},
		{"os", `lowerUTF8(os) = lowerUTF8({os:String})`},
	} {
		if value := strings.TrimSpace(q.Get(filter.name)); value != "" {
			if len(value) > 512 {
				return "", nil, fault{400, "filter is too long"}
			}
			p[filter.name] = value
			filters = append(filters, filter.sql)
		}
	}
	if value := q.Get("log"); value != "" {
		if len(value) > 512 {
			return "", nil, fault{400, "log filter is too long"}
		}
		p["log"] = value
		// Escape LIKE metacharacters on the server so the n-gram index can use literal text.
		filters = append(filters, `session_id IN (SELECT session_id FROM logs WHERE project_id = {project:String} AND ts >= `+fromMS+` AND `+likeText("msg", "{log:String}")+`)`)
	}
	for _, field := range []string{"errors", "failed"} {
		if raw := q.Get(field); raw != "" {
			on, err := strconv.ParseBool(raw)
			if err != nil {
				return "", nil, fault{400, "invalid " + field + " filter"}
			}
			if on {
				filters = append(filters, field+" > 0")
			}
		}
	}
	if raw := q.Get("min_seconds"); raw != "" {
		n, err := strconv.ParseUint(raw, 10, 32)
		if err != nil {
			return "", nil, fault{400, "minimum duration must be a nonnegative number of seconds"}
		}
		p["min_seconds"] = strconv.FormatUint(n, 10)
		filters = append(filters, `last_seen_ms - started_at_ms >= toInt64({min_seconds:UInt32}) * 1000`)
	}
	if raw := q.Get("q"); raw != "" {
		clause, err := queryClause(raw, p)
		if err != nil {
			return "", nil, err
		}
		filters = append(filters, clause)
	}
	sql := sessionBase + where + groupSessions
	if len(filters) > 0 {
		sql += " WHERE " + strings.Join(filters, " AND ")
	}
	return sql + sessionOrder + " LIMIT 51", p, nil
}

func (d *Data) isLive(s Session) bool {
	return time.Since(time.UnixMilli(s.LastSeen)) <= d.settings().Idle()+time.Minute
}

func (d *Data) search(w http.ResponseWriter, r *http.Request) {
	sql, params, err := sessionSearch(r.URL.Query(), time.Now())
	if err != nil {
		reply(w, err)
		return
	}
	var rows []Session
	if err := d.index.Query(r.Context(), sql, params, &rows); err != nil {
		reply(w, err)
		return
	}
	next := ""
	if len(rows) > 50 {
		rows = rows[:50]
		next = encodeCursor(rows[49])
	}
	for i := range rows {
		rows[i].Live = d.isLive(rows[i])
	}
	httpx.JSON(w, 200, struct {
		Sessions []Session `json:"sessions"`
		Cursor   string    `json:"cursor"`
	}{rows, next})
}

func sessionParams(project, sid string) (ch.Params, error) {
	if !model.ProjectID.MatchString(project) || !model.SessionID.MatchString(sid) {
		return nil, kv.ErrNotFound
	}
	return ch.Params{"project": project, "sid": sid}, nil
}

func (d *Data) lookup(ctx context.Context, project, sid string) (Session, error) {
	p, err := sessionParams(project, sid)
	if err != nil {
		return Session{}, err
	}
	var rows []Session
	if err := d.index.Query(ctx, sessionBase+sessionKey+groupSessions+sessionOrder+" LIMIT 1", p, &rows); err != nil {
		return Session{}, err
	}
	if len(rows) == 0 {
		return Session{}, kv.ErrNotFound
	}
	s := rows[0]
	s.Live = d.isLive(s)
	return s, nil
}

func (d *Data) summary(w http.ResponseWriter, r *http.Request) {
	s, err := d.lookup(r.Context(), r.PathValue("project"), r.PathValue("sid"))
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, s)
}

func (d *Data) details(table, columns string, out func() any) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, err := sessionParams(r.PathValue("project"), r.PathValue("sid"))
		if err != nil {
			reply(w, err)
			return
		}
		rows := out()
		if err := d.index.Query(r.Context(), "SELECT toUnixTimestamp64Milli(ts) AS ts, "+columns+" FROM "+table+" WHERE "+sessionKey+" ORDER BY ts LIMIT 25000", p, rows); err != nil {
			reply(w, err)
			return
		}
		if logs, ok := rows.(*[]model.Log); ok {
			d.applySourceMaps(r.Context(), r.PathValue("project"), *logs)
		}
		httpx.JSON(w, 200, rows)
	}
}

const networkSQL = "SELECT toUnixTimestamp64Milli(network.ts) AS ts, method, url, status, duration, size, error, request_body, response_body FROM network WHERE " + sessionKey

// network lists a session's requests. Optional filters: url (part of the
// address, any case), failed=true (no answer, or status 400 and up), and
// from_ms / until_ms, in milliseconds from the session start.
func (d *Data) network(w http.ResponseWriter, r *http.Request) {
	project, sid := r.PathValue("project"), r.PathValue("sid")
	p, err := sessionParams(project, sid)
	if err != nil {
		reply(w, err)
		return
	}
	q, where := r.URL.Query(), ""
	if part := strings.TrimSpace(q.Get("url")); part != "" {
		if len(part) > 512 {
			reply(w, fault{400, "filter is too long"})
			return
		}
		where += ` AND positionCaseInsensitiveUTF8(url, {url:String}) > 0`
		p["url"] = part
	}
	switch q.Get("failed") {
	case "", "false":
	case "true":
		where += ` AND (status = 0 OR status >= 400)`
	default:
		reply(w, fault{400, "failed must be true or false"})
		return
	}
	offsets := map[string]int64{}
	for _, name := range []string{"from_ms", "until_ms"} {
		raw := q.Get(name)
		if raw == "" {
			continue
		}
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 0 || n > maxSessionOffset {
			reply(w, fault{400, name + " must be a number of milliseconds from the session start"})
			return
		}
		offsets[name] = n
	}
	if len(offsets) > 0 {
		s, err := d.lookup(r.Context(), project, sid)
		if err != nil {
			reply(w, err)
			return
		}
		if n, ok := offsets["from_ms"]; ok {
			where += ` AND network.ts >= ` + fromMS
			p["from"] = ch.Millis(s.StartedAt + n)
		}
		if n, ok := offsets["until_ms"]; ok {
			where += ` AND network.ts <= ` + toMS
			p["to"] = ch.Millis(s.StartedAt + n)
		}
	}
	rows := []model.Request{}
	if err := d.index.Query(r.Context(), networkSQL+where+" ORDER BY network.ts LIMIT 25000", p, &rows); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, rows)
}

func (d *Data) deleteSession(ctx context.Context, s Session) error {
	if d.isLive(s) {
		return fault{409, "live sessions cannot be deleted"}
	}
	// ClickHouse can lag behind the writers, so also ask the writers. A session
	// with parts still on a writer's disk is recording or about to upload.
	if d.writers != nil && d.writers.active(ctx, s.Project, s.SID) {
		return fault{409, "live sessions cannot be deleted; try again in a minute"}
	}
	p, err := sessionParams(s.Project, s.SID)
	if err != nil {
		return err
	}
	remove := func(ctx context.Context) error {
		if d.shared != nil {
			if err := d.shared.MarkDeleted(ctx, s.Project, s.SID); err != nil {
				return err
			}
			if d.writers != nil {
				if err := d.writers.purge(ctx, s.Project, s.SID); err != nil {
					return err
				}
			}
		}
		if err := d.blobs.DeletePrefix(ctx, model.BlobPrefix(time.UnixMilli(s.StartedAt), s.Project, s.SID)); err != nil {
			return err
		}
		for _, table := range []string{"logs", "network", "pageviews", "signals", "sessions"} {
			if err := d.index.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE "+sessionKey+" SETTINGS mutations_sync=1", p); err != nil {
				return err
			}
		}
		return nil
	}
	if d.shared == nil {
		return remove(ctx)
	}
	return d.shared.WithRecordingLease(ctx, s.Project, s.SID, remove)
}

func (d *Data) removeSession(w http.ResponseWriter, r *http.Request) {
	s, err := d.lookup(r.Context(), r.PathValue("project"), r.PathValue("sid"))
	if err == nil {
		err = d.deleteSession(r.Context(), s)
	}
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}

type userDeletion struct {
	Deleted int      `json:"deleted"`
	Skipped []string `json:"skipped"`
}

func (d *Data) deleteUser(ctx context.Context, project, user, email string) (userDeletion, error) {
	result := userDeletion{Skipped: []string{}}
	if !model.ProjectID.MatchString(project) || len(user) > 512 || len(email) > 512 || (user == "") == (email == "") {
		return result, fault{400, "provide a project and exactly one user id or email"}
	}
	p := ch.Params{"project": project, "user": user, "email": email}
	condition := ` WHERE user_id = {user:String} OR has(user_ids,{user:String})`
	if email != "" {
		condition = ` WHERE lowerUTF8(email) = lowerUTF8({email:String}) OR arrayExists(address -> lowerUTF8(address) = lowerUTF8({email:String}), user_emails)`
	}
	raw := ""
	for {
		page, err := applyCursor(raw, p)
		if err != nil {
			return result, err
		}
		var rows []Session
		if err := d.index.Query(ctx, sessionBase+`project_id = {project:String}`+page+groupSessions+condition+sessionOrder+" LIMIT 100", p, &rows); err != nil {
			return result, err
		}
		for _, s := range rows {
			err := d.deleteSession(ctx, s)
			var f fault
			switch {
			case errors.As(err, &f) && f.status == 409:
				result.Skipped = append(result.Skipped, s.SID)
			case err != nil:
				return result, err
			default:
				result.Deleted++
			}
		}
		if len(rows) < 100 {
			return result, nil
		}
		raw = encodeCursor(rows[len(rows)-1])
	}
}

func (d *Data) removeUser(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Project string `json:"project"`
		UserID  string `json:"user_id"`
		Email   string `json:"email"`
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	if err := checkProject(r, in.Project, true); err != nil {
		reply(w, err)
		return
	}
	result, err := d.deleteUser(r.Context(), in.Project, strings.TrimSpace(in.UserID), strings.TrimSpace(in.Email))
	if err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, result)
}

func (d *Data) stats(w http.ResponseWriter, r *http.Request) {
	var projects []struct {
		Project  string `json:"project_id"`
		Sessions uint64 `json:"sessions"`
		Bytes    uint64 `json:"bytes"`
	}
	var daily []struct {
		Day      string `json:"day"`
		Sessions uint64 `json:"sessions"`
	}
	const totals = `SELECT project_id, uniqExact(tuple(started_at,session_id)) AS sessions, sum(bytes) AS bytes FROM sessions GROUP BY project_id`
	const trend = `SELECT toString(toDate(started_at)) AS day, uniqExact(tuple(project_id,started_at,session_id)) AS sessions
		FROM sessions WHERE started_at >= toStartOfDay(now('UTC')) - INTERVAL 6 DAY GROUP BY day ORDER BY day`
	if err := d.index.Query(r.Context(), totals, nil, &projects); err != nil {
		reply(w, err)
		return
	}
	if err := d.index.Query(r.Context(), trend, nil, &daily); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 200, map[string]any{"projects": projects, "daily": daily})
}

const maxReplayMember = 64 << 20
const maxReplayEvents = math.MaxInt32
