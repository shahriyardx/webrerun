package model

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"regexp"
	"time"
)

const MaxBatch = 5 << 20
const MaxMeta = 16 << 20

// MaxBatchRows caps log, network, page and signal entries in one batch. The recorder sends a
// batch every 10 seconds, so a bigger batch is abuse, not traffic.
const MaxBatchRows = 50_000

// MaxClockSkew is how far ahead of the server a browser's session start may be.
// Browser clocks are often wrong; rejecting them would drop the first full snapshot.
const MaxClockSkew = 24 * time.Hour

var (
	SessionID  = regexp.MustCompile("^[A-Za-z0-9_-]{16,64}$")
	ProjectID  = regexp.MustCompile("^[a-f0-9]{12}$")
	ProjectKey = regexp.MustCompile("^[a-f0-9]{24}$")
	EventName  = regexp.MustCompile("^[A-Za-z0-9_.:-]{1,64}$")
)

func Partition(sid string, n int) int {
	h := fnv.New32a()
	_, _ = h.Write([]byte(sid))
	return int(uint64(h.Sum32()) % uint64(n))
}

func Subject(sid string, n int) string {
	return fmt.Sprintf("rec.%d.%s", Partition(sid, n), sid)
}

func BlobPrefix(start time.Time, project, sid string) string {
	return fmt.Sprintf("rec/%s/%s/%s/", start.UTC().Format(time.DateOnly), project, sid)
}

func BlobKey(start time.Time, project, sid string, part int64) string {
	return fmt.Sprintf("%s%d.gz", BlobPrefix(start, project, sid), part)
}

type User struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

type Meta struct {
	URL            string    `json:"url"`
	Title          string    `json:"title"`
	Width          uint32    `json:"width"`
	Height         uint32    `json:"height"`
	User           User      `json:"user"`
	Logs           []Log     `json:"logs"`
	Network        []Request `json:"network"`
	Pages          []Page    `json:"pages"`
	Signals        []Signal  `json:"signals"`
	Consent        bool      `json:"consent"`
	CaptureTrigger bool      `json:"capture_trigger"`
}

type Signal struct {
	TS         int64           `json:"ts"`
	Kind       string          `json:"kind"`
	Name       string          `json:"name"`
	Properties json.RawMessage `json:"properties"`
	Value      float64         `json:"value"`
	PageTS     int64           `json:"page_ts"`
	URL        string          `json:"url"`
	// Click details, sent with click, rage_click and dead_click. X and Y are
	// fractions of the page width and height.
	X        *float64 `json:"x,omitempty"`
	Y        *float64 `json:"y,omitempty"`
	Selector string   `json:"selector,omitempty"`
	Tag      string   `json:"tag,omitempty"`
}

type Log struct {
	TS            int64  `json:"ts"`
	Level         string `json:"level"`
	Message       string `json:"message"`
	MappedMessage string `json:"mapped_message,omitempty"`
}

type Request struct {
	TS           int64  `json:"ts"`
	Method       string `json:"method"`
	URL          string `json:"url"`
	Status       uint16 `json:"status"`
	Duration     uint32 `json:"duration"`
	Size         uint64 `json:"size"`
	Error        string `json:"error"`
	RequestBody  string `json:"request_body"`
	ResponseBody string `json:"response_body"`
}

type Page struct {
	TS    int64  `json:"ts"`
	URL   string `json:"url"`
	Title string `json:"title"`
}

func GzipMagic(b []byte) bool {
	return len(b) >= 2 && b[0] == 0x1f && b[1] == 0x8b
}
