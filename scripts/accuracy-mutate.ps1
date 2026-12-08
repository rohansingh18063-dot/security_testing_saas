# Mutation robustness run for module 01 (semgrep), B5. Generated report: docs\accuracy\generated\mutation-report.md
# Usage: scripts\accuracy-mutate.ps1 [-SkipGenerate]
# Requires: docker, image audit-scanner-semgrep:local, pnpm, python on PATH (optional: only for Python files), `pnpm install` done.
# Mutants are written to .cache\mutants (git-ignored). Scan outputs: .cache\mutants\_scan\<kind>\. DEV cases only; holdout code is stripped.
param([switch]$SkipGenerate)
$ErrorActionPreference = 'Continue'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Mut = Join-Path $RepoRoot '.cache\mutants'
$Work = Join-Path $RepoRoot '.accuracy-out\mutate'
$Report = Join-Path $RepoRoot 'docs\accuracy\generated\mutation-report.md'
New-Item -ItemType Directory -Force -Path $Work, (Split-Path $Report) | Out-Null

if (-not $SkipGenerate) {
  & pnpm --filter '@audit/accuracy-harness' exec tsx src/mutate/cli.ts generate --repo $RepoRoot --out $Mut
  if ($LASTEXITCODE -eq 2) { Write-Host 'generate failed'; exit 2 }
  if ($LASTEXITCODE -eq 1) { Write-Host 'WARNING: some mutants failed the syntax check (see report)' }
}

# Same rule set as scripts\accuracy-appsec.ps1: rules\semgrep\js-ts and python only.
$RulesTmp = Join-Path $Work '_rules'
if (Test-Path -LiteralPath $RulesTmp) { Remove-Item -Recurse -Force -LiteralPath $RulesTmp }
New-Item -ItemType Directory -Force -Path $RulesTmp | Out-Null
Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'rules\semgrep') -Directory | Where-Object { $_.Name -in 'js-ts','python' } | ForEach-Object { Copy-Item -Recurse -LiteralPath $_.FullName -Destination $RulesTmp }
$env:SEMGREP_RULES_DIR = $RulesTmp

$failed = 0
$kinds = Get-ChildItem -LiteralPath $Mut -Directory | Where-Object { $_.Name -notin '_gt','_scan' } | Sort-Object Name
foreach ($k in $kinds) {
  $out = Join-Path $Mut "_scan\$($k.Name)"
  if (Test-Path -LiteralPath $out) { Remove-Item -Recurse -Force -LiteralPath $out }
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Write-Host "== $($k.Name)"
  & (Join-Path $RepoRoot 'scripts\run-scanner.ps1') semgrep $k.FullName $out
  if ($LASTEXITCODE -ne 0) { Write-Host "scan FAILED: $($k.Name)"; $failed = 1; continue }
  $raw = Join-Path $out 'semgrep.json'
  if (-not (Test-Path -LiteralPath $raw)) { Write-Host "no semgrep.json: $($k.Name)"; $failed = 1; continue }
  # Encoded (base64/hex) mutant strings look like secrets to the normalizer's safety gate, which then refuses the whole file.
  # Scoring needs only rule, file and line, so the matched-code text is dropped first; the gate still runs on what remains.
  $clean = Join-Path $out 'semgrep.nosnippet.json'
  & pnpm --filter '@audit/accuracy-harness' exec tsx src/mutate/cli.ts sanitize --raw $raw --out $clean
  & pnpm --filter '@audit/accuracy-harness' exec tsx src/run-normalize.ts --scanner semgrep --raw $clean --root $k.FullName --out (Join-Path $out 'normalized.json')
  if ($LASTEXITCODE -ne 0) { Write-Host "normalize FAILED or refused: $($k.Name)"; $failed = 1 }
}

& pnpm --filter '@audit/accuracy-harness' exec tsx src/mutate/cli.ts report --mutants $Mut --out $Report --json (Join-Path $Work 'robustness.json')
Write-Host "report: $Report"
exit $failed
