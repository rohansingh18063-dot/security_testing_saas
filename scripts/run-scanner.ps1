# Sandboxed scanner runner (PowerShell twin of run-scanner.sh).
# Usage: scripts\run-scanner.ps1 <scanner: semgrep|gitleaks|trivy> <target-dir> <output-dir>
# Env overrides: SCANNER_TIMEOUT_SECONDS (default 300), SCANNER_IMAGE, TRIVY_CACHE_DIR.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('semgrep', 'gitleaks', 'trivy')][string]$Scanner,
  [Parameter(Mandatory = $true, Position = 1)][string]$Target,
  [Parameter(Mandatory = $true, Position = 2)][string]$Out
)
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Timeout = if ($env:SCANNER_TIMEOUT_SECONDS) { [int]$env:SCANNER_TIMEOUT_SECONDS } else { 300 }
$Image = if ($env:SCANNER_IMAGE) { $env:SCANNER_IMAGE } else { "audit-scanner-$($Scanner):local" }
$TrivyCache = if ($env:TRIVY_CACHE_DIR) { $env:TRIVY_CACHE_DIR } else { Join-Path $RepoRoot '.cache\trivy' }

if (-not (Test-Path -LiteralPath $Target -PathType Container)) { Write-Error "target dir not found: $Target"; exit 2 }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Target = (Resolve-Path -LiteralPath $Target).Path
$Out = (Resolve-Path -LiteralPath $Out).Path

$Container = "audit-scan-$Scanner-$PID-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"

$dockerArgs = @(
  'run', '--rm',
  '--name', $Container,
  '--network', 'none',
  '--read-only',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--pids-limit', '256',
  '--memory', '1g',
  '--cpus', '1',
  '--user', '65532:65532',
  '--tmpfs', "/tmp:rw,nosuid,size=$(if ($Scanner -eq 'trivy') { '512m' } else { '256m' })",
  '-v', "$($Target):/scan:ro",
  '-v', "$($Out):/out"
)

switch ($Scanner) {
  'semgrep' {
    $rules = if ($env:SEMGREP_RULES_DIR) { $env:SEMGREP_RULES_DIR } else { Join-Path $RepoRoot 'rules\semgrep' }
    if (-not (Test-Path -LiteralPath $rules -PathType Container)) { Write-Error "rules dir missing: $rules"; exit 2 }
    $dockerArgs += @('-v', "$($rules):/rules:ro")
  }
  'trivy' {
    if (-not (Test-Path -LiteralPath $TrivyCache -PathType Container)) {
      Write-Error "trivy DB cache missing: $TrivyCache (run scripts\trivy-update-db.ps1 first)"; exit 2
    }
    $TrivyCache = (Resolve-Path -LiteralPath $TrivyCache).Path
    # The wrapper image (workers/scanners/trivy/scan.sh) expects the DB cache read-only at /db-ro and
    # copies it into the 512m /tmp tmpfs (set above); it passes its own offline flags.
    $dockerArgs += @('-v', "$($TrivyCache):/db-ro:ro")
  }
}
$dockerArgs += $Image

# Quote every argument so paths with spaces survive Start-Process.
$argLine = ($dockerArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
$proc = Start-Process -FilePath 'docker' -ArgumentList $argLine -NoNewWindow -PassThru
$null = $proc.Handle # cache the handle so ExitCode is readable after exit

if (-not $proc.WaitForExit($Timeout * 1000)) {
  # Wall-clock limit hit: kill the container itself, not just the CLI.
  & docker rm -f $Container 2>$null | Out-Null
  try { $proc.Kill() } catch { }
  Write-Error "scanner '$Scanner' exceeded ${Timeout}s wall-clock limit"
  exit 124
}
exit $proc.ExitCode
