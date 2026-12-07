// Deterministic fix templates: the loader and the edit engine. Templates are DATA (rules/fix-templates/*.json);
// this file holds the only code that can run them. No network, no LLM, no shell. Same input => same diff.
//
// The engine never sees a secret value: the secret template rewrites a declaration line into an environment lookup
// and only reuses the variable NAME. The matched literal is dropped, not copied anywhere (including errors).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { FixTemplateSummary } from '@audit/shared';
import { createFileDiff } from './unified-diff';

// ------------------------------------------------------------------ errors
export class TemplateError extends Error {
  constructor(
    readonly code:
      | 'template_not_found'
      | 'not_applicable'
      | 'bad_param'
      | 'file_not_found'
      | 'no_match'
      | 'already_applied'
      | 'unsupported'
      | 'verify_failed',
    /** Plain-language, safe to show to a user. Never contains file content. */
    message: string,
  ) {
    super(message);
    this.name = 'TemplateError';
  }
}

// ------------------------------------------------------------------ template schema (strict)
const OperationSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('json_dependency_set'),
      version: z.literal('param.targetVersion'),
      preserveRangePrefix: z.boolean().default(true),
      transitive: z.enum(['overrides', 'none']).default('none'),
    })
    .strict(),
  z
    .object({
      op: z.literal('regex_replace_line'),
      variants: z.array(z.object({ pattern: z.string().min(1).max(500), replacement: z.string().max(500) }).strict()).min(1).max(5),
      failIfNoMatch: z.string().min(1).max(300),
    })
    .strict(),
  z
    .object({
      op: z.literal('insert_after_regex'),
      pattern: z.string().min(1).max(500),
      insert: z.array(z.string().max(300)).min(1).max(30),
      onlyOnce: z.boolean().default(true),
      failIfAbsent: z.string().min(1).max(300),
    })
    .strict(),
  z.object({ op: z.literal('dockerfile_pin_from'), digest: z.literal('param.digest') }).strict(),
]);

const ParamSchema = z
  .object({
    required: z.boolean().optional(),
    pattern: z.string().max(300),
    defaultFrom: z.enum(['fixedVersion']).optional(),
  })
  .strict();

export const FixTemplateSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    title: z.string().min(1).max(200),
    moduleIds: z.array(z.string().regex(/^[0-9a-z_-]{1,32}$/i)).min(1).max(10),
    ruleIds: z.array(z.string().min(1).max(200)).min(1).max(20),
    limits: z.string().min(1).max(1500),
    params: z.record(ParamSchema),
    target: z
      .object({
        file: z.literal('filePath').optional(),
        line: z.literal('line').optional(),
        extensions: z.array(z.string().regex(/^\.[a-z0-9]{1,8}$/)).max(12).optional(),
        manifestFor: z.literal('filePath').optional(),
        ecosystems: z.array(z.string()).max(8).optional(),
        manifest: z.string().max(100).optional(),
      })
      .strict(),
    operations: z.array(OperationSchema).min(1).max(6),
    rationale: z.string().min(1).max(2000),
  })
  .strict();
export type FixTemplate = z.infer<typeof FixTemplateSchema>;

// ------------------------------------------------------------------ registry
export class TemplateRegistry {
  private readonly byId = new Map<string, FixTemplate>();

  constructor(templates: FixTemplate[]) {
    for (const t of templates) {
      if (this.byId.has(t.id)) throw new Error(`Duplicate fix template id: ${t.id}`);
      this.byId.set(t.id, t);
    }
  }

  get(id: string): FixTemplate | undefined {
    return this.byId.get(id);
  }

  all(): FixTemplate[] {
    return [...this.byId.values()];
  }

  /** Templates that may apply to a finding (module + rule match only; the engine re-checks the actual file). */
  matching(f: Pick<FindingContext, 'moduleId' | 'ruleId'>): FixTemplate[] {
    return this.all().filter((t) => t.moduleIds.includes(f.moduleId) && t.ruleIds.some((r) => ruleMatches(r, f.ruleId)));
  }

  summaries(): FixTemplateSummary[] {
    return this.all().map((t) => ({ id: t.id, title: t.title, moduleIds: t.moduleIds, ruleIds: t.ruleIds, limits: t.limits }));
  }
}

/** '*' alone matches any rule; a leading or trailing '*' is a suffix/prefix match; otherwise exact. */
export function ruleMatches(pattern: string, ruleId: string): boolean {
  if (pattern === '*') return true;
  const star = pattern.startsWith('*') && pattern.endsWith('*') && pattern.length > 2;
  if (star) return ruleId.includes(pattern.slice(1, -1));
  if (pattern.endsWith('*')) return ruleId.startsWith(pattern.slice(0, -1));
  if (pattern.startsWith('*')) return ruleId.endsWith(pattern.slice(1));
  return pattern === ruleId;
}

/**
 * Loads every *.json in a directory. Invalid templates THROW at startup: a typo in a template must stop the API from
 * booting rather than silently offering a half-working fix. The default directory must be present in the API image
 * (see integration note).
 */
/** FIX_TEMPLATES_DIR, else <cwd>/rules/fix-templates when it exists, else <repo root>/rules/fix-templates (relative to this file, so the API boots from apps/api too). */
export function defaultTemplatesDir(): string {
  if (process.env.FIX_TEMPLATES_DIR) return process.env.FIX_TEMPLATES_DIR;
  const fromCwd = resolve(process.cwd(), 'rules/fix-templates');
  return existsSync(fromCwd) ? fromCwd : resolve(__dirname, '..', '..', '..', '..', 'rules', 'fix-templates');
}

export function loadTemplatesFromDir(dir: string = defaultTemplatesDir()): TemplateRegistry {
  const templates: FixTemplate[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const raw = JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown;
    const parsed = FixTemplateSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`Invalid fix template ${name}: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
    }
    for (const op of parsed.data.operations) assertSafePatterns(op, name);
    templates.push(parsed.data);
  }
  return new TemplateRegistry(templates);
}

/** Patterns are repo-reviewed data, but still compile-checked and banned from the classic nested-quantifier shape. */
function assertSafePatterns(op: FixTemplate['operations'][number], file: string): void {
  const patterns = op.op === 'regex_replace_line' ? op.variants.map((v) => v.pattern) : op.op === 'insert_after_regex' ? [op.pattern] : [];
  for (const p of patterns) {
    new RegExp(p); // throws on a syntax error
    if (/\([^)]*[+*]\)[+*]/.test(p)) throw new Error(`Fix template ${file}: nested quantifier in pattern (ReDoS risk)`);
  }
}

// ------------------------------------------------------------------ engine
export interface FindingContext {
  moduleId: string;
  ruleId: string;
  filePath: string | null;
  line: number | null;
  packageEcosystem: string | null;
  packageName: string | null;
  installedVersion: string | null;
  fixedVersion: string | null;
}

export interface TemplateResult {
  templateId: string;
  files: Array<{ path: string; before: string; after: string }>;
  /** Unified diff text covering every changed file. */
  diff: string;
  rationale: string;
  /** Templates never add dependencies: always empty. Kept so the caller has one shape for both patch origins. */
  newDependencies: [];
}

const MAX_FILE_BYTES = 400_000;
const MAX_LINE_CHARS = 2_000;

export async function runTemplate(
  template: FixTemplate,
  finding: FindingContext,
  rawParams: Record<string, string>,
  read: (path: string) => Promise<string | null>,
): Promise<TemplateResult> {
  if (!template.moduleIds.includes(finding.moduleId) || !template.ruleIds.some((r) => ruleMatches(r, finding.ruleId))) {
    throw new TemplateError('not_applicable', 'This fix does not apply to this kind of finding.');
  }
  const params = resolveParams(template, finding, rawParams);

  // Pick the file to edit.
  let path: string;
  if (template.target.manifestFor) {
    if (finding.packageEcosystem !== null && template.target.ecosystems && !template.target.ecosystems.includes(finding.packageEcosystem.toLowerCase())) {
      throw new TemplateError('not_applicable', 'This fix only covers npm packages.');
    }
    const dir = finding.filePath && finding.filePath.includes('/') ? finding.filePath.slice(0, finding.filePath.lastIndexOf('/') + 1) : '';
    path = `${dir}${template.target.manifest ?? 'package.json'}`;
  } else {
    if (!finding.filePath) throw new TemplateError('not_applicable', 'The finding has no file location, so no automatic fix is possible.');
    path = finding.filePath;
  }
  if (template.target.extensions && !template.target.extensions.some((e) => path.toLowerCase().endsWith(e))) {
    throw new TemplateError('not_applicable', 'This fix does not cover this file type.');
  }
  if (template.target.line && (finding.line === null || finding.line < 1)) {
    throw new TemplateError('not_applicable', 'The finding has no line number, so no automatic fix is possible.');
  }

  const before = await read(path);
  if (before === null) throw new TemplateError('file_not_found', 'The file named by the finding is not in the audited snapshot.');
  if (Buffer.byteLength(before, 'utf8') > MAX_FILE_BYTES) throw new TemplateError('unsupported', 'The file is too large for an automatic fix.');

  let after = before;
  for (const op of template.operations) after = applyOperation(op, after, finding, params);
  if (after === before) throw new TemplateError('already_applied', 'The fix would not change the file (it may already be applied).');

  const diff = createFileDiff(path, before, after);
  const rationale = fillRationale(template.rationale, finding, params);
  return { templateId: template.id, files: [{ path, before, after }], diff, rationale, newDependencies: [] };
}

function resolveParams(t: FixTemplate, f: FindingContext, raw: Record<string, string>): Record<string, string> {
  for (const k of Object.keys(raw)) {
    if (!(k in t.params)) throw new TemplateError('bad_param', `Unknown option "${k.slice(0, 40)}".`);
  }
  const out: Record<string, string> = {};
  for (const [name, def] of Object.entries(t.params)) {
    let v = raw[name];
    if (v === undefined && def.defaultFrom === 'fixedVersion' && f.fixedVersion) v = f.fixedVersion;
    if (v === undefined) {
      if (def.required || def.defaultFrom) throw new TemplateError('bad_param', `Option "${name}" is required.`);
      continue;
    }
    if (!new RegExp(def.pattern).test(v)) throw new TemplateError('bad_param', `Option "${name}" has an invalid value.`);
    out[name] = v;
  }
  return out;
}

function fillRationale(text: string, f: FindingContext, p: Record<string, string>): string {
  const vars: Record<string, string> = {
    package: f.packageName ?? 'the package',
    installedVersion: f.installedVersion ?? 'the installed version',
    targetVersion: p.targetVersion ?? '',
  };
  return text.replace(/\{\{(package|installedVersion|targetVersion)\}\}/g, (_m, k: string) => vars[k] ?? '');
}

function requireParam(params: Record<string, string>, name: string): string {
  const v = params[name];
  if (v === undefined || v === '') throw new TemplateError('bad_param', `Missing parameter ${name}.`);
  return v;
}

function applyOperation(op: FixTemplate['operations'][number], text: string, f: FindingContext, params: Record<string, string>): string {
  switch (op.op) {
    case 'json_dependency_set':
      return jsonDependencySet(text, f, requireParam(params, 'targetVersion'), op.preserveRangePrefix, op.transitive);
    case 'regex_replace_line':
      return regexReplaceLine(text, f.line as number, op.variants, op.failIfNoMatch);
    case 'insert_after_regex':
      return insertAfterRegex(text, op.pattern, op.insert, op.onlyOnce, op.failIfAbsent);
    case 'dockerfile_pin_from':
      return dockerfilePinFrom(text, f.line as number, requireParam(params, 'digest'));
  }
}

// ---- token expansion: {{gN}} and {{env:gN}}. Never a JS replacement string, so '$1' stays literal.
export function expandTokens(tpl: string, groups: string[]): string {
  return tpl.replace(/\{\{(env:)?g(\d)\}\}/g, (_m, env: string | undefined, n: string) => {
    const g = groups[Number(n)] ?? '';
    return env ? toUpperSnake(g) : g;
  });
}

export function toUpperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

function regexReplaceLine(text: string, line1: number, variants: Array<{ pattern: string; replacement: string }>, failMsg: string): string {
  const lines = text.split('\n');
  const idx = line1 - 1;
  if (idx < 0 || idx >= lines.length) throw new TemplateError('no_match', failMsg);
  const line = lines[idx] ?? '';
  if (line.length > MAX_LINE_CHARS) throw new TemplateError('unsupported', 'The reported line is too long for an automatic fix.');
  // CRLF files: the '\r' stays on the line; the patterns' trailing \s* absorbs it and we re-append it.
  const cr = line.endsWith('\r') ? '\r' : '';
  const body = cr ? line.slice(0, -1) : line;
  for (const v of variants) {
    const m = new RegExp(v.pattern).exec(body);
    if (!m) continue;
    const replaced = body.slice(0, m.index) + expandTokens(v.replacement, m) + body.slice(m.index + m[0].length);
    lines[idx] = replaced + cr;
    return lines.join('\n');
  }
  throw new TemplateError('no_match', failMsg);
}

function insertAfterRegex(text: string, pattern: string, insert: string[], onlyOnce: boolean, failMsg: string): string {
  const lines = text.split('\n');
  const re = new RegExp(pattern);
  const out: string[] = [];
  let done = false;
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i] ?? '';
    out.push(cur);
    if (done && onlyOnce) continue;
    const body = cur.endsWith('\r') ? cur.slice(0, -1) : cur;
    const m = re.exec(body);
    if (!m) continue;
    const block = insert.map((l) => expandTokens(l, m));
    // Idempotent: if the next lines already equal the block (ignoring blanks), the fix is already applied.
    const next = lines.slice(i + 1, i + 1 + block.length).map((l) => l.trimEnd());
    if (block.every((b, k) => b.trimEnd() === next[k])) throw new TemplateError('already_applied', 'The fix is already present in the file.');
    out.push(...block);
    done = true;
  }
  if (!done) throw new TemplateError('no_match', failMsg);
  return out.join('\n');
}

function dockerfilePinFrom(text: string, line1: number, digest: string): string {
  const lines = text.split('\n');
  const idx = line1 - 1;
  if (idx < 0 || idx >= lines.length) throw new TemplateError('no_match', 'The reported line is not in the file.');
  const cur = lines[idx] ?? '';
  const cr = cur.endsWith('\r') ? '\r' : '';
  const body = cr ? cur.slice(0, -1) : cur;
  const m = /^(\s*FROM\s+(?:--platform=\S+\s+)?)(\S+)(\s+AS\s+\S+)?\s*$/i.exec(body);
  if (!m) throw new TemplateError('no_match', 'The reported line is not a simple FROM line.');
  const image = m[2] ?? '';
  if (image.includes('@sha256:')) throw new TemplateError('already_applied', 'The FROM line already has a digest.');
  if (image.includes('$')) throw new TemplateError('unsupported', 'The image name uses a variable, so it cannot be pinned automatically.');
  if (image.toLowerCase() === 'scratch') throw new TemplateError('not_applicable', '"scratch" has no digest to pin.');
  lines[idx] = `${m[1] ?? ''}${image}@${digest}${m[3] ?? ''}${cr}`;
  return lines.join('\n');
}

// ---- package.json edit. Textual (keeps the user's formatting), then verified by re-parsing.
const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

export function cmpSemver(a: string, b: string): number {
  const pa = (a.split(/[-+]/)[0] ?? '').split('.').map(Number);
  const pb = (b.split(/[-+]/)[0] ?? '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

function jsonDependencySet(
  text: string,
  f: FindingContext,
  target: string,
  preservePrefix: boolean,
  transitive: 'overrides' | 'none',
): string {
  if (!f.packageName) throw new TemplateError('not_applicable', 'The finding does not name a package.');
  if (f.installedVersion && cmpSemver(target, f.installedVersion) <= 0) {
    throw new TemplateError('bad_param', 'The target version is not newer than the installed version.');
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new TemplateError('unsupported', 'package.json is not valid JSON, so it was not changed.');
  }
  const name = f.packageName;
  const nameRe = escapeRe(JSON.stringify(name));

  for (const section of DEP_SECTIONS) {
    const obj = parsed[section];
    if (!isRecord(obj) || typeof obj[name] !== 'string') continue;
    const spec = obj[name] as string;
    const m = /^([\^~]|>=)?(\d+\.\d+\.\d+.*)$/.exec(spec);
    if (!m) throw new TemplateError('unsupported', 'The current version requirement is not a plain version, so it was not changed.');
    const newSpec = `${preservePrefix ? (m[1] ?? '') : ''}${target}`;
    // Replace inside the section's text span only (the same name may appear in "overrides").
    const span = objectSpan(text, section);
    if (!span) throw new TemplateError('verify_failed', 'Could not locate the dependency section safely.');
    const seg = text.slice(span[0], span[1]);
    const re = new RegExp(`(${nameRe}\\s*:\\s*")[^"]*(")`);
    if (!re.test(seg)) throw new TemplateError('verify_failed', 'Could not locate the dependency entry safely.');
    const out = text.slice(0, span[0]) + seg.replace(re, (_x, a: string, b: string) => `${a}${newSpec}${b}`) + text.slice(span[1]);
    verifyJson(out, (p) => isRecord(p[section]) && (p[section] as Record<string, unknown>)[name] === newSpec);
    return out;
  }

  if (transitive !== 'overrides') throw new TemplateError('not_applicable', 'The package is not a direct dependency in package.json.');
  // Indirect dependency: pin via "overrides". Adds no new package: the package is already in the tree.
  return setOverride(text, parsed, name, nameRe, target);
}

function setOverride(text: string, parsed: Record<string, unknown>, name: string, nameRe: string, target: string): string {
  const ov = parsed.overrides;
  const check = (p: Record<string, unknown>): boolean => isRecord(p.overrides) && (p.overrides as Record<string, unknown>)[name] === target;
  if (isRecord(ov)) {
    if (typeof ov[name] === 'string') {
      const span = objectSpan(text, 'overrides');
      if (!span) throw new TemplateError('verify_failed', 'Could not locate the overrides section safely.');
      const seg = text.slice(span[0], span[1]);
      const out = text.slice(0, span[0]) + seg.replace(new RegExp(`(${nameRe}\\s*:\\s*")[^"]*(")`), (_x, a: string, b: string) => `${a}${target}${b}`) + text.slice(span[1]);
      verifyJson(out, check);
      return out;
    }
    if (ov[name] !== undefined) throw new TemplateError('unsupported', 'An existing override for this package is not a plain version.');
    const span = objectSpan(text, 'overrides');
    if (!span) throw new TemplateError('verify_failed', 'Could not locate the overrides section safely.');
    const indent = detectIndent(text);
    const hasEntries = Object.keys(ov).length > 0;
    // span[1] is the index of the closing brace. Insert the entry right after the opening brace.
    const open = text.indexOf('{', span[0]);
    const entry = `\n${indent}${indent}${JSON.stringify(name)}: ${JSON.stringify(target)}${hasEntries ? ',' : ''}`;
    const out = text.slice(0, open + 1) + entry + text.slice(open + 1);
    verifyJson(out, check);
    return out;
  }
  if (ov !== undefined) throw new TemplateError('unsupported', 'The existing "overrides" field is not an object.');
  const lastBrace = text.lastIndexOf('}');
  if (lastBrace < 0) throw new TemplateError('unsupported', 'package.json is not a JSON object.');
  const head = text.slice(0, lastBrace).replace(/\s+$/, '');
  const indent = detectIndent(text);
  const block = `,\n${indent}"overrides": {\n${indent}${indent}${JSON.stringify(name)}: ${JSON.stringify(target)}\n${indent}}`;
  const out = `${head}${block}\n${text.slice(lastBrace)}`;
  verifyJson(out, check);
  return out;
}

function verifyJson(text: string, ok: (p: Record<string, unknown>) => boolean): void {
  try {
    if (ok(JSON.parse(text) as Record<string, unknown>)) return;
  } catch {
    /* fall through */
  }
  // The textual edit did not produce what we intended: refuse rather than hand over a broken manifest.
  throw new TemplateError('verify_failed', 'The edit could not be applied safely to package.json.');
}

function detectIndent(text: string): string {
  const m = /\n([ \t]+)"/.exec(text);
  return m ? (m[1] ?? '  ') : '  ';
}

/** [start, endBraceIndex] of the object value of the first `"key": {` at ANY depth. String-aware brace matching. */
function objectSpan(text: string, key: string): [number, number] | null {
  const m = new RegExp(`"${escapeRe(key)}"\\s*:\\s*\\{`).exec(text);
  if (!m) return null;
  let depth = 0;
  let inStr = false;
  for (let i = m.index + m[0].length - 1; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return [m.index, i];
    }
  }
  return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
