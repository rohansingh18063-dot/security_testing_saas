# Build the scanner images: audit-scanner-<name>:local from workers/scanners/<name>/Dockerfile.
# Usage: scripts/build-scanner-images.ps1 [name ...]
#   default: gitleaks trivy semgrep quality gitleaks-git github-clone
#   quality      -> audit-scanner-quality:local   (modules 09 and 10; needs network at build time for npm)
#   gitleaks-git -> audit-scanner-gitleaks-git:local  (git-history mode, Dockerfile.git in the gitleaks folder)
#   github-clone -> audit-github-clone:local      (workers/github-clone, GitHub ingest clone step)
#   Phase 5b live images (opt-in, NOT in the default list; need network at build time):
#   live-lighthouse live-zap live-axe live-k6 -> audit-live-<tool>:local (workers/live-runner/<folder>)
#   Phase 4a sandbox image (opt-in, NOT in the default list; Mode B stays disabled and gate G4 applies):
#   sandbox      -> audit-sandbox-run:local (infra/sandbox/image/Dockerfile, target run, context = repo root)
# Build context is the scanner's own folder (gitleaks COPYs gitleaks.toml from it).
# Needs network access (pulls base images). Not run by the sprint build.
param([string[]]$Names = @('gitleaks', 'trivy', 'semgrep', 'quality', 'gitleaks-git', 'github-clone'))
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
foreach ($name in $Names) {
  $extra = @()
  switch ($name) {
    'gitleaks-git' {
      $dir = Join-Path $repoRoot 'workers/scanners/gitleaks'
      $file = Join-Path $dir 'Dockerfile.git'
      $tag = 'audit-scanner-gitleaks-git:local'
    }
    'github-clone' {
      $dir = Join-Path $repoRoot 'workers/github-clone'
      $file = Join-Path $dir 'Dockerfile'
      $tag = 'audit-github-clone:local'
    }
    { $_ -in 'live-lighthouse', 'live-zap', 'live-axe', 'live-k6' } {
      $folder = @{ 'live-lighthouse' = 'lighthouse'; 'live-zap' = 'zap'; 'live-axe' = 'playwright-axe'; 'live-k6' = 'k6' }[$name]
      $dir = Join-Path $repoRoot "workers/live-runner/$folder"
      $file = Join-Path $dir 'Dockerfile'
      $tag = "audit-$name`:local"
    }
    'sandbox' {
      $dir = $repoRoot
      $file = Join-Path $repoRoot 'infra/sandbox/image/Dockerfile'
      $tag = 'audit-sandbox-run:local'
      $extra = @('--target', 'run')
    }
    default {
      $dir = Join-Path $repoRoot "workers/scanners/$name"
      $file = Join-Path $dir 'Dockerfile'
      $tag = "audit-scanner-$name`:local"
    }
  }
  if (-not (Test-Path $file)) {
    Write-Error "no Dockerfile for scanner: $name"
    exit 2
  }
  Write-Host "Building $tag"
  # Windows PowerShell 5.1 turns docker's stderr progress into terminating errors under 'Stop'.
  $ErrorActionPreference = 'Continue'
  docker build @extra -t $tag -f $file $dir
  $buildExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($buildExit -ne 0) { exit $buildExit }
}
