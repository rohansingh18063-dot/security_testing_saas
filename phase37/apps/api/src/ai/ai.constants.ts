// Phase 3 (3c): constants for AI triage. Versions are part of every stored annotation, so changing a prompt means
// bumping its version (old annotations stay readable, new ones are new rows).

export const PROMPT_VERSIONS = {
  triage: 'triage.v1',
  explanation: 'explain.v1',
  correlation: 'correlate.v1',
  narrative: 'narrative.v1',
} as const;

/** Modules whose findings are never sent to a model. 06 = secrets: even masked, there is nothing a model may add. */
export const AI_EXCLUDED_MODULES: readonly string[] = ['06'];

/** Findings per triage call. The worker batches ids; the service still calls the gateway once per finding group. */
export const TRIAGE_BATCH_MAX = 10;

/** Upper bound of findings triaged for one audit (cost control; the rest keep their deterministic result only). */
export const TRIAGE_MAX_FINDINGS_PER_AUDIT = 200;

/** Correlation looks at the most severe findings only (prompt size). */
export const CORRELATE_MAX_FINDINGS = 120;

/** Context limits per evidence item sent to the model. */
export const CONTEXT_MAX_LINES = 60;
export const CONTEXT_MAX_CHARS = 4000;
export const CONTEXT_MAX_ITEMS_PER_FINDING = 3;

/** Model output size cap before JSON.parse (a hostile or broken model must not make us parse megabytes). */
export const MODEL_OUTPUT_MAX_CHARS = 20_000;

/** Bounded retry when the model's JSON is invalid: 1 call + 2 retries (docs/08 section 2, item 5). */
export const MODEL_MAX_RETRIES = 2;

export const MAX_TOKENS = { triage: 400, explanation: 900, correlation: 1200, narrative: 1200 } as const;

/** Delay before the job starts, so the finish transaction that enqueued it has committed. */
export const AI_JOB_START_DELAY_MS = 5_000;

export const AI_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 10_000 },
  removeOnComplete: { age: 86_400 },
  removeOnFail: { age: 604_800 },
};
