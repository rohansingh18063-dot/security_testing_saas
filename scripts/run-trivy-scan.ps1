# Sandboxed Trivy run for the dependency accuracy baseline (PowerShell twin of run-trivy-scan.sh).
# Mirrors the audit worker: DB cache read-only at /db-ro, tmpfs /tmp 512m, no network.
# Usage: scripts\run-trivy-scan.ps1 <target-dir> <output-dir>
# Env: SCANNER_IMAGE_TRIVY (default audit-scanner-trivy:local), TRIVY_CACHE_DIR, SCANNER_TIMEOUT_SECONDS (default 300).
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Target,
  [Parameter(Mandatory = $true, Position = 1)][string]$Out
)
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Timeout = if ($env:SCANNER_TIMEOUT_SECONDS) { [int]$env:SCANNER_TIMEOUT_SECONDS } else { 300 }
$Image = if ($env:SCANNER_IMAGE_TRIVY) { $env:SCANNER_IMAGE_TRIVY } else { 'audit-scanner-trivy:local' }
$Cache = if ($env:TRIVY_CACHE_DIR) { $env:TRIVY_CACHE_DIR } else { Join-Path $RepoRoot '.cache\trivy' }

if (-not (Test-Path -LiteralPath $Target -PathType Container)) { Write-Error "target dir not found: $Target"; exit 2 }
if (-not (Test-Path -LiteralPath (Join-Path $Cache 'db\trivy.db'))) {
  Write-Error 'Vulnerability database not downloaded. Run scripts/trivy-update-db'; exit 2
}
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Target = (Resolve-Path -LiteralPath $Target).Path
$Out = (Resolve-Path -LiteralPath $Out).Path
$Cache = (Resolve-Path -LiteralPath $Cache).Path

$Container = "audit-scan-trivy-acc-$PID-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
$dockerArgs = @(
  'run', '--rm', '--name', $Container,
  '--network', 'none', '--read-only', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--pids-limit', '256', '--memory', '1g', '--cpus', '1',
  '--user', '65532:65532',
  '--tmpfs', '/tmp:rw,nosuid,size=512m',
  '-v', "$($Target):/scan:ro",
  '-v', "$($Cache):/db-ro:ro",
  '-v', "$($Out):/out",
  '--mount', 'type=volume,target=/work',  # per-scan scratch volume (removed by --rm) for the private DB copy; see scan.sh
  $Image
)

# Quote every argument so paths with spaces survive Start-Process.
$argLine = ($dockerArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
$proc = Start-Process -FilePath 'docker' -ArgumentList $argLine -NoNewWindow -PassThru
$null = $proc.Handle # cache the handle so ExitCode is readable after exit

if (-not $proc.WaitForExit($Timeout * 1000)) {
  & docker rm -f $Container 2>$null | Out-Null
  try { $proc.Kill() } catch { }
  Write-Error "trivy exceeded ${Timeout}s wall-clock limit"
  exit 124
}
exit $proc.ExitCode
