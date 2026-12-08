# Accuracy, all modules (generated)

Generated: 2026-12-08T11:48:48.779Z. Do not hand-edit.

Every row is one module (never mixed across modules). N is the denominator behind each figure: precision N = TP + FP, recall N = TP + FN. Intervals are 95% Wilson score intervals. Fixtures marked "default" had no split field and are treated as dev (rules may have been tuned on them), so these are not held-out numbers. A small N gives a wide interval; none of this means a scanned project is secure.

## Modules run

- 01: 6 fixture(s): safe-express-shop, safe-flask-notes, safe-next-blog, vuln-express-shop, vuln-flask-notes, vuln-next-blog; semgrep 1.95.0
- 05: 6 fixture(s): safe-express-shop, safe-flask-notes, safe-next-blog, vuln-express-shop, vuln-flask-notes, vuln-next-blog; trivy 0.58.1
- 06: 6 fixture(s): safe-express-shop, safe-flask-notes, safe-next-blog, vuln-express-shop, vuln-flask-notes, vuln-next-blog; gitleaks 8.21.2

## Precision and recall

| Module | Language | Split | TP | FP | FN | Precision [95% Wilson CI] N | Recall [95% Wilson CI] N |
|---|---|---|---|---|---|---|---|
| 01 | javascript | dev | 30 | 5 | 0 | 0.86 [0.71, 0.94] N=35 | 1.00 [0.89, 1.00] N=30 |
| 01 | javascript | holdout | 10 | 0 | 1 | 1.00 [0.72, 1.00] N=10 | 0.91 [0.62, 0.98] N=11 |
| 01 | python | dev | 25 | 3 | 4 | 0.89 [0.73, 0.96] N=28 | 0.86 [0.69, 0.95] N=29 |
| 01 | python | holdout | 9 | 0 | 1 | 1.00 [0.70, 1.00] N=9 | 0.90 [0.60, 0.98] N=10 |
| 01 | typescript | dev | 16 | 1 | 1 | 0.94 [0.73, 0.99] N=17 | 0.94 [0.73, 0.99] N=17 |
| 01 | typescript | holdout | 5 | 0 | 0 | 1.00 [0.57, 1.00] N=5 | 1.00 [0.57, 1.00] N=5 |
| 01 | **all** | dev | 71 | 9 | 5 | 0.89 [0.80, 0.94] N=80 | 0.93 [0.86, 0.97] N=76 |
| 01 | **all** | holdout | 24 | 0 | 2 | 1.00 [0.86, 1.00] N=24 | 0.92 [0.76, 0.98] N=26 |
| **01** | **all** | **all** | 95 | 9 | 7 | 0.91 [0.84, 0.95] N=104 | 0.93 [0.87, 0.97] N=102 |
| 05 | javascript | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 05 | python | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 05 | typescript | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 05 | **all** | dev (default) | 9 | 0 | 0 | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 |
| **05** | **all** | **all** | 9 | 0 | 0 | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 |
| 06 | javascript | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 06 | python | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 06 | typescript | dev (default) | 3 | 0 | 0 | 1.00 [0.44, 1.00] N=3 | 1.00 [0.44, 1.00] N=3 |
| 06 | **all** | dev (default) | 9 | 0 | 0 | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 |
| **06** | **all** | **all** | 9 | 0 | 0 | 1.00 [0.70, 1.00] N=9 | 1.00 [0.70, 1.00] N=9 |

## Floors

PASS: no measured row is below its floor.

| Module | Scope | Metric | Floor | Measured | N | Status |
|---|---|---|---|---|---|---|
| 10 | all | precision | none | not measured | - | no-floor |
| 10 | all | recall | none | not measured | - | no-floor |
| 11 | all | precision | none | not measured | - | no-floor |
| 11 | all | recall | none | not measured | - | no-floor |
| 12 | all | precision | none | not measured | - | no-floor |
| 12 | all | recall | none | not measured | - | no-floor |
| 13 | all | precision | none | not measured | - | no-floor |
| 13 | all | recall | none | not measured | - | no-floor |
| 14 | all | precision | none | not measured | - | no-floor |
| 14 | all | recall | none | not measured | - | no-floor |
| 15 | all | precision | none | not measured | - | no-floor |
| 15 | all | recall | none | not measured | - | no-floor |
| 16 | all | precision | none | not measured | - | no-floor |
| 16 | all | recall | none | not measured | - | no-floor |
| 17 | all | precision | none | not measured | - | no-floor |
| 17 | all | recall | none | not measured | - | no-floor |
| 18 | all | precision | none | not measured | - | no-floor |
| 18 | all | recall | none | not measured | - | no-floor |
| 19 | all | precision | none | not measured | - | no-floor |
| 19 | all | recall | none | not measured | - | no-floor |
| 20 | all | precision | none | not measured | - | no-floor |
| 20 | all | recall | none | not measured | - | no-floor |
| 21 | all | precision | none | not measured | - | no-floor |
| 21 | all | recall | none | not measured | - | no-floor |
| 01 | all | precision | 0.78 | 0.91 | 104 | pass |
| 01 | all | recall | 0.74 | 0.93 | 102 | pass |
| 02 | all | precision | none | not measured | - | no-floor |
| 02 | all | recall | none | not measured | - | no-floor |
| 03 | all | precision | none | not measured | - | no-floor |
| 03 | all | recall | none | not measured | - | no-floor |
| 04 | all | precision | none | not measured | - | no-floor |
| 04 | all | recall | none | not measured | - | no-floor |
| 05 | all | precision | none | 1.00 | 9 | no-floor |
| 05 | all | recall | none | 1.00 | 9 | no-floor |
| 06 | all | precision | none | 1.00 | 9 | no-floor |
| 06 | all | recall | none | 1.00 | 9 | no-floor |
| 07 | all | precision | none | not measured | - | no-floor |
| 07 | all | recall | none | not measured | - | no-floor |
| 08 | all | precision | none | not measured | - | no-floor |
| 08 | all | recall | none | not measured | - | no-floor |
| 09 | all | precision | none | not measured | - | no-floor |
| 09 | all | recall | none | not measured | - | no-floor |
