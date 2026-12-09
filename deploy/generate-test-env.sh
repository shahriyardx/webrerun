#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ -e .env.test ]; then
  printf '%s\n' 'deploy/.env.test already exists. Move it aside before generating a new fixture.' >&2
  exit 1
fi

umask 077
temporary=$(mktemp .env.test.XXXXXX)
trap 'rm -f "$temporary"' EXIT
trap 'exit 1' HUP INT TERM
clickhouse=$(openssl rand -hex 24)
postgres=$(openssl rand -hex 24)
cookie=$(openssl rand -hex 32)
cipher=$(openssl rand -hex 16)
first=$(openssl rand -hex 20)
second=$(openssl rand -hex 20)
{
  printf 'WR_CH_PASSWORD=%s\n' "$clickhouse"
  printf 'POSTGRES_PASSWORD=%s\n' "$postgres"
  printf 'KRATOS_COOKIE_SECRET=%s\n' "$cookie"
  printf 'KRATOS_CIPHER_SECRET=%s\n' "$cipher"
  printf 'WR_TEST_ADMIN_EMAIL=first@webrerun.example\n'
  printf 'WR_TEST_ADMIN_PASSWORD=%s\n' "$first"
  printf 'WR_TEST_NEXT_EMAIL=next@webrerun.example\n'
  printf 'WR_TEST_NEXT_PASSWORD=%s\n' "$second"
} > "$temporary"
ln "$temporary" .env.test
printf '%s\n' 'Created deploy/.env.test.'
