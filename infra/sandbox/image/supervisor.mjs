// In-container supervisor for the Mode B sandbox. Plain Node ESM, ZERO dependencies (the image has no node_modules).
// NOT APPROVED to run customer code until gate G4 passes.
//
// Protocol (stdin -> stdout, nothing else crosses the boundary):
//   stdin : one JSON header line {"v":1,"stack":"node-npm","phases":["install","test"]} then the snapshot tar.gz bytes
//   stdout: ONE JSON document at the end (shape = SupervisorOutputSchema in workers/sandbox-runner/src/supervisor-output.ts)
//
// Trust: this process runs as the SAME uid as customer code inside the same container. It is a convenience for
// timers and output capture, NOT a security boundary. The boundary is the container/VM (docs/05 4.3) and the
// host-side wall clock. The host treats this output as untrusted and validates it.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readSync, statSync } from 'node:fs';

// Must equal SANDBOX_COMMANDS / SANDBOX_LIMITS / SANDBOX_REPORT_PATHS in packages/shared/src/sandbox.ts.
// A written test (workers/sandbox-runner/src/supervisor-parity.test.ts) compares the text of both.
const COMMANDS = {
  'node-npm': {
    install: ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    build: ['npm', 'run', 'build', '--if-present'],
    test: ['npm', 'test', '--silent'],
  },
  'node-pnpm': {
    install: ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'],
    build: ['pnpm', 'run', '--if-present', 'build'],
    test: ['pnpm', 'test'],
  },
  'python-pytest': {
    install: ['pip', 'install', '--only-binary=:all:', '--no-input', '-r', 'requirements.txt'],
    build: null,
    test: ['pytest', '-q', '--junitxml=/work/.audit-out/junit.xml'],
  },
};
const PHASE_SECONDS = { install: 300, build: 600, test: 900 };
const OUTPUT_TAIL_BYTES = 256 * 1024;
const REPORT_MAX_BYTES = 5 * 1024 ** 2;
const REPORTS = ['junit.xml', 'test-results/junit.xml', 'reports/junit.xml', '.audit-out/junit.xml', 'coverage/lcov.info', 'lcov.info'];
const ORDER = ['install', 'build', 'test'];
const PROBE_DIR = '/opt/sandbox/probes'; // exists ONLY in the probe image target, never in the production image

function readAllStdin() {
  const chunks = [];
  const buf = Buffer.alloc(1024 * 1024);
  for (;;) {
    let n;
    try {
      n = readSync(0, buf, 0, buf.length, null);
    } catch (e) {
      if (e.code === 'EAGAIN') continue;
      if (e.code === 'EOF') break;
      throw e;
    }
    if (n === 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks);
}

function emit(out) {
  process.stdout.write(JSON.stringify(out));
}

// Runs argv in its own process group with a timer; keeps only the output TAIL (a flood cannot grow memory).
function runPhase(phase, argv, seconds, extraEnv = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let tail = Buffer.alloc(0);
    let truncated = false;
    let timedOut = false;
    const child = spawn(argv[0], argv.slice(1), {
      cwd: '/work',
      detached: true, // own process group so a timeout kills the whole tree
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...extraEnv },
    });
    const onData = (d) => {
      tail = Buffer.concat([tail, d]);
      if (tail.length > OUTPUT_TAIL_BYTES) {
        tail = tail.subarray(tail.length - OUTPUT_TAIL_BYTES);
        truncated = true;
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }, seconds * 1000);
    const finish = (code, signal) => {
      clearTimeout(timer);
      try {
        process.kill(-child.pid, 'SIGKILL'); // leftover children never outlive their phase
      } catch {
        /* none left */
      }
      resolve({
        phase,
        exitCode: typeof code === 'number' ? code : null,
        signal: signal ?? null,
        timedOut,
        skipped: false,
        durationMs: Date.now() - started,
        outputB64: tail.toString('base64'),
        outputTruncated: truncated,
      });
    };
    child.on('error', () => finish(127, null)); // command not found etc.
    child.on('close', finish);
  });
}

const skipped = (phase) => ({ phase, exitCode: null, signal: null, timedOut: false, skipped: true, durationMs: 0, outputB64: '', outputTruncated: false });

function cgroupViolations() {
  // Best effort (cgroup v2 files may be absent or hidden inside gVisor): which kernel limit actually fired.
  const v = [];
  try {
    if (/oom_kill\s+[1-9]/.test(readFileSync('/sys/fs/cgroup/memory.events', 'utf8'))) v.push('oom_kill');
  } catch {
    /* not readable */
  }
  try {
    if (/max\s+[1-9]/.test(readFileSync('/sys/fs/cgroup/pids.events', 'utf8'))) v.push('pids_limit_hit');
  } catch {
    /* not readable */
  }
  return v;
}

function collectReports() {
  const files = {};
  const violations = [];
  for (const rel of REPORTS) {
    const p = `/work/${rel}`;
    try {
      const st = statSync(p);
      if (!st.isFile()) continue; // symlinks are resolved by statSync; re-check below with lstat-free size gate
      if (st.size > REPORT_MAX_BYTES) {
        violations.push('report_too_large');
        continue;
      }
      files[rel] = readFileSync(p).toString('base64');
    } catch {
      /* absent */
    }
  }
  return { files, violations };
}

async function main() {
  const input = readAllStdin();
  const nl = input.indexOf(0x0a);
  if (nl < 0) return emit({ v: 1, phases: [], files: {}, violations: ['bad_header'] });
  let header;
  try {
    header = JSON.parse(input.subarray(0, nl).toString('utf8'));
  } catch {
    return emit({ v: 1, phases: [], files: {}, violations: ['bad_header'] });
  }
  const payload = input.subarray(nl + 1);

  // ---- probe mode (escape suite). Refuses unless the probe image's probe directory exists.
  if (header.mode === 'probe') {
    if (!existsSync(PROBE_DIR) || typeof header.probe !== 'string' || !/^[0-9]{2}[a-z]?-[a-z0-9-]{1,40}$/.test(header.probe)) {
      return emit({ v: 1, phases: [], files: {}, violations: ['probe_mode_unavailable'] });
    }
    mkdirSync('/work/.audit-out', { recursive: true });
    if (payload.length > 0) {
      // Optional hostile tarball for the extraction probe: extracted EXACTLY like a real snapshot.
      await extract(payload);
    }
    // Probe parameters travel as PROBE_* variables only (names and sizes checked), e.g. PROBE_MARKER.
    const probeEnv = {};
    for (const [k, v] of Object.entries(header.env ?? {})) {
      if (/^PROBE_[A-Z_]{1,40}$/.test(k) && typeof v === 'string' && v.length <= 2000) probeEnv[k] = v;
    }
    const r = await runPhase('test', ['/bin/sh', `${PROBE_DIR}/${header.probe}.sh`], Number(header.seconds) > 0 ? Math.min(Number(header.seconds), 120) : 60, probeEnv);
    return emit({ v: 1, phases: [r], files: {}, violations: cgroupViolations() });
  }

  // ---- normal mode
  const table = COMMANDS[header.stack];
  const wanted = Array.isArray(header.phases) ? ORDER.filter((p) => header.phases.includes(p)) : [];
  if (header.v !== 1 || !table || wanted.length === 0) return emit({ v: 1, phases: [], files: {}, violations: ['bad_header'] });
  for (const p of wanted) if (!table[p]) return emit({ v: 1, phases: [], files: {}, violations: ['bad_header'] });

  mkdirSync('/work/.audit-out', { recursive: true });
  const ok = await extract(payload);
  if (!ok) return emit({ v: 1, phases: wanted.map(skipped), files: {}, violations: ['extract_failed'] });

  const results = [];
  let failed = false;
  for (const phase of ORDER.filter((p) => wanted.includes(p))) {
    if (failed) {
      results.push(skipped(phase));
      continue;
    }
    const r = await runPhase(phase, table[phase], PHASE_SECONDS[phase]);
    results.push(r);
    if (r.exitCode !== 0 || r.timedOut || r.signal) failed = true;
  }
  const reports = collectReports();
  emit({ v: 1, phases: results, files: reports.files, violations: [...cgroupViolations(), ...reports.violations] });
}

// Unpack the snapshot INSIDE the sandbox (the host never unpacks it). GNU tar: strips leading '/', refuses '..'
// members by default; flags below also drop ownership and permission bits. The tmpfs /work is the only writable place.
function extract(bytes) {
  return new Promise((resolve) => {
    if (bytes.length === 0) return resolve(true);
    // stderr is kept (bounded) for ONE reason: the ingest packer (node-tar create(['.'])) emits a "./" member. /work is a
    // root-owned tmpfs the sandbox uid cannot chmod, so GNU tar reports "Cannot change mode" for "." and exits 2 although
    // every file was extracted (found by the local sandbox smoke on fixtures/safe-express-shop). Exit 2 is accepted ONLY
    // when every stderr line is that harmless "." metadata complaint; any other error still fails the extraction.
    const t = spawn('tar', ['-xzf', '-', '-C', '/work', '--no-same-owner', '--no-same-permissions', '--no-overwrite-dir'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    t.stderr.on('data', (d) => { if (err.length < 8192) err += d.toString('utf8'); });
    t.stdin.on('error', () => undefined);
    t.stdin.end(bytes);
    t.on('error', () => resolve(false));
    t.on('close', (code) => {
      if (code === 0) return resolve(true);
      if (code !== 2) return resolve(false);
      const lines = err.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean);
      const harmless = (l) => /^tar: \.: Cannot (change mode|utime|change ownership)/.test(l) || l === 'tar: Exiting with failure status due to previous errors';
      resolve(lines.length > 0 && err.length < 8192 && lines.every(harmless));
    });
  });
}

main().catch(() => {
  emit({ v: 1, phases: [], files: {}, violations: ['supervisor_crashed'] });
});
