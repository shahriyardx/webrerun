package api

import (
	"encoding/json"
	"strings"
	"testing"

	"webrerun/internal/kv"
)

func TestProjectRoles(t *testing.T) {
	h, _, _ := testAPI(t)
	call(t, h, "POST", "/api/setup", "", first, 201)
	create := func(name string) kv.Project {
		t.Helper()
		body := call(t, h, "POST", "/api/projects", "first", `{"name":"`+name+`","origins":["https://example.com"]}`, 201).Body
		var project kv.Project
		if err := json.Unmarshal(body.Bytes(), &project); err != nil {
			t.Fatal(err)
		}
		return project
	}
	a, b := create("Allowed"), create("Restricted")
	call(t, h, "POST", "/api/admins", "first", `{"email":"second@example.test","password":"test-password-2","role":"viewer","project_ids":["`+a.ID+`"]}`, 201)
	me := call(t, h, "GET", "/api/me", "second", "", 200)
	if !strings.Contains(me.Body.String(), `"role":"viewer"`) {
		t.Error(me.Body.String())
	}
	list := call(t, h, "GET", "/api/projects", "second", "", 200)
	var projects []kv.Project
	if err := json.Unmarshal(list.Body.Bytes(), &projects); err != nil || len(projects) != 1 || projects[0].ID != a.ID || projects[0].Key != "" {
		t.Fatalf("viewer projects %s: %v", list.Body.String(), err)
	}

	call(t, h, "GET", "/api/sessions?project="+a.ID, "second", "", 200)
	call(t, h, "GET", "/api/sessions?project="+b.ID, "second", "", 404)
	call(t, h, "GET", "/api/overview?project="+b.ID, "second", "", 404)
	path := "/api/sessions/" + b.ID + "/unauthorized_session"
	for _, suffix := range []string{"", "/events", "/logs", "/network", "/pages", "/signals"} {
		call(t, h, "GET", path+suffix, "second", "", 404)
	}
	call(t, h, "DELETE", "/api/sessions/"+a.ID+"/unauthorized_session", "second", "", 403)
	call(t, h, "POST", "/api/users/delete", "second", `{"project":"`+a.ID+`","user_id":"user"}`, 403)
	call(t, h, "GET", "/api/stats", "second", "", 403)
	call(t, h, "GET", "/api/settings", "second", "", 403)
	call(t, h, "GET", "/api/admins", "second", "", 403)
	call(t, h, "PUT", "/api/admins/second", "second", `{"role":"owner"}`, 403)

	call(t, h, "PUT", "/api/admins/second", "first", `{"role":"admin","project_ids":["`+b.ID+`"]}`, 200)
	call(t, h, "GET", "/api/sessions?project="+a.ID, "second", "", 404)
	call(t, h, "GET", "/api/sessions?project="+b.ID, "second", "", 200)
	call(t, h, "PUT", "/api/projects/"+b.ID, "second", `{"name":"Renamed"}`, 200)
	call(t, h, "PUT", "/api/projects/"+a.ID, "second", `{"name":"No"}`, 404)
	call(t, h, "DELETE", "/api/projects/"+b.ID, "second", "", 403)
	call(t, h, "PUT", "/api/admins/first", "first", `{"role":"admin","project_ids":["`+a.ID+`"]}`, 409)
	call(t, h, "DELETE", "/api/admins/first", "first", "", 409)
	call(t, h, "PUT", "/api/admins/second", "first", `{"role":"admin","project_ids":["000000000000"]}`, 400)
	call(t, h, "DELETE", "/api/projects/"+b.ID, "first", "", 204)
	call(t, h, "GET", "/api/sessions?project="+b.ID, "second", "", 404)
	call(t, h, "DELETE", "/api/admins/second", "first", "", 204)
	call(t, h, "GET", "/api/me", "second", "", 401)
}

func TestLegacyMembersKeepAccess(t *testing.T) {
	a, _, _ := testAPIInstance(t)
	for _, name := range []string{"legacy", "existing"} {
		if _, err := a.auth.create(t.Context(), name+"@example.test", "test-password"); err != nil {
			t.Fatal(err)
		}
	}
	h := a.Handler()
	for _, name := range []string{"legacy", "existing"} {
		response := call(t, h, "GET", "/api/me", name, "", 200)
		if !strings.Contains(response.Body.String(), `"role":"owner"`) {
			t.Error(response.Body.String())
		}
	}
	if _, err := a.auth.create(t.Context(), "unassigned@example.test", "test-password"); err != nil {
		t.Fatal(err)
	}
	call(t, h, "GET", "/api/me", "unassigned", "", 401)
}
