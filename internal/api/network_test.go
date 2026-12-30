package api

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"webrerun/internal/ch"
	"webrerun/internal/model"
)

func TestSessionNetworkFiltersClickHouse(t *testing.T) {
	_, index, h := issueTestIndex(t)
	project := issueTestProject(t, h, "Alpha")
	start := time.Now().UTC().Truncate(time.Millisecond).Add(-time.Hour)
	key := ch.Key{Project: project, SID: "network_session_0001"}
	at := func(ms int) string { return ch.Date(start.Add(time.Duration(ms) * time.Millisecond)) }
	issueTestInsert(t, index, "sessions", ch.Session{Key: key, Start: ch.Date(start), LastSeen: at(5000)})
	issueTestInsert(t, index, "network",
		ch.Network{Key: key, TS: at(1000), Method: "GET", URL: "https://shop.example/a?_rsc=1", Status: 200},
		ch.Network{Key: key, TS: at(2000), Method: "POST", URL: "https://shop.example/api/Cart", Status: 500},
		ch.Network{Key: key, TS: at(3000), Method: "POST", URL: "https://shop.example/api/cart", Status: 200},
		ch.Network{Key: key, TS: at(4000), Method: "GET", URL: "https://shop.example/api/user", Status: 0},
	)
	path := "/api/sessions/" + project + "/" + key.SID + "/network"
	for query, want := range map[string][]int64{
		"":                            {1000, 2000, 3000, 4000},
		"?url=API/cart":               {2000, 3000},
		"?failed=true":                {2000, 4000},
		"?failed=false":               {1000, 2000, 3000, 4000},
		"?from_ms=2000&until_ms=3000": {2000, 3000},
		"?url=cart&failed=true":       {2000},
		"?url=nothing":                {},
		"?failed=true&from_ms=2001":   {4000},
	} {
		var rows []model.Request
		body := call(t, h, "GET", path+query, "first", "", 200).Body
		if err := json.Unmarshal(body.Bytes(), &rows); err != nil {
			t.Fatal(err)
		}
		got := []int64{}
		for _, row := range rows {
			got = append(got, row.TS-start.UnixMilli())
		}
		if !slices.Equal(got, want) {
			t.Errorf("%q: got %v, want %v", query, got, want)
		}
	}
	for _, query := range []string{"?failed=yes", "?from_ms=-1", "?until_ms=soon", "?from_ms=9223372036854775807"} {
		call(t, h, "GET", path+query, "first", "", 400)
	}
}
