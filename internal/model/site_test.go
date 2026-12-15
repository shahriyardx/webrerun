package model

import "testing"

func TestOwnRequests(t *testing.T) {
	requests := []Request{
		{URL: "https://ccbot.app/api/command"},
		{URL: "https://api.ccbot.app/guilds"},
		{URL: "/relative/path"},
		{URL: "https://region1.analytics.google.com/g/collect"},
		{URL: "https://www.googletagmanager.com/gtag/js"},
		{URL: "https://cdn.shop.co.uk/a.js"},
		{URL: "http://localhost:3000/api"},
	}
	var urls []string
	for _, r := range OwnRequests(append([]Request(nil), requests...), "https://dashboard.ccbot.app/x", "http://localhost:3000") {
		urls = append(urls, r.URL)
	}
	want := []string{"https://ccbot.app/api/command", "https://api.ccbot.app/guilds", "/relative/path", "http://localhost:3000/api"}
	if len(urls) != len(want) {
		t.Fatalf("kept %v, want %v", urls, want)
	}
	for i := range want {
		if urls[i] != want[i] {
			t.Fatalf("kept %v, want %v", urls, want)
		}
	}
	// A public suffix is not one site: shop.co.uk and other.co.uk differ.
	if got := OwnRequests([]Request{{URL: "https://other.co.uk/"}}, "https://www.shop.co.uk/"); len(got) != 0 {
		t.Fatalf("other.co.uk kept for shop.co.uk: %v", got)
	}
	// No known page: nothing is dropped.
	if got := OwnRequests([]Request{{URL: "https://analytics.google.com/"}}); len(got) != 1 {
		t.Fatalf("dropped a request with no known page: %v", got)
	}
}
