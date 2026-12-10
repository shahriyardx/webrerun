package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-sourcemap/sourcemap"
	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

const maxSourceMap = 4 << 20

var stackLocation = regexp.MustCompile(`https?://[^\s()]+?:[0-9]+:[0-9]+`)

func sourceScript(address string) (string, error) {
	u, err := url.Parse(address)
	if err != nil || len(address) > 2048 || (u.Scheme != "https" && u.Scheme != "http") ||
		u.Hostname() == "" || u.User != nil || u.Path == "" {
		return "", fmt.Errorf("provide the full HTTP or HTTPS URL of the compiled script")
	}
	u.Fragment = ""
	return u.String(), nil
}

func sourceMapPrefix(project, script string) string {
	return fmt.Sprintf("source-maps/%s/%x/", project, sha256.Sum256([]byte(script)))
}

func parseSourceMap(script string, data []byte) (*sourcemap.Consumer, error) {
	base, err := url.Parse(script)
	if err != nil {
		return nil, err
	}
	base.RawQuery, base.ForceQuery = "", false
	return sourcemap.Parse(base.String(), data)
}

func stripSources(data []byte, depth int) ([]byte, error) {
	if depth > 8 {
		return nil, fmt.Errorf("source map sections are too deeply nested")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil || fields == nil {
		return nil, fmt.Errorf("invalid source map JSON")
	}
	delete(fields, "sourcesContent")
	if sections := fields["sections"]; len(sections) > 0 {
		var indexed []map[string]json.RawMessage
		if err := json.Unmarshal(sections, &indexed); err != nil {
			return nil, fmt.Errorf("invalid source map sections")
		}
		for _, section := range indexed {
			raw, err := stripSources(section["map"], depth+1)
			if err != nil {
				return nil, err
			}
			section["map"] = raw
		}
		fields["sections"], _ = json.Marshal(indexed)
	}
	return json.Marshal(fields)
}

func (d *Data) sourceMap(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	if _, exists := d.shared.Project(project); !exists {
		reply(w, kv.ErrNotFound)
		return
	}
	script, err := sourceScript(strings.TrimSpace(r.URL.Query().Get("script")))
	if err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	prefix := sourceMapPrefix(project, script)
	if r.Method == http.MethodDelete {
		if err := d.blobs.DeletePrefix(r.Context(), prefix); err != nil {
			reply(w, err)
			return
		}
		w.WriteHeader(204)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxSourceMap))
	if err != nil {
		httpx.Error(w, 413, "source maps can be up to 4 MiB")
		return
	}
	data, err := stripSources(raw, 0)
	if err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	if _, err := parseSourceMap(script, data); err != nil {
		reply(w, fault{400, "invalid version 3 source map"})
		return
	}
	if err := d.blobs.Put(r.Context(), prefix+"map.json", bytes.NewReader(data), int64(len(data))); err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}

func mapLocation(consumer *sourcemap.Consumer, line, column int) (location string) {
	defer func() { _ = recover() }()
	source, _, originalLine, originalColumn, ok := consumer.Source(line, column-1)
	if ok && source != "" {
		location = fmt.Sprintf("%s:%d:%d", source, originalLine, originalColumn+1)
	}
	return
}

func (d *Data) applySourceMaps(ctx context.Context, project string, logs []model.Log) {
	if d.blobs == nil {
		return
	}
	maps := make(map[string]*sourcemap.Consumer)
	remaining := 250
	for i := range logs {
		if remaining == 0 || ctx.Err() != nil {
			return
		}
		if logs[i].Level != "error" {
			continue
		}
		source := logs[i].Message
		mapped := stackLocation.ReplaceAllStringFunc(source, func(loc string) string {
			if remaining == 0 {
				return loc
			}
			remaining--
			colAt := strings.LastIndexByte(loc, ':')
			left, colText := loc[:colAt], loc[colAt+1:]
			lineAt := strings.LastIndexByte(left, ':')
			script, lineText := left[:lineAt], left[lineAt+1:]
			line, _ := strconv.Atoi(lineText)
			column, _ := strconv.Atoi(colText)
			script, err := sourceScript(script)
			if err != nil || line < 1 || column < 1 {
				return loc
			}
			consumer, seen := maps[script]
			if !seen {
				if len(maps) >= 16 {
					return loc
				}
				body, err := d.blobs.Get(ctx, sourceMapPrefix(project, script)+"map.json")
				if err == nil {
					data, readErr := io.ReadAll(io.LimitReader(body, maxSourceMap))
					body.Close()
					if readErr == nil {
						consumer, _ = parseSourceMap(script, data)
					}
				}
				maps[script] = consumer
			}
			if consumer != nil {
				if replacement := mapLocation(consumer, line, column); replacement != "" {
					return replacement
				}
			}
			return loc
		})
		if mapped != source {
			logs[i].MappedMessage = mapped
		}
	}
}
