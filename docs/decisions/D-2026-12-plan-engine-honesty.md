# D-2026-12: Plan engine and the honesty rule

Status: Proposed - owner to confirm

```
Decision ID: D-2026-12
Date: 2026-11-30
Decision:
  1. The audit plan ("will run / will NOT run, and why") is computed on the server by the pure
     function buildAuditPlan in @audit/shared. Inputs: the profile (quick, standard, deep, custom),
     optional requested modules, the stored stack detection for the snapshot (or null), the tenant
     policy (org_policies: Mode B, live scans, LLM policy, live target) and IMPLEMENTED_MODULES.
     No I/O, deterministic. POST /v1/audits/plan returns it for the preview; POST /v1/audits
     recomputes it and never trusts a plan sent by the client.
  2. MODULE_REGISTRY lists all 21 modules of Doc 03 (tier, mode, planned phase, stack and infra
     requirements, rough estimated seconds, live-target and Mode B needs). Estimates are rough
     and labelled "to be calibrated".
  3. IMPLEMENTED_MODULES is an empty list until a scanner ships. Each later sprint adds its ids
     (secrets Sprint 4, dependencies Sprint 5, appsec Sprint 8, infra Sprint 9). Adding an id is
     the only switch that moves a module from willNotRun to willRun.
  4. A selected module that is not implemented is recorded as outcome 'not_assessed' with reason
     code 'module_not_implemented' and the text "Not built yet - planned for Phase N". It is never
     shown as passed, clean or green. Other reason codes: not_selected (custom profile only),
     stack_not_applicable (outcome 'not_applicable', not a failure), mode_b_disabled (with
     howToEnable), live_scans_disabled, no_live_target, detection_pending.
  5. Detection null (still running) adds the warning "Stack detection is pending; applicability
     not yet known" and treats modules as applicable, so the preview does not hide anything.
  6. Every module of the registry appears exactly once across willRun and willNotRun when
     requested by the profile. Nothing is silently dropped.
  7. completed_partial rule: an audit is 'completed' only when every module is completed or
     not_applicable. Any not_assessed, error, skipped or cancelled module makes it
     completed_partial. Today every audit is therefore completed_partial, because no module is
     implemented. The UI says so in words rather than showing a green tick.
  8. The estimate carries aiCost: null and a note; no cost number is shown until Doc 08 pricing is
     measured. The dataPolicy block states the tenant's LLM policy in plain words.
Options considered:
  - A. Server-side pure plan engine over the registry (chosen): one source of truth, testable,
    reused by preview, create and the worker's module list.
  - B. Client computes the plan: drift between preview and what runs; a client can request modules
    it should not. Rejected.
  - C. Hide unimplemented modules until they ship: simpler UI, but a user would read a short list
    as full coverage. Rejected on the Doc 09 honesty principle.
  - D. Mark unimplemented modules 'skipped' or 'completed' with zero findings: false assurance.
    Rejected outright.
Evidence (links to docs/spikes/reports):
  - docs/02 (requirements), docs/03 (modules), docs/09 section 4.3, docs/12 section 4
  - packages/shared/src/modules.ts, plan.ts, audit-state.ts, outcome.ts
  - Nothing run yet (docs/sprint-3-status.md). Tier, mode and phase assignments are read from the
    docs, not reviewed by the owner.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Each module sprint must add its id to IMPLEMENTED_MODULES in the same change as its runner
    and a test that the plan moves it to willRun.
  - The history and progress screens must render not_assessed distinctly from completed.
  - Profile membership (quick, standard, deep) is a product choice and may change.
  - Update docs/03 if the owner changes tiers or profiles.
Review date: 2027-01-15
```
