/**
 * Phase B (B7) shared contract: measured accuracy of our own detectors, per module.
 *
 * WORDING RULE: every number here is "measured on N synthetic cases written by the same team that wrote the rules".
 * It is not a detection guarantee, not a statement that code is safe, and never combined across modules.
 * A module with no stored run is 'not_measured'; it is never filled with an estimate.
 */
import { z } from 'zod';

export const ACCURACY_LIMITATIONS: readonly string[] = [
  'The test cases are synthetic: small apps written by our own team, with the issues planted on purpose. They are not code from real projects.',
  'The same team wrote the cases and the detection rules, so the numbers are probably better than they would be on other people\'s code.',
  'Numbers are measured on the counts shown. A small count means a wide range (the range shown is a 95% Wilson interval).',
  'Precision is how many reported findings were real planted issues. Recall is how many planted issues were found. Neither says anything about issues we never planted.',
  'These numbers are not a guarantee that a scan will find a problem, and a scan with no findings does not show that code has no problems.',
];

export const ACCURACY_SPLITS = ['all', 'dev', 'holdout'] as const;
export type AccuracySplit = (typeof ACCURACY_SPLITS)[number];

const Frac = z.number().min(0).max(1);

/** One measured cell (module x language x split) as stored. camelCase mirror of accuracy_runs. */
export const AccuracyRunRowSchema = z
  .object({
    runAt: z.string().datetime(),
    gitSha: z.string().regex(/^([0-9a-f]{7,40}|unknown)$/),
    toolVersions: z.array(z.string().min(1).max(80)).max(20),
    moduleId: z.string().regex(/^[0-9]{2}$/),
    split: z.enum(ACCURACY_SPLITS),
    language: z.string().regex(/^[a-z0-9_+#-]{1,30}$/),
    nPositive: z.number().int().min(0),
    nNegative: z.number().int().min(0).nullable(),
    tp: z.number().int().min(0),
    fp: z.number().int().min(0),
    fn: z.number().int().min(0),
    precision: Frac.nullable(),
    precisionCiLow: Frac.nullable(),
    precisionCiHigh: Frac.nullable(),
    recall: Frac.nullable(),
    recallCiLow: Frac.nullable(),
    recallCiHigh: Frac.nullable(),
    corpusVersion: z.string().min(1).max(64).nullable(),
  })
  .strict()
  .refine((r) => r.nPositive === r.tp + r.fn, { message: 'nPositive must equal tp + fn' });
export type AccuracyRunRow = z.infer<typeof AccuracyRunRowSchema>;

export const RecordAccuracyRunsRequestSchema = z.object({ rows: z.array(AccuracyRunRowSchema).min(1).max(500) }).strict();
export type RecordAccuracyRunsRequest = z.infer<typeof RecordAccuracyRunsRequestSchema>;

export interface AccuracyMetric {
  value: number;
  lo: number;
  hi: number;
}

/** One measured row. 'n' counts are the cases each metric is based on (precision: tp+fp, recall: tp+fn). */
export interface AccuracyMeasurement {
  split: AccuracySplit;
  language: string;
  tp: number;
  fp: number;
  fn: number;
  /** Planted issues scored (tp + fn): the "N" shown to people. */
  nPositive: number;
  precision: AccuracyMetric | null;
  recall: AccuracyMetric | null;
}

export interface AccuracyModuleSummary {
  moduleId: string;
  name: string;
  status: 'measured' | 'not_measured';
  runAt: string | null;
  gitSha: string | null;
  toolVersions: string[];
  corpusVersion: string | null;
  /** Module total (all languages, all splits). Null when not measured. */
  total: AccuracyMeasurement | null;
  /** Total per split (dev, holdout) when stored; empty otherwise. Never mixed with other modules. */
  splits: AccuracyMeasurement[];
}

export interface AccuracySummaryDto {
  generatedAt: string;
  modules: AccuracyModuleSummary[];
  limitations: string[];
}
