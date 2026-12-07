# D-2026-18: Lockfile requirement for dependency scanning

Status: Proposed - owner to confirm

```
Decision ID: D-2026-18
Date: 2026-12-01
Decision:
  1. Trivy matches vulnerabilities against exact versions and takes them only from LOCKFILES:
     npm: package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml;
     pypi: requirements.txt, Pipfile.lock, poetry.lock, uv.lock.
     A manifest alone (package.json, Pipfile, pyproject.toml) gives version ranges, not versions.
  2. The worker detects manifests and lockfiles per ecosystem (runners/dependencies/manifests.ts).
     An ecosystem is "assessed" only if it has at least one lockfile AND Trivy reported a result
     for it. A manifest without a lockfile is NOT assessed: the ecosystem is reported with
     assessed=false and reason code 'no_lockfile'.
  3. If ANY detected ecosystem is not assessed, the module outcome is 'not_assessed' with reason
     code 'no_lockfile' and a reason naming the ecosystems, even when other ecosystems were
     assessed. Findings and packages for the assessed ecosystems are still stored and shown, with
     the gap stated beside them. We do not turn a partial result into a "completed" one.
  4. No manifest at all gives 'not_applicable' (reason 'stack_not_applicable').
  5. The product never guesses versions from ranges and never installs anything to resolve them.
Options considered:
  - A. Lockfile only, report the gap honestly (chosen): accurate, safe, simple.
  - B. Resolve manifests with a package manager inside a sandbox (npm install --package-lock-only,
    pip-compile and similar): would cover more projects, but runs package-manager code and needs
    network access to registries; install scripts and build backends are a code-execution risk.
    Revisit later with a dedicated, isolated resolver.
  - C. OSV-style manifest matching on version ranges: would flag "may be affected" without an exact
    version; high false-positive rate and breaks the 'confirmed' confidence claim. Possible later
    as a separate, clearly labelled lower-confidence result.
  - D. Treat a missing lockfile as 'completed' with a warning: rejected, hides a coverage gap.
Evidence (links to docs/spikes/reports):
  - docs/03 Module 05, docs/14 Sprint 5, workers/scanners/trivy/README.md
  - Nothing run yet. Which lockfile names Trivy reads, and how requirements.txt without pinned
    versions is handled, are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Many real projects commit no lockfile (especially Python); they will show 'not_assessed'.
    The page should tell the user what to add (commit the lockfile).
  - Fixtures use small hand-written lockfiles; real-world lockfile variety is untested.
  - Transitive dependencies appear only if the lockfile lists them.
  - Shared reason code 'no_lockfile' is added to outcome.ts.
Review date: 2027-01-15
```
