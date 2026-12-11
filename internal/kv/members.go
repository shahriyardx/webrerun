package kv

import "slices"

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
