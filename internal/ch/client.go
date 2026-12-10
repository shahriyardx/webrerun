package ch

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"time"
)

type Params map[string]string

type Client struct {
	base     url.URL
	database string
	http     *http.Client
}

type queryError struct {
	status int
	code   string
	body   string
}

func (e *queryError) Error() string {
	return fmt.Sprintf("ClickHouse HTTP %d: %s", e.status, e.body)
}

func Open(address string) (*Client, error) {
	u, err := url.Parse(address)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("invalid ClickHouse URL")
	}
	db := strings.Trim(u.Path, "/")
	if db == "" {
		db = "default"
	}
	u.Path = "/"
	return &Client{base: *u, database: db, http: &http.Client{Timeout: 60 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

// ClickHouse reads HTTP query parameters in its escaped text format, so a raw
// backslash, tab or newline would change the value or fail to parse.
var paramEscaper = strings.NewReplacer(`\`, `\\`, "\t", `\t`, "\n", `\n`, "\r", `\r`)

func (c *Client) request(ctx context.Context, sql string, params Params, data io.Reader) (io.ReadCloser, error) {
	u := c.base
	query := u.Query()
	query.Set("database", c.database)
	query.Set("wait_end_of_query", "1")
	query.Set("output_format_json_quote_64bit_integers", "0")
	for k, v := range params {
		query.Set("param_"+k, paramEscaper.Replace(v))
	}
	if token, ok := ctx.Value(dedupKey{}).(string); ok && data != nil {
		query.Set("insert_deduplication_token", token)
		query.Set("query_id", "wr-index-"+token)
		query.Set("replace_running_query", "0")
		query.Set("max_execution_time", "4")
		// Outbox chunks contain at most 2,000 rows for a single partition.
		// Keep each synchronous insert in one block, including during retries.
		query.Set("async_insert", "0")
		query.Set("deduplicate_insert", "enable")
		query.Set("input_format_parallel_parsing", "0")
		query.Set("max_insert_threads", "1")
		query.Set("max_insert_block_size", "8192")
		query.Set("max_insert_block_size_bytes", "0")
	}
	if data == nil {
		data = strings.NewReader(sql)
	} else {
		query.Set("query", sql)
	}
	u.RawQuery = query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.String(), data)
	if err != nil {
		return nil, err
	}
	res, err := c.http.Do(req)
	if err != nil {
		// The URL in a transport error includes query parameters.
		if e, ok := err.(*url.Error); ok {
			err = e.Err
		}
		return nil, fmt.Errorf("ClickHouse request: %w", err)
	}
	if res.StatusCode != http.StatusOK {
		defer res.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		return nil, &queryError{status: res.StatusCode, code: res.Header.Get("X-ClickHouse-Exception-Code"), body: strings.TrimSpace(string(b))}
	}
	return res.Body, nil
}

func (c *Client) Exec(ctx context.Context, sql string, params Params) error {
	body, err := c.request(ctx, sql, params, nil)
	if err != nil {
		return err
	}
	defer body.Close()
	_, err = io.Copy(io.Discard, body)
	return err
}

func (c *Client) Query(ctx context.Context, sql string, params Params, out any) error {
	ptr := reflect.ValueOf(out)
	if ptr.Kind() != reflect.Pointer || ptr.IsNil() || ptr.Elem().Kind() != reflect.Slice {
		return fmt.Errorf("ClickHouse Query expects a slice pointer")
	}
	body, err := c.request(ctx, sql+" FORMAT JSONEachRow", params, nil)
	if err != nil {
		return err
	}
	defer body.Close()
	rows := reflect.MakeSlice(ptr.Elem().Type(), 0, 0)
	dec := json.NewDecoder(body)
	for {
		row := reflect.New(rows.Type().Elem())
		err := dec.Decode(row.Interface())
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("decode ClickHouse row: %w", err)
		}
		rows = reflect.Append(rows, row.Elem())
	}
	ptr.Elem().Set(rows)
	return nil
}

func (c *Client) Insert(ctx context.Context, table string, rows []any) error {
	switch table {
	case "sessions", "logs", "network", "pageviews", "signals":
	default:
		return fmt.Errorf("unknown ClickHouse table")
	}
	if len(rows) == 0 {
		return nil
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	for _, row := range rows {
		if err := enc.Encode(row); err != nil {
			return err
		}
	}
	body, err := c.request(ctx, "INSERT INTO "+table+" FORMAT JSONEachRow", nil, &buf)
	if err != nil {
		return err
	}
	defer body.Close()
	_, err = io.Copy(io.Discard, body)
	return err
}

type dedupKey struct{}

// WithDedupToken marks the inserts made with ctx so ClickHouse drops a repeated insert
// with the same token (tables keep a window of recent tokens).
func WithDedupToken(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, dedupKey{}, token)
}

// CancelIndexInsert waits until an ambiguous HTTP insert is no longer running.
func (c *Client) CancelIndexInsert(ctx context.Context, token string) error {
	err := c.Exec(ctx, "KILL QUERY WHERE query_id = {id:String} SYNC", Params{"id": "wr-index-" + token})
	var q *queryError
	if errors.As(err, &q) && q.code == "785" { // NOTHING_TO_KILL
		return nil
	}
	return err
}

// WithIndexReceipt annotates an already encoded row from the writer's outbox.
func WithIndexReceipt(row json.RawMessage, table, id string) json.RawMessage {
	suffix := `,"index_receipt":` + strconv.Quote(id) + "}"
	if table == "sessions" {
		suffix = `,"index_receipts":[` + strconv.Quote(id) + "]}"
	}
	return append(bytes.Clone(row[:len(row)-1]), suffix...)
}

// IndexReceipts reports which rows of a previously attempted insert are
// present, even if its ClickHouse block deduplication token has been evicted.
func (c *Client) IndexReceipts(ctx context.Context, table, day, token string) (map[string]bool, error) {
	var source string
	switch table {
	case "sessions":
		source = "SELECT arrayJoin(index_receipts) AS receipt FROM sessions WHERE toDate(started_at) = {day:Date}"
	case "logs", "network", "pageviews":
		source = "SELECT index_receipt AS receipt FROM " + table + " WHERE toDate(ts) = {day:Date}"
	case "signals":
		source = "SELECT index_receipt AS receipt FROM signals WHERE toDate(started_at) = {day:Date}"
	default:
		return nil, fmt.Errorf("unknown ClickHouse table")
	}
	var rows []struct{ Receipt string }
	err := c.Query(ctx, "SELECT receipt FROM ("+source+") WHERE startsWith(receipt, {prefix:String})",
		Params{"day": day, "prefix": token + "/"}, &rows)
	found := make(map[string]bool, len(rows))
	for _, r := range rows {
		found[r.Receipt] = true
	}
	return found, err
}

func Millis(ms int64) string  { return strconv.FormatInt(ms, 10) }
func Date(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000") }
