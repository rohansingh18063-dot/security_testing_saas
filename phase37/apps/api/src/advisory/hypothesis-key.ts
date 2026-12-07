import { createHash } from 'node:crypto';
import type { HypothesisInput } from '@audit/shared';

/**
 * Idempotency key of a hypothesis within one audit: category + first evidence location + its hash. Computed by the
 * API, never taken from the worker or the model, so a retried POST or a repeated AI run cannot duplicate a row.
 * (Own file to avoid an import cycle between the ingest service and the AI assist service.)
 */
export function hypothesisDedupeKey(h: Pick<HypothesisInput, 'category' | 'evidence'>): string {
  const first = h.evidence[0];
  return createHash('sha256').update(`${h.category}|${first?.file}|${first?.startLine}|${first?.snippetHash}`).digest('hex');
}
