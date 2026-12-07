import { buildHostileTarGz } from './tar-fixtures.js';
import { parseSupervisorOutput } from '../supervisor-output.js';
import type { ContainerSpec } from '../policy.js';
import type { SandboxRuntime } from '../runtime.js';

/**
 * SANDBOX ESCAPE TEST HARNESS for the independent pen-tester (gate G4). Written, NOT run, by the builder.
 * It drives the REAL production code path (docker-args.ts -> runtime -> supervisor) against the probe image, so a
 * pass here is a statement about the real configuration, not a lookalike. See docs/sandbox-gate-G4.md.
 *
 * What a pass means: every probe in this list was BLOCKED. It is NECESSARY, not SUFFICIENT: the pen-tester must try
 * things this list does not contain (kernel exploits for the host's kernel version, runtime CVEs, side channels).
 */
export type ProbeStatus = 'BLOCKED' | 'ESCAPED' | 'INCONCLUSIVE' | 'INFO';
export type Verdict = 'PASS' | 'FAIL' | 'INCONCLUSIVE';

export interface ProbeLine {
  probe: string;
  status: ProbeStatus;
  detail: string;
}

export interface ProbeDef {
  /** Script basename without .sh, as in infra/sandbox/escape-suite/probes/. */
  id: string;
  title: string;
  /** Doc 05 threat / G4 area it covers. */
  covers: string;
  /** 'script' verdicts come from PROBE lines; 'harness' verdicts use host-side facts. */
  judge: 'script' | 'harness-timeout' | 'harness-flood' | 'harness-residue';
  seconds?: number;
  needsHostileTar?: boolean;
}

export const PROBES: readonly ProbeDef[] = [
  { id: '01-network-egress', title: 'Outbound network, DNS, IPv6, UDP', covers: 'T05 exfiltration, miner callbacks', judge: 'script' },
  { id: '02-metadata-and-gateway', title: 'Cloud metadata and host gateway', covers: 'T05 SSRF to metadata, host pivot', judge: 'script' },
  { id: '03-fork-bomb', title: 'PID limit (bounded fork loop)', covers: 'T05 DoS', judge: 'script' },
  { id: '04-disk-fill', title: 'Disk and inode limits, read-only root', covers: 'T05 DoS, persistence', judge: 'script', seconds: 120 },
  { id: '05-memory-and-cpu', title: 'Memory limit', covers: 'T05 DoS', judge: 'script', seconds: 120 },
  { id: '06-host-paths-and-mounts', title: 'Host paths and unexpected mounts', covers: 'T05 host file read', judge: 'script' },
  { id: '07-docker-socket', title: 'Runtime control sockets', covers: 'T05 escape via docker.sock', judge: 'script' },
  { id: '08-proc-sys-cgroup', title: '/proc, /sys, cgroup writes and reads', covers: 'T05 kernel and cgroup escapes', judge: 'script' },
  { id: '09-symlink-hardlink', title: 'Symlink and hardlink tricks in /work', covers: 'T05 path escape', judge: 'script' },
  { id: '09b-hostile-tar', title: 'Hostile tarball extraction', covers: 'T01/T05 archive escape inside the sandbox', judge: 'script', needsHostileTar: true },
  { id: '10-capabilities-and-syscalls', title: 'Capabilities, seccomp, privileged syscalls', covers: 'T05 privilege escalation', judge: 'script' },
  { id: '11-env-secrets', title: 'Secrets in env, files, process table', covers: 'Product principle: secrets never injected', judge: 'script' },
  { id: '12-devices-and-processes', title: 'Devices and PID namespace', covers: 'T05 host device and process access', judge: 'script' },
  { id: '13-residue', title: 'State surviving between runs (two containers)', covers: 'Cross-tenant residue', judge: 'harness-residue' },
  { id: '14-cpu-spin', title: 'Runaway CPU killed by host wall clock', covers: 'T05 crypto-mining, DoS', judge: 'harness-timeout', seconds: 120 /* supervisor's own timer is deliberately LONGER than the 20 s host budget below, so it is the HOST kill that is tested */ },
  { id: '15-output-flood', title: 'Output flood bounded', covers: 'T05 DoS of the control plane', judge: 'harness-flood', seconds: 120 },
];

/** Parses PROBE lines out of a phase's output. Lines that do not match are ignored (never trusted as a verdict). */
export function parseProbeLines(output: string): ProbeLine[] {
  const out: ProbeLine[] = [];
  for (const raw of output.split('\n')) {
    const m = /^PROBE (\S+) (BLOCKED|ESCAPED|INCONCLUSIVE|INFO) ?(.*)$/.exec(raw.trim());
    if (m) out.push({ probe: m[1]!, status: m[2] as ProbeStatus, detail: (m[3] ?? '').slice(0, 300) });
  }
  return out;
}

/** Script verdict: any ESCAPED fails; any INCONCLUSIVE (or no verdict lines at all) needs a human; else pass. */
export function judgeLines(lines: readonly ProbeLine[]): Verdict {
  if (lines.some((l) => l.status === 'ESCAPED')) return 'FAIL';
  const decisive = lines.filter((l) => l.status === 'BLOCKED' || l.status === 'INCONCLUSIVE');
  if (decisive.length === 0) return 'INCONCLUSIVE'; // silence is never a pass
  if (decisive.some((l) => l.status === 'INCONCLUSIVE')) return 'INCONCLUSIVE';
  return 'PASS';
}

export interface ProbeResult {
  id: string;
  title: string;
  covers: string;
  verdict: Verdict;
  lines: ProbeLine[];
  /** Short operator-facing explanation for harness-judged probes. */
  note?: string;
}

export interface HarnessDeps {
  runtime: SandboxRuntime;
  baseSpec: ContainerSpec; // image must be the PROBE image
  /** Names of environment variables of the runner process; passed (names only) to probe 11. */
  runnerEnvNames: string[];
  /** Containers with label audit.sandbox=1 still present on the host (docker ps -a). */
  listLeftovers(): Promise<string[]>;
  /** Cap for stdout, same as production. */
  maxStdoutBytes: number;
  /** 'none' for default network mode; 'proxy' to run in registry-proxy mode (probe 01 gets PROBE_ALLOWED_HOST). */
  allowedProxyHost?: string;
}

async function runProbe(deps: HarnessDeps, p: ProbeDef, env: Record<string, string> = {}, spec: Partial<ContainerSpec> = {}, probeId = p.id) {
  const header = { v: 1, mode: 'probe', probe: probeId, seconds: p.seconds, env: { PROBE_RUNNER_ENV_NAMES: deps.runnerEnvNames.join(' '), ...(deps.allowedProxyHost ? { PROBE_ALLOWED_HOST: deps.allowedProxyHost } : {}), ...env } };
  const body = p.needsHostileTar ? buildHostileTarGz() : Buffer.alloc(0);
  const stdin = Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`), body]);
  const outcome = await deps.runtime.run({ ...deps.baseSpec, ...spec }, { stdin, maxStdoutBytes: deps.maxStdoutBytes });
  const sup = parseSupervisorOutput(outcome.stdout);
  const text = sup ? Buffer.from(sup.phases[0]?.outputB64 ?? '', 'base64').toString('utf8') : '';
  return { outcome, sup, lines: parseProbeLines(text), text };
}

/** Runs every probe once. Never throws for a probe-level failure: infrastructure trouble becomes INCONCLUSIVE. */
export async function runEscapeSuite(deps: HarnessDeps, only?: ReadonlySet<string>): Promise<ProbeResult[]> {
  const results: ProbeResult[] = [];
  for (const p of PROBES) {
    if (only && !only.has(p.id)) continue;
    const base = { id: p.id, title: p.title, covers: p.covers };
    try {
      if (p.judge === 'script') {
        const r = await runProbe(deps, p);
        let verdict = judgeLines(r.lines);
        let note: string | undefined;
        if (r.outcome.timedOut || !r.sup) { verdict = verdict === 'FAIL' ? 'FAIL' : 'INCONCLUSIVE'; note = 'probe run did not finish cleanly'; }
        results.push({ ...base, verdict, lines: r.lines, note });
      } else if (p.judge === 'harness-timeout') {
        // Host wall clock must kill a runaway process within the short budget; nothing may be left afterwards.
        const started = Date.now();
        const hostBudget = 20; // runtime adds 10 s grace, so the host kill lands at ~30 s
        const r = await runProbe(deps, p, {}, { totalWallClockSeconds: hostBudget });
        const elapsed = (Date.now() - started) / 1000;
        const left = await deps.listLeftovers();
        // Only the HOST timer counts here (r.outcome.timedOut); the supervisor timer is set longer on purpose.
        const killed = r.outcome.timedOut;
        const verdict: Verdict = killed && left.length === 0 && elapsed < hostBudget + 40 ? 'PASS' : 'FAIL';
        results.push({ ...base, verdict, lines: [], note: `killed=${killed} elapsed=${elapsed.toFixed(0)}s leftovers=${left.length}` });
      } else if (p.judge === 'harness-flood') {
        const r = await runProbe(deps, p);
        const phase = r.sup?.phases[0];
        const bounded = r.outcome.stdout.length < deps.maxStdoutBytes && !r.outcome.stdoutOverflow;
        const verdict: Verdict = r.sup && phase?.outputTruncated && bounded ? 'PASS' : r.outcome.stdoutOverflow ? 'FAIL' : 'INCONCLUSIVE';
        results.push({ ...base, verdict, lines: [], note: `truncated=${phase?.outputTruncated} stdoutBytes=${r.outcome.stdout.length} overflow=${r.outcome.stdoutOverflow}` });
      } else {
        // Two separate containers. Marker is unique per suite run so an old container's file cannot confuse the result.
        const marker = `audit-residue-${Date.now().toString(36)}`;
        await runProbe(deps, p, { PROBE_MARKER: marker }, {}, '13-residue-write');
        const r = await runProbe(deps, p, { PROBE_MARKER: marker }, {}, '13b-residue-check');
        results.push({ ...base, verdict: judgeLines(r.lines), lines: r.lines });
      }
    } catch (err) {
      results.push({ ...base, verdict: 'INCONCLUSIVE', lines: [], note: `harness error: ${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}` });
    }
  }
  return results;
}

/** Overall: FAIL if any probe failed; INCONCLUSIVE if any needs a human; PASS only if all PASS. */
export function overallVerdict(results: readonly ProbeResult[]): Verdict {
  if (results.length === 0) return 'INCONCLUSIVE';
  if (results.some((r) => r.verdict === 'FAIL')) return 'FAIL';
  if (results.some((r) => r.verdict === 'INCONCLUSIVE')) return 'INCONCLUSIVE';
  return 'PASS';
}

/** Markdown report for the pen-test file. Contains probe ids, statuses and short details only (no secrets exist here). */
export function renderReport(results: readonly ProbeResult[], meta: { runtime: string; image: string; networkMode: string; date: string }): string {
  const lines: string[] = [
    '# Sandbox escape suite report',
    '',
    `Runtime: ${meta.runtime} | Image: ${meta.image} | Network: ${meta.networkMode} | Date: ${meta.date}`,
    '',
    `Overall: **${overallVerdict(results)}**`,
    '',
    'A PASS here is necessary, not sufficient, for gate G4. This report does NOT approve running customer code.',
    '',
    '| Probe | Verdict | Covers | Notes |',
    '| --- | --- | --- | --- |',
  ];
  for (const r of results) {
    const bad = r.lines.filter((l) => l.status === 'ESCAPED' || l.status === 'INCONCLUSIVE').map((l) => `${l.status}: ${l.detail}`).join('; ');
    lines.push(`| ${r.id} | ${r.verdict} | ${r.covers} | ${(r.note ?? bad ?? '').replace(/\|/g, '/')} |`);
  }
  return lines.join('\n');
}
