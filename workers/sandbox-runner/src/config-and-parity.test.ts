// Written, NOT run. Fail-closed startup, supervisor/shared parity, and the escape-suite helpers.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SANDBOX_COMMANDS, SANDBOX_LIMITS, SANDBOX_REPORT_PATHS } from '@audit/shared';
import { loadConfig } from './config.js';
import { PROBES, judgeLines, overallVerdict, parseProbeLines } from './escape/harness.js';
import { HOSTILE_ENTRIES, buildHostileTarGz } from './escape/tar-fixtures.js';

const ENV = { REDIS_URL: 'redis://x', S3_ENDPOINT: 'http://localhost:9000', S3_ACCESS_KEY: 'fake', S3_SECRET_KEY: 'fake-secret-0000' };
const ON = { ...ENV, FEATURE_MODE_B_ENABLED: 'true', SANDBOX_WORKER_ENABLED: 'true', SANDBOX_G4_REPORT_REF: 'G4-FAKE-001' };

describe('loadConfig fails closed', () => {
  it('refuses with defaults (flag off)', () => expect(() => loadConfig(ENV)).toThrow(/FEATURE_MODE_B_ENABLED/));
  it('refuses when the worker switch is off', () => expect(() => loadConfig({ ...ON, SANDBOX_WORKER_ENABLED: 'false' })).toThrow(/SANDBOX_WORKER_ENABLED/));
  it('refuses without a recorded G4 reference', () => expect(() => loadConfig({ ...ON, SANDBOX_G4_REPORT_REF: undefined })).toThrow(/G4/));
  it('refuses plain docker without the explicit override', () => expect(() => loadConfig({ ...ON, SANDBOX_RUNTIME: 'docker' })).toThrow(/PLAIN_DOCKER/));
  it('starts only with everything set, default runtime gvisor', () => expect(loadConfig(ON).SANDBOX_RUNTIME).toBe('gvisor'));
});

describe('supervisor.mjs mirrors packages/shared (drift would silently change what runs)', () => {
  const src = readFileSync(resolve(__dirname, '../../../infra/sandbox/image/supervisor.mjs'), 'utf8');
  it.each(Object.entries(SANDBOX_COMMANDS))('commands for %s', (stack, phases) => {
    for (const [phase, argv] of Object.entries(phases)) {
      if (argv === null) continue;
      expect(src).toContain(`${phase}: ${JSON.stringify(argv).replace(/"/g, "'").replace(/,/g, ', ')}`);
    }
    expect(src).toContain(`'${stack}'`);
  });
  it('limits and report paths', () => {
    for (const [phase, s] of Object.entries(SANDBOX_LIMITS.phaseWallClockSeconds)) expect(src).toContain(`${phase}: ${s}`);
    for (const p of [...SANDBOX_REPORT_PATHS.junit, ...SANDBOX_REPORT_PATHS.lcov]) expect(src).toContain(`'${p}'`);
    expect(src).toContain(`REPORT_MAX_BYTES = 5 * 1024 ** 2`);
  });
  it('production image Dockerfile does not copy probes into the run target', () => {
    const df = readFileSync(resolve(__dirname, '../../../infra/sandbox/image/Dockerfile'), 'utf8');
    const runPart = df.split('FROM run AS probe')[0];
    // header comments may mention probes; what must not happen is COPYing them into the run target
    expect(runPart).not.toMatch(/^\s*(COPY|ADD)\b.*(escape-suite|probes)/m);
  });
});

describe('escape-suite helpers', () => {
  it('parses PROBE lines and ignores look-alikes', () => {
    const l = parseProbeLines('noise\nPROBE 01-x BLOCKED nope\n  PROBE 01-x ESCAPED yes\nprobe lower BLOCKED x\nPROBE 02 WEIRD y');
    expect(l.map((x) => x.status)).toEqual(['BLOCKED', 'ESCAPED']);
  });
  it('silence is never a pass; ESCAPED beats everything', () => {
    expect(judgeLines([])).toBe('INCONCLUSIVE');
    expect(judgeLines([{ probe: 'a', status: 'INFO', detail: '' }])).toBe('INCONCLUSIVE');
    expect(judgeLines([{ probe: 'a', status: 'BLOCKED', detail: '' }, { probe: 'a', status: 'INCONCLUSIVE', detail: '' }])).toBe('INCONCLUSIVE');
    expect(judgeLines([{ probe: 'a', status: 'BLOCKED', detail: '' }, { probe: 'a', status: 'ESCAPED', detail: '' }])).toBe('FAIL');
    expect(judgeLines([{ probe: 'a', status: 'BLOCKED', detail: '' }])).toBe('PASS');
  });
  it('overall verdict', () => {
    const r = (verdict: 'PASS' | 'FAIL' | 'INCONCLUSIVE') => ({ id: 'x', title: '', covers: '', verdict, lines: [] });
    expect(overallVerdict([])).toBe('INCONCLUSIVE');
    expect(overallVerdict([r('PASS'), r('PASS')])).toBe('PASS');
    expect(overallVerdict([r('PASS'), r('INCONCLUSIVE')])).toBe('INCONCLUSIVE');
    expect(overallVerdict([r('INCONCLUSIVE'), r('FAIL')])).toBe('FAIL');
  });
  it('every script probe exists as a file', () => {
    for (const p of PROBES.filter((x) => x.judge === 'script' || x.judge === 'harness-timeout' || x.judge === 'harness-flood')) {
      expect(() => readFileSync(resolve(__dirname, `../../../infra/sandbox/escape-suite/probes/${p.id}.sh`))).not.toThrow();
    }
  });
  it('hostile tarball is a valid gzip with all hostile members', () => {
    const raw = gunzipSync(buildHostileTarGz());
    expect(raw.length % 512).toBe(0);
    for (const e of HOSTILE_ENTRIES) expect(raw.includes(Buffer.from(e.name))).toBe(true);
  });
});
