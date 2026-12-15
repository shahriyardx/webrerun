package model

import (
	"net"
	"net/url"
	"strings"

	"golang.org/x/net/publicsuffix"
)

// site is the registrable domain of an absolute http(s) URL ("api.shop.co.uk"
// gives "shop.co.uk"), or the bare host for IPs and single-label hosts such as
// localhost. It is "" when the URL has no host.
func site(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return ""
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if net.ParseIP(host) != nil || !strings.Contains(host, ".") {
		return host
	}
	if s, err := publicsuffix.EffectiveTLDPlusOne(host); err == nil {
		return s
	}
	return host
}

// OwnRequests keeps the requests that go to one of the sites of pages: the
// recorded page URLs and the project's allowed origins. A request without a
// host (relative) is the page's own. When no page site is known, every
// request is kept.
func OwnRequests(requests []Request, pages ...string) []Request {
	own := map[string]bool{}
	for _, page := range pages {
		if s := site(page); s != "" {
			own[s] = true
		}
	}
	if len(own) == 0 {
		return requests
	}
	kept := requests[:0]
	for _, req := range requests {
		if s := site(req.URL); s == "" || own[s] {
			kept = append(kept, req)
		}
	}
	return kept
}
