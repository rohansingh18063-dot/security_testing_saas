# Infrastructure (module 13) accuracy baseline (PowerShell twin of accuracy-infra.sh).
# Usage: scripts\accuracy-infra.ps1
# Requires: docker, the image audit-scanner-trivy:local, node (>= 18).
# Output: docs\accuracy\infra-baseline.md (generated; do not hand-edit). Work files: .accuracy-out\infra\
# Reproduces the worker's docker flags with the 'config' argument (see the .sh header for why run-scanner is not used).
$ErrorActionPreference = 'Continue'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $RepoRoot '.accuracy-out\infra'
$Report = Join-Path $RepoRoot 'docs\accuracy\infra-baseline.md'
$Image = if ($env:SCANNER_IMAGE) { $env:SCANNER_IMAGE } else { 'audit-scanner-trivy:local' }
New-Item -ItemType Directory -Force -Path $Work, (Split-Path $Report) | Out-Null

& docker image inspect $Image *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "scanner image missing: $Image (build it with scripts\build-scanner-images.ps1); nothing was run"
  exit 2
}

$failed = 0
$fixtures = Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'fixtures') -Directory |
  Where-Object { ($_.Name -match '^infra-[a-z0-9]+-(vuln|safe)-\d$' -or $_.Name -like 'vuln-*' -or $_.Name -like 'safe-*') -and
                 (Test-Path -LiteralPath (Join-Path $_.FullName 'ground-truth.json')) } | Sort-Object Name

foreach ($fx in $fixtures) {
  $name = $fx.Name
  $out = Join-Path $Work $name
  if (Test-Path -LiteralPath $out) { Remove-Item -Recurse -Force -LiteralPath $out }
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Write-Host "== $name"
  & docker run --rm --name "audit-scan-infra-$PID-$name" `
    --network none --read-only --cap-drop ALL --security-opt no-new-privileges `
    --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532 `
    --tmpfs '/tmp:rw,noexec,nosuid,size=512m' `
    -v "$($fx.FullName):/scan:ro" -v "${out}:/out" $Image config *> $null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $out 'trivy-config.json'))) {
    Write-Host "scanner failed for $name (exit $LASTEXITCODE)"
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath (Join-Path $out 'trivy-config.json')
    $failed = 1
  }
}

& node (Join-Path $RepoRoot 'fixtures\infra-meta\score.mjs') $RepoRoot $Work $Report
if ($LASTEXITCODE -ne 0) { $failed = 1 }
Write-Host "report: $Report"
exit $failed
