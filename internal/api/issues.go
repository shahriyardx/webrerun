package api

import (
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

var issueID = regexp.MustCompile("^[a-f0-9]{64}$")

type issue struct {
	ID            string `json:"id"`
	Message       string `json:"message"`
	Status        string `json:"status"`
	FirstSeen     int64  `json:"first_seen"`
	LastSeen      int64  `json:"last_seen"`
	SessionID     string `json:"session_id"`
	ReplayOffset  int64  `json:"replay_offset"`
	Occurrences   uint64 `json:"occurrences"`
	Sessions      uint64 `json:"sessions"`
	AffectedUsers uint64 `json:"affected_users"`
}

type issueList struct {
	Issues []issue `json:"issues"`
	Cursor string  `json:"cursor"`
}

const issuePageSize = 50

const (
	issueLogsSQL = `SELECT session_id, ts, trimBoth(splitByChar('\n', msg)[1]) AS title
		FROM logs WHERE project_id = {project:String} AND level = 'error'
			AND ts >= ` + fromMS + ` AND ts < ` + toMS
	issueFingerprint = `lower(hex(SHA256(title)))`
	issueJoinSQL     = ` LEFT ANY JOIN (
		SELECT session_id, min(started_at) AS session_start,
			multiIf(max(user_id) != '', concat('id:', max(user_id)),
				max(email) != '', concat('email:', lowerUTF8(max(email))), '') AS identity
		FROM sessions WHERE project_id = {project:String} GROUP BY session_id
	) AS people USING (session_id)`
	issueListSQL = `SELECT ` + issueFingerprint + ` AS id, title AS message,
		toUnixTimestamp64Milli(min(ts)) AS first_seen, toUnixTimestamp64Milli(max(ts)) AS last_seen,
		count() AS occurrences, uniqExact(e.session_id) AS sessions,
		uniqExactIf(identity, identity != '') AS affected_users,
		argMax(e.session_id, tuple(ts, e.session_id)) AS session_id,
		argMax(if(toUnixTimestamp64Milli(session_start) = 0, -1, greatest(0, dateDiff('millisecond', session_start, ts))), tuple(ts, e.session_id)) AS replay_offset
		FROM (` + issueLogsSQL + `) AS e` + issueJoinSQL + `
		WHERE title != '' GROUP BY title`
)

func issueParams(project string, now time.Time, retention time.Duration) ch.Params {
	return ch.Params{"project": project, "from": ch.Millis(now.Add(-retention).UnixMilli()), "to": ch.Millis(now.UnixMilli())}
}

func effectiveIssueStatus(state kv.IssueState, lastSeen int64) string {
	if state.Status == "ignored" || (state.Status == "resolved" && lastSeen <= state.LastSeen) {
		return state.Status
	}
	return "open"
}

func (a *API) issueProject(w http.ResponseWriter, r *http.Request) (string, bool) {
	project := r.PathValue("project")
	if !model.ProjectID.MatchString(project) {
		reply(w, fault{400, "invalid project id"})
		return "", false
	}
	if _, ok := a.store.Project(project); !ok {
		reply(w, kv.ErrNotFound)
		return "", false
	}
	return project, true
}

func (a *API) listIssues(w http.ResponseWriter, r *http.Request) {
	project, ok := a.issueProject(w, r)
	if !ok {
		return
	}
	p := issueParams(project, time.Now(), a.store.Settings().Retention())
	sql := issueListSQL
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		since, id, cut := strings.Cut(raw, ".")
		at, err := strconv.ParseInt(since, 10, 64)
		if !cut || err != nil || at <= 0 || !issueID.MatchString(id) {
			reply(w, fault{400, "invalid issue cursor"})
			return
		}
		p["before"], p["before_id"] = ch.Millis(at), id
		sql += ` HAVING (last_seen, id) < ({before:Int64}, {before_id:String})`
	}
	sql += fmt.Sprintf(" ORDER BY last_seen DESC, id DESC LIMIT %d", issuePageSize+1)
	var rows []issue
	if err := a.data.index.Query(r.Context(), sql, p, &rows); err != nil {
		reply(w, err)
		return
	}
	next := ""
	if len(rows) > issuePageSize {
		rows = rows[:issuePageSize]
		last := rows[len(rows)-1]
		next = ch.Millis(last.LastSeen) + "." + last.ID
	}
	for i := range rows {
		state, err := a.store.IssueState(r.Context(), project, rows[i].ID)
		if err != nil {
			reply(w, err)
			return
		}
		rows[i].Status = effectiveIssueStatus(state, rows[i].LastSeen)
	}
	if rows == nil {
		rows = []issue{}
	}
	httpx.JSON(w, 200, issueList{rows, next})
}

func (a *API) setIssueStatus(w http.ResponseWriter, r *http.Request) {
	project, ok := a.issueProject(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if !issueID.MatchString(id) {
		reply(w, fault{400, "invalid issue id"})
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if err := httpx.ReadJSON(w, r, &input); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	switch input.Status {
	case "open", "resolved", "ignored":
	default:
		reply(w, fault{400, "status must be open, resolved, or ignored"})
		return
	}
	p := issueParams(project, time.Now(), a.store.Settings().Retention())
	p["issue"] = id
	var rows []struct {
		LastSeen int64 `json:"last_seen"`
	}
	sql := `SELECT toUnixTimestamp64Milli(max(ts)) AS last_seen FROM (` + issueLogsSQL + `)
		WHERE title != '' AND ` + issueFingerprint + ` = {issue:String} HAVING count() > 0`
	if err := a.data.index.Query(r.Context(), sql, p, &rows); err != nil {
		reply(w, err)
		return
	}
	if len(rows) == 0 {
		reply(w, kv.ErrNotFound)
		return
	}
	if err := a.store.SetIssueState(r.Context(), project, id, kv.IssueState{Status: input.Status, LastSeen: rows[0].LastSeen}); err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
