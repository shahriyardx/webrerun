# WebRerun

WebRerun is a self-hosted website session recorder. It replays browser activity
alongside console messages, requests, and page views. Administrators can filter
recordings by project, time, browser, and user.

## Quick start

Use Docker with Compose v2 and at least 2 GB of RAM. Compose pulls the public
Linux amd64 images from GHCR. For other architectures, use the source build
override in the Development section. Generate installation secrets in the
repository root before the first start.

```sh
umask 077
{
  printf 'WR_CH_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'KRATOS_COOKIE_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'KRATOS_CIPHER_SECRET=%s\n' "$(openssl rand -hex 16)"
} > .env
docker compose up -d
```

Open [WebRerun](http://localhost:3000), create the first administrator, and add a
project in **Admin**. Leave the listeners bound to loopback while completing
setup. To serve WebRerun remotely, route your two public HTTPS origins through a
reverse proxy and set the following values in `.env`.

| Variable | Example |
| --- | --- |
| `WR_UI_ORIGIN` | `https://replay.example.com` |
| `WR_PUBLIC_INGEST_URL` | `https://record.example.com` |
| `WR_KRATOS_RP_ID` | `replay.example.com` |
| `WR_SMTP_URI` | Your SMTP connection URI for recovery and verification codes |
| `WR_SMTP_FROM` | `replay@example.com` |

Keep the proxy's host header set to the browser's host. Behind an HTTPS reverse
proxy, `WR_TRUST_PROXY=true` is required, and the proxy must append the client IP
to `X-Forwarded-For`; without it sign-in attempts are rate limited per login flow
rather than per client IP. The UI
and ingest listen on host ports 3000 and 8080 by default. Override them with
`WR_UI_PORT` and `WR_INGEST_PORT`. Allow traffic to the UI and the public ingest
listener only. The Go API and service ports are internal to the Compose network.

### nginx

Use two DNS-only records when Cloudflare manages DNS. Point both records at
the host, obtain HTTPS certificates, and set `WR_TRUST_PROXY=true` in `.env`
with the two origins above. Keep the Compose ports on loopback. This example
uses separate certificate files for each hostname.

```nginx
server {
    listen 443 ssl;
    server_name replay.example.com;
    ssl_certificate /etc/letsencrypt/live/replay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/replay.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }
}

server {
    listen 443 ssl;
    server_name record.example.com;
    ssl_certificate /etc/letsencrypt/live/record.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/record.example.com/privkey.pem;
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

Caddy obtains certificates when both DNS records resolve to the host and ports
80 and 443 are reachable. Use the same Compose environment settings. Caddy's
reverse proxy sets `X-Forwarded-For` and `X-Forwarded-Proto` directly.

```caddyfile
replay.example.com {
    reverse_proxy 127.0.0.1:3000
}

record.example.com {
    request_body {
        max_size 6MB
    }
    reverse_proxy 127.0.0.1:8080
}
```

## Record a website

Copy the **Recorder snippet** from the project. Include each website's exact
origin in the allowed origins, such as `https://app.example.com`. If the site
uses CSP, allow the ingest origin in both `script-src` and `connect-src`.

```html
<script src="https://record.example.com/r.js" data-key="PROJECT_KEY" async></script>
```

Identify a visitor after the recorder loads, or assign the same fields to
`window.webrerunUser` before the script loads.

```js
window.webrerun.identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });
```

Inputs are masked by default. Use `wr-block` to omit a subtree from replay and
`wr-mask` to mask its text. Recording text request and response bodies is an
explicit project setting. WebRerun uses the browser's `CompressionStream`.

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

See [configuration and architecture](DESIGN.md) for the role and environment
reference. Run additional Go instances with `WR_ROLE=ingest`, `writer`, or
`api`. Balance requests across public ingest nodes and run UI instances in front
of private API nodes. Assign every writer a unique `WR_NODE_ID`, a reachable
private `WR_INTERNAL_URL`, and its own persistent spool. Writers share one S3
bucket and balance JetStream partitions through expiring leases.

Use the same `WR_PARTITIONS` value across all nodes and keep it fixed for that
installation. For JetStream clustering, set `WR_NATS_REPLICAS` consistently and
use shared Postgres for Kratos and a shared ClickHouse database for the index.
Multi-node ClickHouse replication and routing are configured by the operator.
The bundled ClickHouse starts with a 307 MiB server memory cap. Set
`WR_CH_MEMORY_BYTES=1073741824` in Compose's environment to use the 1 GiB cap
from the higher-concurrency benchmarks.

## Back up and upgrade

- Back up Kratos with a PostgreSQL dump and retain the Kratos cookie and cipher
  secrets with it. Store secrets separately from application source.
- Back up the JetStream streams and key-value buckets, including settings,
  projects, and shared secrets. Use JetStream backups or a consistent snapshot
  of the NATS data volume.
- Copy the recording bucket or take a consistent snapshot of the local
  recording volume. Back up the ClickHouse index as well, since it contains
  searchable console, network, and page data.
- Keep the writer spool on persistent storage. Shut down writers cleanly or
  include the spool in a consistent backup so outstanding parts can be recovered.
  The spool database reuses space from removed parts. To reclaim that space or
  exclude freed pages from a backup, stop the writer and run
  `bbolt compact -o spool.compacted.db spool.db` in its spool directory. Use the
  compacted file for the backup, or replace `spool.db` with it before restarting.
- Before upgrading, read the changes and back up the data. Then
  set `WR_VERSION` to the new release tag and run `docker compose pull && docker compose up -d`.
  Kratos and ClickHouse migrations run at startup.

## Development

Start infrastructure with `docker compose -f deploy/docker-compose.dev.yml up -d`.
The development services publish loopback ports for local integration tests.
To run the current checkout from source, use
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.
Run `go vet ./...` and `go test ./...` from the root. Configure
`WR_TEST_CLICKHOUSE` and `WR_TEST_S3` to enable the live integration suites.
From `ui/`, run `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
and `pnpm build`. Browser and load checks are described in
[verification](DESIGN.md#release-checks).

WebRerun is licensed under AGPL-3.0-only. The bundled rrweb recorder is MIT
licensed and pinned with its [license](web/recorder/rrweb.LICENSE) and
[checksum](web/recorder/SHA256SUMS). Dashboard components are adapted from
[BoardUI](https://www.boardui.com/), and basic controls come from
[shadcn/ui](https://ui.shadcn.com/).

### Browser and load checks

Generate the disposable browser fixture from the repository root. Each run
creates the first administrator, removes that account during the revocation
check, and deletes its demo recording. Use fresh volumes for each full run.

```sh
./deploy/generate-test-env.sh
docker compose --env-file deploy/.env.test -f docker-compose.yml -f docker-compose.build.yml -p webrerun-check up -d --build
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
