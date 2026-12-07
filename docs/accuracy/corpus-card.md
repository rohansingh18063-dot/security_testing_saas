# Corpus card

What we measure against, how it was built, and where it is biased. Figures are from `phase1-baseline-summary.md` and the Phase A reports in `docs/test-run/phaseA-A*.md`.

## Rules for every corpus

- Dev and holdout. Cases can carry `split: dev|holdout`. Rules, regexes and category maps may be tuned against dev cases only. Holdout cases are scored, never used to change a rule. A case with no split field is treated as dev and shown as "dev (default)", so it is not a held-out number.
- Holdout is only as clean as the process. Secrets corpus: the gitleaks change used dev gaps only and holdout recall did not move (24 of 27 before and after, A3). Infra: the Trivy-id to category map was written after all 36 scans had been looked at once, so holdout independence there is weak (infra-baseline.md). AppSec new cases: rules were not tuned on any of them.
- Ground truth first. For the new AppSec fixtures each ground-truth line number is written at the same moment as the code, so they cannot drift (A4). Run `node scripts/validate-fixtures.mjs` after any change.
- Never mix modules. Each figure belongs to one module; the harness no longer prints a mixed overall row (A1).

## Corpora

| Corpus | Module | Contents | Built how | Split | Real or synthetic |
|---|---|---|---|---|---|
| Old fixtures: `fixtures/vuln-*` and `safe-*` (express-shop, flask-notes, next-blog) | 01, 05, 06, 13 | 3 vulnerable apps with 38 planted issues, 3 safe twins with 24 look-alikes (path-to-accuracy.md section 1) | Hand-written by the team | none (dev by default) | Synthetic |
| Secrets corpus `fixtures/secrets-corpus` | 06 | 163 cases: 95 positive, 68 negative | `manifest.json` holds recipes; `synthesize.mjs` builds token-shaped values at run time, so no provider token literal is committed (also avoids GitHub push protection) | 114 dev, 49 holdout | Synthetic |
| New AppSec cases in `vuln-*/.../cases/` and safe twins | 01 | 88 vulnerable and 88 safe, 17 classes: JS 37, TS/TSX 17, Python 34 per side; 17 vulnerable cases are indirect | Written together with ground truth; same code shape in the safe twin with the fix applied | 52 of 176 holdout | Synthetic |
| Infra fixtures `fixtures/infra-*` | 13 | 30 fixtures: 3 vulnerable and 3 safe each for Dockerfile, Compose, Kubernetes, Terraform, GitHub Actions | Hand-written; truth generated; split in `fixtures/infra-meta/splits.json` (suffix -3 is holdout) | 1 of 3 per format | Synthetic |
| Dependency lockfiles | 05 | 9 vulnerable packages in npm and pip lockfiles, plus bumped safe pins | Hand-written lockfiles (`fixtures/LOCKFILES.md`) | none | Synthetic |
| Injection corpus `fixtures/injection-corpus` | AI layer | 36 files, 12 strings, 15 hostile outputs | Hand-written | none | Synthetic; pass/fail tests, not precision or recall |

There is no real-world corpus yet. Public benchmarks and a blind, independently labelled set are planned in path-to-accuracy.md (Phase C and section 4).

## Known biases

- Same authors. The fixtures, the ground truth and the rules were written by the same team. A rule that matches the team's idea of a vulnerability will match the team's fixtures. Expect lower numbers on other people's code.
- Synthetic secrets. They look like real tokens but are not issued by any provider, so provider-side validation and real-world entropy and context are not tested.
- Tiny N. Several rows have 3 to 12 cases, so the 95% interval spans tens of points (for example 9 of 9 gives a lower bound of 0.70).
- Regex-shaped, mostly direct code. Indirect variants are 17 of 88 AppSec cases. Obfuscated secrets (split, concatenated, base64) are 8 positives that are out of reach for regex scanners.
- Labelling choices. For infra, the mapping from Trivy check ids to truth categories is a human choice (`fixtures/infra-meta/category-map.json`) and changes every infra number. For AppSec the A4 "detected" rule requires the finding's CWE to match; rules without CWE metadata can never count.
- Languages. AppSec covers JS, TS and Python only. The schema language enum allows only those; infra fixtures use `typescript` as a placeholder.
- Gaps by design. Missing rate limit (CWE-770) and missing authorization (VN-007) are not fixtures a pattern rule can decide.
- Moving targets. Trivy results change with the DB date; semgrep results with rule changes. Record versions with every run.

## How to add a case

1. Pick the module and class. If a rule cannot in principle see it, say so in the ground truth instead of leaving it out.
2. Write the vulnerable file and its safe twin together, then record the ground-truth line number from the same script or step. Do not label after looking at scanner output.
3. Set `split` before the first scan. Make roughly a third holdout. Do not move a case from holdout to dev to make a number look better.
4. Secrets: add a recipe to the corpus manifest; never commit a realistic provider token. Dev-only changes to `gitleaks.toml`.
5. Run `node scripts/validate-fixtures.mjs`, then `scripts/accuracy-all.ps1` (or `.sh` outside Git Bash on Windows). Re-run twice if any scanner timed out; discard runs with timeouts.
6. Commit the corpus change and the regenerated report together. Never lower a floor in `tools/accuracy-harness/floors.json` to make a run pass.
