# Runs every module's accuracy script (06, 05, 01), combines results (Wilson 95% CI + N) and applies floors.json.
# Usage: scripts\accuracy-all.ps1 [-Check]   (-Check: exit 1 when a measured row is below its floor)
# Output: docs\accuracy\generated\accuracy-all.json and accuracy-all.md (generated; do not hand-edit).
# A module whose script fails is listed as NOT MEASURED; it is never filled in with an old number.
param([switch]$Check)
$ErrorActionPreference = 'Continue'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$OutDir = Join-Path $RepoRoot 'docs\accuracy\generated'
$Floors = Join-Path $RepoRoot 'tools\accuracy-harness\floors.json'
$env:ACCURACY_REPORT_DIR = Join-Path $RepoRoot '.accuracy-out/reports'
New-Item -ItemType Directory -Force -Path $OutDir, $env:ACCURACY_REPORT_DIR | Out-Null

$cliArgs = @()
foreach ($spec in @(@('06', 'accuracy-secrets.ps1', 'secrets'), @('05', 'accuracy-deps.ps1', 'deps'), @('01', 'accuracy-appsec.ps1', 'appsec'))) {
  $id = $spec[0]; $script = $spec[1]; $work = Join-Path $RepoRoot ".accuracy-out\$($spec[2])"
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
  Write-Host "== module $id ($script)"
  & (Join-Path $PSScriptRoot $script)
  if ($LASTEXITCODE -ne 0) {
    Write-Host "module $id script exited non-zero"
    $cliArgs += @('--failed', "$id=script exited non-zero (see its log; fixtures without a result are missing from this module)")
  }
  $cliArgs += @('--module', "$id=$work")
}

& pnpm --filter '@audit/accuracy-harness' exec tsx src/combine-cli.ts @cliArgs --floors $Floors --out-json (Join-Path $OutDir 'accuracy-all.json') --out-md (Join-Path $OutDir 'accuracy-all.md')
$rc = $LASTEXITCODE
Write-Host "results: $OutDir\accuracy-all.json and accuracy-all.md"
if ($rc -eq 2) { exit 2 }
if ($rc -eq 1 -and $Check) { exit 1 }
exit 0
