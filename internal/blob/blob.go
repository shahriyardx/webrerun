package blob

import (
	"context"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"strings"
)

type Object struct {
	Key  string `json:"key"`
	Size int64  `json:"size"`
}

type Store interface {
	Put(context.Context, string, io.Reader, int64) error
	Get(context.Context, string) (io.ReadCloser, error)
	List(context.Context, string) ([]Object, error)
	Dirs(context.Context, string) ([]string, error)
	DeletePrefix(context.Context, string) error
	Close() error
}

func Open(address string) (Store, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, fmt.Errorf("invalid blob URL")
	}
	switch u.Scheme {
	case "file":
		if u.Host != "" || !strings.HasPrefix(u.Path, "/") {
			return nil, fmt.Errorf("file URL requires an absolute path")
		}
		if err := os.MkdirAll(u.Path, 0700); err != nil {
			return nil, err
		}
		root, err := os.OpenRoot(u.Path)
		if err != nil {
			return nil, err
		}
		return disk{root}, nil
	case "s3":
		return openS3(u)
	default:
		return nil, fmt.Errorf("unsupported blob scheme %q", u.Scheme)
	}
}

func valid(key string) error {
	if key == "." || !fs.ValidPath(key) || strings.ContainsAny(key, "\\\x00") {
		return fmt.Errorf("invalid blob key %q", key)
	}
	return nil
}

func directory(prefix string) (string, error) {
	dir := strings.TrimSuffix(prefix, "/")
	if dir == "" && prefix == "" {
		return ".", nil
	}
	return dir, valid(dir)
}
