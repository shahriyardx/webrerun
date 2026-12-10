package kv

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"github.com/nats-io/nats.go"
)

type Role string

const (
	Owner  Role = "owner"
	Admin  Role = "admin"
	Viewer Role = "viewer"
)

type Access struct {
	Role       Role     `json:"role"`
	ProjectIDs []string `json:"project_ids"`
}

func (a Access) Allows(project string) bool {
	return a.Role == Owner || slices.Contains(a.ProjectIDs, project)
}

type Members map[string]Access

const membersKey = "workspace.members"

func (s *Store) ReadMembers(ctx context.Context) (Members, uint64, error) {
	// Authorization reads go to the stream leader. A replica's direct-read
	// cache can lag a grant change or a revocation.
	reader, err := s.JS.Conn().JetStream()
	if err != nil {
		return nil, 0, err
	}
	entry, err := reader.GetLastMsg("KV_wr_secrets", "$KV.wr_secrets."+membersKey, nats.Context(ctx))
	if errors.Is(err, nats.ErrMsgNotFound) {
		return nil, 0, ErrNotFound
	}
	if err != nil {
		return nil, 0, err
	}
	var members Members
	if err := json.Unmarshal(entry.Data, &members); err != nil {
		return nil, 0, err
	}
	if members == nil {
		return nil, 0, errors.New("invalid workspace access record")
	}
	return members, entry.Sequence, nil
}

func (s *Store) PutMembers(ctx context.Context, members Members, revision uint64) (uint64, error) {
	data, err := json.Marshal(members)
	if err != nil {
		return 0, err
	}
	if revision == 0 {
		return s.secrets.Create(ctx, membersKey, data)
	}
	return s.secrets.Update(ctx, membersKey, data, revision)
}
