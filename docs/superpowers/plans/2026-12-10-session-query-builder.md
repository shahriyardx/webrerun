# Session Query Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users search sessions with field · operator · value conditions combined by AND / OR / NOT, through a `q` query key and a builder panel behind "More filters".

**Architecture:** The server turns the JSON tree in `q` into one SQL predicate for the outer `WHERE` of the existing session search, with every value bound as a ClickHouse parameter. The UI keeps the tree in the URL, edits it in a builder panel under the slim filter row, and shows it as a one-line summary when closed.

**Tech Stack:** Go 1.27 (`internal/api`), ClickHouse SQL, Next.js 16 / React / Tailwind v4 (`ui/`), vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-session-query-builder-design.md`

## Global Constraints

- Query key `q`; group `{"m":"all"|"any","not"?:true,"c":[…]}`; condition `{"f","o","v"?,"k"?}`.
- Depth at most 3 groups (root counts as 1); at most 20 conditions; text value at most 512 bytes; `q` at most 3000 bytes.
- Empty groups are rejected; unknown JSON keys are rejected.
- `q` combines with the flat keys using AND; the flat keys keep working.
- Values never enter SQL text; only `{qN:String}`, `{qN:Int64}`, `{qNk:String}` placeholders do.
- Errors: HTTP 400 with `condition N: …` for condition problems (N counts from 1 in tree order).
- Field ids and operators exactly as the spec's table; the Go and TS lists are pinned by tests on both sides.
- UI: no native `<select>`; calm 32px controls matching `docs/mockups/13-session-filters.html` option D; primary action on the right.

## Review Focus

- `"v": null` or a missing value on an operator that needs one must be a 400, not a silent match-everything (Task 1 test `TestQueryClauseRejects` row "null value").
- A float or numeric string for a number field (`"v": 500.5`, `"v": "500"`) must be a 400 (Task 1, rows "float" and "string number").
- Quotes, backslashes, `%`, `_` and placeholder-looking text in values must not change the SQL text (Task 1 `TestQueryClauseKeepsValuesOutOfSQL`).
- Old links with flat `url`/`log`/`event`/`browser`/`os`/`min_seconds` keys must still filter, and opening the builder must carry them into conditions (Task 3 `fromFlat` tests, Task 4 builder open test).
- A broken `q` in the URL (hand-edited) must not crash the page: the summary hides and the server's 400 shows as the page error (Task 3 `decodeQuery` test with bad JSON).

## File Structure

- Create `internal/api/query.go` — parse `q`, field table, SQL for groups and conditions.
- Create `internal/api/query_test.go` — parser, limits, SQL shape, injection, field pin, ClickHouse integration.
- Modify `internal/api/signals.go` — share the slow Web Vitals predicate as `slowSignals`.
- Modify `internal/api/data.go` — `sessionSearch` appends the `q` clause.
- Create `ui/lib/query.ts` — tree types, field catalog, encode/decode, summary text, tree edits, validation, flat-key conversion.
- Create `ui/lib/query.test.ts` — tests for the above.
- Modify `ui/lib/filters.ts` — add `q` to the known keys.
- Create `ui/app/(workspace)/sessions/query-builder.tsx` — the builder panel.
- Create `ui/app/(workspace)/sessions/query-builder.test.tsx` — builder tests.
- Modify `ui/app/(workspace)/sessions/filters.tsx` — replace the More filters popover with the builder toggle and summary chip.
- Modify `ui/app/(workspace)/sessions/filters.test.tsx` — tests that used the old popover.
- Modify `ui/e2e/webrerun.spec.ts` — the sessions step uses the builder with OR.

---

### Task 1: Server query clause

**Files:**
- Create: `internal/api/query.go`
- Create: `internal/api/query_test.go`
- Modify: `internal/api/signals.go:22-24` (slow predicate)

**Interfaces:**
- Consumes: `ch.Params` (`map[string]string`), `fault{status, message}`, `fromMS`, `signalStart`, `model.EventName`.
- Produces: `func queryClause(raw string, p ch.Params) (string, error)`; `func queryFieldIDs() []string`; `var queryFields map[string]queryField`; `const slowSignals string`.

- [ ] **Step 1: Write the failing tests**

`internal/api/query_test.go`:

```go
package api

import (
	"slices"
	"strings"
	"testing"

	"webrerun/internal/ch"
)

func TestQueryFieldsPinned(t *testing.T) {
	// Must match ui/lib/query.ts; update both sides together.
	want := map[string][]string{
		"browser": {"is", "is_not"}, "console_error": {"contains", "not_contains"}, "console_text": {"contains", "not_contains"},
		"dead_click": {"did", "did_not", "on_page"}, "device": {"is", "is_not"}, "email": {"is", "is_not", "contains", "ends_with"},
		"error_count": {"gt", "lt"}, "event": {"did", "did_not"}, "event_property": {"is", "contains"},
		"has_errors": {"did", "did_not"}, "has_failed": {"did", "did_not"}, "length": {"gt", "lt"}, "os": {"is", "is_not"},
		"pages": {"gt", "lt"}, "rage_click": {"did", "did_not", "on_page"}, "request_method": {"is"},
		"request_status": {"eq", "gte", "lt"}, "request_url": {"contains", "not_contains"}, "slow_page": {"did", "did_not"},
		"url": {"contains", "not_contains", "is", "starts_with"},
		"user": {"is", "is_not", "contains", "not_contains", "starts_with", "ends_with"},
	}
	ids := queryFieldIDs()
	if len(ids) != len(want) {
		t.Fatalf("fields %v", ids)
	}
	for _, id := range ids {
		if !slices.Equal(queryFields[id].ops, want[id]) {
			t.Errorf("%s ops %v, want %v", id, queryFields[id].ops, want[id])
		}
	}
}

func TestQueryClauseBuildsNestedSQL(t *testing.T) {
	p := ch.Params{}
	sql, err := queryClause(`{"m":"all","c":[
		{"f":"url","o":"starts_with","v":"/checkout"},
		{"m":"any","c":[{"f":"console_error","o":"contains","v":"orderId"},{"f":"request_status","o":"gte","v":500}]},
		{"f":"browser","o":"is_not","v":"Safari"},
		{"m":"all","not":true,"c":[{"f":"has_failed","o":"did"}]},
		{"f":"event_property","o":"is","k":"plan","v":"pro"}
	]}`, p)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{
		"arrayExists(x -> startsWith(lowerUTF8(path(x)), lowerUTF8({q0:String})), urls)",
		" OR ", "FROM logs WHERE", "level = 'error'", "status >= {q2:Int64}",
		"NOT (lowerUTF8(browser) = lowerUTF8({q3:String}))", "NOT (failed > 0)",
		"JSONExtractString(properties, {q5k:String})",
	} {
		if !strings.Contains(sql, part) {
			t.Errorf("missing %q in\n%s", part, sql)
		}
	}
	if !strings.HasPrefix(sql, "(") || strings.Count(sql, "(") != strings.Count(sql, ")") {
		t.Errorf("unbalanced %s", sql)
	}
	want := ch.Params{"q0": "/checkout", "q1": "orderId", "q2": "500", "q3": "Safari", "q5": "pro", "q5k": "plan"}
	for key, value := range want {
		if p[key] != value {
			t.Errorf("param %s = %q, want %q", key, p[key], value)
		}
	}
	if _, ok := p["q4"]; ok {
		t.Error("did takes no value but q4 was bound")
	}
}

func TestQueryClauseKeepsValuesOutOfSQL(t *testing.T) {
	for _, value := range []string{`'); DROP TABLE sessions; --`, `{x9:String}`, `a\b%c_d"e`} {
		p := ch.Params{}
		raw := `{"m":"any","c":[{"f":"user","o":"contains","v":` + strconvQuote(value) + `},{"f":"console_text","o":"contains","v":` + strconvQuote(value) + `}]}`
		sql, err := queryClause(raw, p)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(sql, value) || p["q0"] != value || p["q1"] != value {
			t.Fatalf("value leaked or lost: %s %v", sql, p)
		}
	}
}

func TestQueryClauseRejects(t *testing.T) {
	deep := `{"m":"all","c":[{"m":"all","c":[{"m":"all","c":[{"m":"all","c":[{"f":"has_errors","o":"did"}]}]}]}]}`
	many := `{"m":"all","c":[` + strings.Repeat(`{"f":"has_errors","o":"did"},`, 20) + `{"f":"has_errors","o":"did"}]}`
	for name, raw := range map[string]string{
		"not json":          `{"m":`,
		"two values":        `{"m":"all","c":[]} {}`,
		"bad match":         `{"m":"some","c":[{"f":"has_errors","o":"did"}]}`,
		"empty group":       `{"m":"all","c":[]}`,
		"nested empty":      `{"m":"all","c":[{"m":"any","c":[]}]}`,
		"too deep":          deep,
		"too many":          many,
		"too long":          `{"m":"all","c":[{"f":"user","o":"is","v":"` + strings.Repeat("a", 3000) + `"}]}`,
		"unknown key":       `{"m":"all","c":[{"f":"user","o":"is","v":"a","x":1}]}`,
		"unknown field":     `{"m":"all","c":[{"f":"secret","o":"is","v":"a"}]}`,
		"bad operator":      `{"m":"all","c":[{"f":"request_status","o":"contains","v":"5"}]}`,
		"missing value":     `{"m":"all","c":[{"f":"user","o":"is"}]}`,
		"null value":        `{"m":"all","c":[{"f":"length","o":"gt","v":null}]}`,
		"empty text":        `{"m":"all","c":[{"f":"user","o":"is","v":"  "}]}`,
		"long text":         `{"m":"all","c":[{"f":"user","o":"is","v":"` + strings.Repeat("a", 513) + `"}]}`,
		"float":             `{"m":"all","c":[{"f":"request_status","o":"eq","v":500.5}]}`,
		"string number":     `{"m":"all","c":[{"f":"request_status","o":"eq","v":"500"}]}`,
		"out of range":      `{"m":"all","c":[{"f":"request_status","o":"eq","v":99}]}`,
		"value on bare":     `{"m":"all","c":[{"f":"has_errors","o":"did","v":"x"}]}`,
		"bad choice":        `{"m":"all","c":[{"f":"request_method","o":"is","v":"get"}]}`,
		"bad event":         `{"m":"all","c":[{"f":"event","o":"did","v":"has space"}]}`,
		"bad property key":  `{"m":"all","c":[{"f":"event_property","o":"is","k":"a b","v":"x"}]}`,
		"key on other":      `{"m":"all","c":[{"f":"user","o":"is","k":"plan","v":"x"}]}`,
		"not on condition":  `{"m":"all","c":[{"f":"has_errors","o":"did","not":true}]}`,
		"field on group":    `{"m":"all","f":"user","c":[{"f":"has_errors","o":"did"}]}`,
	} {
		if _, err := queryClause(raw, ch.Params{}); err == nil {
			t.Errorf("%s: accepted %s", name, raw)
		} else if f, ok := err.(fault); !ok || f.status != 400 {
			t.Errorf("%s: %v is not a 400", name, err)
		}
	}
	_, err := queryClause(`{"m":"all","c":[{"f":"has_errors","o":"did"},{"f":"user","o":"nope","v":"a"}]}`, ch.Params{})
	if err == nil || !strings.HasPrefix(err.Error(), "condition 2: ") {
		t.Fatalf("error %v should name condition 2", err)
	}
}

func strconvQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
```

Add `"encoding/json"` to the test's imports (used by `strconvQuote`).

- [ ] **Step 2: Run the tests to see them fail**

Run: `go test ./internal/api -run 'TestQuery' -count=1`
Expected: FAIL to compile — `undefined: queryClause`, `undefined: queryFieldIDs`, `undefined: queryFields`.

- [ ] **Step 3: Share the slow predicate**

In `internal/api/signals.go`, add above `signalFilters`:

```go
// slowSignals matches Web Vitals rated poor by web.dev thresholds.
const slowSignals = `(kind = 'lcp' AND value > 4000) OR (kind = 'cls' AND value > 0.25) OR (kind = 'inp' AND value > 500)`
```

and replace the literal in the `slow` filter entry with it:

```go
		{"slow", slowSignals},
```

- [ ] **Step 4: Write `internal/api/query.go`**

```go
package api

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"webrerun/internal/ch"
	"webrerun/internal/model"
)

// Limits of the condition tree in the q query key. ui/lib/query.ts repeats them.
const (
	maxQueryBytes      = 3000
	maxQueryDepth      = 3
	maxQueryConditions = 20
	maxQueryText       = 512
)

// queryNode is a group when Match is set, otherwise a condition.
type queryNode struct {
	Match string          `json:"m"`
	Not   bool            `json:"not"`
	Items []queryNode     `json:"c"`
	Field string          `json:"f"`
	Op    string          `json:"o"`
	Value json.RawMessage `json:"v"`
	Key   string          `json:"k"`
}

type valueKind int

const (
	textValue valueKind = iota
	intValue
)

// queryArgs holds one condition's placeholders, such as {q3:String}.
type queryArgs struct{ value, key string }

type queryField struct {
	ops      []string
	bare     []string // operators that take no value
	kind     valueKind
	min, max int64
	choices  []string
	check    func(string) bool
	key      bool // needs k, the custom event property name
	sql      func(op string, a queryArgs) string
}

func negative(op string) bool { return op == "is_not" || op == "not_contains" || op == "did_not" }

func maybeNot(op, sql string) string {
	if negative(op) {
		return "NOT (" + sql + ")"
	}
	return sql
}

// textMatch is the positive form of a text operator; maybeNot adds the negation.
func textMatch(expr, op, arg string) string {
	switch op {
	case "is", "is_not":
		return "lowerUTF8(" + expr + ") = lowerUTF8(" + arg + ")"
	case "contains", "not_contains":
		return "positionCaseInsensitiveUTF8(" + expr + ", " + arg + ") > 0"
	case "starts_with":
		return "startsWith(lowerUTF8(" + expr + "), lowerUTF8(" + arg + "))"
	case "ends_with":
		return "endsWith(lowerUTF8(" + expr + "), lowerUTF8(" + arg + "))"
	}
	panic("text operator " + op)
}

func compare(expr, op, arg string) string {
	return expr + map[string]string{"gt": " > ", "lt": " < ", "gte": " >= ", "eq": " = "}[op] + arg
}

// anyText matches when any item of an array matches; the negative operators mean none does.
func anyText(list, op, arg string, item func(string) string) string {
	return maybeNot(op, "arrayExists(x -> "+textMatch(item("x"), op, arg)+", "+list+")")
}

func itself(x string) string { return x }

// likeText keeps the LIKE form so the logs n-gram index can help; it escapes \ % and _.
func likeText(column, arg string) string {
	return "lower(" + column + ") LIKE concat('%', replaceAll(replaceAll(replaceAll(lowerUTF8(" + arg +
		"), char(92), concat(char(92), char(92))), '%', concat(char(92), '%')), '_', concat(char(92), '_')), '%')"
}

func inEvents(table, op, condition string) string {
	return maybeNot(op, "session_id IN (SELECT session_id FROM "+table+" WHERE project_id = {project:String} AND ts >= "+fromMS+" AND "+condition+")")
}

func inSignals(op, condition string) string {
	return maybeNot(op, "session_id IN (SELECT session_id"+signalStart+" AND ("+condition+"))")
}

func click(kind string) func(string, queryArgs) string {
	return func(op string, a queryArgs) string {
		condition := "kind = '" + kind + "'"
		if op == "on_page" {
			condition += " AND positionCaseInsensitiveUTF8(url, " + a.value + ") > 0"
		}
		return inSignals(op, condition)
	}
}

var (
	textOps     = []string{"is", "is_not", "contains", "not_contains", "starts_with", "ends_with"}
	happened    = []string{"did", "did_not"}
	containsOps = []string{"contains", "not_contains"}
	sizeOps     = []string{"gt", "lt"}
)

// queryFields is the whole list of fields the q key accepts. ui/lib/query.ts mirrors it.
var queryFields = map[string]queryField{
	"user": {ops: textOps, sql: func(op string, a queryArgs) string {
		return anyText("arrayConcat([user_id, name, email], user_ids, user_emails)", op, a.value, itself)
	}},
	"email": {ops: []string{"is", "is_not", "contains", "ends_with"}, sql: func(op string, a queryArgs) string {
		return anyText("arrayConcat([email], user_emails)", op, a.value, itself)
	}},
	"url": {ops: []string{"contains", "not_contains", "is", "starts_with"}, sql: func(op string, a queryArgs) string {
		item := itself
		if op == "is" || op == "starts_with" {
			item = func(x string) string { return "path(" + x + ")" }
		}
		return anyText("urls", op, a.value, item)
	}},
	"browser": {ops: []string{"is", "is_not"}, sql: func(op string, a queryArgs) string { return maybeNot(op, textMatch("browser", op, a.value)) }},
	"os":      {ops: []string{"is", "is_not"}, sql: func(op string, a queryArgs) string { return maybeNot(op, textMatch("os", op, a.value)) }},
	"device":  {ops: []string{"is", "is_not"}, sql: func(op string, a queryArgs) string { return maybeNot(op, textMatch("device", op, a.value)) }},
	"length": {ops: sizeOps, kind: intValue, max: 604800, sql: func(op string, a queryArgs) string {
		return compare("(last_seen_ms - started_at_ms)", op, a.value+" * 1000")
	}},
	"pages":       {ops: sizeOps, kind: intValue, max: 100000, sql: func(op string, a queryArgs) string { return compare("pages", op, a.value) }},
	"error_count": {ops: sizeOps, kind: intValue, max: 100000, sql: func(op string, a queryArgs) string { return compare("errors", op, a.value) }},
	"has_errors":  {ops: happened, bare: happened, sql: func(op string, _ queryArgs) string { return maybeNot(op, "errors > 0") }},
	"has_failed":  {ops: happened, bare: happened, sql: func(op string, _ queryArgs) string { return maybeNot(op, "failed > 0") }},
	"console_error": {ops: containsOps, sql: func(op string, a queryArgs) string {
		return inEvents("logs", op, "level = 'error' AND "+likeText("msg", a.value))
	}},
	"console_text": {ops: containsOps, sql: func(op string, a queryArgs) string { return inEvents("logs", op, likeText("msg", a.value)) }},
	"request_status": {ops: []string{"eq", "gte", "lt"}, kind: intValue, min: 100, max: 599, sql: func(op string, a queryArgs) string {
		return inEvents("network", op, compare("status", op, a.value))
	}},
	"request_url": {ops: containsOps, sql: func(op string, a queryArgs) string { return inEvents("network", op, textMatch("url", op, a.value)) }},
	"request_method": {ops: []string{"is"}, choices: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"},
		sql: func(op string, a queryArgs) string { return inEvents("network", op, "method = "+a.value) }},
	"rage_click": {ops: []string{"did", "did_not", "on_page"}, bare: happened, sql: click("rage_click")},
	"dead_click": {ops: []string{"did", "did_not", "on_page"}, bare: happened, sql: click("dead_click")},
	"slow_page":  {ops: happened, bare: happened, sql: func(op string, _ queryArgs) string { return inSignals(op, slowSignals) }},
	"event": {ops: happened, check: model.EventName.MatchString, sql: func(op string, a queryArgs) string {
		return inSignals(op, "kind = 'custom_event' AND name = "+a.value)
	}},
	"event_property": {ops: []string{"is", "contains"}, key: true, sql: func(op string, a queryArgs) string {
		property := "if(JSONType(properties, " + a.key + ") = 'String', JSONExtractString(properties, " + a.key + "), JSONExtractRaw(properties, " + a.key + "))"
		return inSignals(op, "kind = 'custom_event' AND "+textMatch(property, op, a.value))
	}},
}

func queryFieldIDs() []string {
	return slices.Sorted(maps.Keys(queryFields))
}

type queryBuilder struct {
	params     ch.Params
	conditions int
}

// queryClause turns the q tree into one SQL predicate over the grouped session row.
// Every value is bound in p; only placeholders go into the SQL text.
func queryClause(raw string, p ch.Params) (string, error) {
	if len(raw) > maxQueryBytes {
		return "", fault{400, fmt.Sprintf("query is longer than %d bytes", maxQueryBytes)}
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.DisallowUnknownFields()
	var root queryNode
	if err := decoder.Decode(&root); err != nil || decoder.More() {
		return "", fault{400, "query is not valid"}
	}
	return (&queryBuilder{params: p}).group(root, 1)
}

func (b *queryBuilder) group(n queryNode, depth int) (string, error) {
	if (n.Match != "all" && n.Match != "any") || n.Field != "" || n.Op != "" || n.Value != nil || n.Key != "" {
		return "", fault{400, "query groups need m set to all or any, and no field"}
	}
	if depth > maxQueryDepth {
		return "", fault{400, fmt.Sprintf("groups can nest at most %d deep", maxQueryDepth)}
	}
	if len(n.Items) == 0 {
		return "", fault{400, "query groups cannot be empty"}
	}
	parts := make([]string, 0, len(n.Items))
	for _, item := range n.Items {
		var sql string
		var err error
		if item.Match != "" || item.Items != nil {
			sql, err = b.group(item, depth+1)
		} else {
			sql, err = b.condition(item)
		}
		if err != nil {
			return "", err
		}
		parts = append(parts, sql)
	}
	join := " AND "
	if n.Match == "any" {
		join = " OR "
	}
	sql := "(" + strings.Join(parts, join) + ")"
	if n.Not {
		sql = "NOT " + sql
	}
	return sql, nil
}

func (b *queryBuilder) condition(n queryNode) (string, error) {
	index := b.conditions
	b.conditions++
	if b.conditions > maxQueryConditions {
		return "", fault{400, fmt.Sprintf("a query can have at most %d conditions", maxQueryConditions)}
	}
	fail := func(message string) (string, error) {
		return "", fault{400, fmt.Sprintf("condition %d: %s", index+1, message)}
	}
	if n.Not {
		return fail("not is only allowed on groups")
	}
	field, ok := queryFields[n.Field]
	if !ok {
		return fail("unknown field " + strconv.Quote(n.Field))
	}
	if !slices.Contains(field.ops, n.Op) {
		return fail("operator " + strconv.Quote(n.Op) + " is not allowed for " + n.Field)
	}
	name := "q" + strconv.Itoa(index)
	var a queryArgs
	if slices.Contains(field.bare, n.Op) {
		if n.Value != nil {
			return fail(n.Op + " takes no value")
		}
	} else {
		if len(n.Value) == 0 || string(n.Value) == "null" {
			return fail("a value is needed")
		}
		switch field.kind {
		case intValue:
			var v int64
			if json.Unmarshal(n.Value, &v) != nil || v < field.min || v > field.max {
				return fail(fmt.Sprintf("value must be a whole number from %d to %d", field.min, field.max))
			}
			b.params[name] = strconv.FormatInt(v, 10)
			a.value = "{" + name + ":Int64}"
		default:
			var v string
			if json.Unmarshal(n.Value, &v) != nil {
				return fail("value must be text")
			}
			v = strings.TrimSpace(v)
			if v == "" || len(v) > maxQueryText {
				return fail(fmt.Sprintf("value must be 1 to %d bytes", maxQueryText))
			}
			if field.choices != nil && !slices.Contains(field.choices, v) {
				return fail("value must be one of " + strings.Join(field.choices, ", "))
			}
			if field.check != nil && !field.check(v) {
				return fail("value may use only letters, numbers, _ . : or -")
			}
			b.params[name] = v
			a.value = "{" + name + ":String}"
		}
	}
	switch {
	case field.key && !model.EventName.MatchString(n.Key):
		return fail("property name may use only letters, numbers, _ . : or -")
	case field.key:
		b.params[name+"k"] = n.Key
		a.key = "{" + name + "k:String}"
	case n.Key != "":
		return fail("k is only allowed for event_property")
	}
	return field.sql(n.Op, a), nil
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `go test ./internal/api -run 'TestQuery|TestFilters|TestSignal' -count=1 && go vet ./internal/api`
Expected: PASS, no vet output.

- [ ] **Step 6: Commit**

```bash
git add internal/api/query.go internal/api/query_test.go internal/api/signals.go
git commit -m "Add q condition tree for session search"
```

---

### Task 2: Wire `q` into session search, with a ClickHouse test

**Files:**
- Modify: `internal/api/data.go` (`sessionSearch`, after the `min_seconds` block)
- Test: `internal/api/query_test.go` (append)

**Interfaces:**
- Consumes: `queryClause(raw, p)` from Task 1.
- Produces: `GET /api/sessions?…&q=<json>` filters by the tree.

- [ ] **Step 1: Write the failing tests**

Append to `internal/api/query_test.go` (add imports `"net/url"`, `"os"`, `"time"`):

```go
func TestSessionSearchUsesQuery(t *testing.T) {
	q := url.Values{"project": {"aabb00112233"}, "errors": {"true"}, "q": {`{"m":"any","c":[{"f":"browser","o":"is","v":"Safari"},{"f":"has_failed","o":"did"}]}`}}
	sql, p, err := sessionSearch(q, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "errors > 0 AND (lowerUTF8(browser) = lowerUTF8({q0:String}) OR failed > 0)") || p["q0"] != "Safari" {
		t.Fatalf("%s %v", sql, p)
	}
	q.Set("q", `{"m":"all","c":[]}`)
	if _, _, err := sessionSearch(q, time.Now()); err == nil {
		t.Fatal("empty query accepted")
	}
}

func TestQueryClickHouse(t *testing.T) {
	address := os.Getenv("WR_TEST_CLICKHOUSE")
	if address == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	ctx := t.Context()
	c, err := ch.Open(address)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	project := "aabbffff0042"
	now := time.Now()
	start := ch.Date(now.Add(-time.Minute))
	at := ch.Date(now.Add(-30 * time.Second))
	key := func(sid string) ch.Key { return ch.Key{Project: project, SID: sid} }
	a, b, c3 := "query_session_a", "query_session_b", "query_session_c"
	rows := map[string][]any{
		"sessions": {
			ch.Session{Key: key(a), Start: start, LastSeen: ch.Date(now), Browser: "Chrome", Errors: 1, URLs: []string{"https://shop.test/checkout"}},
			ch.Session{Key: key(b), Start: start, LastSeen: ch.Date(now), Browser: "Safari", URLs: []string{"https://shop.test/products"}},
			ch.Session{Key: key(c3), Start: start, LastSeen: ch.Date(now), Browser: "Safari", Failed: 1, URLs: []string{"https://shop.test/checkout"}},
		},
		"logs": {ch.Log{Key: key(a), TS: at, Level: "error", Message: "TypeError: orderId is missing"}},
		"network": {
			ch.Network{Key: key(a), TS: at, Method: "POST", URL: "https://shop.test/api/orders", Status: 500},
			ch.Network{Key: key(b), TS: at, Method: "GET", URL: "https://shop.test/api/products", Status: 200},
			ch.Network{Key: key(c3), TS: at, Method: "POST", URL: "https://shop.test/api/orders", Status: 503},
		},
		"signals": {
			ch.Signal{Key: key(a), Start: start, TS: at, Kind: "custom_event", Name: "checkout_started", Properties: `{"plan":"pro","items":3}`},
			ch.Signal{Key: key(a), Start: start, TS: at, Kind: "rage_click", Value: 4, URL: "https://shop.test/cart"},
		},
	}
	for table, list := range rows {
		if err := c.Insert(ctx, table, list); err != nil {
			t.Fatal(err)
		}
		defer c.Exec(ctx, "ALTER TABLE "+table+" DELETE WHERE project_id = {project:String} SETTINGS mutations_sync=1", ch.Params{"project": project})
	}
	for _, check := range []struct {
		query string
		want  []string
	}{
		{`{"m":"all","c":[{"f":"url","o":"starts_with","v":"/checkout"},{"m":"any","c":[{"f":"console_error","o":"contains","v":"orderid"},{"f":"request_status","o":"gte","v":500}]},{"f":"browser","o":"is_not","v":"Safari"}]}`, []string{a}},
		{`{"m":"any","c":[{"f":"browser","o":"is","v":"safari"},{"f":"event","o":"did","v":"checkout_started"}]}`, []string{a, b, c3}},
		{`{"m":"all","c":[{"m":"any","not":true,"c":[{"f":"has_errors","o":"did"},{"f":"has_failed","o":"did"}]}]}`, []string{b}},
		{`{"m":"all","c":[{"f":"event_property","o":"is","k":"plan","v":"PRO"}]}`, []string{a}},
		{`{"m":"all","c":[{"f":"event_property","o":"is","k":"items","v":"3"}]}`, []string{a}},
		{`{"m":"all","c":[{"f":"rage_click","o":"on_page","v":"/cart"}]}`, []string{a}},
		{`{"m":"all","c":[{"f":"request_url","o":"not_contains","v":"/orders"}]}`, []string{b}},
		{`{"m":"all","c":[{"f":"request_method","o":"is","v":"POST"},{"f":"slow_page","o":"did_not"}]}`, []string{a, c3}},
	} {
		sql, p, err := sessionSearch(url.Values{"project": {project}, "q": {check.query}}, now)
		if err != nil {
			t.Fatal(err)
		}
		var found []Session
		if err := c.Query(ctx, sql, p, &found); err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, s := range found {
			got = append(got, s.SID)
		}
		slices.Sort(got)
		if !slices.Equal(got, check.want) {
			t.Errorf("%s\ngot %v, want %v", check.query, got, check.want)
		}
	}
}
```

- [ ] **Step 2: Run them to see the unit test fail**

Run: `go test ./internal/api -run 'TestSessionSearchUsesQuery' -count=1`
Expected: FAIL — the SQL has no `q0` predicate.

- [ ] **Step 3: Append the clause in `sessionSearch`**

In `internal/api/data.go`, after the `min_seconds` block and before `sql := sessionBase + …`:

```go
	if raw := q.Get("q"); raw != "" {
		clause, err := queryClause(raw, p)
		if err != nil {
			return "", nil, err
		}
		filters = append(filters, clause)
	}
```

- [ ] **Step 4: Run all API tests, including ClickHouse**

Run: `docker compose -f deploy/compose.integration.yml up -d --wait clickhouse`
Run: `WR_TEST_CLICKHOUSE=http://webrerun:webrerun-dev@127.0.0.1:8123/webrerun go test ./internal/api -count=1`
Expected: PASS (`TestQueryClickHouse` runs, not skipped: check with `-run TestQueryClickHouse -v`).
Run: `docker compose -f deploy/compose.integration.yml stop clickhouse`

- [ ] **Step 5: Commit**

```bash
git add internal/api/data.go internal/api/query_test.go
git commit -m "Filter sessions by the q condition tree"
```

---

### Task 3: UI query library

**Files:**
- Create: `ui/lib/query.ts`
- Create: `ui/lib/query.test.ts`
- Modify: `ui/lib/filters.ts:1-4` (add `"q"` to `keys`)

**Interfaces:**
- Consumes: `SessionFilters` from `ui/lib/filters.ts`.
- Produces: types `Condition`, `Group`, `QueryNode`, `Field`; `fields`, `fieldById`, `categories`, `operatorLabels`, `queryLimits`, `isGroup`, `conditionCount`, `depth`, `decodeQuery(raw?: string): Group | null`, `encodeQuery(group: Group): string`, `describeQuery(group: Group): string`, `updateAt(group, path, change)`, `prune(group): Group | null`, `conditionProblem(condition): string | null`, `newCondition(): Condition`, `fromFlat(filters): { group: Group | null; rest: SessionFilters }`.

- [ ] **Step 1: Add `q` to the filter keys**

In `ui/lib/filters.ts`, change the keys list to:

```ts
const keys = [
  "project", "user", "from", "to", "url", "log", "browser", "os", "errors", "failed", "min_seconds",
  "rage_clicks", "dead_clicks", "slow", "event", "q",
] as const;
```

- [ ] **Step 2: Write the failing tests**

`ui/lib/query.test.ts`:

```ts
import { expect, test } from "vitest";

import {
  conditionCount, conditionProblem, decodeQuery, depth, describeQuery, encodeQuery, fields, fromFlat, prune, updateAt,
  type Group,
} from "./query";

const tree: Group = { m: "all", c: [
  { f: "url", o: "starts_with", v: "/checkout" },
  { m: "any", c: [{ f: "console_error", o: "contains", v: "orderId" }, { f: "request_status", o: "gte", v: 500 }] },
  { f: "browser", o: "is_not", v: "Safari" },
  { m: "all", not: true, c: [{ f: "has_failed", o: "did" }] },
] };

test("field list matches internal/api/query.go", () => {
  const pinned: Record<string, string[]> = {
    browser: ["is", "is_not"], console_error: ["contains", "not_contains"], console_text: ["contains", "not_contains"],
    dead_click: ["did", "did_not", "on_page"], device: ["is", "is_not"], email: ["is", "is_not", "contains", "ends_with"],
    error_count: ["gt", "lt"], event: ["did", "did_not"], event_property: ["is", "contains"],
    has_errors: ["did", "did_not"], has_failed: ["did", "did_not"], length: ["gt", "lt"], os: ["is", "is_not"],
    pages: ["gt", "lt"], rage_click: ["did", "did_not", "on_page"], request_method: ["is"],
    request_status: ["eq", "gte", "lt"], request_url: ["contains", "not_contains"], slow_page: ["did", "did_not"],
    url: ["contains", "not_contains", "is", "starts_with"],
    user: ["is", "is_not", "contains", "not_contains", "starts_with", "ends_with"],
  };
  expect(Object.fromEntries(fields.map((f) => [f.id, f.ops]))).toEqual(pinned);
});

test("encode and decode round trip; bad input decodes to null", () => {
  expect(decodeQuery(encodeQuery(tree))).toEqual(tree);
  expect(decodeQuery("{\"m\":")).toBeNull();
  expect(decodeQuery("{\"m\":\"some\",\"c\":[]}")).toBeNull();
  expect(decodeQuery(undefined)).toBeNull();
});

test("counts, depth and summary", () => {
  expect(conditionCount(tree)).toBe(5);
  expect(depth(tree)).toBe(2);
  expect(describeQuery(tree)).toBe(
    "Visited URL starts with /checkout AND (Console error message contains orderId OR Request status at least 500) " +
    "AND Browser is not Safari AND NOT (Had failed requests)");
});

test("updateAt edits, replaces and removes nodes by path", () => {
  const changed = updateAt(tree, [1, 0], () => ({ f: "console_text", o: "contains", v: "x" }));
  expect((changed.c[1] as Group).c[0]).toEqual({ f: "console_text", o: "contains", v: "x" });
  const removed = updateAt(tree, [3], () => null);
  expect(removed.c).toHaveLength(3);
  expect(tree.c).toHaveLength(4);
});

test("prune drops empty groups and returns null for an empty root", () => {
  expect(prune({ m: "all", c: [{ m: "any", c: [] }, { f: "has_errors", o: "did" }] })).toEqual({ m: "all", c: [{ f: "has_errors", o: "did" }] });
  expect(prune({ m: "all", c: [{ m: "any", c: [] }] })).toBeNull();
});

test("conditionProblem checks values like the server", () => {
  expect(conditionProblem({ f: "user", o: "is", v: " " })).toBe("Enter a value");
  expect(conditionProblem({ f: "request_status", o: "eq", v: 99 })).toBe("Use a whole number from 100 to 599");
  expect(conditionProblem({ f: "request_status", o: "eq", v: 404 })).toBeNull();
  expect(conditionProblem({ f: "event", o: "did", v: "has space" })).toBe("Use letters, numbers, _ . : or -");
  expect(conditionProblem({ f: "event_property", o: "is", v: "pro" })).toBe("Enter a property name");
  expect(conditionProblem({ f: "has_errors", o: "did" })).toBeNull();
});

test("fromFlat turns the old flat keys into conditions and keeps the rest", () => {
  const { group, rest } = fromFlat({ project: "aabbccddeeff", errors: "true", url: "/checkout", min_seconds: "30", browser: "Chrome" });
  expect(group).toEqual({ m: "all", c: [
    { f: "url", o: "contains", v: "/checkout" }, { f: "browser", o: "is", v: "Chrome" }, { f: "length", o: "gt", v: 29 },
  ] });
  expect(rest).toEqual({ project: "aabbccddeeff", errors: "true" });
  const any: Group = { m: "any", c: [{ f: "has_errors", o: "did" }] };
  expect(fromFlat({ q: encodeQuery(any), log: "boom" }).group).toEqual({ m: "all", c: [any, { f: "console_text", o: "contains", v: "boom" }] });
  expect(fromFlat({ project: "aabbccddeeff" }).group).toBeNull();
});
```

- [ ] **Step 3: Run them to see them fail**

Run (from `ui/`): `pnpm -s exec vitest run lib/query.test.ts`
Expected: FAIL — cannot resolve `./query`.

- [ ] **Step 4: Write `ui/lib/query.ts`**

```ts
import type { SessionFilters } from "./filters";

export type Condition = { f: string; o: string; v?: string | number; k?: string };
export type Group = { m: "all" | "any"; not?: boolean; c: QueryNode[] };
export type QueryNode = Group | Condition;

// The same limits as internal/api/query.go.
export const queryLimits = { depth: 3, conditions: 20, bytes: 3000, text: 512 };
const namePattern = /^[A-Za-z0-9_.:-]{1,64}$/;

export type Field = {
  id: string;
  label: string;
  category: string;
  ops: string[];
  /** Operators that take no value. */
  bare?: string[];
  kind: "text" | "number" | "choice";
  unit?: string;
  min?: number;
  max?: number;
  choices?: string[];
  /** Needs a property name as well as a value. */
  key?: boolean;
  mono?: boolean;
  placeholder?: string;
};

export const categories = ["User", "Page & navigation", "Interaction", "Console & errors", "Network", "Custom events", "Device & environment", "Session"];

const textOps = ["is", "is_not", "contains", "not_contains", "starts_with", "ends_with"];
const happened = ["did", "did_not"];

// Mirrors queryFields in internal/api/query.go; query.test.ts pins both lists.
export const fields: Field[] = [
  { id: "user", label: "Name, email or ID", category: "User", ops: textOps, kind: "text", placeholder: "maya@acme.io" },
  { id: "email", label: "User email", category: "User", ops: ["is", "is_not", "contains", "ends_with"], kind: "text", placeholder: "@acme.io" },
  { id: "url", label: "Visited URL", category: "Page & navigation", ops: ["contains", "not_contains", "is", "starts_with"], kind: "text", mono: true, placeholder: "/checkout" },
  { id: "slow_page", label: "Slow page", category: "Page & navigation", ops: happened, bare: happened, kind: "text" },
  { id: "rage_click", label: "Rage click", category: "Interaction", ops: [...happened, "on_page"], bare: happened, kind: "text", mono: true, placeholder: "/cart" },
  { id: "dead_click", label: "Dead click", category: "Interaction", ops: [...happened, "on_page"], bare: happened, kind: "text", mono: true, placeholder: "/cart" },
  { id: "has_errors", label: "Had console errors", category: "Console & errors", ops: happened, bare: happened, kind: "text" },
  { id: "error_count", label: "Console errors", category: "Console & errors", ops: ["gt", "lt"], kind: "number", min: 0, max: 100000 },
  { id: "console_error", label: "Console error message", category: "Console & errors", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "TypeError" },
  { id: "console_text", label: "Console log text", category: "Console & errors", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "timeout" },
  { id: "has_failed", label: "Had failed requests", category: "Network", ops: happened, bare: happened, kind: "text" },
  { id: "request_status", label: "Request status", category: "Network", ops: ["eq", "gte", "lt"], kind: "number", min: 100, max: 599, mono: true },
  { id: "request_url", label: "Request URL", category: "Network", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "/api/orders" },
  { id: "request_method", label: "Request method", category: "Network", ops: ["is"], kind: "choice", choices: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] },
  { id: "event", label: "Custom event", category: "Custom events", ops: happened, kind: "text", mono: true, placeholder: "checkout_started" },
  { id: "event_property", label: "Custom event property", category: "Custom events", ops: ["is", "contains"], kind: "text", key: true, mono: true, placeholder: "pro" },
  { id: "browser", label: "Browser", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["Chrome", "Safari", "Mobile Safari", "Firefox", "Edge", "Opera", "Samsung Browser", "Headless Chrome"] },
  { id: "os", label: "Operating system", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["Windows", "macOS", "iOS", "Android", "Linux", "ChromeOS"] },
  { id: "device", label: "Device type", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["desktop", "mobile", "tablet", "bot"] },
  { id: "length", label: "Session length", category: "Session", ops: ["gt", "lt"], kind: "number", unit: "s", min: 0, max: 604800 },
  { id: "pages", label: "Pages viewed", category: "Session", ops: ["gt", "lt"], kind: "number", unit: "pages", min: 0, max: 100000 },
];

export const fieldById = new Map(fields.map((field) => [field.id, field]));

export const operatorLabels: Record<string, string> = {
  is: "is", is_not: "is not", contains: "contains", not_contains: "does not contain", starts_with: "starts with",
  ends_with: "ends with", gt: "more than", lt: "less than", gte: "at least", eq: "is", did: "happened",
  did_not: "did not happen", on_page: "on page",
};

export const isGroup = (node: QueryNode): node is Group => "m" in node;

export const newCondition = (): Condition => ({ f: "url", o: "contains", v: "" });

export function conditionCount(group: Group): number {
  return group.c.reduce((sum, node) => sum + (isGroup(node) ? conditionCount(node) : 1), 0);
}

export function depth(group: Group): number {
  return 1 + Math.max(0, ...group.c.filter(isGroup).map(depth));
}

export function decodeQuery(raw: string | undefined): Group | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && (value.m === "all" || value.m === "any") && Array.isArray(value.c) ? value as Group : null;
  } catch {
    return null;
  }
}

export const encodeQuery = (group: Group) => JSON.stringify(group);

function describeCondition(condition: Condition): string {
  const field = fieldById.get(condition.f);
  const label = field?.label ?? condition.f;
  if (field?.bare?.includes(condition.o)) return condition.o === "did_not" ? "No " + label.toLowerCase() : label;
  if (condition.f === "event") return (condition.o === "did_not" ? "No event " : "Event ") + condition.v;
  if (condition.f === "event_property") return condition.k + " " + operatorLabels[condition.o] + " " + condition.v;
  return [label, operatorLabels[condition.o] ?? condition.o, condition.v, field?.unit].filter((part) => part !== undefined && part !== "").join(" ");
}

export function describeQuery(group: Group, top = true): string {
  const text = group.c.map((node) => isGroup(node) ? describeQuery(node, false) : describeCondition(node)).join(group.m === "all" ? " AND " : " OR ");
  const wrapped = top && !group.not ? text : "(" + text + ")";
  return group.not ? "NOT " + wrapped : wrapped;
}

/** Returns a copy with the node at path changed; change returns null to remove it. An empty path is the root. */
export function updateAt(group: Group, path: number[], change: (node: QueryNode) => QueryNode | null): Group {
  if (!path.length) return change(group) as Group;
  const [head, ...rest] = path;
  return {
    ...group,
    c: group.c.flatMap((node, index) => {
      if (index !== head) return [node];
      const next = rest.length ? updateAt(node as Group, rest, change) : change(node);
      return next ? [next] : [];
    }),
  };
}

/** Drops empty groups; the server rejects them. */
export function prune(group: Group): Group | null {
  const c = group.c.flatMap((node) => {
    if (!isGroup(node)) return [node];
    const kept = prune(node);
    return kept ? [kept] : [];
  });
  return c.length ? { ...group, c } : null;
}

/** The same value rules as the server, worded for the builder. */
export function conditionProblem(condition: Condition): string | null {
  const field = fieldById.get(condition.f);
  if (!field || !field.ops.includes(condition.o)) return "Pick a field and operator";
  if (field.bare?.includes(condition.o)) return null;
  if (field.key && !namePattern.test(condition.k ?? "")) return "Enter a property name";
  if (field.kind === "number") {
    const value = Number(condition.v);
    const ok = condition.v !== "" && Number.isInteger(value) && value >= (field.min ?? 0) && value <= (field.max ?? Infinity);
    return ok ? null : `Use a whole number from ${field.min ?? 0} to ${field.max}`;
  }
  const text = String(condition.v ?? "").trim();
  if (!text) return "Enter a value";
  if (new TextEncoder().encode(text).length > queryLimits.text) return `Use at most ${queryLimits.text} bytes`;
  if (field.id === "event" && !namePattern.test(text)) return "Use letters, numbers, _ . : or -";
  if (field.choices && !field.choices.includes(text) && field.id === "request_method") return "Pick a method";
  return null;
}

const flatKeys = ["url", "log", "event", "browser", "os", "min_seconds"] as const;

/** Turns the flat keys of the old More filters popover into conditions, so the builder can take them over. */
export function fromFlat(filters: SessionFilters): { group: Group | null; rest: SessionFilters } {
  const added: Condition[] = [];
  if (filters.url) added.push({ f: "url", o: "contains", v: filters.url });
  if (filters.log) added.push({ f: "console_text", o: "contains", v: filters.log });
  if (filters.event) added.push({ f: "event", o: "did", v: filters.event });
  if (filters.browser) added.push({ f: "browser", o: "is", v: filters.browser });
  if (filters.os) added.push({ f: "os", o: "is", v: filters.os });
  if (filters.min_seconds) added.push({ f: "length", o: "gt", v: Math.max(0, Number(filters.min_seconds) - 1) });
  const base = decodeQuery(filters.q);
  const rest: SessionFilters = { ...filters };
  for (const key of [...flatKeys, "q"] as const) delete rest[key];
  let group: Group | null = base;
  if (added.length) {
    group = !base ? { m: "all", c: added } : base.m === "all" && !base.not ? { ...base, c: [...base.c, ...added] } : { m: "all", c: [base, ...added] };
  }
  return { group, rest };
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run (from `ui/`): `pnpm -s exec vitest run lib/query.test.ts && pnpm -s exec tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add ui/lib/query.ts ui/lib/query.test.ts ui/lib/filters.ts
git commit -m "Add query tree helpers for the session builder"
```

---

### Task 4: Builder panel and filter row

**Files:**
- Create: `ui/app/(workspace)/sessions/query-builder.tsx`
- Create: `ui/app/(workspace)/sessions/query-builder.test.tsx`
- Modify: `ui/app/(workspace)/sessions/filters.tsx` (remove `MoreFilters`, `Segments`, `texts`, `choices`, `moreKeys`; add builder toggle and summary)
- Modify: `ui/app/(workspace)/sessions/filters.test.tsx` (tests that used the popover)

**Interfaces:**
- Consumes: everything Task 3 produces; `Select` from `@/components/ui/select` (`options: {value,label}[]`, `value`, `onValueChange`, `aria-label`, `className`); `Popover`, `PopoverContent`, `PopoverTrigger` from `@/components/ui/popover`; `Button`; `barButton`, `barMenu`, `barMenuItem`, `barMenuHeading` from `./filters`.
- Produces: `QueryBuilder({ initial, onApply, onCancel })` where `initial: Group | null`, `onApply(group: Group | null): void`, `onCancel(): void`. Accessible names used by tests and e2e: region "Query builder"; groups "Condition" (exact) and "Condition group"; buttons "All", "Any", "Not", "Add condition", "Add group", "Remove condition", "Remove group", "Cancel", "Apply"; field picker trigger named by the current field label, its list role `listbox` with `option`s named by field label; operator select "Operator"; value inputs "Value" and "Property name"; summary button "Edit query: <summary>"; clear link "Clear query".

- [ ] **Step 1: Write the failing builder tests**

`ui/app/(workspace)/sessions/query-builder.test.tsx`:

```tsx
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Group } from "@/lib/query";
import { QueryBuilder } from "./query-builder";

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const conditions = () => screen.getAllByRole("group", { name: "Condition" });

test("builds an AND query with a nested OR group and applies it", () => {
  const onApply = vi.fn();
  render(<QueryBuilder initial={null} onApply={onApply} onCancel={() => {}} />);
  expect(conditions()).toHaveLength(1);
  fireEvent.change(within(conditions()[0]).getByLabelText("Value"), { target: { value: "/checkout" } });

  fireEvent.click(screen.getByRole("button", { name: "Add group" }));
  const group = screen.getByRole("group", { name: "Condition group" });
  fireEvent.click(within(group).getByRole("button", { name: "Any" }));
  fireEvent.click(within(group).getByRole("button", { name: "Visited URL" }));
  fireEvent.click(screen.getByRole("option", { name: "Had console errors" }));
  fireEvent.click(within(group).getByRole("button", { name: "Add condition" }));
  const second = within(group).getAllByRole("group", { name: "Condition" })[1];
  fireEvent.click(within(second).getByRole("button", { name: "Visited URL" }));
  fireEvent.click(screen.getByRole("option", { name: "Request status" }));
  fireEvent.change(within(second).getByLabelText("Value"), { target: { value: "404" } });

  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith({ m: "all", c: [
    { f: "url", o: "contains", v: "/checkout" },
    { m: "any", c: [{ f: "has_errors", o: "did" }, { f: "request_status", o: "eq", v: 404 }] },
  ] } satisfies Group);
});

test("Apply is refused while a value is missing, and removing everything clears the query", () => {
  const onApply = vi.fn();
  render(<QueryBuilder initial={{ m: "all", c: [{ f: "user", o: "is", v: "" }] }} onApply={onApply} onCancel={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByText("Enter a value")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove condition" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith(null);
});

test("Add group hides at the depth limit and Add condition stops at 20", () => {
  const deep: Group = { m: "all", c: [{ m: "any", c: [{ m: "all", c: [{ f: "has_errors", o: "did" }] }] }] };
  const { unmount } = render(<QueryBuilder initial={deep} onApply={() => {}} onCancel={() => {}} />);
  const groups = screen.getAllByRole("group", { name: "Condition group" });
  expect(within(groups[1]).queryByRole("button", { name: "Add group" })).toBeNull();
  unmount();
  const full: Group = { m: "all", c: Array.from({ length: 20 }, () => ({ f: "has_errors", o: "did" })) };
  render(<QueryBuilder initial={full} onApply={() => {}} onCancel={() => {}} />);
  expect((screen.getAllByRole("button", { name: "Add condition" })[0] as HTMLButtonElement).disabled).toBe(true);
});

test("the field picker filters by search text", () => {
  render(<QueryBuilder initial={null} onApply={() => {}} onCancel={() => {}} />);
  fireEvent.click(within(conditions()[0]).getByRole("button", { name: "Visited URL" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search fields" }), { target: { value: "status" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Request status"]);
});
```

- [ ] **Step 2: Run them to see them fail**

Run (from `ui/`): `pnpm -s exec vitest run 'app/(workspace)/sessions/query-builder.test.tsx'`
Expected: FAIL — cannot resolve `./query-builder`.

- [ ] **Step 3: Write `query-builder.tsx`**

```tsx
"use client";

import { useState } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import {
  categories, conditionCount, conditionProblem, encodeQuery, fieldById, fields, isGroup, newCondition, operatorLabels,
  prune, queryLimits, updateAt, type Condition, type Group,
} from "@/lib/query";
import { barMenu, barMenuHeading } from "./filters";

const control = "h-8 rounded-[8px] bg-field px-2.5 text-[13px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)] outline-none focus-visible:shadow-(--quiet-hover)";
const quiet = "h-8 rounded-[8px] px-2.5 text-[13px]";

function FieldPicker({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const shown = fields.filter((field) => field.label.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setSearch(""); }}>
      <PopoverTrigger className={cn(control, "inline-flex w-full items-center gap-2 text-left")}>
        <span className="truncate">{fieldById.get(value)?.label ?? "Choose a field"}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={4} className={cn(barMenu, "w-[300px] p-1.5")}>
        <label className={cn(control, "mb-1 flex items-center gap-2")}>
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input type="search" aria-label="Search fields" placeholder="Search fields…" value={search} autoFocus
            onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
        <div role="listbox" aria-label="Fields" className="max-h-72 overflow-auto">
          {categories.map((category) => {
            const items = shown.filter((field) => field.category === category);
            if (!items.length) return null;
            return (
              <div key={category}>
                <p className={barMenuHeading}>{category}</p>
                {items.map((field) => (
                  <button key={field.id} type="button" role="option" aria-selected={field.id === value}
                    onClick={() => { onPick(field.id); setOpen(false); }}
                    className="flex h-[30px] w-full items-center rounded-[7px] px-2 text-left text-[13px] hover:bg-accent aria-selected:text-primary">
                    {field.label}
                  </button>
                ))}
              </div>
            );
          })}
          {!shown.length && <p className="px-2 py-2 text-[13px] text-muted-foreground">No matching fields.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ValueInput({ condition, onChange, invalid }: { condition: Condition; onChange: (next: Condition) => void; invalid: boolean }) {
  const field = fieldById.get(condition.f)!;
  if (field.bare?.includes(condition.o)) return <span aria-hidden className="text-[13px] text-muted-foreground">—</span>;
  if (field.kind === "choice") {
    const value = String(condition.v ?? "");
    const choices = value && !field.choices!.includes(value) ? [...field.choices!, value] : field.choices!;
    return <Select aria-label="Value" value={value || undefined} placeholder="Choose…" className={cn(control, "w-full")}
      options={choices.map((choice) => ({ value: choice, label: choice }))} onValueChange={(v) => onChange({ ...condition, v })} />;
  }
  const input = (label: string, value: string, set: (value: string) => void, placeholder?: string) => (
    <input aria-label={label} value={value} placeholder={placeholder} aria-invalid={invalid || undefined}
      inputMode={field.kind === "number" ? "numeric" : undefined} maxLength={queryLimits.text}
      onChange={(event) => set(event.target.value)}
      className={cn(control, "w-full min-w-0 aria-invalid:shadow-[0_0_0_1px_var(--destructive)]", field.mono && "font-mono text-[12.5px]")} />
  );
  const value = (text: string) => onChange({ ...condition, v: field.kind === "number" && text.trim() !== "" && !Number.isNaN(Number(text)) ? Number(text) : text });
  return (
    <span className="flex w-full items-center gap-1.5">
      {field.key && input("Property name", condition.k ?? "", (k) => onChange({ ...condition, k }), "plan")}
      {field.key && <span className="text-muted-foreground">=</span>}
      {input("Value", condition.v === undefined ? "" : String(condition.v), value, field.placeholder)}
      {field.unit && <span className="shrink-0 text-[12.5px] text-muted-foreground">{field.unit}</span>}
    </span>
  );
}

function ConditionRow({ condition, problem, onChange, onRemove }: {
  condition: Condition; problem: string | null; onChange: (next: Condition) => void; onRemove: () => void;
}) {
  const field = fieldById.get(condition.f);
  return (
    <div role="group" aria-label="Condition" className="grid grid-cols-[200px_160px_minmax(0,1fr)_32px] items-center gap-1.5">
      <FieldPicker value={condition.f} onPick={(id) => {
        const next = fieldById.get(id)!;
        onChange({ f: id, o: next.ops[0], ...(next.bare?.includes(next.ops[0]) ? {} : { v: "" }) });
      }} />
      <Select aria-label="Operator" value={condition.o} className={cn(control, "w-full")}
        options={(field?.ops ?? []).map((op) => ({ value: op, label: operatorLabels[op] }))}
        onValueChange={(o) => {
          const bare = field?.bare?.includes(o);
          onChange(bare ? { f: condition.f, o } : { ...condition, o, v: condition.v ?? "" });
        }} />
      <ValueInput condition={condition} invalid={!!problem} onChange={onChange} />
      <Button type="button" variant="ghost" size="icon" aria-label="Remove condition" className="size-8 text-muted-foreground hover:text-destructive" onClick={onRemove}>
        <X className="size-4" />
      </Button>
      {problem && <p className="col-start-3 -mt-0.5 text-xs text-destructive">{problem}</p>}
    </div>
  );
}

function GroupView({ group, path, level, full, showProblems, set }: {
  group: Group; path: number[]; level: number; full: boolean; showProblems: boolean;
  set: (path: number[], change: (node: Group | Condition) => Group | Condition | null) => void;
}) {
  const nested = level > 1;
  return (
    <div role={nested ? "group" : undefined} aria-label={nested ? "Condition group" : undefined}
      className={cn("grid gap-1.5", nested && "rounded-[10px] bg-surface-box p-2.5 shadow-(--hairline)")}>
      {nested && (
        <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          <MatchSwitch group={group} onChange={(next) => set(path, () => next)} />
          <span>of these</span>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove group" className="ml-auto size-7 hover:text-destructive" onClick={() => set(path, () => null)}>
            <X className="size-4" />
          </Button>
        </div>
      )}
      {group.c.map((node, index) => {
        const at = [...path, index];
        const joiner = index === 0 ? "Where" : group.m === "all" ? "And" : "Or";
        return (
          <div key={index} className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-1.5">
            <span className="pt-2 font-mono text-[11px] font-semibold text-muted-foreground uppercase">{joiner}</span>
            {isGroup(node)
              ? <GroupView group={node} path={at} level={level + 1} full={full} showProblems={showProblems} set={set} />
              : <ConditionRow condition={node} problem={showProblems ? conditionProblem(node) : null}
                  onChange={(next) => set(at, () => next)} onRemove={() => set(at, () => null)} />}
          </div>
        );
      })}
      <div className="flex gap-1.5 pl-[50px]">
        <Button type="button" variant="ghost" size="sm" className={quiet} disabled={full}
          onClick={() => set(path, (node) => ({ ...(node as Group), c: [...(node as Group).c, newCondition()] }))}>
          <Plus data-icon="inline-start" />Add condition
        </Button>
        {level < queryLimits.depth && (
          <Button type="button" variant="ghost" size="sm" className={quiet} disabled={full}
            onClick={() => set(path, (node) => ({ ...(node as Group), c: [...(node as Group).c, { m: "any", c: [newCondition()] }] }))}>
            <Plus data-icon="inline-start" />Add group
          </Button>
        )}
      </div>
    </div>
  );
}

function MatchSwitch({ group, onChange }: { group: Group; onChange: (next: Group) => void }) {
  const item = "h-6 rounded-[6px] px-2 text-[12.5px] font-medium text-muted-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-(--hairline)";
  return (
    <span className="inline-flex items-center gap-0.5 rounded-[8px] bg-field p-0.5">
      <button type="button" aria-pressed={group.m === "all"} className={item} onClick={() => onChange({ ...group, m: "all" })}>All</button>
      <button type="button" aria-pressed={group.m === "any"} className={item} onClick={() => onChange({ ...group, m: "any" })}>Any</button>
      <button type="button" aria-pressed={!!group.not} className={item} onClick={() => onChange({ ...group, not: !group.not || undefined })}>Not</button>
    </span>
  );
}

export function QueryBuilder({ initial, onApply, onCancel }: {
  initial: Group | null; onApply: (group: Group | null) => void; onCancel: () => void;
}) {
  const [root, setRoot] = useState<Group>(initial ?? { m: "all", c: [newCondition()] });
  const [showProblems, setShowProblems] = useState(false);
  const full = conditionCount(root) >= queryLimits.conditions;
  const set = (path: number[], change: (node: Group | Condition) => Group | Condition | null) =>
    setRoot((current) => updateAt(current, path, change as never));

  function apply() {
    const kept = prune(root);
    const problems: string[] = [];
    const walk = (group: Group) => group.c.forEach((node) => {
      if (isGroup(node)) walk(node);
      else if (conditionProblem(node)) problems.push(conditionProblem(node)!);
    });
    if (kept) walk(kept);
    if (problems.length || (kept && encodeQuery(kept).length > queryLimits.bytes)) {
      setShowProblems(true);
      return;
    }
    onApply(kept);
  }

  return (
    <section aria-label="Query builder" className={cn(barMenu, "mb-3 grid gap-3 bg-surface p-3.5")}>
      <div className="flex items-center gap-2 text-[13px]">
        <span>Sessions that match</span>
        <MatchSwitch group={root} onChange={setRoot} />
        <span>of these conditions</span>
        <span className="ml-auto text-xs text-muted-foreground">{conditionCount(root)} / {queryLimits.conditions} conditions</span>
      </div>
      <GroupView group={root} path={[]} level={1} full={full} showProblems={showProblems} set={set} />
      <div className="-mx-3.5 -mb-3.5 flex items-center justify-end gap-1.5 rounded-b-[12px] border-t bg-surface-box px-3.5 py-2.5">
        <Button type="button" variant="ghost" size="sm" className={quiet} onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" className={quiet} onClick={apply}>Apply</Button>
      </div>
    </section>
  );
}
```

- [ ] **Step 4: Run the builder tests to see them pass**

Run (from `ui/`): `pnpm -s exec vitest run 'app/(workspace)/sessions/query-builder.test.tsx'`
Expected: PASS. If the Radix `Select` does not render its trigger name in jsdom, read `components/ui/select.tsx` and query by the `aria-label` it forwards.

- [ ] **Step 5: Put the builder in the filter row**

In `ui/app/(workspace)/sessions/filters.tsx`:

1. Delete `MoreFilters`, `Segments`, `moreKeys`, and the `texts`/`choices` arrays. Keep chip labels for old flat keys with this list:

```ts
// Old flat filters still in some links and saved searches; the builder takes them over when it opens.
const flatChips: { key: Key; label: string; chip: string }[] = [
  { key: "url", label: "Page URL contains", chip: "Page" }, { key: "log", label: "Console text contains", chip: "Console" },
  { key: "event", label: "Custom event name", chip: "Event" }, { key: "browser", label: "Browser", chip: "Browser" },
  { key: "os", label: "Operating system", chip: "OS" }, { key: "min_seconds", label: "Minimum length", chip: "Length" },
];
const shown = (key: Key, value: string) => key === "min_seconds" ? "≥ " + value + " s" : value;
```

2. Add imports:

```ts
import { decodeQuery, describeQuery, encodeQuery, fromFlat } from "@/lib/query";
import { QueryBuilder } from "./query-builder";
```

3. In `Filters`, add state and replace `<MoreFilters filters={filters} />`:

```tsx
  const [building, setBuilding] = useState(false);
  const query = decodeQuery(filters.q);
  const summary = query ? describeQuery(query) : "";
```

```tsx
      <Button type="button" variant="outline" size="sm" className={barButton} aria-expanded={building} onClick={() => setBuilding(!building)}>
        <SlidersHorizontal />More filters
      </Button>
      {query && (
        <span className="inline-flex h-8 max-w-[420px] min-w-0 items-center rounded-[8px] bg-(--quiet-bg) text-[12.5px] shadow-(--quiet-ring)">
          <button type="button" title={summary} aria-label={"Edit query: " + summary} onClick={() => setBuilding(true)}
            className="min-w-0 truncate px-2.5 text-left font-mono text-xs">{summary}</button>
          <Link href={"/sessions?" + sessionQuery({ ...filters, q: undefined })} aria-label="Clear query"
            className="grid h-full w-[26px] shrink-0 place-items-center rounded-r-[8px] text-muted-foreground hover:text-destructive">
            <X className="size-[15px]" aria-hidden />
          </Link>
        </span>
      )}
```

4. The `applied` chips use `flatChips` instead of `[...texts, ...choices]`; `submit` only reads `user`:

```ts
  const applied = flatChips.filter(({ key }) => filters[key]);
```

```ts
    if (data.has("user")) next.user = String(data.get("user")).trim() || undefined;
```

5. Render the builder below the form. Wrap the returned `<form>` in a fragment and add after it:

```tsx
      {building && (() => {
        const { group, rest } = fromFlat(filters);
        return <QueryBuilder initial={group} onCancel={() => setBuilding(false)}
          onApply={(next) => { setBuilding(false); go({ ...rest, q: next ? encodeQuery(next) : undefined }); }} />;
      })()}
```

- [ ] **Step 6: Update `filters.test.tsx`**

Remove the tests that filled the old popover fields. Add:

```tsx
test("More filters opens the builder with old flat keys turned into conditions", () => {
  render(<Filters filters={{ project: "aabbccddeeff", url: "/checkout", errors: "true" }} />);
  fireEvent.click(screen.getByRole("button", { name: "More filters" }));
  const builder = screen.getByRole("region", { name: "Query builder" });
  expect(within(builder).getByLabelText("Value")).toHaveProperty("value", "/checkout");
  fireEvent.click(within(builder).getByRole("button", { name: "Apply" }));
  const q = JSON.stringify({ m: "all", c: [{ f: "url", o: "contains", v: "/checkout" }] });
  expect(push).toHaveBeenLastCalledWith("/sessions?" + new URLSearchParams({ project: "aabbccddeeff", errors: "true", q }));
});

test("a query shows as a summary that clears with one click", () => {
  const q = JSON.stringify({ m: "any", c: [{ f: "has_errors", o: "did" }, { f: "browser", o: "is", v: "Safari" }] });
  render(<Filters filters={{ project: "aabbccddeeff", q }} />);
  expect(screen.getByRole("button", { name: "Edit query: Had console errors OR Browser is Safari" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Clear query" }).getAttribute("href")).toBe("/sessions?project=aabbccddeeff");
});
```

Use the file's existing router mock name in place of `push` (read the top of `filters.test.tsx`); add `within` to its Testing Library import.

- [ ] **Step 7: Run the UI checks**

Run (from `ui/`): `pnpm -s typecheck && pnpm -s lint && pnpm -s test`
Expected: all pass.

- [ ] **Step 8: Check the look in both themes**

Create `ui/app/preview-builder/page.tsx` (temporary):

```tsx
// TEMPORARY design preview. Delete this folder before committing.
import { QueryBuilder } from "../(workspace)/sessions/query-builder";

export default function PreviewBuilder() {
  return (
    <main className="max-w-5xl p-10">
      <QueryBuilder onApply={() => {}} onCancel={() => {}} initial={{ m: "all", c: [
        { f: "url", o: "starts_with", v: "/checkout" },
        { m: "any", c: [{ f: "console_error", o: "contains", v: "orderId" }, { f: "request_status", o: "gte", v: 500 }] },
        { f: "browser", o: "is_not", v: "Safari" },
        { f: "event_property", o: "is", k: "plan", v: "pro" },
      ] }} />
    </main>
  );
}
```

Screenshot `http://localhost:3000/preview-builder` with headless Chromium (`/usr/bin/chromium` via `@playwright/test` from `ui/node_modules`) at 1100×700 with cookies `ory_kratos_session=preview` and `wr-theme=dark`, then `light`. Compare with option D in `docs/mockups/13-session-filters.html?theme=dark`; fix spacing or color differences in `query-builder.tsx`. Then delete `ui/app/preview-builder`.

- [ ] **Step 9: Commit**

```bash
git add "ui/app/(workspace)/sessions/query-builder.tsx" "ui/app/(workspace)/sessions/query-builder.test.tsx" "ui/app/(workspace)/sessions/filters.tsx" "ui/app/(workspace)/sessions/filters.test.tsx"
git commit -m "Add AND/OR query builder to the sessions filter row"
```

---

### Task 5: End-to-end step

**Files:**
- Modify: `ui/e2e/webrerun.spec.ts` (the "search and play back the captured session" step)

**Interfaces:**
- Consumes: accessible names from Task 4.

- [ ] **Step 1: Replace the old More filters lines**

Replace from `await page.getByRole("button", { name: "More filters", exact: true }).click();` through `await expect(row).toBeVisible();` with:

```ts
    await page.getByRole("button", { name: "More filters", exact: true }).click();
    const builder = page.getByRole("region", { name: "Query builder" });
    const first = builder.getByRole("group", { name: "Condition", exact: true }).first();
    await first.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Custom event", exact: true }).click();
    await first.getByLabel("Value").fill("checkout_started");
    await builder.getByRole("button", { name: "Add group" }).click();
    const any = builder.getByRole("group", { name: "Condition group" });
    await any.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Had console errors" }).click();
    await any.getByRole("button", { name: "Add condition" }).click();
    const status = any.getByRole("group", { name: "Condition", exact: true }).nth(1);
    await status.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Request status" }).click();
    await status.getByLabel("Value").fill("404");
    await builder.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/[?&]q=/);
    await expect(page.getByRole("button", { name: /^Edit query: Event checkout_started AND \(Had console errors OR Request status is 404\)$/ })).toBeVisible();
    await expect(row).toBeVisible();
```

and change the saved-search link check to:

```ts
    await expect(page.getByRole("link", { name: "Checkout friction" })).toHaveAttribute("href", /checkout_started/);
```

- [ ] **Step 2: Run the e2e test on a fresh test stack**

Pause the demo and the dev server first (the test needs port 3000), then:

```bash
docker compose --env-file deploy/.env.test -p webrerun-qb -f docker-compose.yml -f docker-compose.build.yml up -d --build --wait
cd ui && WR_TEST_COMPOSE_PROJECT=webrerun-qb WR_BROWSER_PATH=/usr/bin/chromium pnpm -s exec playwright test --reporter=line --timeout=540000
```

Expected: `1 passed`. Then stop the `webrerun-qb` stack and bring back the demo stack and dev server.

- [ ] **Step 3: Commit**

```bash
git add ui/e2e/webrerun.spec.ts
git commit -m "Cover the session query builder in the browser test"
```
