# Download/refresh the Trivy vulnerability DB into a cache dir (PowerShell twin of trivy-update-db.sh).
# This is the ONLY scanner-related step that is allowed network access. Scans run with
# --network none and mount this cache read-only (see run-scanner.ps1).
# Usage: scripts\trivy-update-db.ps1 [cache-dir]   (default: $env:TRIVY_CACHE_DIR or <repo>\.cache\trivy)
param([Parameter(Position = 0)][string]$Cache)
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $Cache) { $Cache = if ($env:TRIVY_CACHE_DIR) { $env:TRIVY_CACHE_DIR } else { Join-Path $RepoRoot '.cache\trivy' } }
# TODO(pin on first install/pull): pin to an immutable digest as well as the tag.
$TrivyImage = if ($env:TRIVY_IMAGE) { $env:TRIVY_IMAGE } else { 'aquasec/trivy:0.58.1' }

New-Item -ItemType Directory -Force -Path $Cache | Out-Null
$Cache = (Resolve-Path -LiteralPath $Cache).Path

& docker run --rm `
  --cap-drop ALL `
  --security-opt no-new-privileges `
  --pids-limit 256 `
  --memory 1g `
  --cpus 1 `
  -v "$($Cache):/cache" `
  $TrivyImage `
  image --download-db-only --cache-dir /cache
if ($LASTEXITCODE -ne 0) { Write-Error "trivy DB download failed (exit $LASTEXITCODE)"; exit $LASTEXITCODE }

Write-Output "Trivy DB written to $Cache"
