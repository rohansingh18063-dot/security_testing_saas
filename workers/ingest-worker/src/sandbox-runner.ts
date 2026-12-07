import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export interface SandboxArgsOpts {
  image: string;
  containerName: string;
  /** Host path of the downloaded zip (mounted read-only). */
  zipPath: string;
  /** Host dir the container may write into (mounted at /out). */
  outDir: string;
  pidsLimit?: number;
  memory?: string;
  cpus?: string;
  tmpfsSize?: string;
}

/**
 * Pure builder for the validator `docker run` argv. Every host-derived value
 * is its own array element (or the value half of one --mount element), so
 * nothing is ever re-parsed by a shell. Mirrors scripts/run-ingest-sandbox.sh.
 */
export function buildSandboxArgs(o: SandboxArgsOpts): string[] {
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
    '--mount', `type=bind,source=${o.zipPath},target=/in/upload.zip,readonly`,
    '--mount', `type=bind,source=${o.outDir},target=/out`,
    // No command: the image ENTRYPOINT already is
    // node /app/cli.mjs --zip /in/upload.zip --out /out/tree --manifest /out/manifest.json
    o.image,
  ];
}

export interface RunContainerOpts {
  dockerBin: string;
  args: string[];
  containerName: string;
  timeoutMs: number;
}

/**
 * Runs docker with an argument array (shell:false) and a hard wall-clock limit.
 * On timeout the named container is killed explicitly, because killing the
 * docker CLI client alone does not stop the container.
 * Resolves with the exit code; rejects only on spawn failure.
 */
export async function runContainer(o: RunContainerOpts): Promise<{ exitCode: number; timedOut: boolean }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), o.timeoutMs);

  const killContainer = () =>
    new Promise<void>((resolve) => {
      const k = spawn(o.dockerBin, ['kill', o.containerName], { shell: false, stdio: 'ignore' });
      k.on('error', () => resolve());
      k.on('close', () => resolve());
    });

  try {
    return await new Promise((resolve, reject) => {
      // Container output is discarded: it derives from untrusted archive content.
      const child = spawn(o.dockerBin, o.args, { shell: false, stdio: 'ignore', signal: ac.signal });
      child.on('error', (err) => {
        if (ac.signal.aborted) {
          void killContainer().then(() => resolve({ exitCode: -1, timedOut: true }));
        } else {
          reject(err);
        }
      });
      child.on('close', (code) => {
        if (!ac.signal.aborted) resolve({ exitCode: code ?? -1, timedOut: false });
      });
    });
  } finally {
    clearTimeout(timer);
  }
}

export function newContainerName(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

/** Runs the validator container; the caller reads <outDir>/manifest.json afterwards. */
export async function runValidator(opts: {
  dockerBin: string;
  image: string;
  zipPath: string;
  outDir: string;
  timeoutMs?: number;
}): Promise<{ exitCode: number; timedOut: boolean }> {
  const containerName = newContainerName('ingest-validate');
  const args = buildSandboxArgs({ image: opts.image, containerName, zipPath: opts.zipPath, outDir: opts.outDir });
  return runContainer({ dockerBin: opts.dockerBin, args, containerName, timeoutMs: opts.timeoutMs ?? 120_000 });
}
