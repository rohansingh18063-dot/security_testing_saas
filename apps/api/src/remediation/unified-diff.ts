// Strict unified-diff toolkit: create, parse, apply. Pure functions, no I/O, no dependencies.
//
// Deliberately STRICT. A diff that comes from an LLM is untrusted input:
//  - only plain text edits to existing or new files; no binary patches, renames, copies, mode changes or deletes
//    of whole files (a delete is a smell for AI output; templates never delete);
//  - hunk context must match the audited content EXACTLY (no fuzz, no offset search beyond a stated tolerance of 0);
//  - paths are normalised and validated by the caller (patch-validator.ts), this file only parses them.
// Line endings: text is split on '\n'. A CRLF file keeps its '\r' inside each line, so an LLM diff (which usually
// drops the '\r') fails to apply cleanly. That is the safe outcome: the patch is rejected, never mangled.

export type DiffLineType = ' ' | '+' | '-';

export interface DiffLine {
  t: DiffLineType;
  text: string;
}

export interface Hunk {
  oldStart: number; // 1-based; 0 only when the old side is empty (new file)
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  /** null for a new file ('/dev/null' on the old side). */
  oldPath: string | null;
  newPath: string;
  isNew: boolean;
  hunks: Hunk[];
}

export class DiffError extends Error {
  constructor(
    readonly code:
      | 'empty'
      | 'malformed'
      | 'binary'
      | 'unsupported'
      | 'too_large'
      | 'context_mismatch'
      | 'path_mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'DiffError';
  }
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Removes a leading 'a/' or 'b/' and any trailing tab-separated timestamp. Does not validate safety. */
function cleanPath(raw: string): string {
  const p = (raw.split('\t')[0] ?? '').trim();
  return p.startsWith('a/') || p.startsWith('b/') ? p.slice(2) : p;
}

/**
 * Parses a unified diff. Throws DiffError for anything outside the strict subset. The result is purely structural:
 * hunk line counts are verified against the header so a lying header cannot hide extra lines.
 */
export function parseUnifiedDiff(text: string, limits: { maxBytes: number; maxFiles: number }): FileDiff[] {
  if (typeof text !== 'string' || text.trim() === '') throw new DiffError('empty', 'The diff is empty.');
  if (Buffer.byteLength(text, 'utf8') > limits.maxBytes) throw new DiffError('too_large', 'The diff is too large.');
  if (text.includes('\u0000')) throw new DiffError('binary', 'The diff contains binary data.');

  const lines = text.replace(/\n$/, '').split('\n');
  const files: FileDiff[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.startsWith('diff --git ') || line.startsWith('index ')) {
      i++; // git preamble lines carry nothing we trust
      continue;
    }
    if (
      /^(old mode|new mode|deleted file mode|rename from|rename to|copy from|copy to|similarity index|GIT binary patch|Binary files)/.test(
        line,
      )
    ) {
      throw new DiffError('unsupported', 'Renames, deletions, mode changes and binary patches are not allowed.');
    }
    if (line.startsWith('new file mode')) {
      i++;
      continue;
    }
    if (line.startsWith('--- ')) {
      const next = lines[i + 1];
      if (next === undefined || !next.startsWith('+++ ')) throw new DiffError('malformed', 'Missing +++ header.');
      const oldRaw = (line.slice(4).split('\t')[0] ?? '').trim();
      const newRaw = (next.slice(4).split('\t')[0] ?? '').trim();
      if (newRaw === '/dev/null') throw new DiffError('unsupported', 'Deleting a file is not allowed.');
      const isNew = oldRaw === '/dev/null';
      const file: FileDiff = {
        oldPath: isNew ? null : cleanPath(oldRaw),
        newPath: cleanPath(newRaw),
        isNew,
        hunks: [],
      };
      if (!isNew && file.oldPath !== file.newPath) {
        throw new DiffError('path_mismatch', 'Old and new path differ (rename); not allowed.');
      }
      i += 2;
      while (i < lines.length && (lines[i] ?? '').startsWith('@@')) {
        const m = HUNK_RE.exec(lines[i] ?? '');
        if (!m) throw new DiffError('malformed', 'Bad hunk header.');
        const hunk: Hunk = {
          oldStart: Number(m[1] ?? '0'),
          oldLines: m[2] === undefined ? 1 : Number(m[2]),
          newStart: Number(m[3] ?? '0'),
          newLines: m[4] === undefined ? 1 : Number(m[4]),
          lines: [],
        };
        i++;
        let oldSeen = 0;
        let newSeen = 0;
        while (i < lines.length && (oldSeen < hunk.oldLines || newSeen < hunk.newLines)) {
          const l = lines[i] ?? '';
          if (l.startsWith('\\')) {
            i++; // "\ No newline at end of file": we treat all files as newline-agnostic text
            continue;
          }
          const t = l[0];
          if (t !== ' ' && t !== '+' && t !== '-') {
            // A blank line inside a hunk is an empty context line that lost its leading space.
            if (l === '') {
              hunk.lines.push({ t: ' ', text: '' });
              oldSeen++;
              newSeen++;
              i++;
              continue;
            }
            throw new DiffError('malformed', 'Unexpected line inside a hunk.');
          }
          hunk.lines.push({ t, text: l.slice(1) });
          if (t !== '+') oldSeen++;
          if (t !== '-') newSeen++;
          i++;
        }
        while (i < lines.length && (lines[i] ?? '').startsWith('\\')) i++;
        if (oldSeen !== hunk.oldLines || newSeen !== hunk.newLines) {
          throw new DiffError('malformed', 'Hunk line counts do not match its header.');
        }
        if (isNew && (hunk.oldLines !== 0 || hunk.oldStart !== 0)) {
          throw new DiffError('malformed', 'A new file must have an empty old side.');
        }
        file.hunks.push(hunk);
      }
      if (file.hunks.length === 0) throw new DiffError('malformed', 'A file entry without hunks.');
      files.push(file);
      if (files.length > limits.maxFiles) throw new DiffError('too_large', 'The diff touches too many files.');
      continue;
    }
    if (line.trim() === '') {
      i++;
      continue;
    }
    // Any other line outside a file entry is prose or an injection attempt: reject rather than ignore.
    throw new DiffError('malformed', 'Text outside the diff format.');
  }
  if (files.length === 0) throw new DiffError('empty', 'The diff has no file changes.');
  return files;
}

/**
 * Applies the hunks of one file to its content. EXACT matching at the stated line: no fuzz, no offset search.
 * Returns the new content. Throws DiffError('context_mismatch') when anything differs.
 */
export function applyFileDiff(original: string | null, file: FileDiff): string {
  if (file.isNew && original !== null) throw new DiffError('context_mismatch', 'The file already exists.');
  if (!file.isNew && original === null) throw new DiffError('context_mismatch', 'The file does not exist.');
  const src = original === null ? [] : original.split('\n');
  // A trailing newline produces a final '' element; keep it out of the way so appends land before it.
  const hadTrailingNewline = original !== null && original.endsWith('\n');
  if (hadTrailingNewline) src.pop();

  const out: string[] = [];
  let cursor = 0; // 0-based index into src
  for (const h of file.hunks) {
    const start = h.oldLines === 0 ? h.oldStart : h.oldStart - 1; // oldStart is the line AFTER which an insert goes
    if (start < cursor || start > src.length) throw new DiffError('context_mismatch', 'Hunks overlap or are out of range.');
    while (cursor < start) out.push(src[cursor++] ?? '');
    for (const l of h.lines) {
      if (l.t === '+') {
        out.push(l.text);
      } else {
        if (src[cursor] !== l.text) throw new DiffError('context_mismatch', 'The diff does not match the current file.');
        if (l.t === ' ') out.push(src[cursor] ?? '');
        cursor++;
      }
    }
  }
  while (cursor < src.length) out.push(src[cursor++] ?? '');
  const joined = out.join('\n');
  return original === null || hadTrailingNewline || out.length === 0 ? joined + (out.length ? '\n' : '') : joined;
}

/** Applies a parsed diff against a file reader. Returns the new content per path; nothing is written anywhere. */
export async function applyDiff(
  files: FileDiff[],
  read: (path: string) => Promise<string | null>,
): Promise<Map<string, { before: string | null; after: string }>> {
  const result = new Map<string, { before: string | null; after: string }>();
  for (const f of files) {
    if (result.has(f.newPath)) throw new DiffError('malformed', 'The same file appears twice.');
    const before = await read(f.newPath);
    result.set(f.newPath, { before, after: applyFileDiff(before, f) });
  }
  return result;
}

export function countChanges(files: FileDiff[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const f of files) {
    for (const h of f.hunks) {
      for (const l of h.lines) {
        if (l.t === '+') additions++;
        else if (l.t === '-') deletions++;
      }
    }
  }
  return { additions, deletions };
}

/** Added lines (text only) per file, for the secret scan. */
export function addedLines(files: FileDiff[]): Array<{ path: string; line: string }> {
  const out: Array<{ path: string; line: string }> = [];
  for (const f of files) for (const h of f.hunks) for (const l of h.lines) if (l.t === '+') out.push({ path: f.newPath, line: l.text });
  return out;
}

// ---------------------------------------------------------------------------- creating a diff
const CONTEXT = 3;

/**
 * Creates a unified diff for one file (before === null means a new file). Trims the common prefix and suffix, then
 * runs an LCS on the middle. Inputs are capped by the caller (templates: small files only), so O(n*m) is fine; the
 * cell cap below stops a pathological input from hanging the API.
 */
export function createFileDiff(path: string, before: string | null, after: string): string {
  const a = before === null ? [] : splitLines(before);
  const b = splitLines(after);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  if (am.length * bm.length > 4_000_000) throw new DiffError('too_large', 'The change is too large to diff.');

  // LCS table over the middle section.
  const n = am.length;
  const m = bm.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let x = n - 1; x >= 0; x--) {
    for (let y = m - 1; y >= 0; y--) {
      const row = dp[x] as Uint32Array;
      const next = dp[x + 1] as Uint32Array;
      row[y] = am[x] === bm[y] ? (next[y + 1] as number) + 1 : Math.max(next[y] as number, row[y + 1] as number);
    }
  }
  // Edit script over the whole file: [type, text] with the common prefix/suffix as context.
  const script: DiffLine[] = [];
  for (let k = 0; k < pre; k++) script.push({ t: ' ', text: a[k] ?? '' });
  let x = 0;
  let y = 0;
  while (x < n && y < m) {
    if (am[x] === bm[y]) {
      script.push({ t: ' ', text: am[x] ?? '' });
      x++;
      y++;
    } else if (((dp[x + 1] as Uint32Array)[y] as number) >= ((dp[x] as Uint32Array)[y + 1] as number)) {
      script.push({ t: '-', text: am[x++] ?? '' });
    } else {
      script.push({ t: '+', text: bm[y++] ?? '' });
    }
  }
  while (x < n) script.push({ t: '-', text: am[x++] ?? '' });
  while (y < m) script.push({ t: '+', text: bm[y++] ?? '' });
  for (let k = a.length - suf; k < a.length; k++) script.push({ t: ' ', text: a[k] ?? '' });

  if (!script.some((l) => l.t !== ' ')) return ''; // no change

  // Group into hunks with CONTEXT lines around changes.
  const changeIdx = script.map((l, idx) => (l.t === ' ' ? -1 : idx)).filter((idx) => idx >= 0);
  const ranges: Array<[number, number]> = [];
  for (const idx of changeIdx) {
    const lo = Math.max(0, idx - CONTEXT);
    const hi = Math.min(script.length - 1, idx + CONTEXT);
    const last = ranges[ranges.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else ranges.push([lo, hi]);
  }
  const header = [`--- ${before === null ? '/dev/null' : `a/${path}`}`, `+++ b/${path}`];
  const body: string[] = [];
  for (const [lo, hi] of ranges) {
    const slice = script.slice(lo, hi + 1);
    const oldBefore = script.slice(0, lo).filter((l) => l.t !== '+').length;
    const newBefore = script.slice(0, lo).filter((l) => l.t !== '-').length;
    const oldCount = slice.filter((l) => l.t !== '+').length;
    const newCount = slice.filter((l) => l.t !== '-').length;
    // Unified format: an empty side starts at (line before), i.e. oldBefore, not oldBefore + 1.
    const oldStart = oldCount === 0 ? oldBefore : oldBefore + 1;
    const newStart = newCount === 0 ? newBefore : newBefore + 1;
    body.push(`@@ -${oldStart}${oldCount === 1 ? '' : `,${oldCount}`} +${newStart}${newCount === 1 ? '' : `,${newCount}`} @@`);
    for (const l of slice) body.push(`${l.t}${l.text}`);
  }
  return [...header, ...body].join('\n') + '\n';
}

function splitLines(s: string): string[] {
  if (s === '') return [];
  const parts = s.split('\n');
  if (s.endsWith('\n')) parts.pop();
  return parts;
}
