# T2 rule packs (Phase 3d): auth, errors, reliability, ai-security, test-audit

One folder per module under `rules/semgrep/`, mounted read-only at `/rules` by that module's runner only
(the semgrep image entrypoint is `--config /rules`). This README covers all five folders.

| Folder | Module | Languages | Files |
|---|---|---|---|
| `auth/` | 02 AuthN/Z | JS/TS, Python | `js-auth-jwt`, `js-auth-session`, `js-auth-routes`, `py-auth` |
| `errors/` | 11 Errors and logging | JS/TS, Python | `js-errors`, `py-errors` |
| `reliability/` | 19 Reliability | JS/TS, Python | `js-reliability`, `py-reliability` |
| `ai-security/` | 20 AI/LLM security | JS/TS, Python | `js-ai-security`, `py-ai-security` |
| `test-audit/` | 12 Test audit (static) | JS/TS, Python | `js-test-audit`, `py-test-audit` |

## Conventions (differences from the module 01 packs are deliberate)

- Rules are grouped several per file, one file per module and language, instead of one rule per file. Each file has a
  test file with the same base name in `tests/` (`js-auth-jwt.yml` -> `tests/js-auth-jwt.js`) using `// ruleid:` and
  `// ok:` (Python: `# ruleid:` / `# ok:`) markers, at least two of each per rule. Run, per folder:
  `semgrep --test --config rules/semgrep/auth rules/semgrep/auth/tests`. NOT RUN YET.
- Every rule id starts with `t2-`. The AppSec adapter (module 01) must skip these ids (see the integration note), and the
  T2 runner ignores any id without the prefix.
- `metadata.title` is the plain-language finding title. `metadata.hypothesis: true` marks pattern-shaped leads: the runner
  caps them at `low` severity and `potential` confidence and appends "a person has to check it".
- Test files are excluded inside the rules for modules 02/11/19/20 (`paths.exclude`), and again by the runner for
  directories named `tests`, `fixtures`, `e2e` and similar. Module 12 rules do NOT exclude tests: they are its subject.
- Original rules written from scratch (Doc 13 section 1 Q2). Nothing is copied from vendor or community packs.
- Static analysis only: customer code is never run. No rule needs a network, key or provider.
- Evidence: the runner drops the matched line for CWE-532/798/522/312/200 rules and masks every other snippet.

Ground truth proposals for the fixtures: `GROUND-TRUTH-T2.md` (same folder).
