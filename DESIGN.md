# WebRerun — design

A small, self-hosted, open-source session recorder: screen replay, console logs,
network calls, and user identification. One setup for everyone, from 100 users on
one 2 GB server to millions of live sessions on many servers.

License: AGPL-3.0-only.

## 1. Goals

- Record what users see and do on a website, and replay it like a video.
- Capture console logs, errors, and network calls next to the replay.
- Identify sessions by user id, name, and email.
- Search and filter sessions quickly.
- Run on a small server with little RAM, and grow by adding copies, not by
  changing the design.
- Free to run: only open-source parts, any S3 storage or local disk.

Not in scope: heatmaps, funnels, alerts, mobile app recording.

## 2. Parts

| Part | Job | Idle RAM (measured or target) |
|---|---|---|
| `webrerun` (Go, one binary) | Ingest, writer, private JSON API | target ≤ 50 MB |
| `webrerun-ui` (Next.js server) | Viewer and admin panel; the only thing admins' browsers talk to | ~100–200 MB (estimate) |
| Ory Kratos (Go) | Login, sessions, 2FA, passkeys, password reset, admin accounts | ~30–60 MB (estimate) |
| PostgreSQL | Kratos's database (accounts and sessions only) | ~32 MB measured idle |
| NATS JetStream | Queue between ingest and writer; shared settings | ~15–30 MB |
| ClickHouse | Search index: sessions, logs, network, pages | ~170 MB measured idle |
| Local disk or S3 (R2, AWS S3, Backblaze, SeaweedFS, Garage) | Recordings | 0 on the server for cloud S3 |

Small setup: one server, `docker compose up`, six containers (webrerun, webrerun-ui,
kratos, postgres, nats, clickhouse). Minimum 2 GB RAM.

Big setup: the same parts with more copies. Several `webrerun` nodes (each can run
one role or all roles), several `webrerun-ui` and Kratos nodes behind a load
balancer, a NATS cluster (3 or 5 nodes), a ClickHouse cluster, Postgres with a
replica, and S3. More than one writer node requires S3, because every node must see
the same recordings.

Public surface: only two things face the internet.

- `webrerun` ingest: `POST /v1/ingest`, `GET /v1/config`, `GET /r.js` (called by the
  recorded websites).
- `webrerun-ui`: the viewer, the admin panel, and Kratos's public API proxied under
  `/.ory/` on the same domain (so the login cookie is first-party).

The Go API (`/api/*`, `/internal/*`), Kratos's admin API, Postgres, NATS, and
ClickHouse stay on the private network.

```
Browser (r.js)  ──every 10 s, gzip──▶  ingest  ──▶  NATS stream "REC"
                                                     │ one durable consumer per partition
                                                     ▼
                                                  writer ──▶ transactional spool (local disk)
                                                     │            │ idle 5 min / 30 min / 50 MB
                                                     │            ▼
                                                     │       blob store (disk or S3): one file per part
                                                     ▼
                                                  ClickHouse (sessions, logs, network, pageviews, signals)
                                                     ▲
  admin's browser ──▶ webrerun-ui (Next.js) ──▶ Go API ──▶ blob store + live parts from writers
                         │  /.ory/* proxy          │ "is this session valid?"
                         ▼                         ▼
                      Kratos public API ◀──── Kratos (whoami / admin API) ──▶ Postgres
```

## 3. Recording in the browser

The site adds one tag:

```html
<script src="https://REC_HOST/r.js" data-key="PROJECT_KEY" async></script>
```

`r.js` is rrweb's record bundle (vendored, version pinned) plus our recorder. It is
served by `webrerun`, never by a third-party CDN.

What it records:

- Screen: rrweb DOM snapshots and changes. Mouse moves sampled every 50 ms,
  scroll every 150 ms. A new full snapshot every 10 minutes, so any part can be
  replayed from that point. Canvas and fonts are not recorded.
- Console: `log`, `info`, `warn`, `error`, `debug`, uncaught errors, unhandled
  promise rejections. Each message is cut to 2,000 characters.
- Network: every `fetch` and `XMLHttpRequest`: method, URL, status, duration, size,
  error. Bodies only when the project turns them on, cut to 10,000 characters, text
  types only. No headers are recorded. URL query values whose names look secret
  (`pass`, `token`, `secret`, `key`, `auth`, `session`, `code`, `sig`) become `REDACTED`.
- Pages: the URL and title of every page and every `pushState`, `replaceState`,
  `popstate`, and `hashchange`.
- User: `webrerun.identify({ id, name, email })`, or a
  `window.webrerunUser` object set before the script loads.
- Device: screen size from the browser; browser, OS, and device type from the
  User-Agent on the server.

Privacy defaults:

- All input values are masked (project setting, on by default).
- Elements with class `wr-block` are not recorded. Class `wr-mask` masks text.
- Passwords are always masked by rrweb. Secret-looking query values are also
  redacted in rrweb snapshots and changes. The writer enforces the current
  network-body setting before inserting request metadata.

Session rules:

- A session id is 32 random hex characters.
- The session record (id, start time, last activity, batch counter, user, sample
  decision) lives in `localStorage` under `wr_s:<id>`; `wr_last` points to the most
  recent one.
- A page load continues a session when it was active less than the idle timeout ago
  (default 5 minutes) and no other open tab owns it. Tabs claim a session with a lock
  (`wr_lock:<id>`) refreshed every 2 seconds.
- A second tab open at the same time gets its own session.
- If a tab stays open with no activity past the idle timeout, the next activity
  starts a new session with a new full snapshot.
- Sampling is decided once per session.

Sending:

- Every 2 seconds the recorder compresses buffered events without sending them.
  The send loop drains prepared batches every 10 seconds. Hiding the page
  immediately beacons prepared batches that fit the browser keepalive budget.
- Body = gzip(meta JSON) followed by gzip(events JSON array). Compression uses the
  browser's built-in `CompressionStream`. Browsers without it are not recorded.
- Query string: `k` project key, `s` session id, `n` batch number, `m` byte length of
  the meta part, `t` session start (ms).
- `Content-Type: text/plain` and no custom headers, so no CORS preflight.
- Batches are sent one at a time. A failed batch (network error, 429, 5xx) is kept
  and retried on the next tick; at most 20 batches are kept. Other 4xx answers drop
  the batch.
- On page hide, small batches (< 60 KB) use `sendBeacon` or `fetch` with `keepalive`.

## 4. Ingest

`POST /v1/ingest` checks, in order:

1. Project key exists → else 404.
2. `Origin` header is in the project's allowed websites → else 403. The response
   echoes the origin in `Access-Control-Allow-Origin`.
3. Per-IP rate limit (default 20 requests/s, burst 100) → else 429.
4. Session id matches `^[A-Za-z0-9_-]{16,64}$`, batch number and lengths parse, both
   parts start with the gzip magic bytes, session start is not in the future and not
   older than the retention window → else 400.
5. Body ≤ 5 MB → else 413.

It then publishes the raw body to NATS subject `rec.<partition>.<sessionId>` with
headers `Wr-Project`, `Wr-Seq`, `Wr-Meta-Len`, `Wr-Started`, `Wr-UA`, and message id
`<sessionId>.<seq>`. NATS drops a repeated message id within 2 minutes, so retried
batches are not stored twice. Ingest answers 202 only after NATS confirms the write;
on a NATS error it answers 503 and the browser retries.

Ingest never decompresses the recording, so it stays cheap.

`partition = fnv32a(sessionId) mod WR_PARTITIONS` (default 16, set once).

`GET /v1/config?k=KEY` returns the idle timeout, sample rate, input masking, and
network body setting for the project (same origin rules, cached 60 s).

`GET /r.js` serves the recorder bundle (cached 1 hour).

The origin check stops other websites from sending data with your key. It does not
stop scripts that fake the header; the rate limit and size limits cover that case.

## 5. Queue (NATS JetStream)

- Stream `REC`: subjects `rec.>`, work-queue retention, file storage, max age 24 h,
  max message 6 MB, duplicate window 2 minutes, replicas 1 (or 3/5 in a cluster).
  NATS server `max_payload` is set to 8 MB.
- Key-value buckets: `wr_settings`, `wr_projects`, and `wr_secrets` (no expiry),
  `wr_leases` and `wr_nodes` (15 seconds), `wr_progress` (36 hours), and
  `wr_deleted` (the maximum retention window). Admin accounts live in Kratos.
- Every node watches settings and projects, so admin changes apply everywhere within
  a second.
- The internal key (used between `webrerun` nodes for live parts) is created once
  in `wr_secrets` and shared by all nodes.

## 6. Writer

Partitions are spread across writer nodes with leases:

- Each writer registers in `wr_nodes` every 5 seconds.
- Fair share = ceil(partitions / live writers). A writer renews its leases, gives
  back extras, and claims free partitions up to its share.
- A writer that owns a partition runs the durable consumer `w-p<N>` for it.
- If two writers overlap for a moment, or a partition moves, the session simply gets
  parts on both nodes. Parts are merged at replay, so nothing breaks.

For each batch:

1. Malformed messages are terminated (never retried).
2. A batch number at or below the last one written for this session is acknowledged
   and skipped.
3. The writer buffers the gzipped events in a local part. Each part is a chain of
   gzip members, one per batch. Its metadata records the project, session start,
   committed length, and last sequence.
4. The meta part is decoded; log, network, and page rows are queued for ClickHouse,
   and the session's counters grow.
5. The writer commits the affected parts and their index draft in the same
   bbolt transaction. Shared JetStream progress identifies which spool owns
   each sequence, including during a handoff. The writer converts the claimed
   rows to durable ClickHouse batches before acknowledging JetStream.
6. The writer deletes each queued batch only after ClickHouse confirms it.
   The same spool retries pending batches on restart. Stable insert tokens
   protect concurrent retries, and receipts in the destination rows identify
   commits whose response was lost, even after ClickHouse evicts a token.
   Pending work is bounded by 1,000,000 rows or 256 MiB. The unacknowledged
   message buffer has its own 64 MiB limit.

Parts and uploads:

- A part is closed after 30 minutes or 50 MB (settings). The next batch opens a new
  part.
- A session closes after idle timeout + 1 minute with no batches. Its last part is
  closed.
- Every 30 seconds, and at start-up, the writer uploads closed parts to the blob
  store and removes their data from the local spool. The bbolt file reuses freed
  pages. The writer also replays and uploads legacy gzip files with JSON sidecars
  left by earlier versions.
- Blob key: `rec/<YYYY-MM-DD of session start>/<projectId>/<sessionId>/<partStartMs>.gz`.
  One session = one folder = usually one file.
- A session larger than the size cap (default 200 MB) stops storing screen data; logs
  and network rows still flow.

Live replay: the API discovers parts from registered writers, including the
previous owner during a handoff (`GET /internal/live/{sid}` with the shared
internal key). These parts are merged with the uploaded recording. The same
request reports active sessions in memory, including sessions over the replay
size cap, so deletion can wait until recording ends.

Known limits (documented, not bugs):

- If a writer machine and its disk are lost, sessions that were live on it lose
  their unuploaded data.
- JetStream may redeliver unacknowledged batches. The committed file length and
  shared sequence skip screen data already written. Brief lease overlap can still
  produce parts on both nodes.
- The ClickHouse retry queue lives in memory. A restart after acknowledgment can
  lose unindexed rows, and recordings without session rows may be undiscoverable
  from the UI.

## 7. ClickHouse

All tables use `DateTime64(3, 'UTC')`, daily partitions, and a TTL of the retention
window with `ttl_only_drop_parts = 1`, so old days are dropped as whole parts.

- `sessions` — `AggregatingMergeTree`, key `(project_id, started_at, session_id)`.
  Writers insert deltas: counters with `sum`, `last_seen` and user/device fields with
  `max`, URLs with `groupUniqArrayArray`. Deltas make restarts and partition moves
  safe. `started_at` comes from the browser, so every row of a session has the same
  key. The index also keeps sets of observed user IDs and emails so deletion can
  find sessions that identified more than one person.
- `logs` — `MergeTree`, key `(project_id, ts, session_id)`, n-gram bloom index on
  `lower(msg)` for log text search.
- `network` — `MergeTree`, same key; method, URL, status, duration, sizes, error,
  bodies.
- `pageviews` — `MergeTree`, same key; URL and title.

The Go code talks to ClickHouse over its HTTP interface with query parameters
(`{name:Type}`), so user input is never put into SQL text.

A session is live when its `last_seen` is newer than idle timeout + 1 minute.

## 8. Auth, API, viewer, and admin panel

Auth (Ory Kratos v26.2.0, Apache-2.0):

- Kratos does all of it: password hashing, sessions, 2FA (TOTP), passkeys, password
  reset, email verification, and account storage (in Postgres). We write no crypto.
- Self-registration is off. The first owner is created on a first-run setup page:
  `webrerun-ui` calls the Go API `POST /api/setup`, and Go creates the account through
  Kratos's admin API only if no account exists yet.
- Each installation has one organization. Owners manage members, all projects,
  and installation settings. Admins manage and replay recordings in assigned
  projects. Viewers can search and replay their assigned projects.
- Owners add, edit, and remove members under Administration. On upgrade, existing
  administrator accounts become owners to preserve their access. An installation
  must retain at least one owner.
- Login, logout, 2FA, and recovery use Kratos browser flows. `webrerun-ui` proxies
  Kratos's public API under `/.ory/` (with `@ory/nextjs`) and draws the forms with
  `@ory/elements-react`, styled with Tailwind to match shadcn.
- Kratos's session cookie (`ory_kratos_session`) lives on the `webrerun-ui` domain.
  For every Go API call, the Next.js server forwards that one cookie.
- The Go API checks every `/api/*` call (except `GET/POST /api/setup`) by calling
  Kratos `GET /sessions/whoami` with the forwarded cookie. Valid answers are cached
  for 30 seconds per cookie hash. Role and project access are read separately from
  the JetStream stream leader on every request, so access changes take effect
  independently of the Kratos session cache. The grants are backed up with
  `wr_secrets`.
- The UI proxy rate-limits login submissions to the self-hosted Kratos service.
  Kratos enforces the highest enrolled authenticator assurance level.
- The Go API is never exposed publicly. Next.js server actions and route handlers are
  the only callers. Next.js checks the `Origin` header on server actions, which
  covers CSRF.

Viewer (`webrerun-ui`: Next.js App Router, Tailwind CSS v4, shadcn/ui, BoardUI free
components (MIT) for dashboard cards and charts):

- Overview shows scoped recording activity by hour, period comparisons, supplied
  user identities, error groups, browser share, and page views. Identified share
  is the percentage of sessions with a user ID or email. Storage is
  installation-wide and owner-only, with indexed compressed replay bytes and
  ClickHouse active-part disk bytes shown separately.
- Sessions list for the chosen project: user, start, length, pages, errors, failed
  requests, device, live badge. 50 per page with "Load more".
- Filters: user id/name/email (contains), date range (default last 7 days), URL
  visited (contains), log text (contains), browser, OS, has errors, has failed
  requests (status 0 or ≥ 400), minimum length, rage clicks, dead clicks, exact
  custom event name, and poor Web Vitals. Filters live in the URL.
- Replay page: `rrweb-player` with speed control and skip-idle; error and
  failed-request markers above the player, alongside click, custom event, and
  Web Vitals markers. Pages show the available vital measurements for each visit.
  Clicking a marker or activity row jumps the player to that moment.
- Owners and assigned admins can delete ended sessions.

Admin panel:

- Settings: idle timeout (1–120 min, default 5), retention (1–3650 days, default 30),
  part length (5–240 min, default 30), part size (1–500 MB, default 50), session cap
  (1–5000 MB, default 200).
- Projects: name, allowed websites, record %, mask inputs, save network bodies, the
  script snippet, the identify snippet, session count, and storage used.
- Members: owners can add accounts, assign roles and projects, and revoke access.
- Account: change password, set up 2FA or a passkey (Kratos settings flow).
- Delete all sessions of one user (by user id or email) in a project. Live sessions
  are skipped and reported.

All recorded and user-entered text is rendered as React text, never with
`dangerouslySetInnerHTML`. `webrerun-ui` sends a Content-Security-Policy that allows
scripts only from itself (with Next.js nonces).

Call `webrerun.track("checkout_started", {plan: "pro"})` on an instrumented site.
Use an event name of at most 64 ASCII letters, digits, periods, underscores,
colons, or hyphens. Optional properties should be a small object with primitive
values. The session search matches the event name exactly. Click signals are
browser heuristics. The slow-session filter matches a recorded LCP above 4 s,
CLS above 0.25, or INP above 500 ms.

## 9. Retention

- ClickHouse drops rows older than the retention window by TTL. Changing the setting
  runs `ALTER TABLE … MODIFY TTL` on the recording index tables.
- Every hour, a janitor lists `rec/` day folders in the blob store and deletes the
  ones older than the window.
- Deletion marks each ended session in shared state, removes live spool parts,
  then deletes the blob folder and index rows. Uploads and deletion share a lease
  so a delayed batch or upload cannot recreate the recording.

## 10. Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `WR_ROLE` | `all` | `all`, `ingest`, `writer`, or `api` |
| `WR_ADDR` | `:8080` | Listen address |
| `WR_API_ADDR` | `:8081` | Private listener: `/api/*`, `/internal/*`, `/healthz` (never expose publicly) |
| `WR_NATS_URL` | `nats://127.0.0.1:4222` | NATS server(s) |
| `WR_NATS_REPLICAS` | `1` | 1, 3, or 5 |
| `WR_CLICKHOUSE_URL` | `http://default:@127.0.0.1:8123/webrerun` | ClickHouse HTTP URL with user, password, database |
| `WR_BLOB_URL` | `file:///var/lib/webrerun/blobs` | `file:///path` or `s3://KEY:SECRET@host/bucket?region=auto` |
| `WR_SPOOL_DIR` | `/var/lib/webrerun/spool` | Persistent, local spool for each writer |
| `WR_PARTITIONS` | `16` | Set once; do not change on a running install |
| `WR_TRUST_PROXY` | `false` | Use the last `X-Forwarded-For` entry and `X-Forwarded-Proto` |
| `WR_INGEST_RATE` | `20` | Ingest requests per second per IP |
| `WR_NODE_ID` | hostname | Unique per node |
| `WR_INTERNAL_URL` | `http://127.0.0.1:8081` | How other nodes reach this node |
| `WR_KRATOS_PUBLIC_URL` | `http://127.0.0.1:4433` | Kratos public API (for `/sessions/whoami`) |
| `WR_KRATOS_ADMIN_URL` | `http://127.0.0.1:4434` | Kratos admin API (private; create and delete admins) |

`webrerun-ui` settings:

| Variable | Default | Meaning |
|---|---|---|
| `WR_API_URL` | `http://webrerun:8081` | Private Go API |
| `ORY_SDK_URL` | `http://kratos:4433` | Kratos public API, proxied under `/.ory/` |
| `WR_PUBLIC_INGEST_URL` | `http://localhost:8080` | Public ingest URL shown in the script snippet |

## 11. Measured so far (2026-12-09, this machine, default settings)

| | Postgres 19 | ClickHouse 26.11 |
|---|---|---|
| Idle RAM after 1 minute | 32 MB | 167 MB |
| RAM after 5 M log rows and searches | 163 MB | 274 MB |
| Insert 5 M rows | 7.2 s | 0.44 s |
| Disk for 5 M rows | 675 MB | 45 MB |
| "Unique sessions in 30 days" | 2.83 s | 0.08 s |

ClickHouse was chosen for its speed, disk use, and cheap TTL deletes; the cost is
about 110 MB more RAM.

Development services measured with `docker stats --no-stream` after readiness
on 2026-12-09: NATS 4.13 MiB, ClickHouse 146.8 MiB, PostgreSQL 40.61 MiB,
and Kratos 29.44 MiB.

### Release checks

The six-service Compose stack started from empty volumes. Chromium verified
administrator setup and sign-in, session recording and replay, tab isolation,
reload continuation, idle rollover and spool upload, administrator revocation,
the last-administrator guard, retention changes, and deletion of an archived
recording. Replay checks included masked inputs, blocked DOM, redacted query
values inside snapshots, and literal rendering of console text. Separate
Chromium checks verified sign-in with an enrolled passkey and password sign-in
with TOTP step-up.

Go race tests ran against ClickHouse and SeaweedFS. The failover integration
check killed one of two writer processes, verified the surviving process took
the partition, and verified exactly two ordered batches in replay after the
killed writer’s persistent spool recovered into shared S3 storage. The frontend passed lint,
type checking, unit tests, and the production build.

The following idle measurements come from `docker stats --no-stream` on the
local 16-CPU Docker host, after 60 seconds with no benchmark traffic.

| Compose service | Idle memory |
|---|---:|
| WebRerun | 8.06 MiB |
| Next.js viewer | 92.59 MiB |
| Kratos | 36.18 MiB |
| PostgreSQL | 60.43 MiB |
| JetStream | 14.41 MiB |
| ClickHouse | 210.30 MiB |
| **Total** | **421.97 MiB** |

The load run used 1,000 synthetic browser sessions, six batches per session,
and a 10-second flush interval spread across each interval. The local trusted
proxy setting let the generator exercise the normal per-IP limiter with
distinct client addresses.

| Workload result | Measured |
|---|---:|
| Accepted batches | 6,000 |
| Failed batches | 0 |
| Elapsed | 59.99 s |
| Ingest p50 / p95 / p99 | 0.20 / 0.40 / 0.51 ms |
| Maximum ingest latency | 21.65 ms |
| ClickHouse sessions / log rows / network rows | 1,000 / 6,000 / 6,000 |
| Archived sessions after graceful shutdown | 1,000 |
| Total memory in one snapshot during the run | 465.49 MiB |

SMTP delivery was outside the local release checks. Deployment validation still
includes an S3 integration run against a real Cloudflare R2 bucket and a
week-long VPS trial on an authorized site to observe memory, disk usage, errors,
and replay quality.

### Higher-concurrency intake in v0.1.0

These runs used one writer, local disk, and the same 16-CPU host. Each simulated
session submitted six batches at 10-second intervals. Each run in the table
started without queued benchmark traffic. The 100,000-session run used the
published `v0.1.0` images and fresh Compose volumes.

| Concurrent sessions | Accepted batches | Failed batches | Ingest p99 | Sessions indexed at end of ingest |
|---:|---:|---:|---:|---:|
| 10,000 | 60,000 | 0 | 0.28 ms | 2,637 |
| 100,000 | 600,000 | 0 | 11.02 ms | 2,332 |

Ingest latency ends at JetStream acknowledgment. At both cutoffs the writer
was still draining the queue. The indexed-session column counts sessions with
at least one batch indexed. These runs establish intake capacity for the
tested workload. They do not establish sustained indexing or replay
availability at those rates.

### Transactional writer at higher concurrency

The v0.1.0 writer opened and synced a sidecar for each new recording, then
synced each touched event file, replacement sidecar, and directory in series.
One diagnostic flush spent 2.32 s syncing 321 spool parts, 52 ms saving
JetStream progress, and 236 ms inserting ClickHouse rows. The transactional
writer commits many sessions together and saves shared progress concurrently
across sessions.

The reruns used a single writer with a local disk spool on the same 16-CPU host.
Each workload started with an empty stack and submitted six batches per session
across 60 seconds. ClickHouse used a 1 GiB server memory cap. A separate 100,000
session trial hit the development cap of 307 MiB during index inserts.

| Sessions | Accepted batches | Failed batches | Ingest p99 | All six batches indexed and replayable | After last ingest |
|---:|---:|---:|---:|---:|---:|
| 10,000 | 60,000 | 0 | 0.39 ms | 60.53 s | 0.53 s |
| 100,000 | 600,000 | 0 | 4.47 ms | 157.00 s | 97.00 s |

The completion time is measured from the first ingest interval, with ClickHouse
polled about once per second. For both runs, the verifier matched every session
ID, log count, network count, pageview count, and screen byte count to the source.
It read the durable spool after forcibly stopping the writer and verified each
session's compressed bytes, decompression, and event order. An authenticated
replay API sample returned the expected events for 64 sessions per run while the
writer was still online.
