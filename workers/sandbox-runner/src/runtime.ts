import type { ContainerSpec } from './policy.js';

/** Outcome of one container execution, before any parsing. Everything here is UNTRUSTED data. */
export interface RuntimeOutcome {
  /** null when the container was killed by the host (timeout/oversize) or never reported an exit code. */
  exitCode: number | null;
  timedOut: boolean;
  /** Host killed the run because stdout exceeded the cap. */
  stdoutOverflow: boolean;
  /** Bytes the container wrote to stdout (capped at maxStdoutBytes). */
  stdout: Buffer;
  /** Short tail of stderr for operator logs only; never stored or shown to customers. */
  stderrTail: string;
}

export interface RuntimeRunOptions {
  /** Header line + snapshot tarball, piped to the container's stdin. The host never unpacks it. */
  stdin: Buffer;
  maxStdoutBytes: number;
}

/**
 * Pluggable isolation backend. docs/04 option analysis: plain Docker is NOT accepted for production Mode B
 * (shared kernel); gVisor (runsc) is the minimum; Firecracker microVM is the preferred end state.
 * Implementations must be ephemeral (nothing survives run()) and must never mount host paths.
 */
export interface SandboxRuntime {
  readonly name: 'docker' | 'gvisor' | 'firecracker';
  run(spec: ContainerSpec, opts: RuntimeRunOptions): Promise<RuntimeOutcome>;
  /** Force-remove anything left from this run (container, network attachments). Idempotent, never throws. */
  cleanup(runId: string): Promise<void>;
  /** Image digest for the evidence record, or null if unknown. */
  imageDigest(image: string): Promise<string | null>;
}
