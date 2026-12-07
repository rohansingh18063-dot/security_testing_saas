import { z } from 'zod';

// Strict schemas for what a model may return. `.strict()` rejects unknown keys, so a model cannot smuggle in extra
// fields such as "severity" or "status": they fail validation and the whole answer is dropped.
// Models see ALIASES only: E1.. for evidence items and F1.. for findings. They never see or return UUIDs.

const evidenceAlias = z.string().regex(/^E[1-9][0-9]{0,2}$/, 'evidence id must look like E1');
const findingAlias = z.string().regex(/^F[1-9][0-9]{0,3}$/, 'finding id must look like F1');
const confidence = z.enum(['low', 'medium', 'high']);

export const TriageOutputSchema = z
  .object({
    verdict: z.enum(['likely_false_positive', 'likely_real', 'needs_review']),
    confidence,
    rationale: z.string().trim().min(1).max(600),
    evidenceIds: z.array(evidenceAlias).min(1).max(5),
  })
  .strict();
export type TriageOutput = z.infer<typeof TriageOutputSchema>;

export const ExplanationOutputSchema = z
  .object({
    whatItMeans: z.string().trim().min(1).max(700),
    whyItMatters: z.string().trim().min(1).max(500),
    howToFix: z.string().trim().min(1).max(800),
    confidence,
    evidenceIds: z.array(evidenceAlias).min(1).max(5),
  })
  .strict();
export type ExplanationOutput = z.infer<typeof ExplanationOutputSchema>;

export const CorrelationOutputSchema = z
  .object({
    groups: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            rootCause: z.string().trim().min(1).max(500),
            findingIds: z.array(findingAlias).min(2).max(20),
            confidence,
          })
          .strict(),
      )
      .max(15),
  })
  .strict();
export type CorrelationOutput = z.infer<typeof CorrelationOutputSchema>;

export const NarrativeOutputSchema = z
  .object({
    headline: z.string().trim().min(1).max(160),
    paragraphs: z
      .array(
        z
          .object({
            text: z.string().trim().min(1).max(700),
            findingIds: z.array(findingAlias).min(1).max(10),
          })
          .strict(),
      )
      .min(1)
      .max(6),
    limitations: z.string().trim().max(400).optional(),
  })
  .strict();
export type NarrativeOutput = z.infer<typeof NarrativeOutputSchema>;
