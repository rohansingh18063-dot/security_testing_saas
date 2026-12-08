# Phase B final progress
- started
- (1) accuracy-appsec.ps1 rc=0, 6 fixtures, no scanner failure (safe-fixture gate failures are harness verdicts, not scanner failures)
- (2) accuracy-all.ps1 rc=0; 01 all: P 95/104=0.91 [0.84,0.95], R 95/102=0.93 [0.87,0.97]; holdout P 24/24, R 24/26
- (3) accuracy-infra.ps1 rc=0, accuracy-t2.ps1 -Label after -Report rc=0 (first call without -Label failed, parameter mandatory); t2-baseline.md and infra-baseline.md regenerated
- (4) floors.json: 01 precision 0.78 recall 0.74; others null. Check on fresh results rc=0; forced 01 precision 0.95 -> FLOOR FAILED rc=1. accuracy-all.{json,md} re-emitted from same scan outputs with new floors
- (5) loaded accuracy-all.json with --git-sha 361eeb8 (HEAD; tree dirty): 19 of 19 inserted; DB summary query as audit_app returns latest rows for 01/05/06 (01 all 95/9/7). Live GET /v1/accuracy/summary on :4000 returned 404 unauthenticated (running API predates module, not restarted)
- (6) docs updated: phase1-baseline-summary.md, path-to-accuracy.md section 7 (Phase B status). Done.
