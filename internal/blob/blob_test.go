package blob_test

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"strings"
	"testing"

	"webrerun/internal/blob"
)

func TestStores(t *testing.T) {
	check := func(t *testing.T, address string) {
		s, err := blob.Open(address)
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		ctx := t.Context()
		root := "test/" + strings.ReplaceAll(t.Name(), "/", "-") + "/"
		defer s.DeletePrefix(ctx, root)
		for _, name := range []string{"one/a.gz", "two/b.gz"} {
			if err := s.Put(ctx, root+name, strings.NewReader("hi"), 2); err != nil {
				t.Fatal(err)
			}
		}
		dirs, err := s.Dirs(ctx, root)
		if err != nil || len(dirs) != 2 {
			t.Fatalf("dirs %v: %v", dirs, err)
		}
		list, err := s.List(ctx, root+"one/")
		if err != nil || len(list) != 1 || list[0].Size != 2 {
			t.Fatalf("list %v: %v", list, err)
		}
		r, err := s.Get(ctx, list[0].Key)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(r)
		r.Close()
		if err != nil || string(b) != "hi" {
			t.Fatalf("%q %v", b, err)
		}
		if err := s.DeletePrefix(ctx, root+"one/"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Get(ctx, list[0].Key); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("get after delete: %v", err)
		}
	}
	t.Run("disk", func(t *testing.T) { check(t, "file://"+t.TempDir()) })
	t.Run("s3", func(t *testing.T) {
		address := os.Getenv("WR_TEST_S3")
		if address == "" {
			t.Skip("WR_TEST_S3 is unset")
		}
		check(t, address)
	})
}

func TestDiskRejectsTraversal(t *testing.T) {
	s, err := blob.Open("file://" + t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, key := range []string{"../outside", "abc/../target", "/tmp/outside", "abc\\outside"} {
		if s.Put(t.Context(), key, strings.NewReader("x"), 1) == nil {
			t.Fatalf("accepted %q", key)
		}
	}
}
