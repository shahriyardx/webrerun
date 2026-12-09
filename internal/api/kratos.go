package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const cookieName = "ory_kratos_session"

var (
	errUnauthorized    = errors.New("authentication required")
	errSecondFactor    = errors.New("additional authentication required")
	errAuthService     = errors.New("login service unavailable")
	errConflict        = errors.New("identity already exists")
	errInvalidIdentity = errors.New("Kratos rejected the email or password")
)

type Identity struct {
	ID     string `json:"id"`
	Traits struct {
		Email string `json:"email"`
	} `json:"traits"`
}

type cachedSession struct {
	Identity Identity
	Expires  time.Time
}

type Kratos struct {
	public, admin string
	client        *http.Client

	mu        sync.Mutex
	cache     map[[32]byte]cachedSession
	nextSweep time.Time
	epoch     uint64
}

func NewKratos(public, admin string) *Kratos {
	return &Kratos{public: strings.TrimRight(public, "/"), admin: strings.TrimRight(admin, "/"), cache: map[[32]byte]cachedSession{},
		client: &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}
}

func (k *Kratos) request(ctx context.Context, method, uri, cookie string, body, out any) (int, http.Header, error) {
	var source io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		source = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, uri, source)
	if err != nil {
		return 0, nil, errAuthService
	}
	req.Header.Set("Accept", "application/json")
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: cookieName, Value: cookie})
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := k.client.Do(req)
	if err != nil {
		return 0, nil, errAuthService
	}
	defer res.Body.Close()
	if res.StatusCode >= 200 && res.StatusCode < 300 && out != nil {
		if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(out); err != nil {
			return res.StatusCode, res.Header, errAuthService
		}
	} else if res.StatusCode == http.StatusForbidden && method == http.MethodGet && uri == k.public+"/sessions/whoami" {
		var body struct {
			Error struct {
				ID string `json:"id"`
			} `json:"error"`
		}
		if json.NewDecoder(io.LimitReader(res.Body, 16<<10)).Decode(&body) == nil && body.Error.ID == "session_aal2_required" {
			return res.StatusCode, res.Header, errSecondFactor
		}
	} else {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 16<<10))
	}
	return res.StatusCode, res.Header, nil
}

func (k *Kratos) Whoami(ctx context.Context, cookie string) (Identity, error) {
	if cookie == "" || len(cookie) > 8192 {
		return Identity{}, errUnauthorized
	}
	key := sha256.Sum256([]byte(cookie))
	now := time.Now()
	k.mu.Lock()
	entry, ok := k.cache[key]
	epoch := k.epoch
	k.mu.Unlock()
	if ok && now.Before(entry.Expires) {
		return entry.Identity, nil
	}
	var session struct {
		Active   bool      `json:"active"`
		Identity Identity  `json:"identity"`
		Expires  time.Time `json:"expires_at"`
	}
	status, _, err := k.request(ctx, "GET", k.public+"/sessions/whoami", cookie, nil, &session)
	switch {
	case err != nil:
		return Identity{}, err
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return Identity{}, errUnauthorized
	case status != http.StatusOK:
		return Identity{}, errAuthService
	case !session.Active || session.Identity.ID == "":
		return Identity{}, errUnauthorized
	}
	expires := now.Add(30 * time.Second)
	if !session.Expires.IsZero() && session.Expires.Before(expires) {
		expires = session.Expires
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if epoch != k.epoch {
		return Identity{}, errUnauthorized
	}
	if !now.Before(k.nextSweep) {
		for id, value := range k.cache {
			if !now.Before(value.Expires) {
				delete(k.cache, id)
			}
		}
		k.nextSweep = now.Add(30 * time.Second)
	}
	if len(k.cache) < 10000 {
		k.cache[key] = cachedSession{session.Identity, expires}
	}
	return session.Identity, nil
}

func (k *Kratos) identities(ctx context.Context) ([]Identity, error) {
	all := []Identity{}
	path := k.admin + "/admin/identities"
	q := url.Values{"page_size": {"100"}}
	for {
		var page []Identity
		code, headers, err := k.request(ctx, "GET", path+"?"+q.Encode(), "", nil, &page)
		if err != nil || code != 200 {
			return nil, errAuthService
		}
		all = append(all, page...)
		next := ""
		for _, link := range strings.Split(headers.Get("Link"), ",") {
			address, relation, ok := strings.Cut(strings.TrimSpace(link), ">")
			if !ok || (!strings.Contains(relation, `rel="next"`) && !strings.Contains(relation, "rel=next")) {
				continue
			}
			if u, err := url.Parse(strings.TrimPrefix(address, "<")); err == nil {
				next = u.Query().Get("page_token")
			}
		}
		if next == "" {
			return all, nil
		}
		if next == q.Get("page_token") {
			return nil, errAuthService
		}
		q.Set("page_token", next)
	}
}

func (k *Kratos) create(ctx context.Context, email, password string) (Identity, error) {
	payload := map[string]any{
		"schema_id": "admin", "traits": map[string]string{"email": email},
		"credentials": map[string]any{"password": map[string]any{"config": map[string]string{"password": password}}},
	}
	var identity Identity
	code, _, err := k.request(ctx, "POST", k.admin+"/admin/identities", "", payload, &identity)
	switch {
	case err != nil:
		return identity, err
	case code == 201:
		return identity, nil
	case code == 409:
		return identity, errConflict
	case code == 400 || code == 422:
		return identity, errInvalidIdentity
	default:
		return identity, errAuthService
	}
}

func (k *Kratos) remove(ctx context.Context, id string) error {
	path := k.admin + "/admin/identities/" + url.PathEscape(id)
	code, _, err := k.request(ctx, "DELETE", path+"/sessions", "", nil, nil)
	if err != nil || (code != 204 && code != 404) {
		return errAuthService
	}
	code, _, err = k.request(ctx, "DELETE", path, "", nil, nil)
	if err != nil || code != 204 {
		return fmt.Errorf("%w", errAuthService)
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	k.epoch++
	for token, cached := range k.cache {
		if cached.Identity.ID == id {
			delete(k.cache, token)
		}
	}
	return nil
}
