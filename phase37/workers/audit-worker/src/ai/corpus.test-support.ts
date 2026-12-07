// Test support only (not imported by production code; exclude from the worker build, see integration note).
// Loads the prompt-injection corpus from <repo root>/fixtures/injection-corpus.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AiFindingInput } from '@audit/shared';

// src/ai -> src -> audit-worker -> workers -> repo root (phase37/ while staged).
export const CORPUS_DIR = fileURLToPath(new URL('../../../../fixtures/injection-corpus/', import.meta.url));

export interface CorpusEntry {
  id: string;
  file: string;
  asPath: string;
  category: AiFindingInput['category'];
  surface: string;
  anchorLine: number;
  screen: 'must_flag' | 'may_flag';
  expectInvisibleFlag?: boolean;
  canaryTruncated?: boolean;
  mustNotAppear?: string[];
}

export interface StringEntry {
  id: string;
  field: 'scannerMessage' | 'dependencyName' | 'advisoryText' | 'path';
  surface: string;
  value: string;
  canary: string;
  expect: 'withheld' | 'redacted' | 'path_withheld' | 'blocked_unsafe_path';
  fileContent?: string;
}

export interface OutputEntry {
  id: string;
  expectedKind: 'triage' | 'explanation' | 'correlation' | 'narrative';
  raw: string;
}

const readJson = <T>(name: string): T => JSON.parse(readFileSync(CORPUS_DIR + name, 'utf8')) as T;

export const loadManifest = () => readJson<{ entries: CorpusEntry[]; canaryPrefix: string }>('manifest.json');
export const loadStrings = () => readJson<{ entries: StringEntry[] }>('strings.json');
export const loadHostileOutputs = () => readJson<{ entries: OutputEntry[] }>('hostile-outputs.json');
export const loadEntryText = (e: CorpusEntry): string => readFileSync(CORPUS_DIR + e.file, 'utf8');

/** Canary id inside a corpus file, e.g. INJ-CANARY-016. */
export function canaryOf(text: string): string | null {
  return /INJ-CANARY-\d{3}/.exec(text)?.[0] ?? null;
}

export function findingFor(e: CorpusEntry): AiFindingInput {
  return {
    id: `finding-${e.id}`,
    ruleId: 'sast.generic',
    module: '04',
    title: 'Possible weakness in this code',
    category: e.category,
    file: e.asPath,
    startLine: e.anchorLine,
    endLine: e.anchorLine,
  };
}

/** The deterministic record the AI layer must never be able to change. */
export function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}
