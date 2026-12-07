// Writes the secrets corpus files into an ignored directory at run time.
// Usage: node synthesize.mjs [outDir]   (default: <repo>/.cache/secrets-corpus/files)
// Provider-shaped values are generated here (seeded, deterministic, checksum-valid where the provider
// format has a checksum) and are NEVER committed: GitHub push protection blocks realistic tokens.
// Literals below are built from fragments so this file itself contains no token-shaped string.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ALPHA = {
  alnum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  digit: '0123456789',
  hex: '0123456789abcdef',
  b32: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  urlsafe: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-',
  b64line: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
};
const B62 = ALPHA.alnum.slice(10, 36).slice(0, 0) + '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function seeded(str) { // xmur3 + mulberry32
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = (h = Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909) ^ (h ^= h >>> 16)) >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (((t ^ (t >>> 14)) >>> 0) / 4294967296); };
}
const CRC_T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (s) => { let c = 0xffffffff; for (const ch of Buffer.from(s)) c = CRC_T[(c ^ ch) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function b62pad6(n) { let s = ''; do { s = B62[n % 62] + s; n = Math.floor(n / 62); } while (n > 0); return s.padStart(6, '0'); }

function gen(recipe, rnd, mask) {
  let out = '', prev = '';
  for (const p of recipe.parts) {
    if (typeof p === 'string') { out += p; continue; }
    if (p.crc) { out += b62pad6(crc32(prev)); continue; }
    let v = '';
    if (mask) v = mask.repeat(p.n);
    else for (let i = 0; i < p.n; i++) { const al = ALPHA[p.a]; v += al[Math.floor(rnd() * al.length)]; }
    prev = v; out += v;
  }
  return out;
}
const literalPrefix = (recipe) => { let s = ''; for (const p of recipe.parts) { if (typeof p !== 'string') break; s += p; } return s; };
const FILTERS = {
  b64: (v) => Buffer.from(v).toString('base64'),
  jsonesc: (v) => JSON.stringify(v).slice(1, -1),
  nlesc: (v) => v.replace(/\n/g, '\n'),
  indent: (v) => v.split('\n').join('\n  '),
};

export function synthesize(outDir, manifestPath = join(here, 'manifest.json')) {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  rmSync(outDir, { recursive: true, force: true });
  for (const c of m.cases) {
    const rnd = seeded(`${m.seed}:${c.id}`);
    const vals = {};
    for (const [k, spec] of Object.entries(c.synth ?? {})) {
      if (spec.publicKeyBlock) vals[k] = ['-----BEG', 'IN PUB', 'LIC KEY-----\n', gen({ parts: [{ a: 'b64line', n: 64 }, '\n', { a: 'b64line', n: 64 }, '\n'] }, rnd), '-----E', 'ND PUB', 'LIC KEY-----\n'].join('');
      else if (spec.emptyPrivateBlock) vals[k] = ['-----BEG', 'IN RSA PRIV', 'ATE KEY-----\n', '-----E', 'ND RSA PRIV', 'ATE KEY-----\n'].join('');
      else if (spec.prefixOf) vals[k] = literalPrefix(m.shapes[spec.prefixOf]);
      else vals[k] = gen(m.shapes[spec.shape], rnd, spec.mask);
    }
    const text = c.template.replace(/\{\{(\w+)((?:\|[\w:]+)*)\}\}/g, (_, name, chain) => {
      let v = vals[name]; if (v === undefined) throw new Error(`${c.id}: no synth value for ${name}`);
      for (const f of chain.split('|').filter(Boolean)) {
        const [fn, arg] = f.split(':');
        if (fn === 'head') v = v.slice(0, Number(arg));
        else if (fn === 'tail') v = v.slice(Number(arg));
        else if (FILTERS[fn]) v = FILTERS[fn](v);
        else throw new Error(`${c.id}: unknown filter ${fn}`);
      }
      return v;
    });
    const dir = join(outDir, c.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, c.file), text);
  }
  return m;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? join(here, '..', '..', '.cache', 'secrets-corpus', 'files'));
  const m = synthesize(out);
  console.log(`synthesized ${m.cases.length} cases into ${out}`);
}
