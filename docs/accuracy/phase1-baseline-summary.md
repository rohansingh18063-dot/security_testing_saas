# Accuracy baseline summary (current, 2026-12-08, after Phase B)

Phase B (2026-12-08) replaced the module 01 rows and added modules 02, 11, 19, 20 and 12; the Phase A module 01 figures are kept in the "Phase A (superseded)" line under the table. This replaces the 2026-12-01 summary, whose figures (module 01 precision 0.67 on vuln-next-blog, 0.81 overall, recall 0.93) came from 14 planted issues and are no longer the current numbers. Read `how-to-read.md` first and `corpus-card.md` for what each corpus is.

Every figure below is copied from a named file. Intervals are 95% Wilson intervals. "N" is the count behind the figure (precision N = TP + FP, recall N = TP + FN). "dev" means rules may have been tuned on those cases; "holdout" means they were not. "not measured" means no corpus or run exists.

## Per module

| Module | Method and versions | Corpus | Split | Precision [95% CI] N | Recall [95% CI] N | Source |
|---|---|---|---|---|---|---|
| 06 Secrets (fixtures) | gitleaks 8.21.2 | 6 old fixtures, 9 planted secrets | dev (default, no split field) | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 | generated/accuracy-all.md |
| 06 Secrets (corpus) | gitleaks 8.21.2 + 2 new rules (audit-env-unquoted-credential, audit-url-userinfo-password) | 163 synthetic cases (95 positive, 68 negative) | dev, 114 cases | 0.98 [0.92, 1.00] N=64 (computed here from 63 TP, 1 FP) | 0.93 [0.84, 0.97] N=68 (63 of 68) | test-run/phaseA-A3.md |
| 06 Secrets (corpus) | same | same | holdout, 49 cases | 1.00 [0.86, 1.00] N=24 (computed here: 24 TP, 0 FP) | 0.89 [0.72, 0.96] N=27 (24 of 27) | test-run/phaseA-A3.md |
| 05 Dependencies | trivy 0.58.1, DB 2026-12-01 | 6 old fixtures, 9 vulnerable packages | dev (default) | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 | generated/accuracy-all.md |
| 01 AppSec (all) | semgrep 1.95.0, js-ts + python rules after B1a/B1b | 6 fixtures, 102 vulnerable cases (76 dev, 26 holdout) | dev + holdout | 0.91 [0.84, 0.95] N=104 (95 TP, 9 FP) | 0.93 [0.87, 0.97] N=102 (95 of 102) | generated/accuracy-all.md |
| 01 AppSec | same | same | dev | 0.89 [0.80, 0.94] N=80 (71 TP, 9 FP) | 0.93 [0.86, 0.97] N=76 (71 of 76) | generated/accuracy-all.md |
| 01 AppSec | same | same | holdout (see peeking disclosure in path-to-accuracy.md section 6 (Phase B status)) | 1.00 [0.86, 1.00] N=24 | 0.92 [0.76, 0.98] N=26 (24 of 26) | generated/accuracy-all.md |
| 01 AppSec, javascript | same | same | dev / holdout | dev 0.86 [0.71, 0.94] N=35; holdout 1.00 [0.72, 1.00] N=10 | dev 1.00 [0.89, 1.00] N=30; holdout 0.91 [0.62, 0.98] N=11 | generated/accuracy-all.md |
| 01 AppSec, python | same | same | dev / holdout | dev 0.89 [0.73, 0.96] N=28; holdout 1.00 [0.70, 1.00] N=9 | dev 0.86 [0.69, 0.95] N=29; holdout 0.90 [0.60, 0.98] N=10 | generated/accuracy-all.md |
| 01 AppSec, typescript | same | same | dev / holdout | dev 0.94 [0.73, 0.99] N=17; holdout 1.00 [0.57, 1.00] N=5 | dev 0.94 [0.73, 0.99] N=17; holdout 1.00 [0.57, 1.00] N=5 | generated/accuracy-all.md |
| 13 Infra, Dockerfile | trivy config 0.58.1 | 3 vuln + 3 safe, 12 truth issues | suffix -3 is holdout (infra-meta/splits.json) | 10/10 = 1.00 [0.72, 1.00] | 10/12 = 0.83 [0.55, 0.95] | infra-baseline.md |
| 13 Infra, Dockerfile (6 old fixtures) | same | 6 truth issues | dev | 6/9 = 0.67 [0.35, 0.88] | 6/6 = 1.00 [0.61, 1.00] | infra-baseline.md |
| 13 Infra, Kubernetes | same | 3 + 3, 11 issues | same rule | 11/17 = 0.65 [0.41, 0.83] | 10/11 = 0.91 [0.62, 0.98] | infra-baseline.md |
| 13 Infra, Terraform | same | 3 + 3, 6 issues | same rule | 5/6 = 0.83 [0.44, 0.97] | 5/6 = 0.83 [0.44, 0.97] | infra-baseline.md |
| 13 Infra, Docker Compose | same | 3 + 3, 9 issues | same rule | no trials (0 findings) | 0/9 = 0.00 [0.00, 0.30] | infra-baseline.md |
| 13 Infra, GitHub Actions | same | 3 + 3, 5 issues | same rule | no trials (0 findings) | 0/5 = 0.00 [0.00, 0.43] | infra-baseline.md |
| 02 AuthN/Z (T2 rules) | semgrep 1.95.0, rules/semgrep/auth | 24 vulnerable, 25 safe look-alikes | holdout (8 vulnerable) | 1.00 [0.34, 1.00] (2/2) | 0.25 [0.07, 0.59] (2 of 8) | test-run/phaseB-B4.md, t2-baseline.md |
| 02 AuthN/Z | same | same | all splits | 1.00 [0.82, 1.00] (18/18) | 0.75 [0.55, 0.88] (18 of 24) | t2-baseline.md |
| 11 Errors and logging | semgrep, rules/semgrep/errors | 19 vulnerable, 23 safe | holdout (5) | n/a (no findings) | 0.00 [0.00, 0.43] (0 of 5) | t2-baseline.md |
| 11 Errors and logging | same | same | all splits | 1.00 [0.78, 1.00] (14/14) | 0.74 [0.51, 0.88] (14 of 19) | t2-baseline.md |
| 19 Reliability | semgrep, rules/semgrep/reliability | 17 vulnerable, 18 safe | holdout (5) | 0.67 [0.21, 0.94] (2/3) | 0.40 [0.12, 0.77] (2 of 5) | t2-baseline.md |
| 19 Reliability | same | same | all splits | 0.93 [0.70, 0.99] (14/15) | 0.82 [0.59, 0.94] (14 of 17) | t2-baseline.md |
| 20 AI/LLM security | semgrep, rules/semgrep/ai-security | 21 vulnerable, 21 safe | holdout (6) | 1.00 [0.44, 1.00] (3/3) | 0.50 [0.19, 0.81] (3 of 6) | t2-baseline.md |
| 20 AI/LLM security | same | same | all splits | 0.95 [0.75, 0.99] (18/19) | 0.86 [0.65, 0.95] (18 of 21) | t2-baseline.md |
| 12 Test audit | semgrep, rules/semgrep/test-audit | 16 vulnerable, 17 safe | holdout (5) | 1.00 [0.34, 1.00] (2/2) | 0.40 [0.12, 0.77] (2 of 5) | t2-baseline.md |
| 12 Test audit | same | same | all splits | 1.00 [0.77, 1.00] (13/13) | 0.81 [0.57, 0.93] (13 of 16) | t2-baseline.md |
| 03, 04, 07 to 10, 14 to 18, 21 | none | none | none | not measured | not measured | path-to-accuracy.md section 1 (module 03 has a hand count of routes only, not scored by the harness) |

Phase A (superseded) module 01 figures, before B1a/B1b: all precision 0.72 [0.60, 0.82] N=61, recall 0.43 [0.34, 0.53] N=102; dev 0.67 / 0.45; holdout precision 1.00 N=10, recall 0.38 [0.22, 0.57] N=26; class-matched new cases 30 of 88 (test-run/phaseA-A4.md). T2 dev recall is 100% in every module because the rules were fitted to dev misses; read the holdout rows. T2 recall is scored by scripts/accuracy-t2.ps1 (own scorer), not by accuracy-all.

Infra precision is "true positives / (true positives + findings on safe fixtures)". Findings on vulnerable fixtures that match no truth issue (48) are not counted as false positives; a strict count that does is in infra-baseline.md.

## What these numbers say

- Module 06 on the old fixtures is 9 of 9, but those fixtures were used to tune `gitleaks.toml`, so that is a pipeline check, not a performance claim. The 163-case corpus is the better number: recall 87 of 95 in total (computed here), with 8 known misses in split, concatenated or base64-wrapped secrets that a regex scanner cannot match (test-run/phaseA-A3.md). The corpus manifest holds recipes only; no provider token literal is committed.
- Module 01 after Phase B: 95 of 102 vulnerable cases detected (recall 0.93), 9 false positives on 104 findings. Dev rules were written from the vulnerability classes and tuned on dev, so the dev figures are fitted; holdout is 24 of 26 recall with N=26 (CI 0.76 to 0.98) and 24 of 24 precision with N=24 (CI 0.86 to 1.00). The holdout was not clean: B1a printed holdout TP/FN totals after its dev run (no case content, no rule changed afterwards), see path-to-accuracy.md section 6 (Phase B status). Per-class recall after the final rules was not tabulated; JWT rules (rules/semgrep/auth) are not mounted by accuracy-appsec.ps1.
- Mutation robustness (B5, dev cases only, rules mid-edit at the time): rule hits survive reformat, quotes, comments, dead code and template-concat, but rename-locals keeps 0.67 [0.52, 0.79] (30/45 touched cases), alias-imports 0.75, and the combination of all mutations keeps 0.48 [0.36, 0.61] (27/56). Rules that hard-code identifiers such as `req` break on rename; taint mode is needed. See generated/mutation-report.md.
- Module 13 sees Dockerfile, Kubernetes and Terraform partly and sees nothing in Compose or GitHub Actions: 0 findings on every Compose and Actions fixture. The runner still reports those files as scanned, so a clean module 13 result on a Compose-only or Actions-only repo says nothing about those settings.
- Module 05 is 9 of 9 on hand-written lockfiles for npm and pip only. Results move with the Trivy DB date.

## Gates and floors

- Release gate from docs/10 section 3: precision at least 0.8 and safe-fixture false positives at most 5% per fixture (tools/accuracy-harness/src/gates.ts). The old fixture gate verdicts are not re-stated here; module 01 precision on the combined corpus is now 0.91 point estimate (CI lower bound 0.84), above 0.8; the three safe fixtures still print harness gate failures (safe-express-shop 3, safe-flask-notes 1, safe-next-blog 1 findings) because the safe-fixture false-positive rule is per fixture.
- Regression floors (tools/accuracy-harness/floors.json, enforced by the harness check mode): module 01 precision 0.78 and recall 0.74 (more conservative of the dev and holdout Wilson lower bounds, minus 0.02; holdout N is 24 and 26, below 30, so the bound is wide). 05 and 06 (N=9) and 02, 11, 19, 20, 12 (every metric N < 30) have no floor. The 163-case secrets corpus, the T2 modules and the infra fixtures are scored by their own scripts and are not under a floor yet.
- Last check run: PASS, no measured row below its floor (generated/accuracy-all.md).

## Known problems with these runs

- docs/accuracy/secrets-baseline.md currently shows "Scanner run FAILED" for the old fixtures; the corpus block described in test-run/phaseA-A3.md is not in the file now. The file is regenerated by scripts/accuracy-secrets.* and was overwritten by a run that failed (Git Bash on Windows mangles docker paths and creates `fixtures/*;C` directories, test-run/phaseA-A1.md). The corpus figures above come from the A3 report; re-run `node fixtures/secrets-corpus/run-corpus.mjs --write-report` and use the .ps1 scripts on Windows.
- Module 01 and module 06 duplicate reporting: the semgrep adapter now routes CWE-798 findings to module 06 and merges with gitleaks (test-run/phaseA-A2.md), but the audit worker is not wired to it (`runners/appsec.ts` still forces module 01, `secrets.ts` does not call `mergeSecretFindings`). In a real audit a hard-coded secret can still appear twice.
- The AppSec timeouts seen on one run under CPU load mean any run with scanner timeouts must not be used for scoring (test-run/phaseA-A4.md).

## Older caveats that still hold

- Module 05 scores per package; extra advisories on a matched package are not false positives.
- Fixture lockfiles are hand-written; safe-* pins were bumped to versions the DB lists no advisory on.
- Fixtures are written by the same team as the rules (see corpus-card.md).
