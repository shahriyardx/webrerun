package api

import (
	"encoding/json"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"webrerun/internal/ch"
)

func TestQueryFieldsPinned(t *testing.T) {
	// Must match ui/lib/query.ts; update both sides together.
	want := map[string][]string{
		"browser": {"is", "is_not"}, "clicked_element": {"contains", "not_contains", "is"}, "console_error": {"contains", "not_contains"}, "console_text": {"contains", "not_contains"},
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
		"logs": {
			ch.Log{Key: key(a), TS: at, Level: "error", Message: "TypeError: orderId is missing"},
			ch.Log{Key: key(b), TS: at, Level: "warn", Message: `Saved C:\temp\new.txt, trailing\`},
			ch.Log{Key: key(c3), TS: at, Level: "error", Message: "Ошибка заказа"},
		},
		"network": {
			ch.Network{Key: key(a), TS: at, Method: "POST", URL: "https://shop.test/api/orders", Status: 500},
			ch.Network{Key: key(b), TS: at, Method: "GET", URL: "https://shop.test/api/products", Status: 200},
			ch.Network{Key: key(c3), TS: at, Method: "POST", URL: "https://shop.test/api/orders", Status: 503},
		},
		"signals": {
			ch.Signal{Key: key(a), Start: start, TS: at, Kind: "custom_event", Name: "checkout_started", Properties: `{"plan":"pro","items":3}`},
			ch.Signal{Key: key(a), Start: start, TS: at, Kind: "rage_click", Value: 4, URL: "https://shop.test/cart"},
			ch.Signal{Key: key(a), Start: start, TS: at, Kind: "click", Name: "Add to cart", Selector: "form.buy > button#add", Tag: "button", URL: "https://shop.test/cart", X: 0.2, Y: 0.3},
			ch.Signal{Key: key(b), Start: start, TS: at, Kind: "click", Name: "", Selector: "input#promo", Tag: "input", URL: "https://shop.test/cart", X: 0.4, Y: 0.3},
			ch.Signal{Key: key(c3), Start: start, TS: at, Kind: "custom_event", Name: "Add to cart"},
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
		{`{"m":"all","c":[{"f":"console_text","o":"contains","v":"C:\\temp\\new"}]}`, []string{b}},
		{`{"m":"all","c":[{"f":"console_text","o":"contains","v":"trailing\\"}]}`, []string{b}},
		{`{"m":"all","c":[{"f":"console_error","o":"contains","v":"Ошибка"}]}`, []string{c3}},
		{`{"m":"all","c":[{"f":"clicked_element","o":"contains","v":"add to CART"}]}`, []string{a}},
		{`{"m":"all","c":[{"f":"clicked_element","o":"is","v":"input#promo"}]}`, []string{b}},
		{`{"m":"all","c":[{"f":"clicked_element","o":"contains","v":"button#add"}]}`, []string{a}},
		{`{"m":"all","c":[{"f":"clicked_element","o":"not_contains","v":"cart"}]}`, []string{b, c3}},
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
