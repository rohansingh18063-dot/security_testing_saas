#!/usr/bin/env bash
# Build the scanner images: audit-scanner-<name>:local from workers/scanners/<name>/Dockerfile.
# Usage: scripts/build-scanner-images.sh [name ...]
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
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ "$#" -gt 0 ]; then NAMES=("$@"); else NAMES=(gitleaks trivy semgrep quality gitleaks-git github-clone); fi

for name in "${NAMES[@]}"; do
  case "$name" in
    gitleaks-git)
      dir="$REPO_ROOT/workers/scanners/gitleaks"; file="$dir/Dockerfile.git"; tag="audit-scanner-gitleaks-git:local" ;;
    github-clone)
      dir="$REPO_ROOT/workers/github-clone"; file="$dir/Dockerfile"; tag="audit-github-clone:local" ;;
    live-lighthouse) dir="$REPO_ROOT/workers/live-runner/lighthouse"; file="$dir/Dockerfile"; tag="audit-live-lighthouse:local" ;;
    live-zap) dir="$REPO_ROOT/workers/live-runner/zap"; file="$dir/Dockerfile"; tag="audit-live-zap:local" ;;
    live-axe) dir="$REPO_ROOT/workers/live-runner/playwright-axe"; file="$dir/Dockerfile"; tag="audit-live-axe:local" ;;
    live-k6) dir="$REPO_ROOT/workers/live-runner/k6"; file="$dir/Dockerfile"; tag="audit-live-k6:local" ;;
    sandbox)
      dir="$REPO_ROOT"; file="$REPO_ROOT/infra/sandbox/image/Dockerfile"; tag="audit-sandbox-run:local"
      [ -f "$file" ] || { echo "no Dockerfile for sandbox" >&2; exit 2; }
      echo "Building $tag"
      docker build --target run -t "$tag" -f "$file" "$dir"
      continue ;;
    *)
      dir="$REPO_ROOT/workers/scanners/$name"; file="$dir/Dockerfile"; tag="audit-scanner-$name:local" ;;
  esac
  [ -f "$file" ] || { echo "no Dockerfile for scanner: $name" >&2; exit 2; }
  echo "Building $tag"
  docker build -t "$tag" -f "$file" "$dir"
done
