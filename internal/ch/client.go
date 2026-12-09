package ch

import (
	"bytes"
	"context"
	"encoding/json"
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

func (c *Client) request(ctx context.Context, sql string, params Params, data io.Reader) (io.ReadCloser, error) {
	u := c.base
	query := u.Query()
	query.Set("database", c.database)
	query.Set("wait_end_of_query", "1")
	query.Set("output_format_json_quote_64bit_integers", "0")
	for k, v := range params {
		query.Set("param_"+k, v)
	}
	if token, ok := ctx.Value(dedupKey{}).(string); ok && data != nil {
		query.Set("insert_deduplication_token", token)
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
		return nil, fmt.Errorf("ClickHouse HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(b)))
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
	case "sessions", "logs", "network", "pageviews":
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

func Millis(ms int64) string  { return strconv.FormatInt(ms, 10) }
func Date(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000") }
