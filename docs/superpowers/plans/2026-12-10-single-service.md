# Single WebRerun Service Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** WebRerun runs as `webrerun` + `clickhouse` + `nats`. The Go binary owns sign-in (email + password, passkeys; users in ClickHouse) and serves the dashboard, which is rebuilt with Vite + React + react-router and embedded with `go:embed`. Kratos, Postgres and the Next.js server are deleted.

**Architecture:** A new `internal/auth` package holds password hashing, the signed session cookie, the sign-in slow-down and the origin check. `internal/ch/users.go` stores users and passkeys in two `ReplacingMergeTree` tables. `internal/api` swaps the `*Kratos` field for a `Users` interface (ClickHouse in production, an in-memory fake in tests) and adds `/auth/*` routes. `web/ui.go` embeds `web/dist` (the Vite build) and serves it with an SPA fallback. `cmd/webrerun` serves ingest + `/api` + `/auth` + UI on `:8080`; `:8081` keeps only `/healthz` and `/internal/live/`. The UI keeps its components and styles; only routing and data loading change.

**Tech Stack:** Go 1.27, `golang.org/x/crypto/bcrypt`, `github.com/go-webauthn/webauthn`, ClickHouse over the existing HTTP client, React 19, Vite, `@vitejs/plugin-react`, `@tailwindcss/vite`, `react-router`, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-single-service-design.md`

## Global Constraints

- Stack is exactly `webrerun`, `clickhouse`, `nats`. No new service, sidecar or database. User data lives in ClickHouse, never in NATS KV.
- Keep the `member` JSON shape everywhere the API returns a user: `{"id","traits":{"email"},"role","project_ids"}`. UI types depend on it.
- Error mapping stays in `api.reply`. `errSecondFactor` and the `aal2_required` code are deleted.
- Password rules: email trimmed, lower-cased, must round-trip `mail.ParseAddress`, ≤254 bytes. Password 8 to 72 bytes (bcrypt limit); longer is rejected with "password must be 8 to 72 bytes".
- Session cookie `wr_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `WR_UI_ORIGIN` is https, 30 days.
- Mutating requests (`POST`, `PUT`, `DELETE`) on `/api/*` and `/auth/*` need `Origin` equal to `WR_UI_ORIGIN`, else 403 "cross-origin request rejected".
- UI rules: no native `<select>` or other native controls; Save/primary buttons on the right; calm, professional look; reuse existing components in `ui/components/ui/*`.
- Commit with explicit paths (`git add <paths>`), never `git add -A` / `git commit -a`. Do not push. Do not tag.
- Do not change `web/recorder/*` or the ingest wire format.
- Do not touch other worktrees or the main checkout at `/home/shahriyar/dev/apps/webrerun`.

## Review Focus

1. A forged, expired or old-epoch `wr_session` cookie must give 401 on every `/api/*` route, including after a user is removed.
2. `/setup` must refuse once any user exists, even when two setup requests race.
3. The last owner cannot be demoted, removed, or locked out by the reset-password command's absence.
4. An SPA deep link (`/sessions/abc/def?t=5`) must load `index.html`, while unknown `/api/*` paths return JSON 404, not HTML.
5. Passkey sign-in must reject a challenge cookie from another ceremony or older than 5 minutes.

---

## API contract (shared by the Go and UI tasks)

All JSON. Errors are `{"error": "..."}` with the status below.

| Method, path | Body | Success | Errors |
|---|---|---|---|
| `GET /auth/setup` | – | 200 `{"needed":bool}` | |
| `POST /auth/setup` | `{"email","password"}` | 201 member, sets cookie | 400 validation, 409 "setup is already complete" |
| `POST /auth/login` | `{"email","password"}` | 200 member, sets cookie | 401 "wrong email or password", 429 "too many attempts, try again later" |
| `POST /auth/logout` | – | 204, clears cookie | |
| `POST /auth/logout-everywhere` | – | 204, clears cookie, raises epoch | 401 |
| `POST /auth/passkey/login/begin` | – | 200 WebAuthn request options JSON (`{"publicKey":{...}}`), sets `wr_webauthn` | |
| `POST /auth/passkey/login/finish` | the credential's `toJSON()` | 200 member, sets cookie | 401 "passkey not accepted" |
| `POST /auth/passkey/register/begin` | – | 200 creation options JSON, sets `wr_webauthn` | 401 |
| `POST /auth/passkey/register/finish?name=<1-64 chars>` | credential `toJSON()` | 201 `{"id","name","created_at"}` | 400 "passkey not accepted" |
| `GET /api/me` | – | 200 member | 401 |
| `PUT /api/me/password` | `{"current","password"}` | 204, sets a fresh cookie (epoch raised) | 400, 401 "current password is wrong" |
| `GET /api/me/passkeys` | – | 200 `[{"id","name","created_at"}]` | |
| `DELETE /api/me/passkeys/{id}` | – | 204 | 404 |
| `GET /api/meta` | – | 200 `{"ingest_url","ui_origin","trust_proxy"}` | |
| `PUT /api/admins/{id}/password` | `{"password"}` | 204 (owner only; raises target epoch) | 404 |
| Existing `/api/*` routes | unchanged | | |

`created_at` is RFC 3339. Passkey `id` is the base64url credential id.

---

### Task 1: ClickHouse user and passkey store

**Files:**
- Create: `internal/ch/users.go`, `internal/ch/users_test.go`
- Modify: `internal/ch/schema.go` (call the new migration from `Migrate`)

**Interfaces:**
- Produces:
```go
package ch

type User struct {
    ID           string    `json:"id"`
    Email        string    `json:"email"`
    PasswordHash string    `json:"password_hash"`
    Role         string    `json:"role"`
    ProjectIDs   []string  `json:"project_ids"`
    SessionEpoch uint32    `json:"session_epoch"`
    Deleted      bool      `json:"deleted"`
    CreatedAt    time.Time `json:"created_at"`
    UpdatedAt    time.Time `json:"updated_at"`
}
type Passkey struct {
    UserID       string    `json:"user_id"`
    CredentialID string    `json:"credential_id"`
    Credential   string    `json:"credential"` // go-webauthn Credential JSON
    Name         string    `json:"name"`
    Deleted      bool      `json:"deleted"`
    CreatedAt    time.Time `json:"created_at"`
    UpdatedAt    time.Time `json:"updated_at"`
}
func (c *Client) Users(ctx context.Context) ([]User, error)              // FINAL, not deleted, ordered by created_at
func (c *Client) PutUser(ctx context.Context, u User) error               // sets UpdatedAt = max(now, previous+1ms) is the caller's job; this just inserts
func (c *Client) Passkeys(ctx context.Context, userID string) ([]Passkey, error)   // userID "" = all users
func (c *Client) PutPasskey(ctx context.Context, p Passkey) error
```
- Tables exactly as in the spec (`users`, `passkeys`), no TTL, no partition. Booleans stored as `UInt8`; `DateTime64(3)`.
- Use `Exec` with `INSERT ... FORMAT JSONEachRow` or extend the `Insert` allow-list; JSON-encode `deleted` as 0/1.

- [ ] Step 1: Write `users_test.go` (skips without `WR_TEST_CLICKHOUSE`, like `ch_test.go`): migrate, put two users, update one (newer `UpdatedAt`), delete one, assert `Users` returns the latest non-deleted rows; same for passkeys filtered by user.
- [ ] Step 2: Run `WR_TEST_CLICKHOUSE=<url> go test ./internal/ch -run Users` → FAIL (undefined).
- [ ] Step 3: Implement tables + methods.
- [ ] Step 4: Run again → PASS. Run `go test ./internal/ch` → PASS.
- [ ] Step 5: Commit `Store users and passkeys in ClickHouse`.

A disposable ClickHouse for tests: `docker run -d --rm --name wr-test-ch -p 18123:8123 -e CLICKHOUSE_USER=test -e CLICKHOUSE_PASSWORD=test -e CLICKHOUSE_DB=test clickhouse/clickhouse-server:26.11.14.9` then `WR_TEST_CLICKHOUSE=http://test:test@127.0.0.1:18123/test`.

### Task 2: `internal/auth` core

**Files:**
- Create: `internal/auth/password.go`, `cookie.go`, `limit.go`, `origin.go` and `*_test.go` for each.

**Interfaces:**
- Produces:
```go
package auth

var ErrPassword = errors.New("password must be 8 to 72 bytes")
func NormalizeEmail(s string) (string, error)            // "enter a valid email address"
func HashPassword(p string) (string, error)              // bcrypt cost 12; ErrPassword on bad length
func CheckPassword(hash, p string) bool                  // constant-time via bcrypt; false on any error

type Session struct { UserID string; Epoch uint32; Expires time.Time }
type Signer struct{ key []byte }
func NewSigner(key []byte) *Signer
func (s *Signer) Encode(v Session) string                // base64url(json) + "." + base64url(HMAC-SHA256)
func (s *Signer) Decode(raw string, now time.Time) (Session, error) // ErrInvalid on bad sig/format/expiry
func (s *Signer) Seal(purpose string, data []byte, expires time.Time) string   // for wr_webauthn; purpose is mixed into the MAC
func (s *Signer) Open(purpose, raw string, now time.Time) ([]byte, error)

type Limiter struct{ ... }                                // 10 failures / 15 min per key; in memory; sweep old keys
func NewLimiter(max int, window time.Duration) *Limiter
func (l *Limiter) Blocked(key string, now time.Time) bool
func (l *Limiter) Fail(key string, now time.Time)
func (l *Limiter) Reset(key string)

func SameOrigin(r *http.Request, origin string) bool      // true for GET/HEAD/OPTIONS; else Origin header must equal origin
```
- Cookie helpers: `func SetSession(w, value string, expires time.Time, secure bool)`, `func ClearSession(w, secure bool)`, `const CookieName = "wr_session"`, `const ChallengeCookie = "wr_webauthn"`.

- [ ] Step 1: Tests: hash/check round trip, 7 and 73 byte passwords rejected, email normalization; cookie encode/decode, tampered payload, tampered MAC, expired, wrong purpose for Seal/Open; limiter blocks at 10, unblocks after window, Reset; SameOrigin for GET, matching POST, missing Origin, other Origin.
- [ ] Step 2: `go test ./internal/auth` → FAIL.
- [ ] Step 3: Implement. Use `crypto/hmac`, `hmac.Equal`.
- [ ] Step 4: `go test ./internal/auth` → PASS.
- [ ] Step 5: Commit `Add sign-in core: passwords, signed cookies, slow-down`.

### Task 3: API on built-in users (replace Kratos)

**Files:**
- Delete: `internal/api/kratos.go`
- Create: `internal/api/users.go` (the `Users` interface + `memUsers` fake in `users_fake_test.go`), `internal/api/auth_routes.go`, `internal/api/auth_routes_test.go`
- Modify: `internal/api/api.go`, `access.go`, `admin.go`, `notes.go`, `saved.go`, `overview.go` as needed, all existing `*_test.go` that used the fake Kratos server (`admin_test.go`, `access_test.go`, `data_test.go`, `features_test.go`, `issues_test.go`, `overview_test.go`), `internal/kv/members.go` (delete members record code if unused), `cmd/webrerun/main.go` (construct with ClickHouse users + signer), `internal/config/config.go` (drop Kratos fields)

**Interfaces:**
- Consumes: Task 1 `ch.User`, `ch.Passkey`, methods; Task 2 `auth.*`.
- Produces:
```go
package api
type Users interface {
    Users(ctx context.Context) ([]ch.User, error)
    PutUser(ctx context.Context, u ch.User) error
    Passkeys(ctx context.Context, userID string) ([]ch.Passkey, error)
    PutPasskey(ctx context.Context, p ch.Passkey) error
}
type Options struct {
    Origin string        // WR_UI_ORIGIN
    IngestURL string     // WR_PUBLIC_INGEST_URL
    TrustProxy bool
    Signer *auth.Signer
}
func New(store *kv.Store, users Users, retention retention, data *Data, opt Options) *API
func (a *API) Handler() http.Handler   // serves /api/* and /auth/*
```
- `member` keeps `Identity{ID, Traits{Email}}` + `kv.Access` so JSON is unchanged.
- Users are cached in memory for 5 seconds (one list per request burst); any write through the API clears the cache. Writes to users run under `store.WithLease(ctx, "admins", ...)` and re-read users inside the lease.
- `UpdatedAt` of a new row = `max(time.Now(), previous.UpdatedAt + 1ms)` so the latest row always wins.
- Auth middleware: read `wr_session`, `Signer.Decode`, find user (not deleted), compare epoch → else 401. Put `member` in context.
- Client IP for the limiter: `httpx.ClientIP(r, TrustProxy)`. Keys `ip:<ip>` and `email:<email>`. Check both before bcrypt; on failure `Fail` both; on success `Reset` the email key.
- Setup: allowed only when `Users` returns zero users (no `HasOnce` check). Runs under the "admins" lease.
- Owner rules: keep "the last owner cannot be demoted/removed". Removing a user sets `Deleted` on the user and all their passkeys.
- `PUT /api/admins/{id}/password` and `PUT /api/me/password` raise `SessionEpoch`; `/api/me/password` re-issues the caller's cookie.

- [ ] Step 1: Port the test helper: replace the fake Kratos `httptest.Server` with `memUsers` and a `testCookie(id)` helper that signs a cookie. Keep every existing test's assertions (role checks, last owner, project filtering, notes author email, saved-search owner).
- [ ] Step 2: Add `auth_routes_test.go`: setup once then 409; concurrent setup gives exactly one 201; login ok/wrong password/429 after 10 failures; logout clears cookie; logout-everywhere invalidates the old cookie; forged/expired cookie → 401; removed user's cookie → 401; password change invalidates other cookies and the response cookie works; owner resets another user's password; cross-origin POST → 403; `/api/meta` shape; `/api/nope` → 404 JSON.
- [ ] Step 3: `go test ./internal/api` → FAIL.
- [ ] Step 4: Implement; delete `kratos.go`, Kratos config and `ErrSecondFactor` paths.
- [ ] Step 5: `go test ./...` → PASS. `go vet ./...` clean.
- [ ] Step 6: Commit `Replace Kratos with built-in sign-in`.

### Task 4: Passkeys

**Files:**
- Create: `internal/api/passkeys.go`, `internal/api/passkeys_test.go`
- Modify: `go.mod`, `go.sum` (`github.com/go-webauthn/webauthn`), `internal/api/api.go` routes

**Interfaces:**
- Consumes: Task 3 `Users`, `Options`, middleware; Task 2 `Signer.Seal/Open`.
- `webauthn.Config{RPID: host(Origin), RPDisplayName: "WebRerun", RPOrigins: []string{Origin}}`.
- A `webauthnUser` adapter: `WebAuthnID` = `[]byte(user.ID)`, name/display name = email, credentials from `Passkeys(ctx, id)`.
- Login uses discoverable credentials: `BeginDiscoverableLogin` / `FinishPasskeyLogin` with a handler that maps `userHandle` → user. Registration uses `BeginRegistration` with `ResidentKeyRequirementRequired` and excludes existing credentials.
- Session data (`webauthn.SessionData`) is JSON, sealed with purpose `"passkey-login"` or `"passkey-register:<userID>"`, 5 minute expiry, in the `wr_webauthn` cookie (`Path=/auth/passkey`). Finish always clears it.
- After login finish: update the stored credential (sign count, flags) with a new row.

- [ ] Step 1: Tests: begin endpoints return options with the right `rpId` and set the challenge cookie; finish without/with an expired/with a wrong-purpose challenge cookie → 401/400; register begin needs a session; list and delete passkeys only for the caller; delete of another user's passkey → 404. (Full cryptographic ceremony is covered by the browser test in Task 9.)
- [ ] Step 2: FAIL → implement → `go test ./internal/api` PASS.
- [ ] Step 3: Commit `Add passkey sign-in`.

### Task 5: Serve the UI from Go, one public port, reset command

**Files:**
- Create: `web/ui.go`, `web/ui_test.go`, `web/dist/.gitkeep`
- Modify: `.gitignore` (`web/dist/*` except `.gitkeep`), `cmd/webrerun/main.go`, `internal/config/config.go`, `internal/config/config_test.go`
- Create: `cmd/webrerun/reset.go` (+ test if practical)

**Interfaces:**
- `//go:embed all:dist` → `func UI() http.Handler`:
  - Serves files from `dist` with long cache for `/assets/*` (`immutable`), `no-cache` for `index.html`.
  - Any other GET path that is not a file → `index.html` (SPA fallback). Never for `/api/`, `/auth/`, `/v1/`, `/r.js`.
  - If `dist` has no `index.html`, respond 503 "dashboard not built".
  - Security headers on HTML: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. (Check the replay player: rrweb-player builds an iframe; adjust `frame-src` / `style-src` only as far as the replay needs, and say so in a comment.)
- `main.go`: public mux on `cfg.Addr` = ingest routes (roles all/ingest) + `api.Handler()` for `/api/` and `/auth/` + `web.UI()` for `/` (roles all/api). Private mux keeps `/healthz` and `/internal/live/` only.
- Config: remove `WR_KRATOS_*`; `WR_UI_ORIGIN` default `http://localhost:8080`, must be an http(s) origin with no path; `WR_PUBLIC_INGEST_URL` default = UI origin.
- `webrerun reset-password <email>`: loads config, opens ClickHouse, finds the user, sets a random 20-byte hex password, raises epoch, prints the password. Exit 1 with a clear message if the user is missing.

- [ ] Step 1: Tests in `web/ui_test.go` with a test `fs.FS`: asset, deep link fallback, `/api/x` not handled (404 from UI handler is fine — main mux routes /api elsewhere), missing build → 503, CSP header present. Config tests for the new defaults and a bad origin.
- [ ] Step 2: FAIL → implement → `go test ./...` PASS.
- [ ] Step 3: Commit `Serve the dashboard and API from one port`.

### Task 6: Mockup for sign-in and passkeys

**Files:** Create `docs/mockups/18-sign-in-and-passkeys.html`

- Static HTML in the style of the existing mockups (`docs/mockups/5-login.html`, `6-login-options.html`), light and dark.
- Three frames: Login (email, password, "Sign in" on the right, a divider, "Sign in with passkey"); Setup (unchanged look); Account page (Password card with current/new password and Save on the right; Passkeys card with a list of name + added date + Remove, and "Add passkey" with a name field; "Sign out everywhere" card).
- No native controls. Calm, professional.
- [ ] Commit `Add sign-in and passkeys mockup`.

(The user is away and asked for the work to be finished; this mockup is the reference for Task 8 and is reported for review afterwards.)

### Task 7: Vite app shell

**Files:**
- Create: `ui/index.html`, `ui/vite.config.ts`, `ui/src/main.tsx`, `ui/src/router.tsx`, `ui/lib/http.ts` (browser fetch client), `ui/lib/use-api.ts`, `ui/public/theme.js`, `ui/public/fonts/*` (self-hosted Google Sans Flex + Geist Mono woff2 — copy from the installed `next/font` cache or `@fontsource` packages; if a font cannot be vendored, fall back to the system stack already in `globals.css` and note it)
- Modify: `ui/package.json` (scripts `dev: vite`, `build: tsc --noEmit && vite build` with `outDir: ../web/dist`, `emptyOutDir: true`; deps), `ui/tsconfig.json`, `ui/vitest.config.mts`, `ui/eslint.config.mjs`
- Delete: `ui/next.config.ts`, `ui/next-env.d.ts`, `ui/proxy.ts`, `ui/proxy.test.ts`, `ui/postcss.config.mjs`, `ui/Dockerfile`, `ui/lib/auth.ts`, `ui/lib/api.ts` (+ test), `ui/lib/theme-action.ts`, `ui/components/auth/flow-form.tsx`, `trigger.tsx`, `kratos-types.ts` (+ tests), `ui/app/(auth)/recovery`, `verification`, `error`, `ui/app/service-unavailable`, `ui/app/replay`, `ui/app/(workspace)/logout`, `ui/app/page.tsx`

**Interfaces:**
- `ui/lib/http.ts`:
```ts
export class ApiError extends Error { constructor(readonly status: number, message: string) }
export async function api<T>(path: string, init?: RequestInit): Promise<T>
// same-origin fetch, credentials "same-origin", JSON in/out, 204 → undefined.
// 401 → window.location.assign("/login") unless already on /login or /setup, then throws ApiError.
```
- `ui/lib/use-api.ts`: `useApi<T>(path: string | null)` → `{ data, error, loading, reload }`; refetches when `path` changes.
- Route tree in `ui/src/router.tsx` (react-router `createBrowserRouter`): `/login`, `/setup`, and a workspace layout route with `/overview`, `/sessions`, `/sessions/:project/:sid`, `/issues`, `/analytics`, `/admin`, `/projects`, `/settings`; `/` → `/sessions`; `*` → a calm "Page not found" card.
- The workspace layout loads `/api/me` and `/api/projects` (and `/api/settings` for owners) and renders `WorkspaceNav`. A 401 sends the user to `/login`.
- Theme: `public/theme.js` (loaded in `<head>` without `async`) reads `localStorage["wr-theme"]` (fallback `prefers-color-scheme`) and sets `class="dark"` before paint. `ThemeToggle` writes `localStorage` instead of calling the server action.
- Vite dev server proxies `/api`, `/auth`, `/v1`, `/r.js` to `http://localhost:8080`. Run Go with `WR_UI_ORIGIN=http://localhost:5173` in dev.
- `vitest.config.mts` keeps the `@` alias; `tsconfig.json` drops the next plugin, `.next` includes and `next-env.d.ts`.

- [ ] Step 1: Scaffold; move `app/globals.css` import into `src/main.tsx`; make `pnpm build` produce `../web/dist/index.html`.
- [ ] Step 2: `pnpm typecheck` may fail until Task 8 ports pages — exclude not-yet-ported `app/**` from tsconfig only while working, never in the final commit.
- [ ] Step 3: Commit `Start the Vite dashboard shell` once `pnpm build` and the shell routes render.

### Task 8: Port pages and auth screens

**Files:** everything under `ui/app/**` and `ui/components/**` that imports `next/*`, plus the new auth screens.

Rules for every page:
- Async server page → client page component. Read params with `useParams`, query with `useSearchParams`. Load data with `useApi` (parallel requests stay parallel). Show the existing skeleton/empty components while loading; reuse the page's current markup for the loaded state.
- `next/link` → `react-router` `Link`. `useRouter().push` → `useNavigate()`. `usePathname` → `useLocation().pathname`. `redirect()` → `<Navigate>` or `navigate()`. `notFound()` → render the "Page not found" card.
- `"use server"` actions → plain async functions in the same files (drop `"use server"`), calling `api()` from `lib/http.ts`. Keep the `useActionState` call sites and the `FormState` return shape. `revalidatePath` → call the page's `reload()` passed down, or `navigate(0)` only where a full reload is already the behavior.
- `loadMore` and `deleteSession` → direct `api` calls.
- Replay: fetch events from `/api/sessions/{p}/{sid}/events` (was the `/replay/...` route).
- Projects/admin pages read the ingest URL and trust-proxy flag from `GET /api/meta` instead of `process.env`.
- Sign-out in `WorkspaceNav`: a button that `POST /auth/logout` then goes to `/login`.
- Login (`/login`): email + password form → `POST /auth/login`; "Sign in with passkey" → `POST /auth/passkey/login/begin`, `navigator.credentials.get({publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o.publicKey)})`, `POST .../finish` with `cred.toJSON()`. If `GET /auth/setup` says `needed`, go to `/setup`. Hide the passkey button when `window.PublicKeyCredential?.parseRequestOptionsFromJSON` is missing. Field names `email`, `password`; button text "Sign in".
- Setup (`/setup`): same form as now → `POST /auth/setup` → `/sessions`.
- Account (`/settings`): rebuilt from mockup 18 — change password, passkeys list/add/remove, sign out everywhere. Delete `account-parts.tsx` pieces that only rendered Kratos nodes.
- Admin team list: add "Reset password" for each non-self member (dialog with new password, Save on the right) → `PUT /api/admins/{id}/password`.
- Tests: port existing tests (replace `next/navigation` mocks with a `MemoryRouter` wrapper; server-page tests render the client page with a mocked `lib/http`). Delete tests of deleted code. Add tests for login (password success → navigate, error shown, passkey button hidden without support) and account (password change posts, passkey remove).

- [ ] Step 1: Port shared pieces (`WorkspaceNav`, `brand`, `auth-card`, theme toggle) and the auth screens; tests.
- [ ] Step 2: Port sessions + replay; tests.
- [ ] Step 3: Port overview, issues, analytics; tests.
- [ ] Step 4: Port admin + projects + account; tests.
- [ ] Step 5: Remove `next`, `@ory/nextjs`, `server-only`, `rate-limiter-flexible`, `eslint-config-next` and the unused `@fontsource/ibm-plex-*`. `grep -rn "next/\|@ory\|server-only" ui --include=*.ts --include=*.tsx` → nothing outside node_modules.
- [ ] Step 6: `pnpm lint && pnpm typecheck && pnpm test && pnpm build` → all pass.
- [ ] Step 7: Commit per step: `Port <area> to Vite`.

### Task 9: Docker, compose, env, docs, browser test

**Files:**
- Modify: `Dockerfile` (stage 1 `node:24.23.0-alpine` builds `ui` into `/src/web/dist` with pnpm; stage 2 Go build copies it), `docker-compose.yml` (3 services; volumes `nats`, `clickhouse`, `spool`, `recordings`; `webrerun` port `${WR_BIND_ADDRESS:-127.0.0.1}:${WR_PORT:-8080}:8080`; env `WR_UI_ORIGIN` default `http://localhost:8080`, `WR_PUBLIC_INGEST_URL` default = `${WR_UI_ORIGIN}`; image tag default `v0.3.0`), `docker-compose.build.yml` (only `webrerun`), `deploy/generate-test-env.sh` (drop Postgres/Kratos secrets), `deploy/docker-compose.dev.yml`, `deploy/compose.integration.yml` if they reference Kratos/UI, `README.md` quick start (only `WR_CH_PASSWORD`; open `http://localhost:8080`), `deploy/README.md` (one hostname → 8080; settings table without Kratos/SMTP-for-login; upgrade from v0.2.0 section), `DESIGN.md` (auth and topology sections), `.github/workflows/ci.yml` (drop Next steps, add `pnpm build` before `go test` if the embed needs it; Go tests must pass with only `web/dist/.gitkeep`)
- Delete: `deploy/kratos/`
- Modify: `ui/e2e/webrerun.spec.ts`, `ui/playwright.config.ts`

Browser test changes:
- `signIn()`: fill `input[name="email"]`, `input[name="password"]`, click "Sign in", wait for `/sessions`.
- Replace the `ory_kratos_session` assertion with `wr_session`.
- `/replay/...` checks → `/api/sessions/.../events` (200 then 404).
- New step: Account page — change password, sign out, sign in with the new password, then change it back.
- New step: passkeys — create a CDP session, `WebAuthn.enable`, `WebAuthn.addVirtualAuthenticator` (`ctap2`, `internal`, `hasResidentKey: true`, `hasUserVerification: true`, `isUserVerified: true`), add a passkey on Account, sign out, "Sign in with passkey", land on `/sessions`, remove the passkey.
- New step: owner resets the second user's password; the second user signs in with it.
- Default `WR_TEST_UI_URL` → `http://localhost:8080`.

- [ ] Step 1: Make the edits.
- [ ] Step 2: `docker compose -f docker-compose.yml -f docker-compose.build.yml build` → OK.
- [ ] Step 3: Commit `Ship WebRerun as one service`.

### Task 10: Full verification

- [ ] `go vet ./... && go test ./...` (with `WR_TEST_CLICKHOUSE` set for the ch/api ClickHouse tests) → PASS.
- [ ] `cd ui && pnpm lint && pnpm typecheck && pnpm test && pnpm build` → PASS.
- [ ] Fresh test stack: `deploy/generate-test-env.sh` (move any old `deploy/.env.test` aside first), then `WR_PORT=3100 WR_UI_ORIGIN=http://localhost:3100 docker compose --env-file deploy/.env.test -p webrerun-ss -f docker-compose.yml -f docker-compose.build.yml up -d --build --wait`; `docker compose ... ps` shows exactly 3 services.
- [ ] `cd ui && WR_TEST_UI_URL=http://localhost:3100 WR_TEST_INGEST_URL=http://localhost:3100 WR_TEST_COMPOSE_PROJECT=webrerun-ss WR_BROWSER_PATH=/usr/bin/chromium pnpm exec playwright test --reporter=line` → 1 passed.
- [ ] Measure RAM: `docker stats --no-stream` for the 3 containers; record it in the final report.
- [ ] Tear the test stack down with `down -v`.
