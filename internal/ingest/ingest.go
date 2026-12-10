package ingest

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type handler struct {
	store      *kv.Store
	partitions int
	limiter    *httpx.Limiter
	trust      bool
}

func New(store *kv.Store, partitions int, rps float64, trustProxy bool, recorder []byte) http.Handler {
	h := handler{store, partitions, httpx.NewLimiter(rps), trustProxy}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/ingest", h.post)
	mux.HandleFunc("OPTIONS /v1/ingest", h.options)
	mux.HandleFunc("GET /v1/config", h.config)
	mux.HandleFunc("GET /r.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, "r.js", time.Time{}, bytes.NewReader(recorder))
	})
	return mux
}

func (h handler) project(w http.ResponseWriter, r *http.Request) (kv.Project, bool) {
	w.Header().Add("Vary", "Origin")
	p, ok := h.store.ProjectByKey(r.URL.Query().Get("k"))
	if !ok {
		httpx.Error(w, 404, "unknown project key")
		return p, false
	}
	origin := r.Header.Get("Origin")
	if r.Method == http.MethodGet {
		w.Header().Add("Vary", "Sec-Fetch-Site")
		if origin == "" && r.Header.Get("Sec-Fetch-Site") == "same-origin" {
			scheme := "http"
			if r.TLS != nil {
				scheme = "https"
			}
			if h.trust {
				value := r.Header.Get("X-Forwarded-Proto")
				proto := strings.TrimSpace(value[strings.LastIndex(value, ",")+1:])
				if proto == "http" || proto == "https" {
					scheme = proto
				}
			}
			origin = scheme + "://" + r.Host
		}
	}
	if !p.AllowsOrigin(origin) {
		httpx.Error(w, 403, "origin is not allowed")
		return p, false
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	return p, true
}

func (h handler) options(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.project(w, r); !ok {
		return
	}
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.WriteHeader(http.StatusNoContent)
}

func (h handler) config(w http.ResponseWriter, r *http.Request) {
	p, ok := h.project(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=60")
	httpx.JSON(w, 200, struct {
		IdleMinutes   int     `json:"idle_minutes"`
		SampleRate    float64 `json:"sample_rate"`
		MaskInputs    bool    `json:"mask_inputs"`
		NetworkBodies bool    `json:"network_bodies"`
		kv.RecordingRules
	}{h.store.Settings().IdleMinutes, p.SampleRate, p.MaskInputs, p.NetworkBodies, p.RecordingRules})
}

func (h handler) post(w http.ResponseWriter, r *http.Request) {
	p, ok := h.project(w, r)
	if !ok {
		return
	}
	if !h.limiter.Allow(httpx.ClientIP(r, h.trust)) {
		w.Header().Set("Retry-After", "1")
		httpx.Error(w, 429, "rate limited")
		return
	}
	q := r.URL.Query()
	sid := q.Get("s")
	seq, seqErr := strconv.ParseUint(q.Get("n"), 10, 53)
	metaLen, lenErr := strconv.Atoi(q.Get("m"))
	start, startErr := strconv.ParseInt(q.Get("t"), 10, 64)
	now := time.Now()
	if !model.SessionID.MatchString(sid) || seqErr != nil || lenErr != nil || metaLen < 2 || metaLen > model.MaxBatch-2 ||
		startErr != nil || start > now.Add(model.MaxClockSkew).UnixMilli() || start < now.Add(-h.store.Settings().Retention()).UnixMilli() {
		httpx.Error(w, 400, "invalid batch parameters")
		return
	}
	if r.ContentLength > model.MaxBatch {
		httpx.Error(w, 413, "batch too large")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, model.MaxBatch))
	var oversized *http.MaxBytesError
	switch {
	case errors.As(err, &oversized):
		httpx.Error(w, 413, "batch too large")
		return
	case err != nil || len(body) < metaLen+2 || !model.GzipMagic(body[:metaLen]) || !model.GzipMagic(body[metaLen:]):
		httpx.Error(w, 400, "invalid batch body")
		return
	}
	msg := nats.NewMsg(model.Subject(sid, h.partitions))
	msg.Data = body
	msg.Header.Set("Wr-Project", p.ID)
	msg.Header.Set("Wr-Seq", strconv.FormatUint(seq, 10))
	msg.Header.Set("Wr-Meta-Len", strconv.Itoa(metaLen))
	msg.Header.Set("Wr-Started", strconv.FormatInt(start, 10))
	ua := r.UserAgent()
	if len(ua) > 1024 {
		ua = ua[:1024]
	}
	msg.Header.Set("Wr-UA", ua)
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if _, err = h.store.JS.PublishMsg(ctx, msg, jetstream.WithExpectStream(kv.Stream), jetstream.WithMsgID(fmt.Sprintf("%s.%d", sid, seq))); err != nil {
		httpx.Error(w, 503, "recording queue unavailable")
		return
	}
	w.WriteHeader(http.StatusAccepted)
}
