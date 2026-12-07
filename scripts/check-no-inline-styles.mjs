// Fails if apps/web/src contains inline style attributes (style={{ ... }} or style={var}).
// Reason: CSP style-src uses a nonce with no 'unsafe-inline', which blocks style attributes.
// Usage: node scripts/check-no-inline-styles.mjs
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = join(root, "apps/web/src");
const exts = /\.(tsx|jsx|ts|js|mjs)$/;
const bad = /\bstyle\s*=\s*\{/;
const skip = new Set(["node_modules", ".next"]);
const hits = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!skip.has(e.name)) walk(join(dir, e.name)); continue; }
    if (!exts.test(e.name)) continue;
    const f = join(dir, e.name);
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (bad.test(line)) hits.push(`${relative(root, f)}:${i + 1}: ${line.trim()}`);
    });
  }
}
walk(base);
if (hits.length) {
  console.error("Inline style attributes are blocked by the CSP:\n" + hits.join("\n"));
  process.exit(1);
}
console.log("check-no-inline-styles: OK");
