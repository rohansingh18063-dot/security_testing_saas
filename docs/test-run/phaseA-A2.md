A2: adapter routing + mergeSecretFindings implemented in workers/scanners/semgrep/src/adapter.ts; tests added
- Adapter: CWE-798 semgrep findings now moduleId 06 (rule id kept, fixed mask evidence). New exports: toSecretsFinding, secretRuleSlug, isHardcodedSecretFinding, mergeSecretFindings.
- Merge: same file + overlapping line -> one finding with gitleaks identity (scanner/ruleId/fingerprint unchanged), higher confidence and severity, both rule ids in description. Single-engine findings never dropped.
- Fingerprint (fp1 = module, rule, file, index): gitleaks findings unchanged. Semgrep-only secrets change identity once (01/rules.x.y -> 06/semgrep-y): old 01 finding resolves, new 06 appears.
- Tests: scanners 141 passed (8 new, 1 updated); audit-worker 882 passed, 4 skipped; typecheck both clean.
- NOT wired (outside ownership): workers/audit-worker/src/runners/appsec.ts still forces moduleId '01' on post and secrets.ts does not call mergeSecretFindings.
