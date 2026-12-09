package writer

import (
	"crypto/subtle"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"

	"webrerun/internal/httpx"
	"webrerun/internal/model"
)

type LivePart struct {
	Start int64 `json:"start"`
	Size  int64 `json:"size"`
}

func (w *Writer) LiveHandler(key string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /internal/live/{sid}", func(res http.ResponseWriter, req *http.Request) {
		if key == "" || subtle.ConstantTimeCompare([]byte(req.Header.Get("Wr-Internal-Key")), []byte(key)) != 1 {
			httpx.Error(res, 401, "invalid internal key")
			return
		}
		sid, project := req.PathValue("sid"), req.URL.Query().Get("project")
		if !model.SessionID.MatchString(sid) || !model.ProjectID.MatchString(project) {
			httpx.Error(res, 400, "invalid project or session")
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
			_, _ = io.Copy(res, io.NewSectionReader(file, 0, size))
			return
		}
		list := []LivePart{}
		w.mu.Lock()
		for _, p := range w.parts {
			if p.SID == sid && p.Project == project && p.Committed > 0 {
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
	})
	return mux
}

func (w *Writer) openLive(project, sid string, start int64) (*os.File, int64) {
	name := sid + "." + strconv.FormatInt(start, 10)
	w.mu.Lock()
	defer w.mu.Unlock()
	p := w.parts[name]
	if p == nil || p.Project != project || p.Committed <= 0 {
		return nil, 0
	}
	f, err := os.Open(filepath.Join(w.dir, name+".gz"))
	if err != nil {
		return nil, 0
	}
	return f, p.Committed
}
