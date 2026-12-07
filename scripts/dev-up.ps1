# Start local services. Operates on the repo root regardless of cwd.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if (-not (Test-Path '.env')) {
  if (Test-Path '.env.example') {
    Copy-Item '.env.example' '.env'
    Write-Host 'Created .env from .env.example'
  } else {
    throw 'Missing .env and .env.example'
  }
}

docker compose -f infra/docker-compose.yml --env-file .env up -d
