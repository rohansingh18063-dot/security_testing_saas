# Download/refresh the ClamAV signature DB (PowerShell twin of clamav-update-db.sh).
# The ONLY ClamAV step allowed network access.
# Usage: scripts\clamav-update-db.ps1 [db-dir]   (default: $env:CLAMAV_DB_DIR or <repo>\.cache\clamav-db)
param([Parameter(Position = 0)][string]$DbDir)
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $DbDir) { $DbDir = if ($env:CLAMAV_DB_DIR) { $env:CLAMAV_DB_DIR } else { Join-Path $RepoRoot '.cache\clamav-db' } }
$Docker = if ($env:DOCKER_BIN) { $env:DOCKER_BIN } else { 'docker' }
# TODO(pin digest on first pull): keep the tag in step with workers/clamav/Dockerfile.
$Image = if ($env:CLAMAV_IMAGE) { $env:CLAMAV_IMAGE } else { 'clamav/clamav:1.4.7' }

New-Item -ItemType Directory -Force -Path $DbDir | Out-Null
$Db = (Resolve-Path -LiteralPath $DbDir).Path

# TODO(verify on first run): freshclam flags and running as a non-root uid.
& $Docker run --rm `
  --cap-drop ALL `
  --security-opt no-new-privileges `
  --pids-limit 128 `
  --memory 1g `
  --cpus 1 `
  --user 65532:65532 `
  --tmpfs /tmp:rw,nosuid,size=64m `
  -v "$($Db):/db" `
  --entrypoint freshclam `
  $Image `
  --datadir=/db --stdout --log=/tmp/freshclam.log
if ($LASTEXITCODE -ne 0) { Write-Error "freshclam failed (exit $LASTEXITCODE)"; exit $LASTEXITCODE }

Write-Host "ClamAV signature DB written to $Db"
