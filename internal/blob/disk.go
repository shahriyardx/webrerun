package blob

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
)

type disk struct{ root *os.Root }

func (d disk) Close() error { return d.root.Close() }

func (d disk) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	if err := valid(key); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	dir := path.Dir(key)
	if err := d.root.MkdirAll(dir, 0700); err != nil {
		return err
	}
	var random [8]byte
	rand.Read(random[:])
	tmp := path.Join(dir, ".upload-"+hex.EncodeToString(random[:]))
	f, err := d.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer d.root.Remove(tmp)
	n, copyErr := io.Copy(f, r)
	if copyErr == nil && size >= 0 && n != size {
		copyErr = fmt.Errorf("blob size mismatch: got %d, expected %d", n, size)
	}
	if copyErr == nil {
		copyErr = f.Sync()
	}
	if err := errors.Join(copyErr, f.Close()); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := d.root.Rename(tmp, key); err != nil {
		return err
	}
	// Persist the rename and newly created directory entries before the spool can be removed.
	for {
		f, err := d.root.Open(dir)
		if err != nil {
			return err
		}
		if err := errors.Join(f.Sync(), f.Close()); err != nil {
			return err
		}
		if dir == "." {
			return nil
		}
		dir = path.Dir(dir)
	}
}

func (d disk) Get(ctx context.Context, key string) (io.ReadCloser, error) {
	if err := valid(key); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	f, err := d.root.Open(key)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		f.Close()
		if err == nil {
			err = fs.ErrNotExist
		}
		return nil, err
	}
	return f, nil
}

func (d disk) List(ctx context.Context, prefix string) ([]Object, error) {
	dir, err := directory(prefix)
	if err != nil {
		return nil, err
	}
	out := []Object{}
	err = fs.WalkDir(d.root.FS(), dir, func(key string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.Type().IsRegular() || len(entry.Name()) >= 8 && entry.Name()[:8] == ".upload-" {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		out = append(out, Object{key, info.Size()})
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	return out, err
}

func (d disk) Dirs(ctx context.Context, prefix string) ([]string, error) {
	dir, err := directory(prefix)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	entries, err := fs.ReadDir(d.root.FS(), dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, entry := range entries {
		if entry.IsDir() {
			out = append(out, path.Join(dir, entry.Name())+"/")
		}
	}
	return out, nil
}

func (d disk) DeletePrefix(ctx context.Context, prefix string) error {
	dir, err := directory(prefix)
	if err != nil {
		return err
	}
	if dir == "." {
		return fmt.Errorf("refusing to delete blob root")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return d.root.RemoveAll(dir)
}
