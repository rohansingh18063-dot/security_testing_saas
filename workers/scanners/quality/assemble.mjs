// Merges the raw tool outputs in <outDir> into the two documents the worker reads:
//   quality.json       (module 09; read by src/quality-adapter.ts)
//   architecture.json  (module 10; read by src/architecture-parse.ts)
// Usage: node assemble.mjs <outDir> metrics_rc=<n> depcruise_rc=<n> madge_circular_rc=<n> madge_orphans_rc=<n>
//
// Deliberately dumb: it only copies and caps. All interpretation (cycle canonicalisation, thresholds,
// diagrams) is in the TypeScript files, which are unit tested. A tool whose output is missing or not
// valid JSON gets status 'failed', so the worker reports "not assessed" instead of "nothing found".
// The *_rc arguments are recorded for debugging only; validity of the output decides the status.

import { promises as fs } from 'node:fs';
import path from 'node:path';

const MAX_MODULES = 20000;
const MAX_DEPS_PER_MODULE = 500;
const MAX_CYCLES = 500;
const MAX_ORPHANS = 2000;

async function readJson(file) {
  try {
    const text = await fs.readFile(file, 'utf8');
    if (text.trim() === '') return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function toolVersion(name) {
  try {
    const p = JSON.parse(await fs.readFile(`/opt/quality/node_modules/${name}/package.json`, 'utf8'));
    return typeof p.version === 'string' ? p.version : null;
  } catch {
    return null;
  }
}

const isStr = (v) => typeof v === 'string';

async function main() {
  const [outDir, ...rest] = process.argv.slice(2);
  if (!outDir) process.exit(2);
  const rcs = Object.fromEntries(rest.map((a) => a.split('=')).filter((p) => p.length === 2));

  const metrics = await readJson(path.join(outDir, 'metrics.json'));
  const cruise = await readJson(path.join(outDir, 'depcruise.json'));
  const madgeCircular = await readJson(path.join(outDir, 'madge-circular.json'));
  const madgeOrphans = await readJson(path.join(outDir, 'madge-orphans.json'));

  const metricsOk = metrics !== null && typeof metrics === 'object' && typeof metrics.filesAnalysed === 'number';
  const cruiseOk = cruise !== null && typeof cruise === 'object' && Array.isArray(cruise.modules);
  const circularOk = Array.isArray(madgeCircular);
  const orphansOk = Array.isArray(madgeOrphans);

  // Cycles reported by dependency-cruiser as violations of the 'no-circular' rule.
  const violations = cruiseOk && cruise.summary && Array.isArray(cruise.summary.violations) ? cruise.summary.violations : [];
  const depcruiseCycles = violations
    .filter((v) => v && v.type === 'cycle')
    .slice(0, MAX_CYCLES)
    .map((v) => ({ from: v.from, to: v.to, cycle: Array.isArray(v.cycle) ? v.cycle : [] }));

  const quality = {
    schema: 'quality/1',
    tools: {
      dependencyCruiser: await toolVersion('dependency-cruiser'),
      madge: await toolVersion('madge'),
      typescript: metricsOk ? metrics.toolVersions?.typescript ?? null : null,
    },
    status: {
      metrics: metricsOk ? 'ok' : 'failed',
      depcruise: cruiseOk ? 'ok' : 'failed',
      madgeCircular: circularOk ? 'ok' : 'failed',
      madgeOrphans: orphansOk ? 'ok' : 'failed',
    },
    exitCodes: rcs,
    metrics: metricsOk
      ? {
          filesAnalysed: metrics.filesAnalysed,
          largeFiles: metrics.largeFiles ?? [],
          complexFunctions: metrics.complexFunctions ?? [],
          skipped: metrics.skipped ?? {},
          truncated: metrics.truncated === true,
          truncatedReasons: metrics.truncatedReasons ?? [],
        }
      : null,
    depcruiseCycles,
    madgeCycles: circularOk ? madgeCircular.filter(Array.isArray).slice(0, MAX_CYCLES).map((c) => c.filter(isStr)) : [],
    orphanModules: orphansOk ? madgeOrphans.filter(isStr).slice(0, MAX_ORPHANS) : [],
  };

  // Keep only the fields the diagram builder needs; the full depcruise report can be very large.
  const modules = cruiseOk
    ? cruise.modules.slice(0, MAX_MODULES).map((m) => ({
        source: m.source,
        orphan: m.orphan === true,
        dependencies: (Array.isArray(m.dependencies) ? m.dependencies : []).slice(0, MAX_DEPS_PER_MODULE).map((d) => ({
          resolved: d.resolved,
          module: d.module,
          dependencyTypes: d.dependencyTypes,
          couldNotResolve: d.couldNotResolve === true,
          coreModule: d.coreModule === true,
        })),
      }))
    : [];
  const architecture = {
    schema: 'architecture/1',
    status: { depcruise: cruiseOk ? 'ok' : 'failed', importLines: metricsOk ? 'ok' : 'failed' },
    truncated: cruiseOk && cruise.modules.length > MAX_MODULES,
    cruise: { modules },
    importLines: metricsOk ? metrics.importLines ?? {} : {},
  };

  await fs.writeFile(path.join(outDir, 'quality.json'), JSON.stringify(quality));
  await fs.writeFile(path.join(outDir, 'architecture.json'), JSON.stringify(architecture));
}

main().catch(() => {
  process.stderr.write('assemble: failed\n');
  process.exit(1);
});
