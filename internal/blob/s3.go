package blob

import (
	"context"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"strings"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

type s3 struct {
	client *minio.Client
	bucket string
}

func openS3(u *url.URL) (Store, error) {
	bucket := strings.Trim(u.Path, "/")
	if u.Host == "" || bucket == "" || strings.Contains(bucket, "/") {
		return nil, fmt.Errorf("s3 URL requires a host and bucket")
	}
	var creds *credentials.Credentials
	if u.User != nil {
		password, _ := u.User.Password()
		creds = credentials.NewStaticV4(u.User.Username(), password, "")
	} else {
		creds = credentials.NewEnvAWS()
	}
	client, err := minio.New(u.Host, &minio.Options{Creds: creds, Secure: u.Query().Get("insecure") != "true", Region: u.Query().Get("region")})
	if err != nil {
		return nil, err
	}
	return s3{client, bucket}, nil
}

func (s3) Close() error { return nil }

func (s s3) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	if err := valid(key); err != nil {
		return err
	}
	_, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{ContentType: "application/gzip"})
	return err
}

func (s s3) Get(ctx context.Context, key string) (io.ReadCloser, error) {
	if err := valid(key); err != nil {
		return nil, err
	}
	obj, err := s.client.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	if _, err := obj.Stat(); err != nil {
		obj.Close()
		if minio.ToErrorResponse(err).Code == "NoSuchKey" {
			return nil, fs.ErrNotExist
		}
		return nil, err
	}
	return obj, nil
}

func (s s3) List(ctx context.Context, prefix string) ([]Object, error) {
	prefix, err := s3Prefix(prefix)
	if err != nil {
		return nil, err
	}
	out := []Object{}
	for item := range s.client.ListObjectsIter(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if item.Err != nil {
			return nil, item.Err
		}
		if !strings.HasSuffix(item.Key, "/") {
			out = append(out, Object{item.Key, item.Size})
		}
	}
	return out, ctx.Err()
}

func (s s3) Dirs(ctx context.Context, prefix string) ([]string, error) {
	prefix, err := s3Prefix(prefix)
	if err != nil {
		return nil, err
	}
	out := []string{}
	for item := range s.client.ListObjectsIter(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix}) {
		if item.Err != nil {
			return nil, item.Err
		}
		if item.Key != prefix && strings.HasSuffix(item.Key, "/") {
			out = append(out, item.Key)
		}
	}
	return out, ctx.Err()
}

func (s s3) DeletePrefix(ctx context.Context, prefix string) error {
	prefix, err := s3Prefix(prefix)
	if err != nil {
		return err
	}
	if prefix == "" {
		return fmt.Errorf("refusing to delete blob root")
	}
	objects := s.client.ListObjectsIter(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true})
	outcomes, err := s.client.RemoveObjectsWithIter(ctx, s.bucket, objects, minio.RemoveObjectsOptions{})
	if err != nil {
		return err
	}
	for outcome := range outcomes {
		if outcome.Err != nil {
			return outcome.Err
		}
	}
	return ctx.Err()
}

func s3Prefix(prefix string) (string, error) {
	dir, err := directory(prefix)
	if err != nil || dir == "." {
		return "", err
	}
	return dir + "/", nil
}
