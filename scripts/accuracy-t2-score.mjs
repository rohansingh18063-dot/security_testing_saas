// Scores semgrep output for the T2 fixtures (modules 02, 11, 19, 20, 12). Called by scripts/accuracy-t2.ps1.
// Usage:
//   node scripts/accuracy-t2-score.mjs score  --label <before|after> [--dev-only]
//   node scripts/accuracy-t2-score.mjs report                       (writes docs/accuracy/t2-baseline.md; reads both labels, ALL splits)
// Matching rule (stated in the report): an issue is DETECTED when a finding from a rule of that module whose id matches the
// issue's category (CATEGORY_RULES below) lies in the same file within 3 lines of the labelled line. A look-alike is
// FLAGGED when ANY finding of that module's rules appears in its file (strict: the safe twins are clean on purpose).
// Wilson 95% intervals are computed in this file (formula identical to tools/accuracy-harness/src/wilson.ts) and labelled "computed".
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.accuracy-out', 't2');
const MODULES = [
  { slug: 'auth', id: '02', name: 'AuthN/Z' },
  { slug: 'errors', id: '11', name: 'Errors and logging' },
  { slug: 'reliability', id: '19', name: 'Reliability' },
  { slug: 'ai', id: '20', name: 'AI/LLM security' },
  { slug: 'testaudit', id: '12', name: 'Test audit' },
];
// category slug (ground-truth) -> regex on the rule id. Written before the rule changes; rule ids follow these names.
const CATEGORY_RULES = {
  'route-without-auth': /route-no-|route-without|next-route-no/,
  idor: /idor/,
  'jwt-alg-none': /jwt-alg-none/,
  'jwt-weak-secret': /jwt-(hardcoded|weak)-secret/,
  'jwt-no-expiry': /jwt-no-exp/,
  'jwt-no-verify': /jwt-no-verify/,
  'cookie-flags-missing': /cookie|samesite/,
  'client-side-authz': /client-(supplied|side)/,
  'default-credentials': /default-cred/,
  'stack-trace-to-client': /(error|message|exception|stack|traceback)-to-client/,
  'verbose-error-to-client': /(error|message|exception|stack|traceback)-to-client/,
  'secret-in-log': /secret-in-log/,
  'pii-in-log': /secret-in-log|log-request|log-sensitive/,
  'swallowed-exception': /empty-catch|catch-swallow|except-pass|suppress|swallow/,
  'missing-error-handler': /missing-error-handler|no-error-handler/,
  'missing-timeout': /timeout/,
  'unbounded-retry': /unbounded|retry|while-true/,
  'unhandled-rejection': /unhandled|process-error-handler|then-no-catch|task/,
  'no-graceful-shutdown': /shutdown|sigterm/,
  'prompt-injection-sink': /user-input-in-system|prompt-injection|system-prompt/,
  'llm-output-to-code': /llm-output-to/,
  'missing-output-validation': /output-(no|without)-validation|unvalidated/,
  'hardcoded-llm-key': /hardcoded-llm-key|api-key-literal/,
  'llm-key-in-browser': /browser/,
  'excessive-agency': /agent|tool|dangerous/,
  'rag-no-access-filter': /rag/,
  'test-focused': /focused/,
  'test-skipped': /skipped|skip/,
  'test-no-assertion': /no-assertion/,
  'test-empty-body': /empty-body/,
  'test-trivial-assertion': /trivial/,
  'test-snapshot-only': /snapshot/,
  'empty-test-file': /empty-(suite|file)|imports-only/,
};
const Z = 1.959963984540054;
function wilson(k, n) {
  if (n === 0) return null;
  const p = k / n, z2 = Z * Z, d = 1 + z2 / n, c = (p + z2 / (2 * n)) / d;
  const h = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
  return { p, lo: Math.max(0, c - h), hi: Math.min(1, c + h), k, n };
}
const fmt = (w) => (w ? `${w.p.toFixed(2)} (${w.k}/${w.n}; CI ${w.lo.toFixed(2)}-${w.hi.toFixed(2)})` : 'n/a (N=0)');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function loadFindings(label, slug, kind) {
  const f = join(OUT, label, `t2-${slug}-${kind}`, 'semgrep.json');
  if (!existsSync(f)) throw new Error(`missing ${f}`);
  const j = readJson(f);
  if (j.errors && j.errors.length) console.error(`WARNING ${label} t2-${slug}-${kind}: ${j.errors.length} semgrep error(s): ${j.errors.slice(0, 2).map((e) => e.type || e.message).join('; ')}`);
  return {
    errors: (j.errors || []).length,
    findings: (j.results || []).map((r) => ({ file: r.path.replace(/^\/scan\//, ''), line: r.start.line, rule: String(r.check_id).replace(/^.*?(t2-)/, '$1') })),
  };
}

export function scoreLabel(label) {
  const res = {};
  for (const m of MODULES) {
    const gtV = readJson(join(ROOT, 'fixtures', `t2-${m.slug}-vuln`, 'ground-truth.json'));
    const gtS = readJson(join(ROOT, 'fixtures', `t2-${m.slug}-safe`, 'ground-truth.json'));
    const v = loadFindings(label, m.slug, 'vuln');
    const s = loadFindings(label, m.slug, 'safe');
    const issues = gtV.issues.map((i) => {
      const rx = CATEGORY_RULES[i.category];
      if (!rx) throw new Error(`no category map for ${i.category}`);
      const hit = v.findings.find((f) => f.file === i.file && Math.abs(f.line - i.line) <= 3 && rx.test(f.rule));
      return { id: i.id, category: i.category, split: i.split, variant: i.variant, language: i.language, detected: !!hit, rule: hit ? hit.rule : null };
    });
    const looks = gtS.lookAlikes.map((l) => {
      const hits = s.findings.filter((f) => f.file === l.file);
      return { id: l.id, category: l.category, split: l.split, variant: l.variant, flagged: hits.length > 0, rules: [...new Set(hits.map((h) => h.rule))] };
    });
    const known = new Set(gtS.lookAlikes.map((l) => l.file));
    const strayInSafe = s.findings.filter((f) => !known.has(f.file)).length;
    const totalVulnFindings = v.findings.length;
    res[m.slug] = { moduleId: m.id, issues, looks, semgrepErrors: v.errors + s.errors, strayInSafe, totalVulnFindings };
  }
  return res;
}

function agg(r, split) {
  const is = r.issues.filter((i) => !split || i.split === split);
  const ls = r.looks.filter((l) => !split || l.split === split);
  const tp = is.filter((i) => i.detected).length;
  const fp = ls.filter((l) => l.flagged).length;
  return { n: is.length, tp, m: ls.length, fp, recall: wilson(tp, is.length), fpRate: wilson(fp, ls.length), precision: wilson(tp, tp + fp) };
}

function row(name, a) {
  return `| ${name} | ${a.n} | ${a.m} | ${fmt(a.recall)} | ${fmt(a.precision)} | ${fmt(a.fpRate)} |`;
}

const [cmd, ...rest] = process.argv.slice(2);
const arg = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : null; };

if (cmd === 'score') {
  const label = arg('--label');
  const devOnly = rest.includes('--dev-only');
  const res = scoreLabel(label);
  mkdirSync(join(OUT, label), { recursive: true });
  writeFileSync(join(OUT, label, 'score.json'), JSON.stringify(res, null, 2));
  console.log(`label ${label}${devOnly ? ' (DEV split only shown)' : ''}`);
  for (const m of MODULES) {
    const r = res[m.slug];
    const a = agg(r, devOnly ? 'dev' : null);
    console.log(`${m.id} ${m.name}: vuln N=${a.n} detected=${a.tp} (recall ${a.recall ? a.recall.p.toFixed(2) : 'n/a'}); safe N=${a.m} flagged=${a.fp}; semgrepErrors=${r.semgrepErrors}`);
    if (devOnly) {
      for (const i of r.issues.filter((x) => x.split === 'dev' && !x.detected)) console.log(`   MISS ${i.id} ${i.category} [${i.variant}]`);
      for (const l of r.looks.filter((x) => x.split === 'dev' && x.flagged)) console.log(`   FP   ${l.id} ${l.category}: ${l.rules.join(',')}`);
    }
  }
} else if (cmd === 'report') {
  const before = readJson(join(OUT, 'before', 'score.json'));
  const after = readJson(join(OUT, 'after', 'score.json'));
  const L = [];
  L.push('# T2 modules (02, 11, 19, 20, 12) accuracy baseline');
  L.push('');
  L.push(`Generated by scripts/accuracy-t2.ps1 (scorer: scripts/accuracy-t2-score.mjs) on ${new Date().toISOString()}. Do not hand-edit.`);
  L.push('');
  L.push('Scope: semgrep 1.95.0 (image audit-scanner-semgrep:local, sandbox flags of scripts/run-scanner.ps1) with ONLY the module\'s own rule folder (rules/semgrep/{auth,errors,reliability,ai-security,test-audit}), one run per fixture, over fixtures/t2-<module>-{vuln,safe}.');
  L.push('Static pattern matching only. "before" = rules as committed at HEAD before task B4; "after" = rules after dev-split tuning. Holdout cases were not printed or scored while tuning (dev-only output); the holdout columns were produced by one final run, after which no rule changed.');
  L.push('Independence caveat: one author wrote the fixtures and the rules, and all cases (dev and holdout) existed before any rule was written. Rule features that only a holdout case would have needed were deliberately not written before tuning; dev-driven rule changes may still share patterns with holdout cases. Holdout N is small (5 to 8 vulnerable cases per module), so its intervals are wide.');
  L.push('');
  L.push('Definitions (all figures are computed locally from the scanner output, not asserted):');
  L.push('- Recall = planted issues detected / planted issues. Detected = a finding of a rule of that module whose id fits the issue category (map in the scorer) in the same file within 3 lines of the labelled line.');
  L.push('- False-positive rate = look-alike (safe twin) files with at least one finding from the module\'s rules / look-alike files. Strict: any finding in a safe file counts.');
  L.push('- Precision = detected / (detected + flagged look-alikes). This is precision on the paired fixtures, not on real code; the pairs are small and written by the same author as the rules\' author, so treat as indicative.');
  L.push('- Intervals: Wilson 95% (computed, formula as tools/accuracy-harness/src/wilson.ts). N is the number of cases in that row; small N gives wide intervals.');
  L.push('- Not covered: circuit-breaker markers (absence of a library import is not decidable per call without flooding every outbound call; no fixtures), CWE-770 rate limits, framework-level global handlers beyond what a single file shows.');
  L.push('');
  for (const [title, split] of [['All cases', null], ['Dev split (used while tuning)', 'dev'], ['Holdout split (not looked at while tuning; single final run)', 'holdout']]) {
    L.push(`## ${title}`);
    L.push('');
    L.push('| Module / run | Vuln N | Safe N | Recall | Precision | FP rate on safe twins |');
    L.push('|---|---|---|---|---|---|');
    for (const m of MODULES) {
      L.push(row(`${m.id} ${m.name} before`, agg(before[m.slug], split)));
      L.push(row(`${m.id} ${m.name} after`, agg(after[m.slug], split)));
    }
    L.push('');
  }
  L.push('## Per category, after (all splits)');
  L.push('');
  L.push('| Module | Category | Vuln N | Detected before | Detected after | Safe N | Flagged before | Flagged after |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const m of MODULES) {
    const cats = [...new Set(after[m.slug].issues.map((i) => i.category).concat(after[m.slug].looks.map((l) => l.category)))].sort();
    for (const c of cats) {
      const bi = before[m.slug].issues.filter((i) => i.category === c), ai = after[m.slug].issues.filter((i) => i.category === c);
      const bl = before[m.slug].looks.filter((i) => i.category === c), al = after[m.slug].looks.filter((i) => i.category === c);
      L.push(`| ${m.id} | ${c} | ${ai.length} | ${bi.filter((i) => i.detected).length} | ${ai.filter((i) => i.detected).length} | ${al.length} | ${bl.filter((i) => i.flagged).length} | ${al.filter((i) => i.flagged).length} |`);
    }
  }
  L.push('');
  L.push('## Direct vs indirect (after, all splits)');
  L.push('');
  L.push('| Module | Direct detected | Indirect detected |');
  L.push('|---|---|---|');
  for (const m of MODULES) {
    const f = (v) => { const x = after[m.slug].issues.filter((i) => i.variant === v); return `${x.filter((i) => i.detected).length}/${x.length}`; };
    L.push(`| ${m.id} | ${f('direct')} | ${f('indirect')} |`);
  }
  L.push('');
  L.push('## Still missed or still flagged (after)');
  L.push('');
  for (const m of MODULES) {
    const miss = after[m.slug].issues.filter((i) => !i.detected).map((i) => `${i.id} (${i.category}, ${i.split})`);
    const fp = after[m.slug].looks.filter((l) => l.flagged).map((l) => `${l.id} (${l.category}, ${l.split}: ${l.rules.join(',')})`);
    L.push(`- ${m.id} missed: ${miss.length ? miss.join('; ') : 'none'}`);
    L.push(`- ${m.id} false positives: ${fp.length ? fp.join('; ') : 'none'}`);
  }
  L.push('');
  L.push(`Semgrep errors during the runs: before ${MODULES.map((m) => before[m.slug].semgrepErrors).join('/')} , after ${MODULES.map((m) => after[m.slug].semgrepErrors).join('/')} (per module 02/11/19/20/12; must be 0 for the numbers to be usable).`);
  L.push('');
  const target = join(ROOT, 'docs', 'accuracy', 't2-baseline.md');
  writeFileSync(target, L.join('\n'));
  console.log('wrote', target);
} else {
  console.error('usage: score --label X [--dev-only] | report');
  process.exit(2);
}
