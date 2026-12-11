package ch

import (
	"context"
	"fmt"
	"strconv"
)

const stamp = "DateTime64(3, 'UTC')"

type table struct{ name, columns, engine, clock, order string }

var schema = []table{
	{"sessions", `
	started_at ` + stamp + `,
	last_seen SimpleAggregateFunction(max, ` + stamp + `),
	user_id SimpleAggregateFunction(max, String), name SimpleAggregateFunction(max, String),
	email SimpleAggregateFunction(max, String),
	user_ids SimpleAggregateFunction(groupUniqArrayArray, Array(String)),
	user_emails SimpleAggregateFunction(groupUniqArrayArray, Array(String)), browser SimpleAggregateFunction(max, String),
	os SimpleAggregateFunction(max, String), device SimpleAggregateFunction(max, String),
	width SimpleAggregateFunction(max, UInt32), height SimpleAggregateFunction(max, UInt32),
	pages SimpleAggregateFunction(sum, UInt64), errors SimpleAggregateFunction(sum, UInt64),
	failed SimpleAggregateFunction(sum, UInt64), bytes SimpleAggregateFunction(sum, UInt64),
	urls SimpleAggregateFunction(groupUniqArrayArray, Array(String))`,
		"AggregatingMergeTree", "started_at", "project_id, started_at, session_id"},
	{"logs", `ts ` + stamp + `, level LowCardinality(String), msg String,
	INDEX msg_ngram lower(msg) TYPE ngrambf_v1(3, 10240, 3, 0) GRANULARITY 4`,
		"MergeTree", "ts", "project_id, ts, session_id"},
	{"network", `ts ` + stamp + `, method LowCardinality(String), url String, status UInt16,
	duration UInt32, size UInt64, error String, request_body String, response_body String`,
		"MergeTree", "ts", "project_id, ts, session_id"},
	{"pageviews", `ts ` + stamp + `, url String, title String`,
		"MergeTree", "ts", "project_id, ts, session_id"},
	{"signals", `started_at ` + stamp + `, ts ` + stamp + `,
	kind LowCardinality(String), name String, properties String, value Float64, page_ts Int64, url String,
	x Float32 DEFAULT -1, y Float32 DEFAULT -1, selector String, tag LowCardinality(String)`,
		"MergeTree", "started_at", "project_id, started_at, session_id, ts"},
}

func retention(days int) (Params, error) {
	if days < 1 || days > 3650 {
		return nil, fmt.Errorf("retention_days must be between 1 and 3650")
	}
	return Params{"days": strconv.Itoa(days)}, nil
}

func (c *Client) Migrate(ctx context.Context, days int) error {
	p, err := retention(days)
	if err != nil {
		return err
	}
	// Account tables keep no TTL and no partitions, so they stay out of schema.
	if err := c.migrateAccounts(ctx); err != nil {
		return err
	}
	for _, t := range schema {
		sql := fmt.Sprintf(`CREATE TABLE IF NOT EXISTS %s (project_id String, session_id String, %s)
		ENGINE = %s PARTITION BY toDate(%s) ORDER BY (%s)
		TTL toDateTime(%s) + toIntervalDay({days:UInt16}) SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000`, t.name, t.columns, t.engine, t.clock, t.order, t.clock)
		if err := c.Exec(ctx, sql, p); err != nil {
			return fmt.Errorf("create %s: %w", t.name, err)
		}
		// Tables made by older versions lack the window that insert tokens need.
		if err := c.Exec(ctx, "ALTER TABLE "+t.name+" MODIFY SETTING non_replicated_deduplication_window = 1000", nil); err != nil {
			return fmt.Errorf("dedupe window %s: %w", t.name, err)
		}
		// Session rows merge into aggregates. Keep every receipt involved in that
		// merge so old outbox entries can still be reconciled after a restart.
		receipt := "index_receipt String"
		if t.name == "sessions" {
			receipt = "index_receipts SimpleAggregateFunction(groupUniqArrayArray, Array(String))"
		}
		if err := c.Exec(ctx, "ALTER TABLE "+t.name+" ADD COLUMN IF NOT EXISTS "+receipt, nil); err != nil {
			return fmt.Errorf("index receipts %s: %w", t.name, err)
		}
	}
	// Click details arrived after the first signals schema.
	if err := c.Exec(ctx, `ALTER TABLE signals
		ADD COLUMN IF NOT EXISTS x Float32 DEFAULT -1, ADD COLUMN IF NOT EXISTS y Float32 DEFAULT -1,
		ADD COLUMN IF NOT EXISTS selector String, ADD COLUMN IF NOT EXISTS tag LowCardinality(String)`, nil); err != nil {
		return fmt.Errorf("click columns: %w", err)
	}
	// Install the membership columns on databases created before user erasure
	// could search every identity observed in a session.
	return c.Exec(ctx, `ALTER TABLE sessions
		ADD COLUMN IF NOT EXISTS user_ids SimpleAggregateFunction(groupUniqArrayArray, Array(String)),
		ADD COLUMN IF NOT EXISTS user_emails SimpleAggregateFunction(groupUniqArrayArray, Array(String))`, nil)
}

func (c *Client) SetRetention(ctx context.Context, days int) error {
	p, err := retention(days)
	if err != nil {
		return err
	}
	for _, t := range schema {
		sql := fmt.Sprintf("ALTER TABLE %s MODIFY TTL toDateTime(%s) + toIntervalDay({days:UInt16})", t.name, t.clock)
		if err := c.Exec(ctx, sql, p); err != nil {
			return fmt.Errorf("set TTL on %s: %w", t.name, err)
		}
	}
	return nil
}
