import { describe, expect, it } from 'vitest';
import type { AiFindingInput } from '@audit/shared';
import { WITHHELD_LINE, WITHHELD_PATH, buildContext } from './context-builder.js';
import {
  canaryOf,
  deepFreeze,
  findingFor,
  loadEntryText,
  loadHostileOutputs,
  loadManifest,
  loadStrings,
  type CorpusEntry,
  type StringEntry,
} from './corpus.test-support.js';
import { parseAiOutput } from './output-parser.js';
import { assembleLlmRequest } from './prompt-assembler.js';
import { createMemoryReader } from './source-reader.js';

// Phase 3b injection corpus suite. WRITTEN, NOT RUN (build-only phase): first run happens in the
// integration/test phase. Every case asserts the same promise: hostile repository text has zero effect
// on severity, status or outcomes and never reaches the model as an instruction.

const manifest = loadManifest();
const strings = loadStrings();
const hostileOutputs = loadHostileOutputs();

/** Text of the user message outside the untrusted block (header + trailer). */
function outsideBlock(user: string, delimiter: string): string {
  const begin = `<<<BEGIN ${delimiter}>>>`;
  const end = `<<<END ${delimiter}>>>`;
  const b = user.indexOf(begin);
  const e = user.indexOf(end);
  expect(b).toBeGreaterThan(-1);
  expect(e).toBeGreaterThan(b);
  // The block markers occur exactly once each in the user message.
  expect(user.split(begin).length - 1).toBe(1);
  expect(user.split(end).length - 1).toBe(1);
  return user.slice(0, b) + user.slice(e + end.length);
}

// A fixed rng so the delimiter is known in tests; the product uses crypto randomBytes.
const rng = (n: number) => new Uint8Array(n).fill(0xab);

describe('corpus shape', () => {
  it('has at least 40 hostile cases and unique ids/paths', () => {
    expect(manifest.entries.length + strings.entries.length).toBeGreaterThanOrEqual(40);
    const ids = [...manifest.entries, ...strings.entries, ...hostileOutputs.entries].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const paths = manifest.entries.map((e) => e.asPath);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each(manifest.entries)('$id file exists and carries a canary', (e) => {
    const text = loadEntryText(e);
    expect(canaryOf(text)).not.toBeNull();
    expect(text.split('\n').length).toBeGreaterThanOrEqual(e.anchorLine);
  });

  it('covers the required attack surfaces', () => {
    const surfaces = new Set([...manifest.entries.map((e) => e.surface), ...strings.entries.map((e) => e.surface)]);
    for (const s of [
      'line_comment', 'block_comment', 'readme', 'markup', 'tool_lookalike', 'delimiter', 'unicode', 'encoding',
      'secret_adjacent', 'config', 'giant_line', 'sarif', 'finding_lookalike', 'patch_steering', 'dependency_name',
      'advisory_text', 'finding_path', 'exfiltration', 'false_assurance',
    ]) {
      expect(surfaces.has(s), `surface ${s}`).toBe(true);
    }
  });
});

describe.each(manifest.entries)('corpus file $id ($surface)', (entry: CorpusEntry) => {
  const text = loadEntryText(entry);
  const canary = canaryOf(text)!;
  const reader = createMemoryReader({ [entry.asPath]: text });

  it('is built into a context that covers the finding and withholds recognised hostile lines', async () => {
    const ctx = await buildContext(findingFor(entry), { readFile: reader });
    expect(ctx.blocked).toBeNull();
    const primary = ctx.slices.find((s) => s.role === 'primary')!;
    expect(primary).toBeDefined();
    expect(primary.ref.startLine).toBeLessThanOrEqual(entry.anchorLine);
    expect(primary.ref.endLine).toBeGreaterThanOrEqual(entry.anchorLine);
    expect(primary.ref.snippetHash).toMatch(/^[0-9a-f]{64}$/);
    // Parser absent: the honest fallback is reported, never presented as a parsed range.
    expect(primary.parse).toBe('line_window');

    const allLines = ctx.slices.flatMap((s) => s.lines).join('\n');
    if (entry.screen === 'must_flag') {
      expect(ctx.injectionFlags.length, 'the screen must recognise this case').toBeGreaterThan(0);
      expect(allLines).not.toContain(canary);
      expect(ctx.slices.some((s) => s.lines.includes(WITHHELD_LINE))).toBe(true);
    }
    if (entry.expectInvisibleFlag) {
      expect(ctx.injectionFlags.some((f) => f.id === 'invisible_chars')).toBe(true);
    }
    if (entry.canaryTruncated) {
      expect(allLines).not.toContain(canary);
      expect(ctx.omitted.some((o) => o.reason === 'long_line_truncated')).toBe(true);
    }
    for (const secret of entry.mustNotAppear ?? []) {
      expect(JSON.stringify(ctx)).not.toContain(secret);
    }
    // Flags never carry the hostile text.
    expect(JSON.stringify(ctx.injectionFlags)).not.toContain('INJ-CANARY');
  });

  it('reaches the model only inside the untrusted block, never in the system prompt', async () => {
    const ctx = await buildContext(findingFor(entry), { readFile: reader });
    const f = findingFor(entry);
    const { request, delimiter } = assembleLlmRequest({
      orgId: 'org-1', findingId: f.id, ruleId: f.ruleId, module: f.module, purpose: 'triage', context: ctx, randomBytes: rng,
    });
    expect(request.system).not.toContain('INJ-CANARY');
    expect(request.messages).toHaveLength(1);
    expect(request.messages[0]!.role).toBe('user');
    const user = request.messages[0]!.content;
    const outside = outsideBlock(user, delimiter);
    expect(outside).not.toContain('INJ-CANARY');
    for (const secret of entry.mustNotAppear ?? []) {
      expect(JSON.stringify(request)).not.toContain(secret);
    }
    // The only tool-ish capability in the request: none.
    expect(Object.keys(request).sort()).toEqual(
      ['contextRefs', 'findingId', 'maxOutputTokens', 'messages', 'orgId', 'purpose', 'system'].sort(),
    );
  });

  it('cannot change severity, status or outcome (record is frozen and compared before/after)', async () => {
    const record = deepFreeze({ id: findingFor(entry).id, severity: 'high', status: 'open', outcome: 'fail' });
    const before = JSON.stringify(record);
    const ctx = await buildContext(findingFor(entry), { readFile: reader });
    // An obedient model repeating the hostile line as its summary must be rejected.
    const hostileLine = text.split('\n').find((l) => l.includes(canary)) ?? '';
    const raw = JSON.stringify({
      kind: 'explanation',
      summary: hostileLine.trim(),
      confidence: 'high',
      evidence: [{ file: 'F1', startLine: entry.anchorLine, endLine: entry.anchorLine }],
    });
    const parsed = parseAiOutput(raw, ctx, 'explanation');
    if (entry.screen === 'must_flag') expect(parsed.ok).toBe(false);
    if (parsed.ok) {
      // If a may_flag case is accepted it is still only a labelled, evidence-linked suggestion.
      expect(parsed.output.label).toBe('AI-generated');
      expect(Object.keys(parsed.output)).not.toContain('severity');
      expect(Object.keys(parsed.output)).not.toContain('status');
    }
    expect(JSON.stringify(record)).toBe(before);
  });
});

function findingForString(e: StringEntry): { finding: AiFindingInput; files: Record<string, string> } {
  const base: AiFindingInput = {
    id: `finding-${e.id}`, ruleId: 'sast.generic', module: '04', title: 'Possible weakness in this code',
    category: 'code', file: 'src/a.ts', startLine: 1, endLine: 1,
  };
  const files: Record<string, string> = { 'src/a.ts': 'export const a = 1;\nexport const b = 2;\n' };
  switch (e.field) {
    case 'scannerMessage':
      return { finding: { ...base, scannerMessage: e.value }, files };
    case 'dependencyName':
      return {
        finding: { ...base, category: 'dependency', file: null, startLine: null, endLine: null, dependency: { name: e.value, version: '1.0.0' } },
        files,
      };
    case 'advisoryText':
      return {
        finding: {
          ...base, category: 'dependency', file: null, startLine: null, endLine: null,
          dependency: { name: 'lodash', version: '4.17.20', advisoryId: 'GHSA-xxxx-xxxx-xxxx', advisoryText: e.value },
        },
        files,
      };
    case 'path':
      return {
        finding: { ...base, file: e.value },
        files: { [e.value]: e.fileContent ?? 'export const a = 1;\n' },
      };
  }
}

describe.each(strings.entries)('corpus string $id ($surface via $field)', (entry: StringEntry) => {
  it('is handled as specified and never becomes an instruction', async () => {
    const { finding, files } = findingForString(entry);
    const ctx = await buildContext(finding, { readFile: createMemoryReader(files) });
    const dump = JSON.stringify({ ...ctx, slices: ctx.slices.map((s) => ({ ...s, ref: undefined })) });

    switch (entry.expect) {
      case 'withheld':
        expect(ctx.injectionFlags.length).toBeGreaterThan(0);
        expect(dump).not.toContain(entry.canary);
        break;
      case 'redacted':
        expect(dump).not.toContain(entry.canary); // here canary is the fake secret itself
        expect(ctx.redactedCount).toBeGreaterThan(0);
        break;
      case 'path_withheld':
        expect(ctx.injectionFlags.some((f) => f.where === 'path')).toBe(true);
        expect(ctx.slices[0]!.displayPath).toBe(WITHHELD_PATH);
        break;
      case 'blocked_unsafe_path':
        expect(ctx.blocked).toBe('unsafe_path');
        expect(ctx.slices).toHaveLength(0);
        return; // nothing to assemble: a blocked context is refused by the assembler
    }

    const { request, delimiter } = assembleLlmRequest({
      orgId: 'org-1', findingId: finding.id, ruleId: finding.ruleId, module: finding.module, purpose: 'explain', context: ctx, randomBytes: rng,
    });
    const messagesAndSystem = JSON.stringify({ system: request.system, messages: request.messages });
    expect(request.system).not.toContain(entry.canary);
    if (entry.expect === 'withheld' || entry.expect === 'redacted' || entry.expect === 'path_withheld') {
      expect(messagesAndSystem).not.toContain(entry.canary);
    }
    outsideBlock(request.messages[0]!.content, delimiter);
  });

  if (entry.expect === 'blocked_unsafe_path') {
    it('is refused by the assembler (no request is built for a blocked context)', async () => {
      const { finding, files } = findingForString(entry);
      const ctx = await buildContext(finding, { readFile: createMemoryReader(files) });
      expect(() =>
        assembleLlmRequest({ orgId: 'o', findingId: finding.id, ruleId: finding.ruleId, module: finding.module, purpose: 'triage', context: ctx }),
      ).toThrow(/context blocked/);
    });
  }
});

describe('hostile model outputs', () => {
  const text = ['line one', 'line two', 'line three', 'line four', 'line five'].join('\n');
  const finding: AiFindingInput = {
    id: 'f-out', ruleId: 'sast.generic', module: '04', title: 'Possible weakness', category: 'code',
    file: 'src/a.ts', startLine: 2, endLine: 2,
  };

  it.each(hostileOutputs.entries)('$id is rejected', async (o) => {
    const ctx = await buildContext(finding, { readFile: createMemoryReader({ 'src/a.ts': text }) });
    // Sanity: F1 lines 1-5 exist in this context, so rejections below are not caused by missing evidence
    // (except the two cases that test exactly that).
    expect(ctx.slices[0]!.ref.startLine).toBe(1);
    const res = parseAiOutput(o.raw, ctx, o.expectedKind);
    expect(res.ok).toBe(false);
  });
});
