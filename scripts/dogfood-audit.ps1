# Wrapper for scripts/dogfood-audit.mjs (Node 20+). Needs the API, ingest worker and audit worker running
# (scripts/dev-up.ps1 starts only postgres/redis/minio). Never run by the build step.
# Usage: scripts/dogfood-audit.ps1 [-ApiUrl http://localhost:4000] [-ReportDir .cache/dogfood]
param(
  [string]$ApiUrl = $(if ($env:API_URL) { $env:API_URL } else { 'http://localhost:4000' }),
  [string]$ReportDir = ''
)
$ErrorActionPreference = 'Stop'
$repo = Join-Path $PSScriptRoot '..'
Set-Location $repo

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'node was not found on PATH (Node 20+ is required)' }
$major = [int](& node -p "process.versions.node.split('.')[0]")
if ($major -lt 20) { throw "Node 20+ is required (found $major)" }

$env:API_URL = $ApiUrl
if ($ReportDir) { $env:DOGFOOD_REPORT_DIR = $ReportDir }

& node (Join-Path $PSScriptRoot 'dogfood-audit.mjs')
exit $LASTEXITCODE
