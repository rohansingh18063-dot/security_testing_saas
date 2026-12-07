# Run the ClamAV scan container over an extracted tree (PowerShell twin of run-clamav.sh).
# Usage: scripts\run-clamav.ps1 <tree-dir> <out-dir>
# Env overrides: CLAMAV_TIMEOUT_SECONDS (default 300), CLAMAV_IMAGE, CLAMAV_DB_DIR, DOCKER_BIN.
# The DB must exist first: scripts\clamav-update-db.ps1.
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Tree,
  [Parameter(Mandatory = $true, Position = 1)][string]$Out
)
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Docker = if ($env:DOCKER_BIN) { $env:DOCKER_BIN } else { 'docker' }
$Timeout = if ($env:CLAMAV_TIMEOUT_SECONDS) { [int]$env:CLAMAV_TIMEOUT_SECONDS } else { 300 }
$Image = if ($env:CLAMAV_IMAGE) { $env:CLAMAV_IMAGE } else { 'audit-clamav:local' }
$Db = if ($env:CLAMAV_DB_DIR) { $env:CLAMAV_DB_DIR } else { Join-Path $RepoRoot '.cache\clamav-db' }

if (-not (Test-Path -LiteralPath $Tree -PathType Container)) { Write-Error "tree dir not found: $Tree"; exit 2 }
if (-not (Test-Path -LiteralPath $Db -PathType Container)) {
  Write-Error "ClamAV DB missing: $Db (run scripts\clamav-update-db.ps1 first)"; exit 2
}
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Tree = (Resolve-Path -LiteralPath $Tree).Path
$Out = (Resolve-Path -LiteralPath $Out).Path
$Db = (Resolve-Path -LiteralPath $Db).Path

$Container = "audit-clamav-$PID-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"

$dockerArgs = @(
  'run', '--rm',
  '--name', $Container,
  '--network', 'none',
  '--read-only',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--pids-limit', '128',
  '--memory', '1g',
  '--memory-swap', '1g',
  '--cpus', '1',
  '--user', '65532:65532',
  '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
  '-v', "$($Tree):/scan:ro",
  '-v', "$($Db):/db:ro",
  '-v', "$($Out):/out",
  $Image
)

$argLine = ($dockerArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
$proc = Start-Process -FilePath $Docker -ArgumentList $argLine -NoNewWindow -PassThru
$null = $proc.Handle

if (-not $proc.WaitForExit($Timeout * 1000)) {
  & $Docker rm -f $Container 2>$null | Out-Null
  try { $proc.Kill() } catch { }
  Write-Error "clamav scan exceeded ${Timeout}s wall-clock limit"
  exit 124
}
exit $proc.ExitCode
