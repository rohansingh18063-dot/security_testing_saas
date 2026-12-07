# Accuracy baseline summary (current, 2026-12-07)

This replaces the 2026-12-01 summary, whose figures (module 01 precision 0.67 on vuln-next-blog, 0.81 overall, recall 0.93) came from 14 planted issues and are no longer the current numbers. Read `how-to-read.md` first and `corpus-card.md` for what each corpus is.

Every figure below is copied from a named file. Intervals are 95% Wilson intervals. "N" is the count behind the figure (precision N = TP + FP, recall N = TP + FN). "dev" means rules may have been tuned on those cases; "holdout" means they were not. "not measured" means no corpus or run exists.

## Per module

| Module | Method and versions | Corpus | Split | Precision [95% CI] N | Recall [95% CI] N | Source |
|---|---|---|---|---|---|---|
| 06 Secrets (fixtures) | gitleaks 8.21.2 | 6 old fixtures, 9 planted secrets | dev (default, no split field) | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 | generated/accuracy-all.md |
| 06 Secrets (corpus) | gitleaks 8.21.2 + 2 new rules (audit-env-unquoted-credential, audit-url-userinfo-password) | 163 synthetic cases (95 positive, 68 negative) | dev, 114 cases | 0.98 [0.92, 1.00] N=64 (computed here from 63 TP, 1 FP) | 0.93 [0.84, 0.97] N=68 (63 of 68) | test-run/phaseA-A3.md |
| 06 Secrets (corpus) | same | same | holdout, 49 cases | 1.00 [0.86, 1.00] N=24 (computed here: 24 TP, 0 FP) | 0.89 [0.72, 0.96] N=27 (24 of 27) | test-run/phaseA-A3.md |
| 05 Dependencies | trivy 0.58.1, DB 2026-12-01 | 6 old fixtures, 9 vulnerable packages | dev (default) | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 | generated/accuracy-all.md |
| 01 AppSec (all) | semgrep 1.95.0 with our rules | 6 old fixtures (14 issues) + 88 new vulnerable cases and 88 safe twins | dev + holdout | 0.72 [0.60, 0.82] N=61 | 0.43 [0.34, 0.53] N=102 | generated/accuracy-all.md |
| 01 AppSec | same | same | dev | 0.67 [0.53, 0.78] N=51 | 0.45 [0.34, 0.56] N=76 | generated/accuracy-all.md |
| 01 AppSec | same | same | holdout | 1.00 [0.72, 1.00] N=10 | 0.38 [0.22, 0.57] N=26 | generated/accuracy-all.md |
| 01 AppSec (new cases only, class-matched) | semgrep 1.95.0, detection requires a rule whose CWE matches the labelled class | 88 vulnerable, 88 safe, 17 classes | dev 21 of 62, holdout 9 of 26 | not given; 7 class-tagged rules fired on safe twins | 30 of 88 = 0.34 [0.25, 0.44] (interval from A4 report) | test-run/phaseA-A4.md |
| 13 Infra, Dockerfile | trivy config 0.58.1 | 3 vuln + 3 safe, 12 truth issues | suffix -3 is holdout (infra-meta/splits.json) | 10/10 = 1.00 [0.72, 1.00] | 10/12 = 0.83 [0.55, 0.95] | infra-baseline.md |
| 13 Infra, Dockerfile (6 old fixtures) | same | 6 truth issues | dev | 6/9 = 0.67 [0.35, 0.88] | 6/6 = 1.00 [0.61, 1.00] | infra-baseline.md |
| 13 Infra, Kubernetes | same | 3 + 3, 11 issues | same rule | 11/17 = 0.65 [0.41, 0.83] | 10/11 = 0.91 [0.62, 0.98] | infra-baseline.md |
| 13 Infra, Terraform | same | 3 + 3, 6 issues | same rule | 5/6 = 0.83 [0.44, 0.97] | 5/6 = 0.83 [0.44, 0.97] | infra-baseline.md |
| 13 Infra, Docker Compose | same | 3 + 3, 9 issues | same rule | no trials (0 findings) | 0/9 = 0.00 [0.00, 0.30] | infra-baseline.md |
| 13 Infra, GitHub Actions | same | 3 + 3, 5 issues | same rule | no trials (0 findings) | 0/5 = 0.00 [0.00, 0.43] | infra-baseline.md |
| 02, 03, 04, 07 to 12, 14 to 21 | none | none | none | not measured | not measured | path-to-accuracy.md section 1 (module 03 has a hand count of routes only, not scored by the harness) |

Infra precision is "true positives / (true positives + findings on safe fixtures)". Findings on vulnerable fixtures that match no truth issue (48) are not counted as false positives; a strict count that does is in infra-baseline.md.

## What these numbers say

- Module 06 on the old fixtures is 9 of 9, but those fixtures were used to tune `gitleaks.toml`, so that is a pipeline check, not a performance claim. The 163-case corpus is the better number: recall 87 of 95 in total (computed here), with 8 known misses in split, concatenated or base64-wrapped secrets that a regex scanner cannot match (test-run/phaseA-A3.md). The corpus manifest holds recipes only; no provider token literal is committed.
- Module 01 detects 30 of 88 new vulnerable cases. 9 of 17 classes have zero recall: path traversal, CSRF, XXE, NoSQL injection, TLS verification disabled, weak randomness, prototype pollution, hardcoded crypto key, mass assignment. Direct variants 26 of 71, indirect variants (helper, alias, template string) 4 of 17 (test-run/phaseA-A4.md). The rules were not tuned on these cases, so the dev and holdout gap (21/62 vs 9/26) is noise, not overfitting. Missing rate limit (CWE-770) has no fixtures because no rule can see an absent limiter.
- Module 01 precision differs by method: the harness counts 17 false positives of 61 findings (harness rule: same file, within 3 lines); the A4 class-matched count found 7 class-tagged rule firings on the 88 safe twins. Both are in the cited files; they answer different questions and are not merged here.
- Why 17 vs 7 (re-measured 2026-12-08, same fixtures): the harness 17 counts any finding from the js-ts and python rule dirs on a look-alike line, whatever its class, across all look-alikes (old and new). Re-scoring the A4 safe twins alone with the A4 scorer gives 13 twins with any non-noise rule within 3 lines but only 7 with a rule whose CWE matches the labelled class; the remaining 4 of the 17 are not A4 twins (by subtraction). The harness run also mounts only rules/semgrep/js-ts and python, so JWT rules (rules/semgrep/auth) are out of scope there: class-matched detection on re-score is 26 of 88, versus 30 of 88 in A4, which ran all rule dirs (the 4 missing are the JWT class).
- Module 13 sees Dockerfile, Kubernetes and Terraform partly and sees nothing in Compose or GitHub Actions: 0 findings on every Compose and Actions fixture. The runner still reports those files as scanned, so a clean module 13 result on a Compose-only or Actions-only repo says nothing about those settings.
- Module 05 is 9 of 9 on hand-written lockfiles for npm and pip only. Results move with the Trivy DB date.

## Gates and floors

- Release gate from docs/10 section 3: precision at least 0.8 and safe-fixture false positives at most 5% per fixture (tools/accuracy-harness/src/gates.ts). The old fixture gate verdicts are not re-stated here; module 01 precision on the combined corpus is 0.72, below 0.8.
- Regression floors (tools/accuracy-harness/floors.json, enforced by the harness check mode): 06 at 0.95 precision and 0.95 recall, 05 at 0.95 and 0.95, 01 at 0.67 precision and 0.38 recall (measured minus 0.05). All other modules have no floor. The floors sit on the old 9-case fixtures for 05 and 06, so they only catch regressions on those cases; the 163-case secrets corpus and the infra fixtures are not under a floor yet. Module 01 floors were set while the corpus was being extended and should be re-baselined (floors.json note).
- Last check run: PASS, no measured row below its floor (generated/accuracy-all.md).

## Known problems with these runs

- docs/accuracy/secrets-baseline.md currently shows "Scanner run FAILED" for the old fixtures; the corpus block described in test-run/phaseA-A3.md is not in the file now. The file is regenerated by scripts/accuracy-secrets.* and was overwritten by a run that failed (Git Bash on Windows mangles docker paths and creates `fixtures/*;C` directories, test-run/phaseA-A1.md). The corpus figures above come from the A3 report; re-run `node fixtures/secrets-corpus/run-corpus.mjs --write-report` and use the .ps1 scripts on Windows.
- Module 01 and module 06 duplicate reporting: the semgrep adapter now routes CWE-798 findings to module 06 and merges with gitleaks (test-run/phaseA-A2.md), but the audit worker is not wired to it (`runners/appsec.ts` still forces module 01, `secrets.ts` does not call `mergeSecretFindings`). In a real audit a hard-coded secret can still appear twice.
- The AppSec timeouts seen on one run under CPU load mean any run with scanner timeouts must not be used for scoring (test-run/phaseA-A4.md).

## Older caveats that still hold

- Module 05 scores per package; extra advisories on a matched package are not false positives.
- Fixture lockfiles are hand-written; safe-* pins were bumped to versions the DB lists no advisory on.
- Fixtures are written by the same team as the rules (see corpus-card.md).
