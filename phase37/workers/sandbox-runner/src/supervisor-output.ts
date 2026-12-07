import { z } from 'zod';
import { SANDBOX_PHASES, SANDBOX_REPORT_PATHS } from '@audit/shared';

/**
 * What the in-container supervisor (infra/sandbox/image/supervisor.mjs) prints on stdout, once, at the end.
 * UNTRUSTED: customer code runs as the same uid and can in principle forge or destroy it. Consequences are bounded:
 * every field is validated and size-capped here, a forged result can only misreport the customer's OWN run, and a
 * missing/invalid result becomes status 'error' (never a pass).
 */
const ALLOWED_FILES: readonly string[] = [...SANDBOX_REPORT_PATHS.junit, ...SANDBOX_REPORT_PATHS.lcov];

export const SupervisorOutputSchema = z.object({
  v: z.literal(1),
  phases: z
    .array(
      z.object({
        phase: z.enum(SANDBOX_PHASES),
        exitCode: z.number().int().nullable(),
        signal: z.string().max(20).nullable(),
        timedOut: z.boolean(),
        skipped: z.boolean(),
        durationMs: z.number().int().min(0).max(24 * 3600 * 1000),
        /** base64 of the output tail (the supervisor already keeps only the tail) */
        outputB64: z.string().max(400_000),
        outputTruncated: z.boolean(),
      }),
    )
    .max(3),
  /** fixed relative paths only (checked below); values are base64 of the file bytes */
  files: z.record(z.string().max(100), z.string().max(8_000_000)).refine((o) => Object.keys(o).every((k) => ALLOWED_FILES.includes(k)), {
    message: 'unexpected file path in supervisor output',
  }),
  /** reason codes for limit hits observed inside (e.g. 'enospc') */
  violations: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(20),
});
export type SupervisorOutput = z.infer<typeof SupervisorOutputSchema>;

export function parseSupervisorOutput(stdout: Buffer): SupervisorOutput | null {
  try {
    const parsed = SupervisorOutputSchema.safeParse(JSON.parse(stdout.toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
