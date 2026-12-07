# D-2026-28: Code quality (09) and Architecture (10) modules

Status: Proposed - owner to confirm

```
Decision ID: D-2026-28
Date: 2026-12-01
Decision:
  1. Module 09 (code quality) and module 10 (architecture) share ONE scanner image
     (workers/scanners/quality: dependency-cruiser, madge, TypeScript compiler API, all pinned inside
     the image). It runs on /scan read-only with no network, like the other scanners, and writes
     quality.json and architecture.json to /out. The scanned code is never executed.
  2. Only JavaScript and TypeScript are parsed for complexity and imports. Other languages get line
     counts only, and the UI says so. Findings are limited to quality.circular-dependency (low),
     quality.large-file (info, over 1000 lines) and quality.complex-function (low, estimated
     complexity over 25), always confidence "likely", fixed titles, no evidence.
  3. Architecture graphs (folders, modules, system) are capped at 2000 nodes and 10000 edges.
     Confirmed edges come from dependency-cruiser; inferred layer edges exist only in the folders
     diagram and are labelled "inferred".
  4. Outcomes: a failed tool is never "no issues". quality_metrics and quality_circular_deps pass only
     when the corresponding step ran; arch_graph is not_assessed when nothing could be assessed.
  5. Hostile text rule: every name, path and label from the repo is rendered as TEXT. Mermaid source is
     built with escaping, the rendered SVG goes through a sanitizer, and an edge list is always
     available as a non-diagram view. The scanner must not load repo-supplied .madgerc or
     .dependency-cruiser.js (explicit --config, empty cwd and HOME).
  6. Migration 0017 stores graphs and metrics per audit under row-level security. IMPLEMENTED_MODULES
     gains 09 and 10 only after their runners are registered and pass.
Options considered:
  - A. One pinned image with dependency-cruiser + madge + own metrics script (chosen): offline, JS/TS depth.
  - B. SonarQube or CodeClimate: broad, but heavy, server-based and licensing unchecked.
  - C. Language-agnostic tree-sitter metrics: wider reach, more build effort and pins.
  - D. Client-side diagram only (no stored graph): no history, harder to cap and sanitize.
Open decisions from the reviewers (phase2/INTEGRATION-PLAN.md section 5; numbers are the plan's):
  3. Worker truncation is lost for architecture graphs: 0017 has no truncated column, so a capped graph
     can look complete. Add a nullable column or accept the read-cap approximation.
Evidence (links to docs/spikes/reports):
  - docs/phase2/README.md, workers/scanners/quality, workers/audit-worker/src/runners/{quality,architecture}.ts,
    apps/api/src/architecture, apps/web/src/components/architecture
  - UNVERIFIED: base tag node:20.18.1-alpine3.20, pinned tool versions and CLI flags, dependency-cruiser
    default "no cache", the hostile-config check, the mermaid pin and option names (maxTextSize,
    maxEdges, htmlLabels), edge ids (L_n1_n2_0), and rendering under the strict CSP (adoptedStyleSheets).
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Generate and commit a package-lock.json for the quality image so the Dockerfile can use npm ci;
    pin the base image by digest after the first pull.
  - Complexity and file-size thresholds are our defaults, not a standard; label them as such.
  - The architecture page needs an accessibility and CSP check in a real browser.
Review date: 2027-01-15
```
