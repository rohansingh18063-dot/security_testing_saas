import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { newContainerName, runContainer } from './sandbox-runner.js';

export interface ClamArgsOpts {
  image: string;
  containerName: string;
  /** Host path of the extracted tree (mounted read-only at /scan). */
  treeDir: string;
  /** Host path of a pre-created empty file the scanner writes its JSON result to. */
  avJsonPath: string;
  /** Host dir holding the ClamAV signature DB (mounted read-only). */
  clamDbDir: string;
  pidsLimit?: number;
  memory?: string;
  cpus?: string;
  tmpfsSize?: string;
}

/**
 * Pure builder for the antivirus `docker run` argv. Same hardening as the
 * validator; the tree and signature DB are read-only, only av.json is writable.
 * Mirrors scripts/run-clamav.sh.
 */
export function buildClamArgs(o: ClamArgsOpts): string[] {
  return [
    'run',
    '--rm',
    '--name', o.containerName,
    '--network', 'none',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', String(o.pidsLimit ?? 128),
    '--memory', o.memory ?? '1g',
    '--memory-swap', o.memory ?? '1g',
    '--cpus', o.cpus ?? '1',
    '--user', '65532:65532',
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${o.tmpfsSize ?? '64m'}`,
    '--mount', `type=bind,source=${o.treeDir},target=/scan,readonly`,
    '--mount', `type=bind,source=${o.clamDbDir},target=/db,readonly`,
    '--mount', `type=bind,source=${o.avJsonPath},target=/out/av.json`,
    // No command: the image ENTRYPOINT is /usr/local/bin/scan.sh (reads /scan and /db, writes /out/av.json).
    o.image,
  ];
}

export interface ClamdClientArgsOpts {
  image: string;
  containerName: string;
  /** Host path of the extracted tree (mounted read-only at /scan). */
  treeDir: string;
  /** Host path of a pre-created empty file the scanner writes its JSON result to. */
  avJsonPath: string;
  /** Docker named volume holding the clamd unix socket (see infra/docker-compose.clamd.yml). */
  clamdSockVolume: string;
  pidsLimit?: number;
  memory?: string;
  cpus?: string;
  tmpfsSize?: string;
}

/**
 * Pure builder for the clamd fast-path client `docker run` argv. Still `--network none`: the file
 * content leaves the container only through the unix socket on the shared volume, and the clamd
 * container on the other end has no network either. The signature DB is NOT mounted here (clamd
 * owns it). Mirrors scripts/run-clamav.sh in clamd mode.
 */
export function buildClamdClientArgs(o: ClamdClientArgsOpts): string[] {
  return [
    'run',
    '--rm',
    '--name', o.containerName,
    '--network', 'none',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', String(o.pidsLimit ?? 64),
    '--memory', o.memory ?? '256m',
    '--memory-swap', o.memory ?? '256m',
    '--cpus', o.cpus ?? '1',
    '--user', '65532:65532',
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${o.tmpfsSize ?? '64m'}`,
    '--mount', `type=bind,source=${o.treeDir},target=/scan,readonly`,
    '--mount', `type=volume,source=${o.clamdSockVolume},target=/run/clamd`,
    '--mount', `type=bind,source=${o.avJsonPath},target=/out/av.json`,
    '--entrypoint', '/usr/local/bin/scan-clamd.sh',
    o.image,
  ];
}

/**
 * Freshness gate for the signature DB (host dir that clamd mounts read-only). Returns an error
 * message when the DB is missing or older than maxAgeDays, otherwise null. Stale or unknown
 * freshness is a scan error (fail closed), never a pass. freshclam.dat is touched on every
 * successful freshclam run, so it dates the last successful update check; daily.cvd/.cld are
 * the fallback.
 */
export async function checkDbFreshness(
  clamDbDir: string,
  maxAgeDays: number,
  now: number = Date.now(),
): Promise<string | null> {
  if (!(maxAgeDays > 0)) return null; // 0 disables the gate (explicit opt-out)
  let newest = 0;
  for (const f of ['freshclam.dat', 'daily.cvd', 'daily.cld']) {
    try {
      newest = Math.max(newest, (await stat(join(clamDbDir, f))).mtimeMs);
    } catch {
      /* missing file: ignore */
    }
  }
  if (newest === 0) return 'antivirus signature database is missing';
  if (now - newest > maxAgeDays * 86_400_000) return 'antivirus signature database is stale';
  return null;
}

// scan.sh writes {"result":"clean"|"infected"|"error","infected":[{path,signature}]}.
const AvResultSchema = z.object({ result: z.enum(['clean', 'infected', 'error']) }).passthrough();

export type AvOutcome = { result: 'clean' } | { result: 'infected' } | { result: 'error'; message: string };

/** Runs the scan container and interprets avJsonPath. Any ambiguity is an error, never "clean". */
export async function runAntivirus(opts: {
  dockerBin: string;
  image: string;
  treeDir: string;
  avJsonPath: string;
  clamDbDir: string;
  timeoutMs?: number;
  /** When set, use the long-running clamd (socket volume) instead of per-scan clamscan. */
  clamdSockVolume?: string;
  /** Max signature DB age in days (default 7, 0 disables). Applies to both paths. */
  maxDbAgeDays?: number;
}): Promise<AvOutcome> {
  const stale = await checkDbFreshness(opts.clamDbDir, opts.maxDbAgeDays ?? 7);
  if (stale) return { result: 'error', message: stale };
  const containerName = newContainerName('ingest-av');
  const args = opts.clamdSockVolume
    ? buildClamdClientArgs({
        image: opts.image,
        containerName,
        treeDir: opts.treeDir,
        avJsonPath: opts.avJsonPath,
        clamdSockVolume: opts.clamdSockVolume,
      })
    : buildClamArgs({
        image: opts.image,
        containerName,
        treeDir: opts.treeDir,
        avJsonPath: opts.avJsonPath,
        clamDbDir: opts.clamDbDir,
      });
  let run: { exitCode: number; timedOut: boolean };
  try {
    run = await runContainer({ dockerBin: opts.dockerBin, args, containerName, timeoutMs: opts.timeoutMs ?? 300_000 });
  } catch {
    return { result: 'error', message: 'antivirus container could not be started' };
  }
  if (run.timedOut) return { result: 'error', message: 'antivirus scan timed out' };
  try {
    const parsed = AvResultSchema.safeParse(JSON.parse(await readFile(opts.avJsonPath, 'utf8')));
    if (!parsed.success) return { result: 'error', message: 'antivirus result was invalid' };
    if (parsed.data.result === 'error') return { result: 'error', message: 'antivirus scan reported an error' };
    return { result: parsed.data.result };
  } catch {
    return { result: 'error', message: 'antivirus result was missing or unreadable' };
  }
}
