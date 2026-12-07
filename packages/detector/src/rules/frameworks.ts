import { dirName, evidenceList, type Confidence } from '../types.js';
import type { Manifests } from './manifests.js';

interface Rule {
  name: string;
  family: 'js' | 'py';
  /** Declared dependency names (JS: package names; Python: normalised distribution names). */
  deps: string[];
  /** Directory prefixes (relative to the manifest dir) that count as expected layout. */
  layoutDirs?: string[];
  /** File patterns (relative to the manifest dir) that count as expected layout. */
  layoutFiles?: RegExp[];
  /** Full-path marker: layout-only evidence, reported with low confidence. */
  lowMarker?: RegExp;
}

const JS_ENTRY = /^(src\/)?(app|server|index|main)\.(js|ts|mjs|cjs)$/;

const RULES: Rule[] = [
  {
    name: 'next',
    family: 'js',
    deps: ['next'],
    layoutDirs: ['app/', 'pages/', 'src/app/', 'src/pages/'],
    layoutFiles: [/^next\.config\.(js|mjs|cjs|ts)$/],
    lowMarker: /(^|\/)next\.config\.(js|mjs|cjs|ts)$/,
  },
  { name: 'react', family: 'js', deps: ['react'], layoutFiles: [/\.(jsx|tsx)$/] },
  { name: 'vue', family: 'js', deps: ['vue'], layoutFiles: [/\.vue$/], lowMarker: /\.vue$/ },
  {
    name: 'angular',
    family: 'js',
    deps: ['@angular/core'],
    layoutFiles: [/^angular\.json$/],
    lowMarker: /(^|\/)angular\.json$/,
  },
  { name: 'express', family: 'js', deps: ['express'], layoutFiles: [JS_ENTRY] },
  { name: 'fastify', family: 'js', deps: ['fastify'], layoutFiles: [JS_ENTRY] },
  { name: 'koa', family: 'js', deps: ['koa'], layoutFiles: [JS_ENTRY] },
  {
    name: 'nestjs',
    family: 'js',
    deps: ['@nestjs/core'],
    layoutFiles: [/^nest-cli\.json$/, /\.module\.ts$/],
    lowMarker: /(^|\/)nest-cli\.json$/,
  },
  {
    name: 'vite',
    family: 'js',
    deps: ['vite'],
    layoutFiles: [/^vite\.config\.(js|ts|mjs|cjs|mts)$/],
    lowMarker: /(^|\/)vite\.config\.(js|ts|mjs|cjs|mts)$/,
  },
  {
    name: 'flask',
    family: 'py',
    deps: ['flask'],
    layoutFiles: [/^(src\/)?(app|wsgi|application|main)\.py$/, /^(src\/)?app\/__init__\.py$/],
  },
  {
    name: 'django',
    family: 'py',
    deps: ['django'],
    layoutFiles: [/^manage\.py$/, /(^|\/)settings\.py$/],
    lowMarker: /(^|\/)manage\.py$/,
  },
  {
    name: 'fastapi',
    family: 'py',
    deps: ['fastapi'],
    layoutFiles: [/^(app\/)?main\.py$/, /^app\.py$/],
  },
];

export interface FrameworkHit {
  name: string;
  language: string;
  confidence: Confidence;
  evidence: string[];
}

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/** Paths under `dir` (all paths when dir is ''), with the dir prefix stripped. */
function relativeTo(dir: string, paths: readonly string[]): { full: string; rel: string }[] {
  if (dir === '') return paths.map((p) => ({ full: p, rel: p }));
  const prefix = `${dir}/`;
  const out: { full: string; rel: string }[] = [];
  for (const p of paths) if (p.startsWith(prefix)) out.push({ full: p, rel: p.slice(prefix.length) });
  return out;
}

function layoutEvidence(rule: Rule, dir: string, paths: readonly string[]): string[] {
  const hits: string[] = [];
  for (const { full, rel } of relativeTo(dir, paths)) {
    if (rule.layoutDirs?.some((d) => rel.startsWith(d))) hits.push(full);
    else if (rule.layoutFiles?.some((re) => re.test(rel))) hits.push(full);
  }
  return hits;
}

export function detectFrameworks(manifests: Manifests, paths: readonly string[]): FrameworkHit[] {
  const pathSet = new Set(paths);
  const merged = new Map<string, FrameworkHit>();

  const add = (name: string, language: string, confidence: Confidence, evidence: string[]) => {
    const key = `${name}\0${language}`;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { name, language, confidence, evidence: [...evidence] });
      return;
    }
    if (RANK[confidence] > RANK[prev.confidence]) prev.confidence = confidence;
    prev.evidence.push(...evidence);
  };

  /** TypeScript when the package declares typescript or has a tsconfig next to it. */
  const jsLanguage = (dir: string, deps: Set<string>): string =>
    deps.has('typescript') || pathSet.has(dir ? `${dir}/tsconfig.json` : 'tsconfig.json')
      ? 'typescript'
      : 'javascript';

  const declared = new Set<string>(); // "<rule>" names with a dependency hit anywhere

  for (const rule of RULES) {
    if (rule.family === 'js') {
      for (const pkg of manifests.packageJsons) {
        if (!rule.deps.some((d) => pkg.deps.has(d))) continue;
        declared.add(rule.name);
        const layout = layoutEvidence(rule, pkg.dir, paths);
        add(rule.name, jsLanguage(pkg.dir, pkg.deps), layout.length > 0 ? 'high' : 'medium', [
          pkg.path,
          ...layout,
        ]);
      }
    } else {
      for (const m of manifests.pyManifests) {
        if (!rule.deps.some((d) => m.names.has(d))) continue;
        declared.add(rule.name);
        const layout = layoutEvidence(rule, m.dir, paths);
        add(rule.name, 'python', layout.length > 0 ? 'high' : 'medium', [m.path, ...layout]);
      }
    }
  }

  // Layout-only detections (no declared dependency anywhere): low confidence.
  for (const rule of RULES) {
    if (!rule.lowMarker || declared.has(rule.name)) continue;
    const marked = paths.filter((p) => rule.lowMarker?.test(p));
    for (const p of marked) {
      const dir = dirName(p);
      const language =
        rule.family === 'py'
          ? 'python'
          : jsLanguage(dir, new Set<string>());
      add(rule.name, language, 'low', [p]);
    }
  }

  return [...merged.values()]
    .map((h) => ({ ...h, evidence: evidenceList(h.evidence) }))
    .sort((a, b) =>
      a.name !== b.name ? (a.name < b.name ? -1 : 1) : a.language < b.language ? -1 : a.language > b.language ? 1 : 0,
    );
}
