package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

const (
	alertWindow         = 15 * time.Minute
	alertPoll           = time.Minute
	alertBatch          = 10
	alertCandidateLimit = 100
	alertMaxAttempts    = 3
)

type Alerts struct {
	store  *kv.Store
	index  Index
	hooks  map[string]*url.URL
	origin string
	client *http.Client
	email  *emailAlerts
}

type alertCandidate struct {
	IssueID  string `json:"id"`
	Message  string `json:"message"`
	Kind     string `json:"kind"`
	SID      string `json:"session_id"`
	LastSeen int64  `json:"last_seen"`
	Recent   uint64 `json:"recent"`
	Previous uint64 `json:"previous"`
}

type alertPayload struct {
	Kind                string `json:"kind"`
	Project             string `json:"project_id"`
	IssueID             string `json:"issue_id"`
	Message             string `json:"message"`
	RecentOccurrences   uint64 `json:"recent_occurrences"`
	PreviousOccurrences uint64 `json:"previous_occurrences"`
	LastSeen            int64  `json:"last_seen"`
	ReplayURL           string `json:"replay_url"`
}

const alertCandidatesSQL = `WITH hits AS (` + issueLogsSQL + `),
		fromUnixTimestamp64Milli({active:Int64}, 'UTC') AS active_time,
		fromUnixTimestamp64Milli({window:Int64}, 'UTC') AS window_start,
		fromUnixTimestamp64Milli({previous:Int64}, 'UTC') AS previous_start
	SELECT ` + issueFingerprint + ` AS id, title AS message,
		toUnixTimestamp64Milli(max(ts)) AS last_seen,
		argMax(session_id, tuple(ts, session_id)) AS session_id,
		countIf(ts >= active_time) AS recent,
		countIf(ts >= previous_start AND ts < window_start) AS previous,
		if(recent >= 10 AND recent >= 3 * previous, 'error_spike', 'new_error') AS kind
	FROM hits WHERE title != '' AND title IN (SELECT title FROM hits WHERE ts >= active_time)
	GROUP BY title HAVING min(ts) >= active_time OR kind = 'error_spike'
	ORDER BY (kind = 'error_spike') DESC, recent DESC, last_seen DESC, id
	LIMIT {limit:UInt64}`

func NewAlerts(store *kv.Store, index Index, origin, rawHooks string) (*Alerts, error) {
	rawHooks = strings.TrimSpace(rawHooks)
	if rawHooks == "" {
		return nil, nil
	}
	var hooks map[string]string
	if !strings.HasPrefix(rawHooks, "{") || json.Unmarshal([]byte(rawHooks), &hooks) != nil {
		return nil, errors.New("WR_ALERT_WEBHOOKS must be a JSON object of project IDs to webhook URLs")
	}
	if len(hooks) == 0 {
		return nil, nil
	}
	base, err := url.Parse(strings.TrimSuffix(origin, "/"))
	if err != nil || !alertHTTPURL(base) || base.Path != "" || base.RawQuery != "" || base.ForceQuery {
		return nil, errors.New("WR_UI_ORIGIN must be an HTTP origin for issue alerts")
	}
	destinations := make(map[string]*url.URL, len(hooks))
	for project, raw := range hooks {
		u, err := url.Parse(raw)
		if !model.ProjectID.MatchString(project) || len(raw) > 4096 || err != nil || !alertHTTPURL(u) {
			return nil, errors.New("WR_ALERT_WEBHOOKS contains an invalid project ID or webhook URL")
		}
		destinations[project] = u
	}
	return &Alerts{store: store, index: index, hooks: destinations, origin: base.String(), client: &http.Client{
		Timeout:       3 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

func alertHTTPURL(u *url.URL) bool {
	return u != nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil && u.Fragment == ""
}

func (a *Alerts) Run(ctx context.Context) {
	started := time.Now().UTC()
	ticker := time.NewTicker(alertPoll)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			a.check(ctx, started, now)
		}
	}
}

func (a *Alerts) check(ctx context.Context, started, now time.Time) {
	for _, project := range a.store.Projects() {
		hook := a.hooks[project.ID]
		if hook == nil && (a.email == nil || a.email.recipients[project.ID] == "") {
			continue
		}
		poll, cancel := context.WithTimeout(ctx, 45*time.Second)
		err := a.store.WithLease(poll, "issue-alerts."+project.ID, func(run context.Context) error {
			return a.checkProject(run, project, hook, started, now)
		})
		cancel()
		if err != nil && !errors.Is(err, kv.ErrBusy) && ctx.Err() == nil {
			slog.Warn("issue alert check failed", "project", project.ID, "error", err)
		}
	}
}

func (a *Alerts) checkProject(ctx context.Context, project kv.Project, hook *url.URL, started, now time.Time) error {
	windowStart := now.Add(-alertWindow)
	active := windowStart
	if started.After(active) {
		active = started
	}
	p := issueParams(project.ID, now, a.store.Settings().Retention())
	p["active"], p["window"], p["previous"] = ch.Millis(active.UnixMilli()), ch.Millis(windowStart.UnixMilli()), ch.Millis(windowStart.Add(-alertWindow).UnixMilli())
	p["limit"] = strconv.Itoa(alertCandidateLimit)
	var candidates []alertCandidate
	if err := a.index.Query(ctx, alertCandidatesSQL, p, &candidates); err != nil {
		return err
	}
	var result error
	attempts := 0
	for _, candidate := range candidates {
		if attempts >= alertBatch || ctx.Err() != nil {
			break
		}
		sent, err := a.deliver(ctx, project.ID, hook, candidate, now.UnixMilli())
		if sent {
			attempts++
		}
		result = errors.Join(result, err)
	}
	return result
}

func (a *Alerts) deliver(ctx context.Context, project string, hook *url.URL, c alertCandidate, now int64) (bool, error) {
	state, err := a.store.IssueState(ctx, project, c.IssueID)
	if err != nil || effectiveIssueStatus(state, c.LastSeen) != "open" {
		return false, err
	}
	key := project + "." + c.IssueID + "." + c.Kind
	attempt, rev, err := a.store.ReadAlertAttempt(ctx, key)
	if err != nil || attempt.Sent || attempt.Count >= alertMaxAttempts || (attempt.Count > 0 && now-attempt.Last < alertPoll.Milliseconds()) {
		return false, err
	}
	if !model.SessionID.MatchString(c.SID) {
		return false, errors.New("issue replay session is invalid")
	}
	var sessions []struct {
		Start int64 `json:"start"`
	}
	if err := a.index.Query(ctx, `SELECT min(toUnixTimestamp64Milli(started_at)) AS start FROM sessions WHERE `+sessionKey,
		ch.Params{"project": project, "sid": c.SID}, &sessions); err != nil {
		return false, err
	}
	if len(sessions) != 1 || sessions[0].Start == 0 {
		return false, nil
	}
	replayURL := a.origin + "/sessions/" + project + "/" + c.SID + "?t=" + strconv.FormatInt(max(0, c.LastSeen-sessions[0].Start), 10)
	if attempt.Count == 0 {
		attempt.Since = now
	}
	attempt.Count++
	attempt.Last = now
	rev, err = a.store.SaveAlertAttempt(ctx, key, attempt, rev)
	if err != nil {
		return false, err
	}
	payload := alertPayload{c.Kind, project, c.IssueID, c.Message, c.Recent, c.Previous, c.LastSeen, replayURL}
	deliveryID := key + "." + strconv.FormatInt(attempt.Since, 10)
	var sendErr error
	if hook != nil {
		sendErr = a.send(ctx, hook, payload, deliveryID)
	} else {
		sendErr = a.email.send(ctx, a.email.recipients[project], payload, deliveryID)
	}
	if sendErr != nil {
		return true, sendErr
	}
	attempt.Sent = true
	_, err = a.store.SaveAlertAttempt(ctx, key, attempt, rev)
	return true, err
}

var slackEscape = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

func (a *Alerts) send(ctx context.Context, hook *url.URL, payload alertPayload, deliveryID string) error {
	var body any = payload
	if host := strings.ToLower(hook.Hostname()); host == "hooks.slack.com" || host == "hooks.slack-gov.com" {
		label := "New error"
		if payload.Kind == "error_spike" {
			label = fmt.Sprintf("Error spike (%d in 15 minutes)", payload.RecentOccurrences)
		}
		body = map[string]any{
			"text":         label + " in project " + payload.Project + "\n" + slackEscape.Replace(payload.Message) + "\n<" + payload.ReplayURL + "|Open replay>",
			"unfurl_links": false,
			"unfurl_media": false,
		}
	}
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, hook.String(), bytes.NewReader(data))
	if err != nil {
		return errors.New("could not create issue webhook request")
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Idempotency-Key", deliveryID)
	response, err := a.client.Do(request)
	if err != nil {
		// Transport errors and response bodies may contain webhook credentials.
		return errors.New("issue webhook request failed")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("issue webhook returned HTTP %d", response.StatusCode)
	}
	return nil
}
