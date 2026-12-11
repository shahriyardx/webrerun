# Deploy and develop WebRerun

Start with the [quick start](../README.md#quick-start) to create the initial
configuration and administrator.

## Public HTTPS deployment

WebRerun serves the dashboard, the API, sign-in and the recorder on one port,
8080. Keep that port on loopback and put HTTPS in front of it, on one hostname.
Then set these values in `.env`:

| Variable | Example |
| --- | --- |
| `WR_UI_ORIGIN` | `https://replay.example.com` |
| `WR_TRUST_PROXY` | `true` |

`WR_PUBLIC_INGEST_URL` defaults to `WR_UI_ORIGIN`. Set it only if recorded
sites should send data to a second hostname that also points at port 8080.

Keep the proxy's `Host` header set to the browser's host. With
`WR_TRUST_PROXY=true`, the proxy must append the client IP to
`X-Forwarded-For`, so WebRerun can slow down repeated wrong passwords per IP.
Set `WR_PORT` to use another host port. NATS and ClickHouse stay inside the
Compose network.

Passkeys need HTTPS. They work on `http://localhost` for testing only. A
passkey belongs to the host in `WR_UI_ORIGIN`; if you change the hostname,
users add their passkeys again.

### nginx

When Cloudflare manages DNS, use a DNS-only record. Point it at the host and
get an HTTPS certificate.

```nginx
server {
    listen 443 ssl;
    server_name replay.example.com;
    ssl_certificate /etc/letsencrypt/live/replay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/replay.example.com/privkey.pem;
    client_max_body_size 6m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Caddy

Caddy gets a certificate when the DNS record points at the host and ports 80
and 443 are open. Caddy sets `X-Forwarded-For` and `X-Forwarded-Proto` itself.

```caddyfile
replay.example.com {
    request_body {
        max_size 6MB
    }
    reverse_proxy 127.0.0.1:8080
}
```

## Accounts

The first visit to the dashboard opens **Set up WebRerun**, which creates the
owner. After that, only the owner adds people, under **Administration → Team**.
WebRerun sends no emails for sign-in: share a first password with each person
yourself. They can change it, and add passkeys, on the **Account** page.

The owner can set a new password for a member. This signs the member out and
removes their passkeys. If the only owner loses their password, run this on
the server. It prints a new password and signs out every old session:

```sh
docker compose exec webrerun webrerun reset-password owner@example.com
```

## Record a website

Copy the **Recorder snippet** from the project. Include each website's exact
origin in the allowed origins, such as `https://app.example.com`. If the site
uses CSP, allow the ingest origin in both `script-src` and `connect-src`.

```html
<script src="https://replay.example.com/r.js" data-key="PROJECT_KEY" async></script>
```

Identify a visitor after the recorder loads, or assign the same fields to
`window.webrerunUser` before the script loads.

```js
window.webrerun.identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });
```

Inputs are masked by default. Use `wr-block` to omit a subtree from replay and
`wr-mask` to mask its text. Recording text request and response bodies is an
explicit project setting. WebRerun uses the browser's `CompressionStream`.

## Error alerts

Set `WR_UI_ORIGIN` to the public UI origin and `WR_ALERT_WEBHOOKS` to a JSON
object mapping project IDs to destinations. An incoming Slack webhook receives
a Slack message. Other HTTPS webhooks receive JSON with the issue type, counts,
and a timestamped replay URL.

```dotenv
WR_UI_ORIGIN=https://replay.example.com
WR_ALERT_WEBHOOKS='{"0123456789ab":"https://alerts.example.com/webrerun"}'
```

The API worker checks once per minute. A spike is at least ten occurrences in
15 minutes and at least three times the preceding 15-minute count. Ignored
issues are skipped. Delivery attempts have per-project limits, and generic
webhook consumers can use the `Idempotency-Key` header to deduplicate retries.
Keep destination URLs in deployment secrets.

For email, configure one recipient per project and an SMTP relay. Use
`smtps://` for implicit TLS or `smtp://` with a relay that offers STARTTLS.
Add percent-encoded SMTP credentials to the URL if the relay requires them.

```dotenv
WR_ALERT_EMAILS='{"0123456789ab":"alerts@example.com"}'
WR_ALERT_SMTP_URL=smtps://smtp.example.com:465
WR_ALERT_EMAIL_FROM=replay@example.com
```

## Recording rules and backend correlation

Under **Administration → Projects**, choose the capture mode and the rules for
identity, consent, and page paths. Error-only mode buffers approximately the
last 60 seconds on the recording page and uploads a clip when a console error,
uncaught error, or failed request is observed. The clip begins at a full
snapshot within the window.

When consent is required, call `webrerun.consent(true)` from your consent
manager after the visitor grants recording consent. Call
`webrerun.consent(false)` on withdrawal. If consent is already known before
loading the recorder, set `window.webrerunConsent = true` first. If identity
is required, call `webrerun.identify({id: "user-id"})` after sign-in and
`webrerun.identify({})` on sign-out.

Enable the backend session header to add `X-WebRerun-Session-ID` to
same-origin Fetch and XHR requests during recording. Log that value and link
to `https://replay.example.com/sessions/PROJECT_ID/SESSION_ID`.

## Analytics and replay tools

**Analytics** runs ordered page funnels and click maps. Funnel counts use
recorded page views and show up to 30 replay links per drop-off step. Click maps
use viewport-relative coordinates from a bounded sample of recent replays.

Upload a version 3 source map under a project’s **Source maps** section using
the compiled script’s exact URL, including a version query if present. Replay
console stacks use the uploaded map for matching frames.

Open **Saved searches** on the Sessions page to save the current project and
filters privately. In a replay, add a note or copy a link at the current
playback position. Replay links use the same sign-in and project permissions
as the original recording.

## Store recordings in S3 or R2

Create a private bucket and give WebRerun permission to list the bucket and
read, write, and delete recording objects. Set `WR_BLOB_URL` before starting the
writer and API. Percent-encode any reserved characters in credentials.

```dotenv
WR_BLOB_URL=s3://ACCESS_KEY:SECRET_KEY@ACCOUNT_ID.r2.cloudflarestorage.com/my-bucket?region=auto
```

For Amazon S3, use the regional endpoint and region. An HTTP-only S3 emulator can
use `&insecure=true`. The default local-disk store uses the `recordings` volume.
When moving to a new store, copy the `rec/` prefix with its original keys before
switching the URL.

## Scale out

See [configuration and architecture](../DESIGN.md) for the role and environment
reference. Run additional Go instances with `WR_ROLE=ingest`, `writer`, or
`api`. An `ingest` node serves only the recorder routes on port 8080. An `api`
node serves the dashboard, `/api` and `/auth` on port 8080. Route `/r.js` and
`/v1/` to ingest nodes and everything else to API nodes. Assign every writer a unique `WR_NODE_ID`, a reachable
private `WR_INTERNAL_URL`, and its own persistent spool. Writers share one S3
bucket and balance JetStream partitions through expiring leases.

Use the same `WR_PARTITIONS` value across all nodes and keep it fixed for that
installation. For JetStream clustering, set `WR_NATS_REPLICAS` consistently and
use one shared ClickHouse database for the index and for accounts.
Multi-node ClickHouse replication and routing are configured by the operator.
The bundled ClickHouse starts with a 307 MiB server memory cap. Set
`WR_CH_MEMORY_BYTES=1073741824` in Compose's environment to use the 1 GiB cap
from the higher-concurrency benchmarks.

## Back up and upgrade

- Back up ClickHouse. It holds the search index and the user accounts and
  passkeys.
- Back up the JetStream streams and key-value buckets, including settings,
  projects, and shared secrets (the session cookie key is one of them). Use JetStream backups or a consistent snapshot
  of the NATS data volume.
- Copy the recording bucket or take a consistent snapshot of the local
  recording volume.
- Keep the writer spool on persistent storage. Shut down writers cleanly or
  include the spool in a consistent backup so outstanding parts can be recovered.
  The spool database reuses space from removed parts. To reclaim that space or
  exclude freed pages from a backup, stop the writer and run
  `bbolt compact -o spool.compacted.db spool.db` in its spool directory. Use the
  compacted file for the backup, or replace `spool.db` with it before restarting.
- Before upgrading, read the changes and back up the data. Then
  set `WR_VERSION` to the new release tag and run `docker compose pull && docker compose up -d`.
  ClickHouse migrations run at startup.

## Upgrade from v0.2.0

v0.3.0 removes Kratos, Postgres and the separate `webrerun-ui` container.
Sign-in is now built into `webrerun`, and the dashboard is on port 8080.
Projects, settings, issues, saved searches and recordings stay. User accounts
do not move over: you create the owner again and add the team again.

1. Back up your data (see above).
2. Replace `docker-compose.yml` with the one from v0.3.0.
3. In `.env`, keep `WR_CH_PASSWORD`. Remove `POSTGRES_PASSWORD`,
   `KRATOS_COOKIE_SECRET`, `KRATOS_CIPHER_SECRET`, `WR_KRATOS_RP_ID`,
   `WR_SMTP_URI`, `WR_SMTP_FROM`, `WR_UI_PORT` and `WR_INGEST_PORT`. Keep
   `WR_UI_ORIGIN` as your dashboard origin. If recorded sites use a separate
   ingest hostname, set `WR_PUBLIC_INGEST_URL` to it. Set `WR_VERSION=v0.3.0`
   if you pin it.
4. Run `docker compose up -d --remove-orphans`. This also removes the old
   `webrerun-ui`, `kratos` and `postgres` containers.
5. Delete the Postgres volume: `docker volume rm webrerun_postgres`. The
   prefix is your Compose project name.
6. Point your proxy at port 8080 only. The dashboard hostname and any ingest
   hostname both go to 8080. Port 3000 is no longer used.
7. Create the owner from the command line. Web setup stays closed on an
   upgraded install, so nobody else can claim it first:

   ```sh
   docker compose exec webrerun webrerun reset-password you@example.com
   ```

   It creates the owner and prints a password. Sign in, change the password on
   the **Account** page, then add the team under **Administration → Team**.

## Development

Run these commands from the repository root.

Start NATS and ClickHouse with `docker compose -f deploy/docker-compose.dev.yml up -d`.
The development services publish loopback ports for local integration tests.
To run the current checkout from source, use
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.
Run `go vet ./...` and `go test ./...` from the root. Configure
`WR_TEST_CLICKHOUSE` and `WR_TEST_S3` to enable the live integration suites.
From `ui/`, run `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
and `pnpm build`. `pnpm build` writes the dashboard to `web/dist`, which the Go
binary embeds; without it, the dashboard answers "dashboard not built".

To work on the dashboard, run Go with `WR_UI_ORIGIN=http://localhost:5173` and
run `pnpm dev` in `ui/`. Vite sends `/api`, `/auth`, `/v1` and `/r.js` to Go on
port 8080. Browser and load checks are described in
[verification](../DESIGN.md#release-checks).

WebRerun is licensed under [AGPL-3.0-only](../LICENSE). The bundled rrweb recorder is MIT
licensed and pinned with its [license](../web/recorder/rrweb.LICENSE) and
[checksum](../web/recorder/SHA256SUMS). Dashboard components are adapted from
[BoardUI](https://www.boardui.com/), and basic controls come from
[shadcn/ui](https://ui.shadcn.com/).

### Browser and load checks

Generate the disposable browser fixture from the repository root. Each run
creates the first administrator, removes that account during the revocation
check, and deletes its demo recording. Use fresh volumes for each full run.

```sh
./deploy/generate-test-env.sh
docker compose --env-file deploy/.env.test -f docker-compose.yml -f docker-compose.build.yml -p webrerun-check up -d --build --wait
cd ui
pnpm exec playwright install chromium
WR_TEST_COMPOSE_PROJECT=webrerun-check pnpm exec playwright test
```

To use a system Chromium instead, set `WR_BROWSER_PATH=/usr/bin/chromium` when
running Playwright and skip the browser download.

Create a benchmark project that allows `http://localhost:8090`. For a local
benchmark through the normal per-IP limiter, start the ingest service with
`WR_TRUST_PROXY=true` and run the load generator from the repository root.
It uses distinct simulated client addresses and accepts a loopback URL.

```sh
WR_PROJECT_KEY='your-project-key' go run ./cmd/loadgen -simulate-proxy -sessions 1000
```
