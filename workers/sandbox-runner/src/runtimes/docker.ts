import { spawn as nodeSpawn, execFile as nodeExecFile } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { buildDockerRunArgs } from '../docker-args.js';
import type { ContainerSpec } from '../policy.js';
import type { RuntimeOutcome, RuntimeRunOptions, SandboxRuntime } from '../runtime.js';

export type SpawnFn = (cmd: string, args: readonly string[], opts: SpawnOptions) => ChildProcess;
export type ExecFileFn = (cmd: string, args: readonly string[], cb: (err: Error | null, stdout: string) => void) => void;

/**
 * Docker CLI backend. `gvisor` is the same backend with `--runtime runsc` (buildDockerRunArgs adds it).
 * Plain 'docker' is only constructible when the config override is set (config.ts); it exists so the independent
 * pen-tester can compare isolation tiers. spawn/execFile are injectable so tests never start a process.
 */
export class DockerRuntime implements SandboxRuntime {
  constructor(
    readonly name: 'docker' | 'gvisor',
    private readonly dockerBin: string,
    private readonly spawnFn: SpawnFn = nodeSpawn as SpawnFn,
    private readonly execFileFn: ExecFileFn = ((c, a, cb) => nodeExecFile(c, [...a], { timeout: 15_000 }, (e, out) => cb(e, String(out)))) as ExecFileFn,
  ) {}

  run(spec: ContainerSpec, opts: RuntimeRunOptions): Promise<RuntimeOutcome> {
    const args = buildDockerRunArgs({ ...spec, runtime: this.name });
    return new Promise((resolve) => {
      const child = this.spawnFn(this.dockerBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const out: Buffer[] = [];
      let outBytes = 0;
      let overflow = false;
      let timedOut = false;
      let stderrTail = '';

      // Host-side wall clock: the supervisor inside the container has its own per-phase timers, but customer code
      // can kill it, so THIS timer is the authority. docker kill is by name (no shell, no user text in argv).
      const killNow = (): void => {
        void this.cleanup(spec.runId);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killNow();
      }, (spec.totalWallClockSeconds + 10) * 1000);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (overflow) return;
        outBytes += chunk.length;
        if (outBytes > opts.maxStdoutBytes) {
          overflow = true; // output flood: stop reading and kill (the flood is also a policy signal)
          killNow();
          return;
        }
        out.push(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
      });
      // EPIPE is expected if the container dies before reading the whole snapshot.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(opts.stdin);

      const done = (exitCode: number | null): void => {
        clearTimeout(timer);
        resolve({ exitCode, timedOut, stdoutOverflow: overflow, stdout: Buffer.concat(out), stderrTail });
      };
      child.on('error', () => done(null)); // docker binary missing etc. => no exit code => caller reports 'error'
      child.on('close', (code) => done(code));
    });
  }

  cleanup(runId: string): Promise<void> {
    // Name is built from a UUID validated upstream; still passed as an argv element, never via a shell.
    return new Promise((resolve) => {
      this.execFileFn(this.dockerBin, ['rm', '-f', `audit-sbx-${runId}`], () => resolve());
    });
  }

  imageDigest(image: string): Promise<string | null> {
    return new Promise((resolve) => {
      this.execFileFn(this.dockerBin, ['image', 'inspect', '--format', '{{.Id}}', image], (err, stdout) => {
        const id = stdout.trim();
        resolve(err || !/^sha256:[0-9a-f]{64}$/.test(id) ? null : id);
      });
    });
  }
}
