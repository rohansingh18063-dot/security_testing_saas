# Phase A rerun progress
- started; docker up, images present (gitleaks, semgrep, trivy)
- (1a) corpus runner re-run: dev 63/68 recall, holdout 24/27, 1 dev FP (same as A3); block written. Edited accuracy-secrets.ps1 to preserve corpus block
- (1b) accuracy-secrets.ps1 ran (6 fixtures, 0 failures); report now has corpus block + fixture-level section (first ps1 run overwrote the block before the glue edit; restored by re-running corpus --write-report)
- (2a) accuracy-appsec.ps1 ran: 6 fixtures, 0 scanner failures; combining next
- (2b) appsec combined: all N=61 prec 44/61, recall 44/102; A4 scorer re-run on fresh outputs 26/88 class-matched (30 in A4: JWT rules in rules/semgrep/auth not mounted by ps1). Note added to phase1-baseline-summary.md
- (3) deps ps1 rc=0; infra ps1 first run rc=0 (36 scans, matches A5: dockerfile 10/12, k8s 10/11 tp11, terraform 5/6, compose 0/9, actions 0/5)
- (4) accuracy-all.ps1 rc=0, wrote generated/accuracy-all.{json,md}
- (5a) floors.json updated: 01 0.58/0.32; 05, 06 null (N=9); others null
- (5b) floors check on fresh results: PASS (rc 0); forced precision floor 0.9 -> FLOOR FAILED rc 1. Done.
