// FEATURE_AI_ENABLED gate. Read at call time (like worker-token.ts) so tests and late env loading work.
// The flag is strict: only the exact text 'true' turns AI on. Anything else, including a typo or an unset
// variable, means OFF. The default is OFF (see integration note: env.schema must default it to false).

export function isAiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_AI_ENABLED === 'true';
}

/** Plain-language text shown when the flag is off. Same text in API responses, UI and docs. */
export const AI_DISABLED_MESSAGE =
  'AI assistance is switched off for this installation. Findings, severities and scores below come from the ' +
  'deterministic checks only.';
