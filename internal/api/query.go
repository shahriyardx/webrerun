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
// Both sides use lower (ASCII only) so text in other scripts still matches in its own case.
func likeText(column, arg string) string {
	return "lower(" + column + ") LIKE concat('%', replaceAll(replaceAll(replaceAll(lower(" + arg +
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
	"clicked_element": {ops: []string{"contains", "not_contains", "is"}, sql: func(op string, a queryArgs) string {
		return inSignals(op, "kind = 'click' AND ("+textMatch("name", op, a.value)+" OR "+textMatch("selector", op, a.value)+")")
	}},
	"slow_page": {ops: happened, bare: happened, sql: func(op string, _ queryArgs) string { return inSignals(op, slowSignals) }},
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
