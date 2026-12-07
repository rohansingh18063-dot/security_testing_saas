import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { defaultSpec } from '../docker-args.js';
import { DockerRuntime } from '../runtimes/docker.js';
import { overallVerdict, renderReport, runEscapeSuite } from './harness.js';

/**
 * CLI for the pen-tester:  pnpm --filter @audit/sandbox-runner escape-suite -- --runtime gvisor [--only 01-network-egress,...]
 *   [--proxy-network NAME --proxy-url URL --proxy-host HOST] [--report ./g4-report.md]
 * Env: DOCKER_BIN, SANDBOX_PROBE_IMAGE (default audit-sandbox-probe:local), SANDBOX_SECCOMP_PROFILE, SANDBOX_APPARMOR_PROFILE.
 * Exit code: 0 PASS, 1 FAIL, 2 INCONCLUSIVE. This tool does not read the feature flags: it is for the pen-test lab and
 * runs no customer code, only the fixed probe scripts baked into the probe image. Written, NOT run.
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function listLeftovers(bin: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(bin, ['ps', '-a', '-q', '--filter', 'label=audit.sandbox=1'], { timeout: 15_000 }, (_e, out) => resolve(String(out).split('\n').filter(Boolean)));
  });
}

async function main(): Promise<void> {
  const bin = process.env.DOCKER_BIN ?? 'docker';
  const rt = (arg('runtime') ?? 'gvisor') as 'docker' | 'gvisor';
  if (rt !== 'docker' && rt !== 'gvisor') throw new Error('--runtime must be docker or gvisor');
  const proxyNet = arg('proxy-network');
  const image = process.env.SANDBOX_PROBE_IMAGE ?? 'audit-sandbox-probe:local';
  const baseSpec = defaultSpec({
    runId: `escape-${Date.now().toString(36)}`,
    image,
    network: proxyNet ? { mode: 'registry_proxy', networkName: proxyNet, proxyUrl: arg('proxy-url') ?? '' } : { mode: 'none' },
    seccompProfilePath: process.env.SANDBOX_SECCOMP_PROFILE ?? './infra/sandbox/seccomp-sandbox.json',
    apparmorProfile: process.env.SANDBOX_APPARMOR_PROFILE ?? null,
    runtime: rt,
  });
  const only = arg('only') ? new Set(arg('only')!.split(',')) : undefined;
  // Each probe needs a unique container name, otherwise a leftover from a failing run blocks the next one.
  const runtime = new DockerRuntime(rt, bin);
  const results = await runEscapeSuite(
    {
      runtime: {
        name: runtime.name,
        run: (spec, opts) => runtime.run({ ...spec, runId: `${baseSpec.runId}-${Math.random().toString(36).slice(2, 8)}` }, opts),
        cleanup: (id) => runtime.cleanup(id),
        imageDigest: (i) => runtime.imageDigest(i),
      },
      baseSpec,
      runnerEnvNames: Object.keys(process.env),
      listLeftovers: () => listLeftovers(bin),
      maxStdoutBytes: 8 * 1024 ** 2,
      allowedProxyHost: arg('proxy-host'),
    },
    only,
  );
  const md = renderReport(results, { runtime: rt, image, networkMode: proxyNet ? 'registry_proxy' : 'none', date: new Date().toISOString().slice(0, 10) });
  const out = arg('report');
  if (out) writeFileSync(out, md, 'utf8');
  console.log(md);
  const v = overallVerdict(results);
  process.exit(v === 'PASS' ? 0 : v === 'FAIL' ? 1 : 2);
}

main().catch((e) => {
  console.error(`escape suite failed to run: ${e instanceof Error ? e.message : 'unknown'}`);
  process.exit(3);
});
