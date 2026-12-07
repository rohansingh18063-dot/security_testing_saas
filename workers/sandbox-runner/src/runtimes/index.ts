import type { RunnerConfig } from '../config.js';
import type { SandboxRuntime } from '../runtime.js';
import { DockerRuntime } from './docker.js';
import { FirecrackerRuntime } from './firecracker.js';

/** Selects the backend. config.ts already refused plain docker without the explicit override. */
export function createRuntime(cfg: Pick<RunnerConfig, 'SANDBOX_RUNTIME' | 'DOCKER_BIN'>): SandboxRuntime {
  switch (cfg.SANDBOX_RUNTIME) {
    case 'gvisor':
      return new DockerRuntime('gvisor', cfg.DOCKER_BIN);
    case 'docker':
      return new DockerRuntime('docker', cfg.DOCKER_BIN);
    case 'firecracker':
      return new FirecrackerRuntime();
  }
}
