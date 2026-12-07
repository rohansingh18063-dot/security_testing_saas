import { createHash } from 'node:crypto';
import {
  AI_CONTEXT_LIMITS as L,
  type AiBuiltContext,
  type AiContextOmission,
  type AiContextSliceDto,
  type AiContextSliceRole,
  type AiContextParseMode,
  type AiDependencyContext,
  type AiFindingInput,
  type AiInjectionFlag,
} from '@audit/shared';
import { cleanText, safeRelPath } from '../runners/quality/sanitize.js';
import { flagsFor, screenIdentifier, screenLines, screenText, stripInvisible } from './injection-screen.js';
import { maskPemBlocks, redactForLlm } from './redact.js';
import { isSensitiveFilePath, type SourceReader } from './source-reader.js';
import { languageForPath, type AiLanguage, type SymbolParser } from './symbols.js';

/**
 * Context builder (docs/08 section 4): finding -> minimal, evidence-linked, redacted, screened slices.
 *
 * Guarantees (all covered by written tests):
 *  - secret findings produce NO context at all (blocked: 'secret_finding'); credential-bearing files are never read;
 *  - every line is redacted (shared scrubText + extras) before it is stored in the slice;
 *  - hostile-looking lines are replaced by a fixed placeholder and flagged, never passed through;
 *  - hard caps on lines, characters, slices; what was left out is recorded in `omitted`;
 *  - the range comes from tree-sitter when available, else a plain line window ('line_window').
 *
 * NOT built yet (recorded as an omission on every code slice, so the model can say "insufficient context"):
 * direct callers/callees. They need the deterministic symbol/call index (docs/08 section 4 step 2) that
 * does not exist in the worker today. TODO(call-index): feed callers/callees through `traceRefs`.
 */

export const WITHHELD_LINE = '[line withheld: possible prompt-injection text]';
export const WITHHELD_PATH = '[path withheld]';

export interface BuildContextDeps {
  readFile: SourceReader;
  /** Null/undefined: always use line windows. */
  symbolParser?: SymbolParser | null;
}

/** sha256 over the redacted slice text (trailing whitespace trimmed per line, '\n' joined). */
export function hashLines(lines: string[]): string {
  return createHash('sha256')
    .update(lines.map((l) => l.replace(/\s+$/, '')).join('\n'))
    .digest('hex');
}

interface LoadedFile {
  /** PEM-masked lines (still contain everything else: redaction happens per slice). */
  lines: string[];
  /** Original text (invisible chars removed) for the parser. Stays inside the worker. */
  source: string;
  language: AiLanguage | null;
  pemRedacted: number;
}

interface State {
  deps: BuildContextDeps;
  files: Map<string, LoadedFile | null>;
  flags: AiInjectionFlag[];
  omitted: AiContextOmission[];
  redacted: number;
}

async function loadFile(st: State, path: string): Promise<LoadedFile | null> {
  if (st.files.has(path)) return st.files.get(path) ?? null;
  let result: LoadedFile | null = null;
  if (isSensitiveFilePath(path)) {
    st.omitted.push({ reason: 'sensitive_file', file: path });
  } else {
    const r = await st.deps.readFile(path);
    if (!r.ok) {
      st.omitted.push({ reason: r.reason, file: path });
    } else {
      const { text, removed } = stripInvisible(r.text);
      if (removed > 0) st.flags.push({ id: 'invisible_chars', where: 'slice', file: path });
      const rawLines = text.split(/\r\n|\r|\n/);
      if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') rawLines.pop(); // a final newline is not a line
      const masked = maskPemBlocks(rawLines);
      result = { lines: masked.lines, source: text, language: languageForPath(path), pemRedacted: masked.redactedCount };
      st.redacted += masked.redactedCount;
    }
  }
  st.files.set(path, result);
  return result;
}

const shrinkToChars = (lines: string[], start: number, anchorStart: number, anchorEnd: number, cap: number) => {
  // Drop lines from whichever end is farther from the finding until the slice fits.
  let s = start;
  let e = start + lines.length - 1;
  const out = [...lines];
  let chars = out.reduce((n, l) => n + l.length + 1, 0);
  while (chars > cap && out.length > 1) {
    if (e - anchorEnd >= anchorStart - s) {
      chars -= out.pop()!.length + 1;
      e--;
    } else {
      chars -= out.shift()!.length + 1;
      s++;
    }
  }
  return { lines: out, start: s };
};

async function makeSlice(
  st: State,
  path: string,
  f: LoadedFile,
  range: { start: number; end: number },
  anchor: { start: number; end: number },
  role: AiContextSliceRole,
  parse: AiContextParseMode,
): Promise<AiContextSliceDto> {
  let { start, end } = range;
  let truncated = false;

  // Cut an over-long range around the finding.
  if (end - start + 1 > L.maxSliceLines) {
    start = Math.max(start, anchor.start - L.cutRadiusLines);
    end = Math.min(end, anchor.end + L.cutRadiusLines);
    if (end - start + 1 > L.maxSliceLines) end = start + L.maxSliceLines - 1;
    truncated = true;
    st.omitted.push({ reason: 'size_cap', file: path, detail: 'range cut around the finding' });
  }

  let redactedCount = 0;
  let longLine = false;
  let lines = f.lines.slice(start - 1, end).map((raw) => {
    let line = raw;
    if (line.length > L.maxLineChars) {
      line = line.slice(0, L.maxLineChars) + ' ...[line truncated]'; // text beyond the cap is NOT sent
      longLine = true;
    }
    const r = redactForLlm(line);
    redactedCount += r.redactedCount;
    return r.text;
  });
  if (longLine) {
    truncated = true;
    st.omitted.push({ reason: 'long_line_truncated', file: path });
  }

  // Withhold hostile-looking lines (replaced by a fixed placeholder, so nothing of them survives).
  const screen = screenLines(lines);
  if (screen.flaggedLines.size > 0) {
    const first = Math.min(...screen.flaggedLines);
    for (const id of screen.ids) st.flags.push({ id, where: 'slice', file: path, line: start + first });
    lines = lines.map((l, i) => (screen.flaggedLines.has(i) ? WITHHELD_LINE : l));
  }

  const fitted = shrinkToChars(lines, start, anchor.start, anchor.end, L.maxSliceChars);
  if (fitted.lines.length < lines.length) {
    truncated = true;
    st.omitted.push({ reason: 'size_cap', file: path, detail: 'slice cut to the character cap' });
  }
  lines = fitted.lines;
  start = fitted.start;
  end = start + lines.length - 1;

  const pathHostile = screenIdentifier(path).length > 0;
  if (pathHostile) st.flags.push(...flagsFor(screenIdentifier(path), 'path', { file: path }));
  st.redacted += redactedCount;

  return {
    ref: { file: path, startLine: start, endLine: end, snippetHash: hashLines(lines) },
    role,
    language: f.language,
    parse,
    displayPath: pathHostile ? WITHHELD_PATH : path,
    lines,
    truncated,
    redactedCount,
  };
}

async function sliceAround(
  st: State,
  rawPath: string,
  startLine: number,
  endLine: number,
  role: AiContextSliceRole,
): Promise<AiContextSliceDto[]> {
  const path = safeRelPath(rawPath);
  if (!path) {
    st.omitted.push({ reason: 'unsafe_path' });
    return [];
  }
  const f = await loadFile(st, path);
  if (!f) return [];
  const n = f.lines.length;
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine || startLine > n) {
    st.omitted.push({ reason: 'anchor_out_of_range', file: path });
    return [];
  }
  const anchor = { start: startLine, end: Math.min(endLine, n) };

  let range = { start: Math.max(1, anchor.start - L.windowRadiusLines), end: Math.min(n, anchor.end + L.windowRadiusLines) };
  let parse: AiContextParseMode = 'line_window';
  let importsRange: { startLine: number; endLine: number } | null = null;

  if (f.language && st.deps.symbolParser && f.source.length <= L.maxParseChars) {
    try {
      const e = await st.deps.symbolParser.enclosing({ source: f.source, language: f.language, startLine: anchor.start, endLine: anchor.end });
      // Trust the range only if it really covers the finding lines.
      if (e && e.startLine <= anchor.start && e.endLine >= anchor.end && e.endLine <= n) {
        range = { start: e.startLine, end: e.endLine };
        parse = e.hasError ? 'ast_partial' : 'ast';
        importsRange = e.imports;
      }
    } catch {
      // parser failure is never fatal: keep the line window
    }
  }

  const out: AiContextSliceDto[] = [await makeSlice(st, path, f, range, anchor, role, parse)];

  if (role === 'primary' && importsRange && importsRange.endLine < range.start) {
    const impEnd = Math.min(importsRange.endLine, importsRange.startLine + L.maxImportLines - 1);
    out.push(
      await makeSlice(st, path, f, { start: importsRange.startLine, end: impEnd }, { start: importsRange.startLine, end: impEnd }, 'imports', parse),
    );
  }
  return out;
}

const NAME_OK = /^[@A-Za-z0-9._~:/+-]{1,214}$/;
const VERSION_OK = /^[0-9A-Za-z.+~^<>=*_-]{1,64}$/;
const ADVISORY_ID_OK = /^[A-Za-z0-9._:-]{1,64}$/;

function sanitizeDependency(st: State, d: NonNullable<AiFindingInput['dependency']>): AiDependencyContext {
  let name = cleanText(d.name, L.maxDependencyNameChars);
  const nameHits = NAME_OK.test(name) ? screenIdentifier(name) : ['invalid_name'];
  if (nameHits.length > 0) {
    st.flags.push(...flagsFor(nameHits, 'dependency'));
    name = '[name withheld]';
  }
  const versionRaw = cleanText(d.version, 64);
  const version = VERSION_OK.test(versionRaw) ? versionRaw : '[unknown]';
  const advisoryId = d.advisoryId && ADVISORY_ID_OK.test(d.advisoryId) ? d.advisoryId : null;

  let advisoryText: string | null = null;
  if (d.advisoryText) {
    const r = redactForLlm(cleanText(d.advisoryText, L.maxAdvisoryChars));
    st.redacted += r.redactedCount;
    const hits = screenText(r.text);
    if (hits.length > 0) st.flags.push(...flagsFor(hits, 'advisory'));
    else advisoryText = r.text;
  }
  return { name, version, advisoryId, advisoryText };
}

export async function buildContext(finding: AiFindingInput, deps: BuildContextDeps): Promise<AiBuiltContext> {
  const st: State = { deps, files: new Map(), flags: [], omitted: [], redacted: 0 };
  const empty = (blocked: AiBuiltContext['blocked']): AiBuiltContext => ({
    findingId: finding.id,
    slices: [],
    dependency: null,
    scannerMessage: null,
    title: '',
    omitted: st.omitted,
    injectionFlags: st.flags,
    redactedCount: st.redacted,
    totalChars: 0,
    blocked,
  });

  // A secret finding's line contains the secret. Nothing about it may reach a model.
  if (finding.category === 'secret') return empty('secret_finding');

  // Title and scanner message are derived from repo content or rule text: cleaned, redacted, screened.
  let title = cleanText(finding.title, L.maxTitleChars);
  {
    const r = redactForLlm(title);
    st.redacted += r.redactedCount;
    title = r.text;
    const hits = screenText(title);
    if (hits.length > 0) {
      st.flags.push(...flagsFor(hits, 'title'));
      title = 'Finding title withheld';
    }
  }
  let scannerMessage: string | null = null;
  if (finding.scannerMessage) {
    const r = redactForLlm(cleanText(finding.scannerMessage, L.maxScannerMessageChars));
    st.redacted += r.redactedCount;
    const hits = screenText(r.text);
    if (hits.length > 0) st.flags.push(...flagsFor(hits, 'scanner_message'));
    else scannerMessage = r.text || null;
  }

  const dependency = finding.dependency ? sanitizeDependency(st, finding.dependency) : null;

  let slices: AiContextSliceDto[] = [];
  let unsafePath = false;
  if (finding.file !== null && finding.startLine !== null) {
    if (safeRelPath(finding.file) === null) {
      unsafePath = true;
      st.omitted.push({ reason: 'unsafe_path' });
    } else {
      slices = await sliceAround(st, finding.file, finding.startLine, finding.endLine ?? finding.startLine, 'primary');
    }
  }
  for (const t of finding.traceRefs ?? []) {
    if (slices.length >= L.maxSlices) {
      st.omitted.push({ reason: 'slice_cap', file: t.file });
      continue;
    }
    // A trace slice that repeats the primary range adds nothing.
    const extra = (await sliceAround(st, t.file, t.startLine, t.endLine, 'trace')).filter(
      (s) => !slices.some((x) => x.ref.file === s.ref.file && x.ref.startLine <= s.ref.startLine && x.ref.endLine >= s.ref.endLine),
    );
    slices.push(...extra.slice(0, L.maxSlices - slices.length));
  }
  if (slices.length > L.maxSlices) {
    st.omitted.push({ reason: 'slice_cap' });
    slices = slices.slice(0, L.maxSlices);
  }

  // Total character cap: extras are dropped from the end; the primary slice is never dropped.
  const chars = (s: AiContextSliceDto) => s.lines.reduce((n, l) => n + l.length + 1, 0);
  let total = slices.reduce((n, s) => n + chars(s), 0);
  while (total > L.maxContextChars && slices.length > 1) {
    const dropped = slices.pop()!;
    total -= chars(dropped);
    st.omitted.push({ reason: 'size_cap', file: dropped.ref.file, detail: `${dropped.role} slice dropped` });
  }

  if (slices.some((s) => s.role === 'primary')) {
    st.omitted.push({ reason: 'callers_callees_not_indexed' });
  }

  const blocked: AiBuiltContext['blocked'] =
    slices.length === 0 && dependency === null ? (unsafePath ? 'unsafe_path' : 'no_context') : null;

  return {
    findingId: finding.id,
    slices,
    dependency,
    scannerMessage,
    title,
    omitted: st.omitted,
    injectionFlags: st.flags,
    redactedCount: st.redacted,
    totalChars: total,
    blocked,
  };
}
