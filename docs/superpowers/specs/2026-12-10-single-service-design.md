# One WebRerun service: built-in sign-in and a UI served by Go

Status: draft for review
Date: 2026-12-10
Release: v0.3.0 (breaking)

## Goal

WebRerun runs as three services: `webrerun`, `clickhouse` and `nats`. The Go
binary owns sign-in and serves the dashboard. Kratos, Postgres and the Next.js
server are removed.

## What the user asked for

- One backend and one frontend. No auth service. No database other than
  ClickHouse. NATS stays as the recording queue.
- The Go backend owns sign-in and stores user data in ClickHouse.
- Sign-in methods: email and password, and passkeys. Nothing else.
- Less RAM: no Node.js server in production.

## Non-goals

- No 2-step codes (TOTP).
- No password reset or address verification by email. No SMTP for sign-in.
  (SMTP for error alerts stays as it is.)
- No SSO or team login features.
- No data migration of v0.2.0 users. Projects, settings, issues, saved searches
  and recordings stay. Users are created again.
- No visual redesign. Pages keep the current look.

## Services and ports

| Service      | Image                                     | Public port |
|--------------|-------------------------------------------|-------------|
| `webrerun`   | `ghcr.io/shahriyardx/webrerun:v0.3.0`     | 8080        |
| `clickhouse` | `clickhouse/clickhouse-server:26.11.14.9` | none        |
| `nats`       | `nats:2.12.15-alpine`                     | none        |

The `webrerun-ui` image is discontinued after v0.2.0.

Port 8080 serves everything public on one hostname:

- `/r.js`, `/v1/ingest`, `/v1/config`: recording intake, unchanged.
- `/api/*`: the dashboard API, now behind the session cookie.
- `/auth/*`: sign-in, sign-out, first-run setup and passkey ceremonies.
- Every other `GET`: the dashboard files. Unknown paths return `index.html`
  so client-side routes load.

Port 8081 stays private: `/healthz` and `/internal/live/` for writer failover.
It is no longer used by a UI server.

With `WR_ROLE` split, an `ingest` node serves only the intake routes on 8080,
and an `api` node serves `/api/*`, `/auth/*` and the dashboard on 8080.

`WR_PUBLIC_INGEST_URL` defaults to `WR_UI_ORIGIN`. A second hostname for intake
stays possible but is not needed.

## Sign-in

### Data in ClickHouse

Two small tables, created by the existing migration step:

```sql
CREATE TABLE IF NOT EXISTS users (
  id String,
  email String,            -- stored lower-case
  password_hash String,    -- bcrypt
  role LowCardinality(String),   -- owner | admin | viewer
  project_ids Array(String),
  session_epoch UInt32,
  deleted UInt8,
  created_at DateTime64(3),
  updated_at DateTime64(3)
) ENGINE = ReplacingMergeTree(updated_at) ORDER BY id;

CREATE TABLE IF NOT EXISTS passkeys (
  user_id String,
  credential_id String,    -- base64url
  credential String,       -- go-webauthn Credential as JSON
  name String,
  deleted UInt8,
  created_at DateTime64(3),
  updated_at DateTime64(3)
) ENGINE = ReplacingMergeTree(updated_at) ORDER BY (user_id, credential_id);
```

Reads use `FINAL` and skip `deleted = 1`. Both tables stay small, so `FINAL`
costs nothing that matters. A change writes a new row with a newer
`updated_at`.

ClickHouse has no unique constraint. Go checks that an email is free before it
inserts a user, under a process-wide lock. Two API processes that add the same
email in the same moment could both succeed; this is an owner-only action, so
the risk is accepted and noted in the code.

The old `workspace.members` record in NATS KV is no longer read. Roles and
project access now live on the user row.

### Passwords

- bcrypt from `golang.org/x/crypto` (already a dependency), cost 12.
- Length 8 to 72 bytes (bcrypt's limit). Longer input is rejected, not cut.
- Emails are trimmed and lower-cased.

### Session cookie

- Name `wr_session`. `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when
  `WR_UI_ORIGIN` is `https`. Lifetime 30 days, fixed from sign-in.
- Value: user id, expiry and the user's `session_epoch`, signed with
  HMAC-SHA256.
- The signing key comes from the existing NATS KV secrets store
  (`state.Secret(ctx, "session")`), created on first start. No new setting.
- On each request Go checks the signature and expiry, loads the user and
  compares `session_epoch`. A mismatch means signed out.
- Changing a password, an owner reset, or "Sign out everywhere" raises
  `session_epoch`, so every old cookie stops working.
- Sign-out clears the cookie.

There is no sessions table.

### Request checks

- `POST`, `PUT` and `DELETE` on `/api/*` and `/auth/*` must carry an `Origin`
  header equal to `WR_UI_ORIGIN`. Other origins get 403. This, with
  `SameSite=Lax`, blocks cross-site request forgery.
- Wrong passwords are slowed down: after 10 failures in 15 minutes for one IP
  or one email, sign-in returns 429 until the window passes. Counts are kept in
  memory.

### Passkeys

- Library: `github.com/go-webauthn/webauthn` (new Go dependency).
- Relying party ID is the host of `WR_UI_ORIGIN`. The allowed origin is
  `WR_UI_ORIGIN`. No new setting.
- Add: a signed-in user clicks "Add passkey" on the Account page and names it.
- Sign in: "Sign in with passkey" on the login page uses discoverable
  credentials, so no email is typed.
- Remove: each passkey on the Account page has a remove button.
- The ceremony challenge between the begin and finish calls is kept in a
  short signed cookie (`wr_webauthn`, 5 minutes). No server state.
- A passkey sign-in sets the same `wr_session` cookie.

### Accounts

- First run: when no user exists, `/setup` creates the owner. After that,
  `/setup` returns 404.
- The owner adds users with an email and a first password, sets their role and
  projects, resets their password, and removes them. Removing a user also
  removes their passkeys.
- The last owner cannot be removed or demoted (existing rule, kept).
- Every user can change their own password and manage their own passkeys.
- An owner who loses access runs
  `docker compose exec webrerun webrerun reset-password <email>`. It prints a
  new random password and raises `session_epoch`.

### Endpoints

| Method and path                     | Who            |
|-------------------------------------|----------------|
| `GET /auth/setup`                   | anyone         |
| `POST /auth/setup`                  | anyone, once   |
| `POST /auth/login`                  | anyone         |
| `POST /auth/logout`                 | signed in      |
| `POST /auth/logout-everywhere`      | signed in      |
| `POST /auth/passkey/login/begin`    | anyone         |
| `POST /auth/passkey/login/finish`   | anyone         |
| `POST /auth/passkey/register/begin` | signed in      |
| `POST /auth/passkey/register/finish`| signed in      |
| `GET /api/me`                       | signed in      |
| `PUT /api/me/password`              | signed in      |
| `GET /api/me/passkeys`              | signed in      |
| `DELETE /api/me/passkeys/{id}`      | signed in      |
| `/api/admins*` (existing)           | owner          |
| `PUT /api/admins/{id}/password`     | owner          |

The existing `/api/setup` routes move to `/auth/setup`.

## Dashboard (UI)

- Built with Vite and React, with `react-router` for routes. The build output
  (`ui/dist`) is embedded in the Go binary with `go:embed`.
- Dependencies removed: `next`, `@ory/*`, `server-only`. Added: `vite`,
  `@vitejs/plugin-react`, `@tailwindcss/vite`, `react-router`.
- Components, styles, Tailwind and tests stay. Only data loading and routing
  change:
  - Server components that called the API become pages that `fetch('/api/…')`
    in the browser through one small helper. A 401 sends the user to `/login`.
  - The 8 server-action files become plain async functions that call the API.
    `revalidatePath` becomes a refetch. `redirect` becomes `navigate`.
  - `next/link`, `next/navigation` and `searchParams` become `react-router`
    equivalents.
  - `proxy.ts` sign-in redirects move to a route guard.
  - The `logout` and `replay` route handlers move to Go.
  - `next/font` becomes self-hosted font files with `@font-face`.
  - The theme cookie is read by a small inline script in `index.html` before
    first paint, so there is no theme flash.
- Pages removed: recovery, verification and the Ory error page.
- Pages changed: login (email, password, "Sign in with passkey"), setup, and
  Account (change password, passkeys, sign out everywhere). Administration gets
  a "Reset password" action.
- The new passkey and password parts follow a mockup first:
  `docs/mockups/18-sign-in-and-passkeys.html`, approved before they are built.
- Development: `pnpm dev` runs Vite with a proxy for `/api`, `/auth`, `/r.js`
  and `/v1` to the Go server on 8080.

## Deployment

- One Dockerfile: a Node stage builds `ui/dist`, then the Go stage embeds it.
- `docker-compose.yml` keeps three services. `deploy/kratos/` is deleted.
- `.env` needs only `WR_CH_PASSWORD`, plus `WR_UI_ORIGIN` and
  `WR_TRUST_PROXY=true` for a public install. `POSTGRES_PASSWORD`,
  `KRATOS_*`, `WR_KRATOS_RP_ID` and `WR_SMTP_*` are removed.
- The README quick start and the deployment guide are updated. The reverse
  proxy examples point one hostname at port 8080.
- Upgrade from v0.2.0: replace the compose file, delete the `kratos`,
  `postgres` and `webrerun-ui` services and the `postgres` volume, start, and
  create the owner again at `/setup`.

## Testing

- Go unit tests: password hash and length rules, cookie sign and verify,
  expiry, epoch revoke, origin check, sign-in slow-down, email uniqueness,
  setup only once, last-owner rule, `reset-password` command.
- Go tests for the two new tables run against ClickHouse like the existing
  `ch` tests.
- UI unit tests are kept and moved from Next mocks to `react-router`.
- The Playwright browser test is updated: setup, login, logout, password
  change, owner reset, and a passkey added and used with Chromium's virtual
  authenticator. It must pass in full.

## Risks

- Email uniqueness relies on an in-process lock (see above).
- Moving 15 pages from server loading to browser loading can change loading
  states. The browser test and a manual pass over every page cover this.
- Passkeys need HTTPS in production. `localhost` works for development.
