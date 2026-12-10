package ch

type Key struct {
	Project string `json:"project_id"`
	SID     string `json:"session_id"`
}

type Session struct {
	IDs    []string `json:"user_ids,omitempty"`
	Emails []string `json:"user_emails,omitempty"`
	Key
	Start    string   `json:"started_at"`
	LastSeen string   `json:"last_seen"`
	UserID   string   `json:"user_id"`
	Name     string   `json:"name"`
	Email    string   `json:"email"`
	Browser  string   `json:"browser"`
	OS       string   `json:"os"`
	Device   string   `json:"device"`
	Width    uint32   `json:"width"`
	Height   uint32   `json:"height"`
	Pages    uint64   `json:"pages"`
	Errors   uint64   `json:"errors"`
	Failed   uint64   `json:"failed"`
	Bytes    uint64   `json:"bytes"`
	URLs     []string `json:"urls"`
}

type Log struct {
	Key
	TS      string `json:"ts"`
	Level   string `json:"level"`
	Message string `json:"msg"`
}

type Network struct {
	Key
	TS           string `json:"ts"`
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
	Key
	TS    string `json:"ts"`
	URL   string `json:"url"`
	Title string `json:"title"`
}

type Signal struct {
	Key
	Start      string  `json:"started_at"`
	TS         string  `json:"ts"`
	Kind       string  `json:"kind"`
	Name       string  `json:"name"`
	Properties string  `json:"properties"`
	Value      float64 `json:"value"`
	PageTS     int64   `json:"page_ts"`
	URL        string  `json:"url"`
	X          float64 `json:"x"`
	Y          float64 `json:"y"`
	Selector   string  `json:"selector"`
	Tag        string  `json:"tag"`
}

func (k Key) RecordingKey() Key { return k }
