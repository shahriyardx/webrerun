package ch

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestClickHouse(t *testing.T) {
	addr := os.Getenv("WR_TEST_CLICKHOUSE")
	if addr == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	c, err := Open(addr)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	start := Date(time.Now())
	row := Session{Key: Key{Project: "aaaa00000000", SID: "test_clickhouse_1"}, Start: start, LastSeen: start, Pages: 1, URLs: []string{"https://example.com"}}
	if err := c.Insert(ctx, "sessions", []any{row, row}); err != nil {
		t.Fatal(err)
	}
	defer c.Exec(ctx, "ALTER TABLE sessions DELETE WHERE project_id = {p:String} SETTINGS mutations_sync=1", Params{"p": row.Project})
	var result []struct {
		Pages uint64
		URLs  []string
	}
	if err := c.Query(ctx, "SELECT sum(pages) AS Pages, groupUniqArrayArray(urls) AS URLs FROM sessions WHERE project_id = {p:String}", Params{"p": row.Project}, &result); err != nil {
		t.Fatal(err)
	}
	if len(result) != 1 || result[0].Pages != 2 || len(result[0].URLs) != 1 {
		t.Fatalf("merged %+v", result)
	}
}

func TestSetRetention(t *testing.T) {
	addr := os.Getenv("WR_TEST_CLICKHOUSE")
	if addr == "" {
		t.Skip("WR_TEST_CLICKHOUSE is unset")
	}
	c, err := Open(addr)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := c.Migrate(ctx, 30); err != nil {
		t.Fatal(err)
	}
	defer c.SetRetention(ctx, 30)
	if err := c.SetRetention(ctx, 31); err != nil {
		t.Fatal(err)
	}
	var rows []struct{ Statement string }
	if err := c.Query(ctx, "SELECT create_table_query AS Statement FROM system.tables WHERE database=currentDatabase() AND name IN ('sessions','logs','network','pageviews','signals')", nil, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 5 {
		t.Fatalf("tables: %+v", rows)
	}
	for _, row := range rows {
		if !strings.Contains(row.Statement, "toIntervalDay(31)") && !strings.Contains(row.Statement, "toIntervalDay(_CAST(31,") {
			t.Fatal(row.Statement)
		}
	}
}
