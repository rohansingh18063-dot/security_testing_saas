import type { AiBuiltContext } from '@audit/shared';

/**
 * Stable short labels for the files in a context: F1, F2... in order of first appearance.
 * The prompt shows the label (plus the path unless the path itself looked hostile) and the output parser
 * accepts either the label or the real path as an evidence file, so a hostile file name can never
 * be the only way to cite a file.
 */
export function fileAliases(ctx: AiBuiltContext): Map<string, string> {
  const aliasToFile = new Map<string, string>();
  const seen = new Set<string>();
  for (const s of ctx.slices) {
    if (seen.has(s.ref.file)) continue;
    seen.add(s.ref.file);
    aliasToFile.set(`F${seen.size}`, s.ref.file);
  }
  return aliasToFile;
}

export function aliasOf(ctx: AiBuiltContext, file: string): string | null {
  for (const [alias, f] of fileAliases(ctx)) if (f === file) return alias;
  return null;
}
