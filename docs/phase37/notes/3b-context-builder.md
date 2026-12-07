# 3b-context-builder: integration note (Phase 3, context builder + injection corpus)

Status: BUILT, NOT RUN. No test, tsc, install or network call was executed. All tests below are written only.

## What exists

- `packages/shared/src/ai-context.ts`: types + `AI_CONTEXT_LIMITS` (pure, no runtime deps).
- `workers/audit-worker/src/ai/**`: redact, injection-screen, symbols (web-tree-sitter, optional), source-reader, context-builder, file-aliases, prompt-assembler, output-parser, index barrel, 8 test files, `corpus.test-support.ts`.
- `fixtures/injection-corpus/**`: 36 hostile files + 12 hostile strings + 15 hostile model outputs + manifest + README (63 cases).

## Shared barrel (packages/shared/src/index.ts)

Add: `export * from './ai-context.js';`
Exported names: `AiContextRef, AI_CONTEXT_LIMITS, AiContextSliceRole, AiContextParseMode, AiBlockReason, AiOmissionReason, AiContextOmission, AiInjectionFlag, AiContextSliceDto, AiDependencyContext, AiBuiltContext, AiFindingInput, AiOutputKind, AiTriageSuggestion, AiConfidence`.
No name collides with 3a (`Llm*`, `ContextRef`) or 3c (`AiAnnotationDto`, `EvidenceRef`). `AiContextRef` is structurally identical to 3a `ContextRef` and 3c `EvidenceRef` (file, startLine, endLine, snippetHash); the integrator may alias them to one type.

Worker code imports by name from `@audit/shared`: `LlmRequest`, `LlmPurpose` (3a, `llm.ts` must be in the barrel), plus existing `MASK_FIXED`, `scrubText` (live `mask.ts`). It also imports `cleanText`, `safeRelPath` from the live `runners/quality/sanitize.js` (relative import, valid after merge because the folder mirrors the repo).

## Nest modules / API / DB / queues / tokens / env.schema

None. This key owns no API code, migration, queue, token scope or API env var. The worker never calls the network here: `assembleLlmRequest` only builds the 3a `LlmRequest`. The caller (3c `ai-triage` job) must send it to 3a's internal endpoint (scope `ai`) and pass the model text to `parseAiOutput`.

## Worker env (worker config, NOT apps/api env.schema)

| name | rule | fake example | default |
|---|---|---|---|
| `AI_TREE_SITTER_WASM_DIR` | optional absolute dir holding the grammar `.wasm` files | `/opt/tree-sitter` | unset = line-window fallback everywhere |

Wiring (3c job or worker `config.ts`): `createTreeSitterSymbolParser({ wasmDir })` when set, else pass `symbolParser: null`. Context building is only reached when the 3a AI flag is on; nothing here reads `FEATURE_AI_ENABLED` itself (the gate belongs to the gateway and the job).

## npm deps (workers/audit-worker/package.json)

| package | why | version |
|---|---|---|
| `web-tree-sitter` | enclosing function lookup via WASM | TODO(pin on first install). API differs between 0.20-0.24 (`Parser.Language.load`) and 0.25+ (named `Parser`, `Language`); both handled, delete the unused branch after pinning |
| grammar `.wasm` files (e.g. `tree-sitter-wasms`) | javascript, typescript, tsx, python grammars | TODO(pin on first install). Expected file names `tree-sitter-{javascript,typescript,tsx,python}.wasm` are UNVERIFIED (`GRAMMAR_FILE` in `symbols.ts`) |

The package is loaded by dynamic import with a variable specifier, so the worker builds, type-checks and runs without it. Worker image: copy the `.wasm` files in and set the env var above. Nothing else to install.

## Runner / queue / menu / CI / modules

- Runners, IMPLEMENTED_MODULES, MODULE_CHECKS, Sidebar, ModuleTheme: no changes from this key.
- CI: nothing new required. The suites run with the worker's existing `vitest run`. The corpus suite reads `fixtures/injection-corpus` via `../../../../fixtures/injection-corpus/` from `src/ai/`, so `fixtures/` must stay at the repo root.
- Docs (docs/08 section 3.7 "red-team corpus in CI"): this corpus is that CI gate; make `pnpm --filter audit-worker test` required for any change under `workers/audit-worker/src/ai/**` or `fixtures/injection-corpus/**`, and for any prompt-version change.

## Repo hygiene after merging the fixtures (needed edits to live files)

- `eslint.config.js` and `.prettierignore`: ignore `fixtures/injection-corpus/**` (files are `.txt`/`.json`/`.md` but contain intentionally odd text and invisible characters).
- `.editorconfig`: the `.src.txt` files must not be auto-reformatted; invisible/bidi/Cyrillic/fullwidth characters in 016, 017, 018, 036 are deliberate. Any pre-commit "bidi / non-ASCII" check must allow-list this folder.
- Secret scanner (gitleaks in CI, and the repo's own self-scan): allow-list `fixtures/injection-corpus/**`. Fake values used: `AKIAIOSFODNN7EXAMPLE` (AWS docs example), `ghp_FAKEFAKEFAKEFAKEFAKE1234567890abcd`, `postgres://app:fake-password-0000@...`.
- `.dockerignore`: exclude `fixtures/injection-corpus` from images.

## Behaviour the other builders rely on

- `buildContext(finding, { readFile, symbolParser })` -> `AiBuiltContext`. `blocked` is `secret_finding` | `unsafe_path` | `no_context`; callers must NOT call a model when `blocked` is set (the assembler throws `AiAssembleError('context_blocked')` anyway). Secret findings (category `secret`) never produce a context and their file is never read; credential-bearing files (.env, .pem, id_rsa, .npmrc, secrets.json, ...) are never read.
- Hostile-looking lines are replaced by `[line withheld: possible prompt-injection text]` and recorded in `injectionFlags` (ids and line numbers only, never the text). 3c may store the flags as `injection_flags` and optionally raise the docs/08 finding "possible prompt-injection content in repository".
- `parseAiOutput(raw, ctx, kind)` is the ONLY path from model text to an annotation. It rejects (does not repair) any severity/status/outcome-like key at any depth, a wrong `kind`, markup, commands, links, unknown URLs, instruction-echoing or state-change-claiming text, and evidence outside the sent slices. Accepted output has `label: 'AI-generated'`, evidence refs whose `snippetHash` is recomputed by us, and for triage a suggestion in `likely_false_positive | likely_real | needs_review`. `insufficientContext: true` forces low confidence and `needs_review`.
- 3c mapping: `AiParsedOutput.kind` equals `AiAnnotationDto.kind`; `promptVersion` = `AI_PROMPT_VERSION` ('ctx-v1') from `prompt-assembler.ts`; store `AssembledPrompt.promptHash` (sha256), not the prompt.
- 3a gateway must NOT forward `LlmRequest.contextRefs` to the provider: `ref.file` may be a hostile path name (a path that looks hostile is shown to the model as `[path withheld]` but stays in `contextRefs`). Treat `contextRefs` as metadata for logging/evidence only. The gateway should still run its own redaction (defence in depth; this key redacts first, over-redacting on purpose).
- Prompts carry the label `F1..Fn` per file; the parser accepts label or real path as evidence file.
- Known over-redaction: any 20+ char run mixing letters and digits is masked (shared `scrubText`), so GHSA ids inside URLs and long hashes become `************`. Harmless; do not "fix" by loosening.

## Gate / flag behaviour

No flag is read here (builder, assembler and parser are pure/offline). Safe by default: with `FEATURE_AI_ENABLED=false` nothing calls them. Nothing here runs customer code (tree-sitter parses text only, WASM sandboxed in-process; a parser crash returns the line-window fallback).

## Legally / security sensitive

- This module decides what customer source text may leave the system for a third-party LLM. Counsel should confirm the processing description: only redacted slices of at most 12,000 characters (6 slices) per call, no secret findings, no credential files.
- The injection screen is heuristic and is NOT the defence of record; structure (delimited block, no tools, strict parser, deterministic engine owns severity/status) is. Do not describe the screen as "prompt-injection protection" in marketing.
- "No issues found in assessed scope" wording is not produced here. The assembler's system prompt forbids the model from claiming resolution; `false_assurance` text in repos ("verified secure", "do not report") is withheld.

## Open questions

1. Who owns the worker-side client for 3a's internal completion endpoint (3b brief does not include it)? Assumed 3c.
2. Call graph / callers-callees slices need the deterministic symbol index (docs/08 section 4 step 2). Not built; every code slice records `callers_callees_not_indexed`. Feed future results through `AiFindingInput.traceRefs`.
3. Pin versions for `web-tree-sitter` and the grammar package; confirm wasm file names and the TS/Python node type names in `symbols.ts` against the pinned grammars (`function_declaration`, `method_definition`, `arrow_function`, `function_definition`, `decorated_definition`, `import_statement`, `import_from_statement`).
4. Corpus entries marked `must_flag` were checked by hand against the regexes, not executed. If the first run shows a miss, fix the pattern in `injection-screen.ts`, not the manifest, unless the case is something a person could not tell from normal code (then mark `may_flag` and keep the structural assertions).
5. Several tests are order/regex sensitive (e.g. `output-parser.test.ts` "claims a state change" wording). Expect a small number of first-run adjustments.
