# PowerShell twin of test-semgrep-rules.sh: `semgrep --test` for rules/semgrep in the sandboxed semgrep image.
# Usage: scripts\test-semgrep-rules.ps1
# Requires: docker and the image audit-scanner-semgrep:local. Env: SCANNER_IMAGE_SEMGREP.
# The exact CLI form is not verified against the pinned semgrep version (see the .sh header).
$ErrorActionPreference = 'Continue'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Image = if ($env:SCANNER_IMAGE_SEMGREP) { $env:SCANNER_IMAGE_SEMGREP } else { 'audit-scanner-semgrep:local' }
$Rules = Join-Path $RepoRoot 'rules\semgrep'
$Tests = Join-Path $Rules 'tests'
if (-not (Test-Path -LiteralPath $Rules)) { Write-Error "rules dir missing: $Rules"; exit 2 }
if (-not (Test-Path -LiteralPath (Join-Path $Rules 'api-routes'))) { Write-Error "api-routes rules dir missing"; exit 2 }
if (-not (Test-Path -LiteralPath (Join-Path $Tests 'api-routes'))) { Write-Error "api-routes tests dir missing"; exit 2 }
if (-not (Test-Path -LiteralPath $Tests)) { Write-Error "tests dir missing: $Tests (see docs/rules-authoring.md)"; exit 2 }

# No wall-clock wrapper on Windows: stop the container manually if it hangs.
function Invoke-SemgrepSuite([string]$Label, [string]$Config, [string]$TestsDir) {
  Write-Host "== semgrep --test: $Label"
  & docker run --rm `
    --network none --read-only --cap-drop ALL --security-opt no-new-privileges `
    --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532 `
    --tmpfs /tmp:rw,nosuid,size=256m `
    -v "${Rules}:/rules:ro" `
    --entrypoint semgrep `
    $Image `
    --test --metrics=off --disable-version-check --config $Config $TestsDir | Out-Host
  return $LASTEXITCODE
}

# NOTE: `semgrep --validate` exits 2 for ANY config in semgrep 1.95 (valid or not), so validation uses --strict
# (any invalid rule makes the scan fail with rc 7) with the rule folder as its own (harmless) target.
function Invoke-SemgrepValidate([string]$Label, [string]$Config) {
  Write-Host "== semgrep --validate: $Label"
  & docker run --rm `
    --network none --read-only --cap-drop ALL --security-opt no-new-privileges `
    --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532 `
    --tmpfs /tmp:rw,nosuid,size=256m `
    -v "${Rules}:/rules:ro" `
    --entrypoint semgrep `
    $Image `
    --strict --quiet --metrics=off --disable-version-check --config $Config $Config | Out-Host
  return $LASTEXITCODE
}

$overall = 0
function Set-Overall([int]$Code) { if ($script:overall -eq 0 -and $Code -ne 0) { $script:overall = $Code } }

Set-Overall (Invoke-SemgrepSuite 'all rules (rules/semgrep)' '/rules' '/rules/tests')
Set-Overall (Invoke-SemgrepSuite 'api-routes (Phase 2)' '/rules/api-routes' '/rules/tests/api-routes')

# Phase 3-7 rule folders: validate, then test, each on its own. Same layout as the .sh twin
# (<folder>/*.yml with <folder>/tests; breadth uses breadth/{java,go} with breadth/tests/{java,go}).
# rules/fix-templates is JSON data tested by apps/api fix-templates.spec.ts, not here.
foreach ($f in 'auth','errors','reliability','ai-security','test-audit') {
  if (-not (Test-Path -LiteralPath (Join-Path $Rules "$f/tests"))) { Write-Error "rule tests dir missing: $f"; exit 2 }
  Set-Overall (Invoke-SemgrepValidate $f "/rules/$f")
  Set-Overall (Invoke-SemgrepSuite "$f (Phase 3-7)" "/rules/$f" "/rules/$f/tests")
}
foreach ($f in 'java','go') {
  if (-not ((Test-Path -LiteralPath (Join-Path $Rules "breadth/$f")) -and (Test-Path -LiteralPath (Join-Path $Rules "breadth/tests/$f")))) { Write-Error "breadth/$f rules or tests dir missing"; exit 2 }
  Set-Overall (Invoke-SemgrepValidate "breadth/$f" "/rules/breadth/$f")
  Set-Overall (Invoke-SemgrepSuite "breadth/$f (Phase 3-7)" "/rules/breadth/$f" "/rules/breadth/tests/$f")
}
exit $overall
