import type { ContainerSpec } from '../policy.js';
import type { RuntimeOutcome, RuntimeRunOptions, SandboxRuntime } from '../runtime.js';

/**
 * Firecracker microVM backend: DESIGN PLACEHOLDER (docs/04 option analysis; preferred end state for Zone 4).
 * Intentionally unimplemented: it throws so a misconfiguration can never silently fall back to a weaker runtime.
 *
 * Planned shape (not verified, TODO(owner decision + pin on first prototype)):
 *  - one microVM per run from a read-only rootfs image containing the same supervisor as the container image
 *  - snapshot delivered over vsock (one-way), results returned over vsock; no virtio-net device at all
 *    (or a tap device wired only to the registry proxy when the run opted in)
 *  - jailer (chroot + seccomp + cgroups + dedicated uid) around the Firecracker process itself
 *  - VM destroyed after the run; memory and disk never reused across tenants
 *  - needs bare-metal or nested-virtualisation hosts: a hosting decision for the owner (docs/OWNER-DECISIONS.md)
 */
export class FirecrackerRuntime implements SandboxRuntime {
  readonly name = 'firecracker' as const;

  run(_spec: ContainerSpec, _opts: RuntimeRunOptions): Promise<RuntimeOutcome> {
    return Promise.reject(new Error('Firecracker runtime is not implemented'));
  }

  cleanup(_runId: string): Promise<void> {
    return Promise.resolve();
  }

  imageDigest(_image: string): Promise<string | null> {
    return Promise.resolve(null);
  }
}
