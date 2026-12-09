#!/bin/sh
set -eu

config=/etc/config/kratos/kratos.yml
kratos -c "$config" migrate sql -e --yes

case "$WR_UI_ORIGIN" in
  http://localhost:*|http://127.0.0.1:*) set -- --dev ;;
  *) set -- ;;
esac
exec kratos -c "$config" serve --watch-courier "$@"
