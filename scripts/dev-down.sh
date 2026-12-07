#!/usr/bin/env bash
# Stop local services. Pass --volumes to also delete data (database and buckets).
set -euo pipefail
cd "$(dirname "$0")/.."

ARGS=()
if [ "${1:-}" = "--volumes" ]; then
  ARGS+=(-v)
fi

ENV_ARGS=()
[ -f .env ] && ENV_ARGS=(--env-file .env)

docker compose -f infra/docker-compose.yml "${ENV_ARGS[@]}" down "${ARGS[@]}"
