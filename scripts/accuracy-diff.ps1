# Differential run (B5): semgrep CWE-798 rules vs gitleaks over the vuln-* and safe-* fixtures.
# Usage: scripts\accuracy-diff.ps1
# Requires: docker, images audit-scanner-semgrep:local and audit-scanner-gitleaks:local, pnpm.
# Output: docs\accuracy\generated\differential-report.md (worklist of disagreements, not accuracy claims). Raw outputs: .cache\diff\<fixture>\
# Raw scanner files stay under .cache (git-ignored). The report contains only file, line and rule id: no code text, no secret values.
$ErrorActionPreference = 'Continue'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $RepoRoot '.cache\diff'
$Report = Join-Path $RepoRoot 'docs\accuracy\generated\differential-report.md'
New-Item -ItemType Directory -Force -Path $Work, (Split-Path $Report) | Out-Null

# Rules that carry CWE-798 metadata: js-ts, python and the top-level files of auth (js-auth-session.yml). Tests/samples in auth are not mounted.
$RulesTmp = Join-Path $Work '_rules'
if (Test-Path -LiteralPath $RulesTmp) { Remove-Item -Recurse -Force -LiteralPath $RulesTmp }
New-Item -ItemType Directory -Force -Path $RulesTmp, (Join-Path $RulesTmp 'auth') | Out-Null
Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'rules\semgrep') -Directory | Where-Object { $_.Name -in 'js-ts','python' } | ForEach-Object { Copy-Item -Recurse -LiteralPath $_.FullName -Destination $RulesTmp }
Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'rules\semgrep\auth') -File -Filter '*.yml' | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $RulesTmp 'auth') }
$env:SEMGREP_RULES_DIR = $RulesTmp

$failed = 0
$fixtures = Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'fixtures') -Directory |
  Where-Object { $_.Name -like 'vuln-*' -or $_.Name -like 'safe-*' } | Sort-Object Name
foreach ($fx in $fixtures) {
  $out = Join-Path $Work $fx.Name
  if (Test-Path -LiteralPath $out) { Remove-Item -Recurse -Force -LiteralPath $out }
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Write-Host "== $($fx.Name)"
  & (Join-Path $RepoRoot 'scripts\run-scanner.ps1') semgrep $fx.FullName $out
  if ($LASTEXITCODE -ne 0) { Write-Host "semgrep FAILED: $($fx.Name)"; $failed = 1; Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $out 'semgrep.json'); continue }
  & (Join-Path $RepoRoot 'scripts\run-scanner.ps1') gitleaks $fx.FullName $out
  if ($LASTEXITCODE -ne 0) { Write-Host "gitleaks FAILED: $($fx.Name)"; $failed = 1; Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $out 'gitleaks.json') }
}

& pnpm --filter '@audit/accuracy-harness' exec tsx src/diff/cli.ts --work (Join-Path $Work '.') --fixtures (Join-Path $RepoRoot 'fixtures') --out $Report
Write-Host "report: $Report"
exit $failed
