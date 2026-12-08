# Phase B, task B5 (mutation and differential) progress

- started: read harness (wilson/rows/match/cli), appsec script, fixtures. Design: line-edit engine with exact old->new line maps; JS/TS via typescript AST, Python via local python ast helper.
- (code) mutate engine, facts-js/py, plan, generate, robustness, report, cli written; typecheck next
- (tests) mutate unit tests written and passing (line mapping per kind, exec-equivalence JS/Py, generate, robustness math); scan of 13 variant sets running via accuracy-mutate.ps1 (log .accuracy-out/mutate.log)
- (diff) src/diff compare/cli/tests done (6 tests); scripts/accuracy-diff.ps1 written, run after mutation scans finish (avoid parallel docker load)
- (run) accuracy-mutate.ps1: 13 variant sets scanned (identity + 11 kinds + combo), 676 mutant files, 0 syntax failures (JS/TS via typescript parser, Python via local python 3.13.7 ast), 22 holdout blocks stripped, 76 dev cases. encode-strings first failed normalization (safety gate refused base64-looking snippets); fixed by dropping matched-code text before normalizing (sanitize subcommand), then report regenerated.
- (finding) csrf cases lost under comments/dead-code were line drift (finding 4+ lines from the label after inserted lines), now reported as near misses; strict and near-miss-as-kept columns both shown.
- (run) accuracy-diff.ps1: 6 fixtures, semgrep CWE-798 vs gitleaks: 1 agree, 0 only-A, 8 only-B (all 8 carry module 06 ground-truth labels). No second code engine exists in the repo images.
- harness tests: 142 pass (13 files; 84 baseline + 58 new). Typecheck clean. Outputs: docs/accuracy/generated/{mutation,differential}-report.md; mutants in .cache/mutants (git-ignored).
- no edits to other harness files (no cli.ts change needed: subcommands live in mutate/cli.ts and diff/cli.ts).
