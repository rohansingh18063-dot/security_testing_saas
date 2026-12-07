# D-2026-34: AI triage, explanations and annotations (Phase 3b, 3c, 3e)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-34
Date: 2026-12-02
Decision:
  1. AI output is an ANNOTATION on a finding or audit (append-only table `ai_annotations`, migration 0022). It never changes finding severity or status and never changes a check outcome. This is a hard invariant with tests (ai-immutability).
  2. Every AI item is labelled AI-generated and links to evidence refs (file, lines, snippet hash). Web renders text only, never HTML.
  3. Untrusted repository content is treated as hostile: redaction, an injection screen, per-input random delimiter and canary, strict output parser that retries with only the field-level problem. A 63-case hostile corpus lives in fixtures/injection-corpus.
  4. The triage job is a finish hook (order 30) that enqueues with a 5 s delay; it stops on budget or `ai_disabled`.
  5. Prompt delimiter seed is derived from WORKER_TOKEN_SECRET (HMAC) so the response cache still works.
Options considered: Let AI downgrade or close findings (rejected: breaks the honesty rule of D-2026-12). Separate AI_PROMPT_SEED_SECRET vs reuse of the worker secret (reuse chosen for now, one-line change). Annotation retention by cascade vs own retention job (cascade).
Evidence (links to docs/spikes/reports): docs/phase37/notes/3b-context-builder.md, 3c-ai-triage.md, 3e-web-ai.md; plan C12, C13, C18, C30.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Needs 3a gateway and FEATURE_AI_ENABLED plus org opt-in. Web must gain the per-org opt-in checkbox and show 'AI is off for your organisation until you tick this' before AI can be turned on for any org (C12). Hook order 30 is shared with source-retention-zero: AI may then see metadata only (C18, acceptable). Update docs/08 section 3 and docs/10 with the corpus gate.
Open decisions:
  - Acceptable to reuse WORKER_TOKEN_SECRET for the prompt seed (C30)?
  - Role for on-demand explain: any member today, 30 per hour; owner-only until budgets are visible?
  - Do annotations need their own retention period in docs/11?
  - Gateway error classification reads only `err.code` substrings (unverified against 3a's real error class).
  - A measurement-only switch to bypass the gateway cache is missing (repeatability metric).
  - Red-team corpus as a required CI gate: job `ai-injection-corpus` is added; the owner should mark it required.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
