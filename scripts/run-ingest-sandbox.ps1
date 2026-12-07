# Run the ingest validator sandbox on one ZIP (PowerShell twin of run-ingest-sandbox.sh).
# Usage: scripts\run-ingest-sandbox.ps1 <zip-file> <work-dir>
# Env overrides: INGEST_SANDBOX_TIMEOUT_SECONDS (default 120), INGEST_SANDBOX_IMAGE, DOCKER_BIN.
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Zip,
  [Parameter(Mandatory = $true, Position = 1)][string]$Work
)
$ErrorActionPreference = 'Stop'

$Docker = if ($env:DOCKER_BIN) { $env:DOCKER_BIN } else { 'docker' }
$Timeout = if ($env:INGEST_SANDBOX_TIMEOUT_SECONDS) { [int]$env:INGEST_SANDBOX_TIMEOUT_SECONDS } else { 120 }
$Image = if ($env:INGEST_SANDBOX_IMAGE) { $env:INGEST_SANDBOX_IMAGE } else { 'audit-ingest-sandbox:local' }

if (-not (Test-Path -LiteralPath $Zip -PathType Leaf)) { Write-Error "zip not found: $Zip"; exit 2 }
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Zip = (Resolve-Path -LiteralPath $Zip).Path
$Work = (Resolve-Path -LiteralPath $Work).Path

$Container = "audit-ingest-$PID-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"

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
  '-v', "$($Zip):/in/upload.zip:ro",
  '-v', "$($Work):/out",
  $Image
)

# Quote every argument so paths with spaces survive Start-Process.
$argLine = ($dockerArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
$proc = Start-Process -FilePath $Docker -ArgumentList $argLine -NoNewWindow -PassThru
$null = $proc.Handle # cache the handle so ExitCode is readable after exit

if (-not $proc.WaitForExit($Timeout * 1000)) {
  # Wall-clock limit hit: kill the container itself, not just the CLI.
  & $Docker rm -f $Container 2>$null | Out-Null
  try { $proc.Kill() } catch { }
  Write-Error "ingest sandbox exceeded ${Timeout}s wall-clock limit"
  exit 124
}
exit $proc.ExitCode
