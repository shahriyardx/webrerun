package writer

import (
	"crypto/subtle"
	"io"
	"net/http"
	"slices"
	"strconv"
	"time"

	"webrerun/internal/httpx"
	"webrerun/internal/model"
)

const LiveSessionHeader = "Wr-Session-Live"

type LivePart struct {
	Start int64 `json:"start"`
	Size  int64 `json:"size"`
}

func (w *Writer) LiveHandler(key string) http.Handler {
	mux := http.NewServeMux()
	handler := func(res http.ResponseWriter, req *http.Request) {
		if key == "" || subtle.ConstantTimeCompare([]byte(req.Header.Get("Wr-Internal-Key")), []byte(key)) != 1 {
			httpx.Error(res, 401, "invalid internal key")
			return
		}
		sid, project := req.PathValue("sid"), req.URL.Query().Get("project")
		if !model.SessionID.MatchString(sid) || !model.ProjectID.MatchString(project) {
			httpx.Error(res, 400, "invalid project or session")
			return
		}
		if w.shared != nil {
			deleted, err := w.shared.Deleted(req.Context(), project, sid)
			if err != nil {
				httpx.Error(res, 503, "recording state unavailable")
				return
			}
			if req.Method == http.MethodDelete {
				if !deleted {
					httpx.Error(res, 409, "session deletion has not been authorized")
					return
				}
				if err := w.purge(req.Context(), project, sid); err != nil {
					httpx.Error(res, 500, "could not remove spool parts")
					return
				}
				res.WriteHeader(204)
				return
			}
			if deleted {
				httpx.Error(res, 404, "recording deleted")
				return
			}
		} else if req.Method == http.MethodDelete {
			httpx.Error(res, 503, "recording state unavailable")
			return
		}
		res.Header().Set("Cache-Control", "no-store")
		if part := req.URL.Query().Get("part"); part != "" {
			start, err := strconv.ParseInt(part, 10, 64)
			if err != nil {
				httpx.Error(res, 400, "invalid part")
				return
			}
			file, size := w.openLive(project, sid, start)
			if file == nil {
				httpx.Error(res, 404, "part not found")
				return
			}
			defer file.Close()
			res.Header().Set("Content-Type", "application/gzip")
			res.Header().Set("Content-Length", strconv.FormatInt(size, 10))
			_, _ = io.Copy(res, file)
			return
		}
		list := []LivePart{}
		w.mu.Lock()
		key := project + "/" + sid
		if s := w.sessions[key]; s != nil && time.Since(s.last) <= w.settings().Idle()+time.Minute {
			res.Header().Set(LiveSessionHeader, "true")
		}
		for _, p := range w.parts[key] {
			if p.Committed > 0 {
				list = append(list, LivePart{p.Start, p.Committed})
			}
		}
		w.mu.Unlock()
		slices.SortFunc(list, func(a, b LivePart) int {
			if a.Start < b.Start {
				return -1
			}
			if a.Start > b.Start {
				return 1
			}
			return 0
		})
		httpx.JSON(res, 200, list)
	}
	mux.HandleFunc("GET /internal/live/{sid}", handler)
	mux.HandleFunc("DELETE /internal/live/{sid}", handler)
	return mux
}

func (w *Writer) openLive(project, sid string, start int64) (io.ReadCloser, int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	p := w.parts[project+"/"+sid][start]
	if p == nil || p.Committed <= 0 {
		return nil, 0
	}
	f, err := w.partReader(p, p.Committed)
	if err != nil {
		return nil, 0
	}
	p.readers++
	return &liveReader{ReadCloser: f, release: func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		p.readers--
	}}, p.Committed
}

type liveReader struct {
	io.ReadCloser
	release func()
}

func (r *liveReader) Close() error {
	if r.release != nil {
		r.release()
		r.release = nil
	}
	return r.ReadCloser.Close()
}
