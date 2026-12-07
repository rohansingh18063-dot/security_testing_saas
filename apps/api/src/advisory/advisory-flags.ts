/**
 * Feature flags read by the advisory modules. Default OFF: only the literal string 'true' enables a flag, so a typo,
 * an empty value or a missing variable all mean "disabled" (fail closed).
 * Integrator: if the API has a typed config service, read the same names from it (env.schema additions are listed
 * in integration/6a-advisory-modules.md).
 */
export function flagEnabled(name: 'FEATURE_AI_ENABLED', env: Record<string, string | undefined> = process.env): boolean {
  return env[name] === 'true';
}

/** AI-assisted hypotheses (module 14) need the global AI flag. They are an optional extra; deterministic hypotheses never do. */
export function aiAssistEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return flagEnabled('FEATURE_AI_ENABLED', env);
}
