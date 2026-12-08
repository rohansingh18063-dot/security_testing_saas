# T2 modules (02, 11, 19, 20, 12) accuracy run: semgrep with each module's own rule folder over fixtures/t2-<module>-{vuln,safe}.
# Usage:
#   scripts\accuracy-t2.ps1 -Label before            # rules as committed at git HEAD (the pre-B4 rules)
#   scripts\accuracy-t2.ps1 -Label after -DevOnly    # working-tree rules; prints only the DEV split (tuning)
#   scripts\accuracy-t2.ps1 -Label after -Report     # final run: scores all splits and writes docs\accuracy\t2-baseline.md
# Requires: docker, image audit-scanner-semgrep:local, node. Work files: .accuracy-out\t2\<label>\
param(
  [Parameter(Mandatory = $true)][ValidateSet('before', 'after')][string]$Label,
  [switch]$DevOnly,
  [switch]$Report
)
$ErrorActionPreference = 'Continue'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $RepoRoot ".accuracy-out\t2\$Label"
$RulesTmp = Join-Path $Work '_rules'
if (Test-Path -LiteralPath $Work) { Remove-Item -Recurse -Force -LiteralPath $Work }
New-Item -ItemType Directory -Force -Path $Work | Out-Null

$modules = @(
  @{ slug = 'auth'; dir = 'auth' },
  @{ slug = 'errors'; dir = 'errors' },
  @{ slug = 'reliability'; dir = 'reliability' },
  @{ slug = 'ai'; dir = 'ai-security' },
  @{ slug = 'testaudit'; dir = 'test-audit' }
)

# One rules folder per module (mirrors the worker: only this module's rules are mounted). Rule tests are not copied.
foreach ($m in $modules) {
  $dest = Join-Path $RulesTmp $m.slug
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  if ($Label -eq 'before') {
    $tmpTar = Join-Path $Work "$($m.slug).tar"
    & git -C $RepoRoot archive --format=tar -o $tmpTar HEAD "rules/semgrep/$($m.dir)"
    $ex = Join-Path $Work "_x_$($m.slug)"
    New-Item -ItemType Directory -Force -Path $ex | Out-Null
    & tar -xf $tmpTar -C $ex
    Get-ChildItem -LiteralPath (Join-Path $ex "rules\semgrep\$($m.dir)") -Filter *.yml | Copy-Item -Destination $dest
  } else {
    Get-ChildItem -LiteralPath (Join-Path $RepoRoot "rules\semgrep\$($m.dir)") -Filter *.yml | Copy-Item -Destination $dest
  }
}

$failed = 0
foreach ($m in $modules) {
  foreach ($kind in 'vuln', 'safe') {
    $name = "t2-$($m.slug)-$kind"
    $out = Join-Path $Work $name
    New-Item -ItemType Directory -Force -Path $out | Out-Null
    $env:SEMGREP_RULES_DIR = Join-Path $RulesTmp $m.slug
    Write-Host "== $name"
    & (Join-Path $RepoRoot 'scripts\run-scanner.ps1') semgrep (Join-Path $RepoRoot "fixtures\$name") $out
    # semgrep exits 0 (no findings) or 1 (findings) in some versions; only a missing report is a failure here.
    if (-not (Test-Path -LiteralPath (Join-Path $out 'semgrep.json'))) { Write-Host "NO REPORT for $name (exit $LASTEXITCODE)"; $failed = 1 }
  }
}
if ($failed) { Write-Host 'scanner run incomplete; not scoring'; exit 1 }

$score = Join-Path $RepoRoot 'scripts\accuracy-t2-score.mjs'
if ($DevOnly) { & node $score score --label $Label --dev-only }
else { & node $score score --label $Label }
if ($Report) { & node $score report }
exit 0
