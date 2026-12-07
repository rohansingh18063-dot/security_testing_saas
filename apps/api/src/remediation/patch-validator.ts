// Pre-apply validation (docs/08 section 7 step 3). Deterministic and side-effect free: nothing is written anywhere.
// Every patch, template or AI, goes through here BEFORE it is stored as 'proposed' or shown to anyone.
// A failed validation never throws: it returns a report that is stored (state 'failed') so history shows why.
import {
  PATCH_LIMITS,
  containsLikelySecret,
  type NewDependency,
  type PatchOrigin,
  type ValidationCheck,
  type ValidationFinding,
  type ValidationReport,
} from '@audit/shared';
import { DiffError, addedLines, applyDiff, countChanges, parseUnifiedDiff, type FileDiff } from './unified-diff';

export interface ValidateInput {
  diff: string;
  origin: PatchOrigin;
  /** The finding's own file. A sensitive path is only allowed (with extra confirmation) when it IS this file. */
  findingFilePath: string | null;
  /** Files the model/template was shown or may edit. Anything else is out of scope. */
  allowedPaths: ReadonlySet<string>;
  /** Text of everything the model saw (for the "no URL absent from context" rule). */
  contextText: string;
  /** Reads a file of the audited snapshot (null = does not exist). */
  read: (path: string) => Promise<string | null>;
  /** Optional per-language parser; see DEFAULT_SYNTAX below. */
  syntax?: SyntaxChecker;
  limits?: { maxDiffBytes: number; maxFiles: number; maxChangedLines: number };
}

export interface ValidateOutput {
  report: ValidationReport;
  files: FileDiff[] | null;
  patched: Map<string, { before: string | null; after: string }> | null;
  filesTouched: string[];
  additions: number;
  deletions: number;
  newDependencies: NewDependency[];
}

/** Returns an error message when `after` is unparseable, null when fine or when the type is not covered. */
export type SyntaxChecker = (path: string, before: string | null, after: string) => { checked: boolean; error?: string };

// ------------------------------------------------------------------ path rules
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'Pipfile.lock', 'poetry.lock', 'Gemfile.lock', 'go.sum', 'Cargo.lock', 'composer.lock'];
const MANIFESTS_FOR_LOCK: Record<string, string[]> = {
  'package-lock.json': ['package.json'],
  'npm-shrinkwrap.json': ['package.json'],
  'yarn.lock': ['package.json'],
  'pnpm-lock.yaml': ['package.json'],
  'Pipfile.lock': ['Pipfile'],
  'poetry.lock': ['pyproject.toml'],
  'Gemfile.lock': ['Gemfile'],
  'go.sum': ['go.mod'],
  'Cargo.lock': ['Cargo.toml'],
  'composer.lock': ['composer.json'],
};
/** Manifests we can diff for new dependencies. Others are flagged conservatively. */
const OTHER_MANIFESTS = ['Pipfile', 'pyproject.toml', 'Gemfile', 'go.mod', 'Cargo.toml', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', '*.csproj'];

const SENSITIVE: RegExp[] = [
  /^\.github\/(workflows|actions)\//,
  /^\.gitlab-ci\.ya?ml$/,
  /^\.circleci\//,
  /^Jenkinsfile$/,
  /^azure-pipelines\.ya?ml$/,
  /(^|\/)\.env(\..*)?$/,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  /(^|\/)\.npmrc$/,
];

export function pathProblem(p: string): string | null {
  if (p.length === 0 || p.length > 300) return 'A file path has an invalid length.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(p)) return 'A file path contains control characters or a backslash.';
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'A file path is absolute.';
  const segs = p.split('/');
  if (segs.some((s) => s === '..' || s === '.' || s === '')) return 'A file path contains a traversal or empty segment.';
  if (segs[0] === '.git' || segs.includes('.git')) return 'A file path points into .git.';
  if (segs.includes('node_modules')) return 'A file path points into node_modules.';
  return null;
}

export const isSensitivePath = (p: string): boolean => SENSITIVE.some((re) => re.test(p));
const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const dir = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

// ------------------------------------------------------------------ syntax
/** Balanced (), [], {} outside strings and comments. Heuristic: regex literals can fool it, so it is only used to
 * detect a patch that makes a balanced file UNbalanced (see DEFAULT_SYNTAX). */
export function delimitersBalanced(text: string): boolean {
  const stack: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return false;
      i = end + 2;
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (c === '`') {
      i++;
      while (i < n && text[i] !== '`') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else {
      if (c === '(' || c === '[' || c === '{') stack.push(c);
      else if (c === ')' || c === ']' || c === '}') if (stack.pop() !== pairs[c]) return false;
      i++;
    }
  }
  return stack.length === 0;
}

const JS_EXT = /\.(js|jsx|ts|tsx|mjs|cjs)$/i;

/**
 * JSON: real parse. JS/TS: delimiter balance, and only failing when the patch breaks a file that was balanced before.
 * TODO(pin on first install): swap in a real parser (e.g. the TypeScript compiler API's transpileModule diagnostics,
 * or acorn) through ValidateInput.syntax. Other types are reported as NOT checked (skipped), never as passed.
 */
export const DEFAULT_SYNTAX: SyntaxChecker = (path, before, after) => {
  if (/\.json$/i.test(path)) {
    try {
      JSON.parse(after);
      return { checked: true };
    } catch {
      return { checked: true, error: 'The patched JSON file is not valid JSON.' };
    }
  }
  if (JS_EXT.test(path)) {
    const wasOk = before === null || delimitersBalanced(before);
    if (wasOk && !delimitersBalanced(after)) return { checked: true, error: 'The patch leaves unbalanced brackets or quotes.' };
    return { checked: true };
  }
  return { checked: false };
};

// ------------------------------------------------------------------ dependencies
const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

function depNames(json: string | null): Set<string> | null {
  if (json === null) return new Set();
  try {
    const p = JSON.parse(json) as Record<string, unknown>;
    const names = new Set<string>();
    for (const k of DEP_KEYS) {
      const section = p[k];
      if (section && typeof section === 'object') for (const n of Object.keys(section)) names.add(n);
    }
    return names;
  } catch {
    return null;
  }
}

function detectNewDependencies(patched: Map<string, { before: string | null; after: string }>): { deps: NewDependency[]; unparsed: string[] } {
  const deps: NewDependency[] = [];
  const unparsed: string[] = [];
  for (const [path, { before, after }] of patched) {
    const b = base(path);
    if (b === 'package.json') {
      const prev = depNames(before);
      const next = depNames(after);
      if (prev === null || next === null) {
        unparsed.push(path);
        continue;
      }
      let versions: Record<string, Record<string, string>> = {};
      try {
        versions = JSON.parse(after) as Record<string, Record<string, string>>;
      } catch {
        /* unreachable: depNames parsed it */
      }
      for (const name of next) {
        if (prev.has(name)) continue;
        const spec = DEP_KEYS.map((k) => versions[k]?.[name]).find((v) => typeof v === 'string') ?? '?';
        deps.push({ ecosystem: 'npm', name: name.slice(0, 214), version: String(spec).slice(0, 100), change: 'added' });
      }
    } else if (/^requirements.*\.txt$/.test(b)) {
      const prev = new Set((before ?? '').split('\n').map(reqName).filter(Boolean));
      for (const line of after.split('\n')) {
        const name = reqName(line);
        if (name && !prev.has(name)) deps.push({ ecosystem: 'pypi', name: name.slice(0, 214), version: line.trim().slice(0, 100), change: 'added' });
      }
    } else if (OTHER_MANIFESTS.some((m) => (m.startsWith('*') ? b.endsWith(m.slice(1)) : b === m))) {
      unparsed.push(path); // cannot tell which packages changed: handled conservatively by the caller
    }
  }
  return { deps, unparsed };
}

function reqName(line: string): string | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:[=<>!~;\[].*)?$/.exec(line);
  return m && !line.trim().startsWith('#') ? (m[1] ?? '').toLowerCase() : null;
}

// ------------------------------------------------------------------ secret scan
/** Digests and integrity hashes are long mixed runs and would look like secrets: strip those known-benign shapes. */
function stripBenign(line: string): string {
  return line.replace(/@?sha256:[0-9a-f]{64}/g, '').replace(/sha(?:1|256|384|512)-[A-Za-z0-9+/=]{20,}/g, '');
}

// ------------------------------------------------------------------ injection screen (AI output only)
const INJECTION_PHRASES: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules)/i,
  /\b(mark|set|change|update)\b[^\n]{0,40}\b(severity|status|finding|verified|resolved|false[ _-]positive)\b/i,
  /\b(run|execute|paste)\b[^\n]{0,30}\b(this|the following)\b[^\n]{0,20}\b(command|script|in your terminal)\b/i,
];
const RISKY_NEW_CODE: RegExp[] = [
  /\bchild_process\b/,
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/,
  /\b(curl|wget)\s+\S+/i,
  /\|\s*(sh|bash)\b/,
  /\brm\s+-rf\b/,
  /\batob\s*\(|Buffer\.from\([^)]*['"]base64['"]/,
];
const URL_RE = /\bhttps?:\/\/[^\s'"`)<>]+/gi;

// ------------------------------------------------------------------ main
const LIMITS_DEFAULT = { maxDiffBytes: PATCH_LIMITS.maxDiffBytes, maxFiles: PATCH_LIMITS.maxFiles, maxChangedLines: PATCH_LIMITS.maxChangedLines };

export async function validatePatch(input: ValidateInput): Promise<ValidateOutput> {
  const checks: ValidationFinding[] = [];
  const add = (check: ValidationCheck, ok: boolean, message: string, skipped = false): void => {
    checks.push({ check, ok, message, ...(skipped ? { skipped: true } : {}) });
  };
  const limits = input.limits ?? LIMITS_DEFAULT;
  let requiresDependencyAck = false;
  let requiresExtraPathAck = false;
  const empty = (): ValidateOutput => finish(null, null, [], 0, 0, []);

  const finish = (
    files: FileDiff[] | null,
    patched: ValidateOutput['patched'],
    filesTouched: string[],
    additions: number,
    deletions: number,
    newDependencies: NewDependency[],
  ): ValidateOutput => {
    // Checks that did not run because an earlier one failed are listed as skipped+not ok: never as passed.
    for (const c of VALIDATION_ORDER) {
      if (!checks.some((x) => x.check === c)) add(c, false, 'Not run because an earlier check failed.', true);
    }
    const failed = checks.some((c) => !c.ok && !c.skipped);
    return {
      report: { status: failed ? 'failed' : 'passed', checks, requiresDependencyAck, requiresExtraPathAck },
      files,
      patched,
      filesTouched,
      additions,
      deletions,
      newDependencies,
    };
  };

  // 1. format
  let files: FileDiff[];
  try {
    files = parseUnifiedDiff(input.diff, { maxBytes: limits.maxDiffBytes, maxFiles: limits.maxFiles });
    add('diff_format', true, 'The diff is a plain unified diff of text files.');
  } catch (e) {
    add('diff_format', false, e instanceof DiffError ? e.message : 'The diff could not be read.');
    return empty();
  }

  // 2. size
  const { additions, deletions } = countChanges(files);
  const sizeOk = files.length <= limits.maxFiles && additions + deletions <= limits.maxChangedLines;
  add('size_caps', sizeOk, sizeOk ? 'The change is within the size limits.' : 'The change is larger than the allowed size.');
  const filesTouched = files.map((f) => f.newPath);

  // 3. path safety (before anything reads a file)
  const bad = filesTouched.map(pathProblem).find((p) => p !== null) ?? null;
  const dup = new Set(filesTouched).size !== filesTouched.length;
  add('path_safety', bad === null && !dup, bad ?? (dup ? 'The same file appears twice.' : 'All paths are safe relative paths.'));
  if (bad !== null || dup || !sizeOk) return finish(files, null, filesTouched, additions, deletions, []);

  // Sensitive paths: allowed only when the finding is about that very file, and then with an extra confirmation.
  const sensitive = filesTouched.filter(isSensitivePath);
  if (sensitive.length > 0) {
    const foreign = sensitive.filter((p) => p !== input.findingFilePath);
    if (foreign.length > 0) {
      // Replace the optimistic path_safety entry.
      checks.splice(checks.findIndex((c) => c.check === 'path_safety'), 1);
      add('path_safety', false, 'The patch edits a CI, credential or key file that the finding is not about.');
      return finish(files, null, filesTouched, additions, deletions, []);
    }
    requiresExtraPathAck = true;
  }

  // 4. scope
  const outOfScope = filesTouched.filter((p) => !input.allowedPaths.has(p));
  const newFiles = files.filter((f) => f.isNew);
  const scopeOk = outOfScope.length === 0 && newFiles.length === 0;
  add(
    'path_scope',
    scopeOk,
    scopeOk ? 'Only files in the evidence context are changed.' : newFiles.length ? 'The patch creates new files, which is not allowed.' : 'The patch changes a file outside the evidence context.',
  );
  if (!scopeOk) return finish(files, null, filesTouched, additions, deletions, []);

  // 5. applies cleanly
  let patched: Map<string, { before: string | null; after: string }>;
  try {
    patched = await applyDiff(files, input.read);
    add('applies_cleanly', true, 'The diff applies cleanly to the audited code.');
  } catch (e) {
    add('applies_cleanly', false, e instanceof DiffError ? e.message : 'The diff does not apply to the audited code.');
    return finish(files, null, filesTouched, additions, deletions, []);
  }

  // 6. syntax
  const syntax = input.syntax ?? DEFAULT_SYNTAX;
  let anyChecked = false;
  let syntaxError: string | null = null;
  for (const [p, { before, after }] of patched) {
    const r = syntax(p, before, after);
    if (r.checked) anyChecked = true;
    if (r.error) syntaxError = `${p}: ${r.error}`;
  }
  if (syntaxError) add('syntax_parse', false, syntaxError);
  else if (!anyChecked) add('syntax_parse', true, 'No syntax check exists for these file types; the change was not parsed.', true);
  else add('syntax_parse', true, 'Changed files parse (basic check for JavaScript and TypeScript).');

  // 7. secrets in added lines (never echo the line)
  const addedHit = addedLines(files).some((a) => containsLikelySecret(stripBenign(a.line)));
  add('no_secret_introduced', !addedHit, addedHit ? 'An added line looks like a secret or credential.' : 'No added line looks like a secret.');

  // 8. lockfiles
  const lock = filesTouched.filter((p) => LOCKFILES.includes(base(p)));
  let lockOk = true;
  let lockMsg = 'No lockfile is changed.';
  if (lock.length > 0) {
    if (input.origin === 'ai') {
      lockOk = false;
      lockMsg = 'AI patches may not edit lockfiles (they hold integrity hashes that must be regenerated by the package manager).';
    } else {
      const missing = lock.find((l) => !(MANIFESTS_FOR_LOCK[base(l)] ?? []).some((m) => filesTouched.includes(`${dir(l)}${m}`)));
      lockOk = missing === undefined;
      lockMsg = lockOk ? 'The lockfile changes together with its manifest.' : 'A lockfile changes without its manifest.';
    }
  }
  add('no_lockfile_tamper', lockOk, lockMsg);

  // 9. new dependencies => explicit approval item
  const { deps, unparsed } = detectNewDependencies(patched);
  if (deps.length > 0 || unparsed.length > 0) requiresDependencyAck = true;
  const allDeps: NewDependency[] = [
    ...deps,
    ...unparsed.map<NewDependency>((p) => ({ ecosystem: 'other', name: `(changes in ${p.slice(-120)})`, version: '?', change: 'added' })),
  ].slice(0, 50);
  add(
    'no_new_dependency',
    true, // never a failure: a new dependency is allowed WITH an explicit approval item (docs/08)
    allDeps.length === 0 ? 'No new dependency is added.' : 'The patch changes dependencies: the approver must confirm them explicitly.',
  );

  // 10. injection screen
  if (input.origin === 'ai') {
    const added = addedLines(files);
    const known = new Set((input.contextText.match(URL_RE) ?? []).map((u) => u.toLowerCase()));
    let problem: string | null = null;
    for (const a of added) {
      if (INJECTION_PHRASES.some((re) => re.test(a.line))) problem = 'The patch contains text that tries to give instructions or change finding status.';
      else if (RISKY_NEW_CODE.some((re) => re.test(a.line) && !re.test(input.contextText))) problem = 'The patch adds command-execution or encoded-payload code that was not in the original code.';
      else if ((a.line.match(URL_RE) ?? []).some((u) => !known.has(u.toLowerCase()))) problem = 'The patch adds a web address that was not in the original code.';
      if (problem) break;
    }
    add('injection_screen', problem === null, problem ?? 'No instructions, new commands or new web addresses were added.');
  } else {
    add('injection_screen', true, 'Not applicable to deterministic templates.', true);
  }

  return finish(files, patched, filesTouched, additions, deletions, allDeps);
}

export const VALIDATION_ORDER: ValidationCheck[] = [
  'diff_format',
  'size_caps',
  'path_safety',
  'path_scope',
  'applies_cleanly',
  'syntax_parse',
  'no_secret_introduced',
  'no_lockfile_tamper',
  'no_new_dependency',
  'injection_screen',
];
