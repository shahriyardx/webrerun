package api

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
)

// AI tools connect over MCP with OAuth 2.1: they register themselves
// (dynamic client registration), send the user to /connect in the dashboard,
// and trade the code for tokens with PKCE. WebRerun is its own authorization
// server, so no other service is involved.

const (
	scopeRead   = "read"
	scopeChange = "change"
	scopeDelete = "delete"

	accessLifetime  = time.Hour
	refreshLifetime = 30 * 24 * time.Hour
)

var oauthScopes = []string{scopeRead, scopeChange, scopeDelete}

type oauthError struct {
	status int
	code   string
	detail string
}

func (e oauthError) Error() string { return e.code + ": " + e.detail }

func writeOAuthError(w http.ResponseWriter, err error) {
	var e oauthError
	if !errors.As(err, &e) {
		reply(w, err)
		return
	}
	httpx.JSON(w, e.status, map[string]string{"error": e.code, "error_description": e.detail})
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func sameHash(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

// Tokens are "<kind>.<grant id>.<secret>"; only their hash is stored.
func newToken(kind, grant string) string { return kind + "." + grant + "." + rand.Text() }

func tokenGrant(token, kind string) (string, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[0] != kind || parts[1] == "" || parts[2] == "" {
		return "", false
	}
	return parts[1], true
}

func (a *API) mcpResource() string { return a.opt.Origin + "/mcp" }

func (a *API) protectedResourceMetadata(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, 200, map[string]any{
		"resource": a.mcpResource(), "authorization_servers": []string{a.opt.Origin},
		"scopes_supported": oauthScopes, "bearer_methods_supported": []string{"header"}, "resource_name": "WebRerun",
	})
}

func (a *API) authorizationServerMetadata(w http.ResponseWriter, r *http.Request) {
	o := a.opt.Origin
	httpx.JSON(w, 200, map[string]any{
		"issuer": o, "authorization_endpoint": o + "/connect", "token_endpoint": o + "/oauth/token",
		"registration_endpoint": o + "/oauth/register", "scopes_supported": oauthScopes,
		"response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported": []string{"S256"}, "token_endpoint_auth_methods_supported": []string{"none"},
	})
}

// validRedirect allows https, http only to this computer (loopback), and an
// app's own scheme such as cursor://. Script and data schemes are refused.
func validRedirect(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Fragment != "" || len(raw) > 2000 {
		return false
	}
	switch u.Scheme {
	case "https":
		return u.Host != ""
	case "http":
		host := u.Hostname()
		ip := net.ParseIP(host)
		return host == "localhost" || (ip != nil && ip.IsLoopback())
	case "", "javascript", "data", "file", "vbscript", "blob", "about", "ftp", "ws", "wss":
		return false
	}
	return true
}

func (a *API) registerClient(w http.ResponseWriter, r *http.Request) {
	if !take(attempt{a.ipLimiter, "register:" + limitAddress(httpx.ClientIP(r, a.opt.TrustProxy))}) {
		writeOAuthError(w, oauthError{429, "slow_down", "too many registrations, try again later"})
		return
	}
	var in struct {
		Name         string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
	}
	// Tools send more metadata than WebRerun uses (grant_types, scope, logo_uri…).
	// RFC 7591 says to ignore what the server does not use, so this decoder,
	// unlike httpx.ReadJSON, allows unknown fields.
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in); err != nil {
		writeOAuthError(w, oauthError{400, "invalid_client_metadata", "send the client metadata as a JSON object"})
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		in.Name = "AI tool"
	}
	if len([]rune(in.Name)) > 80 {
		in.Name = string([]rune(in.Name)[:80])
	}
	if len(in.RedirectURIs) == 0 || len(in.RedirectURIs) > 10 || !all(in.RedirectURIs, validRedirect) {
		writeOAuthError(w, oauthError{400, "invalid_redirect_uri", "redirect_uris must be https, a loopback http address, or an app scheme"})
		return
	}
	client := kv.OAuthClient{ID: rand.Text(), Name: in.Name, RedirectURIs: in.RedirectURIs, CreatedAt: time.Now().UTC()}
	if err := a.store.PutOAuthClient(r.Context(), client); err != nil {
		reply(w, err)
		return
	}
	httpx.JSON(w, 201, map[string]any{
		"client_id": client.ID, "client_name": client.Name, "redirect_uris": client.RedirectURIs,
		"client_id_issued_at": client.CreatedAt.Unix(), "token_endpoint_auth_method": "none",
		"grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"},
	})
}

func all(values []string, ok func(string) bool) bool {
	for _, v := range values {
		if !ok(v) {
			return false
		}
	}
	return true
}

// client returns a registered tool and checks the redirect address it asks for.
func (a *API) client(r *http.Request, id, redirect string) (kv.OAuthClient, error) {
	if id == "" {
		return kv.OAuthClient{}, fault{400, "unknown AI tool, connect it again"}
	}
	c, err := a.store.OAuthClient(r.Context(), id)
	if errors.Is(err, kv.ErrNotFound) {
		return c, fault{400, "unknown AI tool, connect it again"}
	}
	if err != nil {
		return c, err
	}
	if !slices.Contains(c.RedirectURIs, redirect) {
		return c, fault{400, "this AI tool asked to return to an address it did not register"}
	}
	return c, nil
}

// connectInfo tells the /connect page which tool is asking, before the user approves.
func (a *API) connectInfo(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	c, err := a.client(r, q.Get("client_id"), q.Get("redirect_uri"))
	if err != nil {
		reply(w, err)
		return
	}
	// The name is whatever the tool registered, so the page also shows where
	// the access goes, and warns when that is not this computer.
	u, _ := url.Parse(q.Get("redirect_uri"))
	ip := net.ParseIP(u.Hostname())
	local := u.Scheme == "http" && (u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback()))
	httpx.JSON(w, 200, map[string]any{"name": c.Name, "redirect_host": cmpOr(u.Host, u.Scheme), "local": local})
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// approve runs when the signed-in user presses Allow or Deny on /connect. It
// returns the address to send the browser back to.
func (a *API) approve(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ClientID      string   `json:"client_id"`
		RedirectURI   string   `json:"redirect_uri"`
		State         string   `json:"state"`
		Challenge     string   `json:"code_challenge"`
		ChallengeType string   `json:"code_challenge_method"`
		Scopes        []string `json:"scopes"`
		Allow         bool     `json:"allow"`
	}
	if err := httpx.ReadJSON(w, r, &in); err != nil {
		reply(w, fault{400, err.Error()})
		return
	}
	if _, err := a.client(r, in.ClientID, in.RedirectURI); err != nil {
		reply(w, err)
		return
	}
	back, _ := url.Parse(in.RedirectURI)
	q := back.Query()
	if in.State != "" {
		q.Set("state", in.State)
	}
	q.Set("iss", a.opt.Origin)
	if !in.Allow {
		q.Set("error", "access_denied")
		back.RawQuery = q.Encode()
		httpx.JSON(w, 200, map[string]string{"redirect": back.String()})
		return
	}
	if in.ChallengeType != "S256" || len(in.Challenge) < 43 || len(in.Challenge) > 128 {
		reply(w, fault{400, "this AI tool must use PKCE with S256"})
		return
	}
	scopes := []string{scopeRead}
	for _, s := range []string{scopeChange, scopeDelete} {
		if slices.Contains(in.Scopes, s) {
			scopes = append(scopes, s)
		}
	}
	u, err := a.currentUser(r)
	if err != nil {
		reply(w, err)
		return
	}
	code := rand.Text()
	if err := a.store.PutOAuthCode(r.Context(), hashToken(code), kv.OAuthCode{
		ClientID: in.ClientID, UserID: u.ID, Epoch: u.SessionEpoch, Scopes: scopes,
		RedirectURI: in.RedirectURI, Challenge: in.Challenge,
	}); err != nil {
		reply(w, err)
		return
	}
	q.Set("code", code)
	back.RawQuery = q.Encode()
	httpx.JSON(w, 200, map[string]string{"redirect": back.String()})
}

func (a *API) token(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := r.ParseForm(); err != nil {
		writeOAuthError(w, oauthError{400, "invalid_request", "send a form-encoded body"})
		return
	}
	var (
		grant kv.OAuthGrant
		rev   uint64
		err   error
	)
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		grant, err = a.grantFromCode(r)
	case "refresh_token":
		grant, rev, err = a.grantFromRefresh(r)
	default:
		err = oauthError{400, "unsupported_grant_type", "use authorization_code or refresh_token"}
	}
	if err != nil {
		writeOAuthError(w, err)
		return
	}
	now := time.Now().UTC()
	access, refresh := newToken("wra", grant.ID), newToken("wrr", grant.ID)
	grant.AccessHash, grant.AccessExpires = hashToken(access), now.Add(accessLifetime)
	grant.RefreshHash, grant.RefreshExpires = hashToken(refresh), now.Add(refreshLifetime)
	grant.LastUsed = now
	if err := a.store.PutOAuthGrant(r.Context(), grant, rev); err != nil {
		if errors.Is(err, kv.ErrBusy) {
			err = oauthError{400, "invalid_grant", "this refresh token was already used"}
		}
		writeOAuthError(w, err)
		return
	}
	httpx.JSON(w, 200, map[string]any{
		"access_token": access, "token_type": "Bearer", "expires_in": int(accessLifetime.Seconds()),
		"refresh_token": refresh, "scope": strings.Join(grant.Scopes, " "),
	})
}

var errBadGrant = oauthError{400, "invalid_grant", "the code or token is wrong, expired, or already used"}

func (a *API) grantFromCode(r *http.Request) (kv.OAuthGrant, error) {
	f := r.PostForm
	code, err := a.store.TakeOAuthCode(r.Context(), hashToken(f.Get("code")))
	if errors.Is(err, kv.ErrNotFound) {
		return kv.OAuthGrant{}, errBadGrant
	}
	if err != nil {
		return kv.OAuthGrant{}, err
	}
	sum := sha256.Sum256([]byte(f.Get("code_verifier")))
	if code.ClientID != f.Get("client_id") || code.RedirectURI != f.Get("redirect_uri") ||
		!sameHash(base64.RawURLEncoding.EncodeToString(sum[:]), code.Challenge) {
		return kv.OAuthGrant{}, errBadGrant
	}
	if _, err := a.grantUser(r, code.UserID, code.Epoch); err != nil {
		return kv.OAuthGrant{}, err
	}
	c, err := a.store.OAuthClient(r.Context(), code.ClientID)
	if err != nil {
		return kv.OAuthGrant{}, errBadGrant
	}
	return kv.OAuthGrant{ID: rand.Text(), ClientID: c.ID, ClientName: c.Name, UserID: code.UserID,
		Epoch: code.Epoch, Scopes: code.Scopes, CreatedAt: time.Now().UTC()}, nil
}

func (a *API) grantFromRefresh(r *http.Request) (kv.OAuthGrant, uint64, error) {
	token := r.PostForm.Get("refresh_token")
	id, ok := tokenGrant(token, "wrr")
	if !ok {
		return kv.OAuthGrant{}, 0, errBadGrant
	}
	g, rev, err := a.store.OAuthGrant(r.Context(), id)
	if errors.Is(err, kv.ErrNotFound) {
		return g, 0, errBadGrant
	}
	if err != nil {
		return g, 0, err
	}
	if !sameHash(hashToken(token), g.RefreshHash) || time.Now().After(g.RefreshExpires) ||
		(r.PostForm.Get("client_id") != "" && r.PostForm.Get("client_id") != g.ClientID) {
		return g, 0, errBadGrant
	}
	if _, err := a.grantUser(r, g.UserID, g.Epoch); err != nil {
		return g, 0, err
	}
	return g, rev, nil
}

// grantUser returns the member behind a grant. A removed user, or one who
// signed out everywhere since approving, ends every grant they made.
func (a *API) grantUser(r *http.Request, id string, epoch uint32) (member, error) {
	users, err := a.cachedUsers(r.Context())
	if err != nil {
		return member{}, err
	}
	u, ok := findUser(users, id)
	if !ok || u.SessionEpoch != epoch {
		return member{}, errBadGrant
	}
	m := toMember(u)
	if m.Access, err = a.access(u); err != nil {
		return member{}, errBadGrant
	}
	return m, nil
}

// bearer checks an access token and returns its user and granted scopes.
func (a *API) bearer(r *http.Request) (member, kv.OAuthGrant, error) {
	header := r.Header.Get("Authorization")
	token, ok := strings.CutPrefix(header, "Bearer ")
	id, valid := tokenGrant(strings.TrimSpace(token), "wra")
	if !ok || !valid {
		return member{}, kv.OAuthGrant{}, errUnauthorized
	}
	g, rev, err := a.store.OAuthGrant(r.Context(), id)
	if errors.Is(err, kv.ErrNotFound) {
		return member{}, g, errUnauthorized
	}
	if err != nil {
		return member{}, g, err
	}
	now := time.Now()
	if !sameHash(hashToken(strings.TrimSpace(token)), g.AccessHash) || now.After(g.AccessExpires) {
		return member{}, g, errUnauthorized
	}
	m, err := a.grantUser(r, g.UserID, g.Epoch)
	if err != nil {
		return member{}, g, errUnauthorized
	}
	if now.Sub(g.LastUsed) > time.Minute {
		g.LastUsed = now.UTC()
		_ = a.store.PutOAuthGrant(r.Context(), g, rev) // best effort; a lost race keeps the older time
	}
	return m, g, nil
}

type connection struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Scopes    []string  `json:"scopes"`
	CreatedAt time.Time `json:"created_at"`
	LastUsed  time.Time `json:"last_used"`
}

func (a *API) listConnections(w http.ResponseWriter, r *http.Request) {
	grants, err := a.store.OAuthGrants(r.Context(), actor(r.Context()).ID)
	if err != nil {
		reply(w, err)
		return
	}
	out := make([]connection, 0, len(grants))
	for _, g := range grants {
		out = append(out, connection{g.ID, g.ClientName, g.Scopes, g.CreatedAt, g.LastUsed})
	}
	slices.SortFunc(out, func(a, b connection) int { return b.LastUsed.Compare(a.LastUsed) })
	httpx.JSON(w, 200, out)
}

func (a *API) deleteConnection(w http.ResponseWriter, r *http.Request) {
	g, _, err := a.store.OAuthGrant(r.Context(), r.PathValue("id"))
	if err == nil && g.UserID != actor(r.Context()).ID {
		err = kv.ErrNotFound
	}
	if err == nil {
		err = a.store.DeleteOAuthGrant(r.Context(), g.ID)
	}
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}

// machineRoutes are called by AI tools, not the dashboard: they carry no
// cookie and no Origin header, so they skip the same-origin check. They allow
// any origin because they use bearer tokens, never cookies.
func (a *API) machineRoutes() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/oauth-protected-resource", a.protectedResourceMetadata)
	mux.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", a.protectedResourceMetadata)
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", a.authorizationServerMetadata)
	mux.HandleFunc("POST /oauth/register", a.registerClient)
	mux.HandleFunc("POST /oauth/token", a.token)
	mux.Handle("/mcp", a.mcpHandler())
	mux.HandleFunc("/", notFound)
	return mux
}

func isMachinePath(path string) bool {
	return path == "/mcp" || strings.HasPrefix(path, "/oauth/") || strings.HasPrefix(path, "/.well-known/")
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID")
		h.Set("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id")
		if r.Method == http.MethodOptions {
			w.WriteHeader(204)
			return
		}
		next.ServeHTTP(w, r)
	})
}
