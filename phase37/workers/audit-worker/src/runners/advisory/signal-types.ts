import { createHash } from 'node:crypto';
import type { AdvisoryEvidenceRef, AdvisorySignal, HypothesisInput } from '@audit/shared';

/** What a detector sees. `lines` is split once per file. */
export interface FileView {
  path: string;
  text: string;
  lines: string[];
}

export function toView(f: { path: string; text: string }): FileView {
  return { path: f.path, text: f.text, lines: f.text.split(/\r?\n/) };
}

/**
 * Evidence for one line. Only the sha256 of the trimmed line leaves this function: the line itself (which may hold a
 * secret or personal data) is never copied into a signal, a hypothesis, a log or a message.
 */
export function evidenceForLine(path: string, lineNo: number, line: string): AdvisoryEvidenceRef {
  return {
    file: path,
    startLine: lineNo,
    endLine: lineNo,
    snippetHash: createHash('sha256').update(line.trim()).digest('hex'),
  };
}

export function signal(kind: string, category: string, ev: AdvisoryEvidenceRef, detail?: string): AdvisorySignal {
  // detail comes from fixed vocabularies in the detectors; sanitise anyway so a bad map entry cannot break the DB CHECK.
  const clean = detail?.replace(/[^A-Za-z0-9 ._:/-]/g, '').slice(0, 100);
  return clean ? { kind, category, evidence: ev, detail: clean } : { kind, category, evidence: ev };
}

export type DeterministicHypothesis = HypothesisInput & { origin: 'deterministic' };
