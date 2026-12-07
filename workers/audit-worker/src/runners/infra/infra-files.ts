import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Detects infrastructure-as-code files in the extracted workspace so the Infra runner can answer
 * "not applicable" honestly when there is nothing for Trivy's config scanner to look at.
 *
 * The workspace is untrusted data: the walk never follows symlinks (Dirent reflects lstat, so a
 * link is neither isFile() nor isDirectory()), is bounded in entries, depth and sniffed files, and
 * only the first bytes of a few YAML files are read (to look for Kubernetes apiVersion/kind keys).
 * File contents are never returned or logged.
 */

export const INFRA_SCAN_LIMITS = {
  maxEntries: 50_000,
  maxDepth: 12,
  /** YAML files larger than this are not sniffed for Kubernetes keys. */
  maxSniffFileBytes: 512 * 1024,
  /** Only the head of a YAML file is read. */
  sniffBytes: 8 * 1024,
  /** At most this many YAML files are opened. */
  maxSniffFiles: 2_000,
} as const;

export type InfraKind = 'dockerfile' | 'compose' | 'terraform' | 'kubernetes' | 'ci';

export interface InfraScan {
  /** Kind -> file count (only kinds with at least one file). */
  counts: Partial<Record<InfraKind, number>>;
  total: number;
  /** Sorted kinds present. */
  kinds: InfraKind[];
  /** True when a limit stopped the walk or the sniffing: counts are a lower bound (never turns "found" into "none"). */
  truncated: boolean;
}

export const NO_INFRA_FILES_REASON = 'No Dockerfile, Compose, Terraform, Kubernetes or CI files found';

const SKIP_DIRS = new Set(['node_modules', '.git', '.terraform']);

const DOCKERFILE_RE = /^(dockerfile(\..+)?|.+\.dockerfile)$/i;
const COMPOSE_RE = /^(docker-)?compose([.-].+)?\.ya?ml$/i;
const YAML_RE = /\.ya?ml$/i;

/** Pure name-based classification. `relDir` is the forward-slash directory relative to the workspace root. */
export function classifyByName(baseName: string, relDir: string): InfraKind | 'yaml' | null {
  if (DOCKERFILE_RE.test(baseName)) return 'dockerfile';
  if (COMPOSE_RE.test(baseName)) return 'compose';
  if (/\.tf$/i.test(baseName)) return 'terraform';
  if (YAML_RE.test(baseName)) {
    // GitHub Actions workflows: only files directly inside .github/workflows.
    if (relDir === '.github/workflows') return 'ci';
    return 'yaml';
  }
  return null;
}

/** True when the head of a YAML document has top-level apiVersion and kind keys (a Kubernetes-style manifest). */
export function looksLikeKubernetes(head: string): boolean {
  return /^apiVersion:\s*\S+/m.test(head) && /^kind:\s*\S+/m.test(head);
}

async function sniffKubernetes(path: string, size: number): Promise<boolean> {
  // O_NOFOLLOW is undefined on Windows; the walk already skipped symlinks, this closes the race where possible.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fh;
  try {
    fh = await open(path, flags);
    const len = Math.min(size, INFRA_SCAN_LIMITS.sniffBytes);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, 0);
    return looksLikeKubernetes(buf.subarray(0, bytesRead).toString('utf8'));
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

/** Walks `root` breadth-first within the limits. Unreadable directories and files are skipped. */
export async function findInfraFiles(
  root: string,
  limits: {
    maxEntries: number;
    maxDepth: number;
    maxSniffFileBytes: number;
    sniffBytes: number;
    maxSniffFiles: number;
  } = INFRA_SCAN_LIMITS,
): Promise<InfraScan> {
  const counts: Partial<Record<InfraKind, number>> = {};
  let total = 0;
  let entries = 0;
  let sniffed = 0;
  let truncated = false;
  const bump = (k: InfraKind) => {
    counts[k] = (counts[k] ?? 0) + 1;
    total += 1;
  };

  let level: { abs: string; rel: string }[] = [{ abs: root, rel: '' }];
  for (let depth = 0; level.length > 0 && !truncated; depth++) {
    if (depth > limits.maxDepth) {
      truncated = true; // directories exist below the depth cap that were not looked at
      break;
    }
    const next: { abs: string; rel: string }[] = [];
    for (const dir of level) {
      let dirents;
      try {
        dirents = await readdir(dir.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of dirents) {
        entries += 1;
        if (entries > limits.maxEntries) {
          truncated = true;
          break;
        }
        if (d.isSymbolicLink()) continue;
        const rel = dir.rel === '' ? d.name : `${dir.rel}/${d.name}`;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push({ abs: join(dir.abs, d.name), rel });
        } else if (d.isFile()) {
          const kind = classifyByName(d.name, dir.rel);
          if (kind === null) continue;
          if (kind !== 'yaml') {
            bump(kind);
            continue;
          }
          if (sniffed >= limits.maxSniffFiles) {
            truncated = true;
            continue;
          }
          sniffed += 1;
          const abs = join(dir.abs, d.name);
          let size = 0;
          try {
            const fh = await open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
            try {
              size = (await fh.stat()).size;
            } finally {
              await fh.close().catch(() => undefined);
            }
          } catch {
            continue;
          }
          if (size === 0 || size > limits.maxSniffFileBytes) continue;
          if (await sniffKubernetes(abs, size)) bump('kubernetes');
        }
      }
      if (truncated && entries > limits.maxEntries) break;
    }
    level = next;
  }

  return { counts, total, kinds: (Object.keys(counts) as InfraKind[]).sort(), truncated };
}
