# ![WebRerun](assets/brand/banner.webp)

Self-hosted session replay for websites. Watch what happened in the browser
alongside console logs, network requests, and page views.

Inputs are masked by default. Store recordings on local disk or in your own
S3-compatible bucket.

## Quick start

Use Docker Compose v2, OpenSSL, and at least 2 GB of RAM. Run from the repository
root. The default Compose stack pulls Linux amd64 images.

```sh
(
  umask 077
  [ -f .env ] || printf 'WR_CH_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env
  docker compose up -d
)
```

This starts three containers: `webrerun`, `clickhouse` and `nats`.

1. Open the [local dashboard](http://localhost:8080) and create the owner account.
2. Create a project in **Projects** and add your website's exact origin.
3. Copy the project's recorder snippet into your site, or use the
   [`webrerun` npm package](packages/webrerun/README.md), and visit a page to
   start recording.

If you lose the owner password, run
`docker compose exec webrerun webrerun reset-password you@example.com`.
It prints a new password.

For a source build, public HTTPS, or S3 setup, see the
[deployment guide](deploy/README.md).

[Architecture](DESIGN.md) · [Development](deploy/README.md#development) · [AGPL-3.0-only](LICENSE)
