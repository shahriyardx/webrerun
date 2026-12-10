package api

import (
	"encoding/json"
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
		"url":  {"contains", "not_contains", "is", "starts_with"},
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
		"not json":         `{"m":`,
		"two values":       `{"m":"all","c":[]} {}`,
		"bad match":        `{"m":"some","c":[{"f":"has_errors","o":"did"}]}`,
		"empty group":      `{"m":"all","c":[]}`,
		"nested empty":     `{"m":"all","c":[{"m":"any","c":[]}]}`,
		"too deep":         deep,
		"too many":         many,
		"too long":         `{"m":"all","c":[{"f":"user","o":"is","v":"` + strings.Repeat("a", 3000) + `"}]}`,
		"unknown key":      `{"m":"all","c":[{"f":"user","o":"is","v":"a","x":1}]}`,
		"unknown field":    `{"m":"all","c":[{"f":"secret","o":"is","v":"a"}]}`,
		"bad operator":     `{"m":"all","c":[{"f":"request_status","o":"contains","v":"5"}]}`,
		"missing value":    `{"m":"all","c":[{"f":"user","o":"is"}]}`,
		"null value":       `{"m":"all","c":[{"f":"length","o":"gt","v":null}]}`,
		"empty text":       `{"m":"all","c":[{"f":"user","o":"is","v":"  "}]}`,
		"long text":        `{"m":"all","c":[{"f":"user","o":"is","v":"` + strings.Repeat("a", 513) + `"}]}`,
		"float":            `{"m":"all","c":[{"f":"request_status","o":"eq","v":500.5}]}`,
		"string number":    `{"m":"all","c":[{"f":"request_status","o":"eq","v":"500"}]}`,
		"out of range":     `{"m":"all","c":[{"f":"request_status","o":"eq","v":99}]}`,
		"value on bare":    `{"m":"all","c":[{"f":"has_errors","o":"did","v":"x"}]}`,
		"bad choice":       `{"m":"all","c":[{"f":"request_method","o":"is","v":"get"}]}`,
		"bad event":        `{"m":"all","c":[{"f":"event","o":"did","v":"has space"}]}`,
		"bad property key": `{"m":"all","c":[{"f":"event_property","o":"is","k":"a b","v":"x"}]}`,
		"key on other":     `{"m":"all","c":[{"f":"user","o":"is","k":"plan","v":"x"}]}`,
		"not on condition": `{"m":"all","c":[{"f":"has_errors","o":"did","not":true}]}`,
		"field on group":   `{"m":"all","f":"user","c":[{"f":"has_errors","o":"did"}]}`,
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
