#!/usr/bin/env bash
# Start local services. Run from anywhere; operates on the repo root.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    cp .env.example .env
    echo "Created .env from .env.example"
  else
    echo "Missing .env and .env.example" >&2
    exit 1
  fi
fi

docker compose -f infra/docker-compose.yml --env-file .env up -d
