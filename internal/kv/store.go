package kv

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/model"
)

const Stream = "REC"
const WriterRegistrationTTL = 15 * time.Second

var ErrNotFound = errors.New("not found")

type Store struct {
	cancel                           context.CancelFunc
	JS                               jetstream.JetStream
	settings, projects, secrets      jetstream.KeyValue
	issues, alerts, oauth            jetstream.KeyValue
	Leases, Nodes, deleted, progress jetstream.KeyValue
	mu                               sync.RWMutex
	current                          Settings
	byID                             map[string]Project
	byKey                            map[string]string
	revisions                        map[string]uint64
}

func Open(ctx context.Context, js jetstream.JetStream, replicas int) (*Store, error) {
	_, err := js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name: Stream, Subjects: []string{"rec.>"}, Retention: jetstream.WorkQueuePolicy,
		Storage: jetstream.FileStorage, MaxAge: 24 * time.Hour, MaxMsgSize: 6 << 20,
		Duplicates: 2 * time.Minute, Replicas: replicas,
	})
	if err != nil {
		return nil, fmt.Errorf("set up recordings stream: %w", err)
	}
	s := &Store{JS: js, current: DefaultSettings(), byID: map[string]Project{}, byKey: map[string]string{}, revisions: map[string]uint64{}}
	for _, b := range []struct {
		name   string
		target *jetstream.KeyValue
		ttl    time.Duration
	}{
		{"wr_settings", &s.settings, 0}, {"wr_projects", &s.projects, 0}, {"wr_secrets", &s.secrets, 0},
		{"wr_leases", &s.Leases, 15 * time.Second}, {"wr_nodes", &s.Nodes, WriterRegistrationTTL},
		{"wr_deleted", &s.deleted, 3650 * 24 * time.Hour},
		{"wr_progress", &s.progress, 3652 * 24 * time.Hour},
		{"wr_issues", &s.issues, 0}, {"wr_alerts", &s.alerts, time.Hour},
		{"wr_oauth", &s.oauth, 0},
	} {
		config := jetstream.KeyValueConfig{Bucket: b.name, TTL: b.ttl, Replicas: replicas}
		if b.name == "wr_progress" || b.name == "wr_oauth" {
			config.LimitMarkerTTL = time.Minute // enables a retention deadline per recording
		}
		*b.target, err = js.CreateOrUpdateKeyValue(ctx, config)
		if err != nil {
			return nil, fmt.Errorf("set up %s: %w", b.name, err)
		}
	}
	watchCtx, cancel := context.WithCancel(ctx)
	s.cancel = cancel
	for _, b := range []jetstream.KeyValue{s.settings, s.projects} {
		w, err := b.WatchAll(watchCtx)
		if err != nil {
			cancel()
			return nil, err
		}
		ready := make(chan struct{})
		go func() {
			defer w.Stop()
			for {
				select {
				case <-watchCtx.Done():
					return
				case entry, open := <-w.Updates():
					if !open {
						return
					}
					if entry == nil {
						close(ready)
						continue
					}
					s.apply(entry.Bucket(), entry.Key(), entry.Revision(), entry.Value(), entry.Operation() != jetstream.KeyValuePut)
				}
			}
		}()
		select {
		case <-ready:
		case <-ctx.Done():
			cancel()
			return nil, ctx.Err()
		case <-time.After(10 * time.Second):
			cancel()
			return nil, errors.New("timed out initializing NATS watch")
		}
	}
	return s, nil
}

func (s *Store) apply(bucket, key string, rev uint64, data []byte, deleted bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := bucket + "/" + key
	if rev <= s.revisions[id] {
		return
	}
	s.revisions[id] = rev
	if bucket == "wr_settings" {
		var value Settings
		if !deleted && json.Unmarshal(data, &value) == nil && value.Validate() == nil {
			s.current = value
		}
		return
	}
	if old, ok := s.byID[key]; ok {
		delete(s.byKey, old.Key)
	}
	delete(s.byID, key)
	var p Project
	if !deleted && json.Unmarshal(data, &p) == nil {
		s.byID[key] = p
		s.byKey[p.Key] = key
	}
}

func (s *Store) Settings() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.current
}

func (s *Store) PutSettings(ctx context.Context, value Settings) error {
	if err := value.Validate(); err != nil {
		return err
	}
	data, _ := json.Marshal(value)
	rev, err := s.settings.Put(ctx, "global", data)
	if err == nil {
		s.apply("wr_settings", "global", rev, data, false)
	}
	return err
}

func (s *Store) Project(id string) (Project, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.byID[id]
	return p, ok
}

func (s *Store) ProjectByKey(key string) (Project, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.byID[s.byKey[key]]
	return p, ok
}

func (s *Store) Projects() []Project {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Project, 0, len(s.byID))
	for _, p := range s.byID {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name == out[j].Name {
			return out[i].ID < out[j].ID
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func randomHex(n int) string {
	data := make([]byte, n)
	rand.Read(data)
	return hex.EncodeToString(data)
}

func (s *Store) PutProject(ctx context.Context, p Project) (Project, error) {
	if err := p.Validate(); err != nil {
		return p, err
	}
	if p.ID == "" {
		p.ID, p.Key = randomHex(6), randomHex(12)
		data, _ := json.Marshal(p)
		rev, err := s.projects.Create(ctx, p.ID, data)
		if err == nil {
			s.apply("wr_projects", p.ID, rev, data, false)
		}
		return p, err
	}
	if !model.ProjectID.MatchString(p.ID) {
		return p, ErrNotFound
	}
	entry, err := s.projects.Get(ctx, p.ID)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	var old Project
	if err := json.Unmarshal(entry.Value(), &old); err != nil {
		return p, err
	}
	p.Key = old.Key
	data, _ := json.Marshal(p)
	rev, err := s.projects.Update(ctx, p.ID, data, entry.Revision())
	if err == nil {
		s.apply("wr_projects", p.ID, rev, data, false)
	}
	return p, err
}

func (s *Store) DeleteProject(ctx context.Context, id string) error {
	if !model.ProjectID.MatchString(id) {
		return ErrNotFound
	}
	entry, err := s.projects.Get(ctx, id)
	if errors.Is(err, jetstream.ErrKeyNotFound) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err := s.projects.Delete(ctx, id, jetstream.LastRevision(entry.Revision())); err != nil {
		return err
	}
	s.apply("wr_projects", id, entry.Revision()+1, nil, true)
	return nil
}

func (s *Store) Secret(ctx context.Context, name string) (string, error) {
	if e, err := s.secrets.Get(ctx, name); err == nil {
		return string(e.Value()), nil
	} else if !errors.Is(err, jetstream.ErrKeyNotFound) {
		return "", err
	}
	value := randomHex(32)
	_, err := s.secrets.Create(ctx, name, []byte(value))
	if errors.Is(err, jetstream.ErrKeyExists) {
		e, err := s.secrets.Get(ctx, name)
		if err != nil {
			return "", err
		}
		return string(e.Value()), nil
	}
	return value, err
}

func (s *Store) Once(ctx context.Context, name string) (bool, error) {
	_, err := s.secrets.Create(ctx, "once."+name, []byte("1"))
	if errors.Is(err, jetstream.ErrKeyExists) {
		return false, nil
	}
	return err == nil, err
}

func (s *Store) Close() { s.cancel() }
