// Fails if production source under apps/web/src or apps/api/src imports from a path
// containing 'mock', 'fixtures' or 'seed-demo'. Tests (__tests__, *.test.*, *.spec.*) are exempt.
// Rule: the product must only show real data (Doc 14). No dependencies; plain Node 20.
// Usage: node scripts/check-no-mock-data.mjs
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const roots = ["apps/web/src", "apps/api/src"];
const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
// "testing" holds spec-only helpers (apps/api/src/**/testing); verified no production file imports them.
const skipDirs = new Set(["node_modules", ".next", "dist", "build", "__tests__", "testing"]);
const testFile = /\.(test|spec)\.[^.]+$/;
const bad = /(mock|fixtures|seed-demo)/i;

// Matches: import x from "p"; import "p"; export ... from "p"; require("p"); import("p")
const patterns = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) yield* walk(join(dir, entry.name));
    } else {
      const dot = entry.name.lastIndexOf(".");
      if (dot >= 0 && exts.has(entry.name.slice(dot)) && !testFile.test(entry.name)) {
        yield join(dir, entry.name);
      }
    }
  }
}

const violations = [];
for (const r of roots) {
  const abs = join(root, r);
  if (!existsSync(abs)) continue; // app not created yet
  for (const file of walk(abs)) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const re of patterns) {
        re.lastIndex = 0;
        for (const m of line.matchAll(re)) {
          if (bad.test(m[1])) {
            violations.push(`${relative(root, file).split(sep).join("/")}:${i + 1} imports "${m[1]}"`);
          }
        }
      }
    });
  }
}

if (violations.length) {
  console.error("Mock/fixture/demo-seed imports found in production code:");
  for (const v of violations) console.error("  " + v);
  process.exit(1);
}
console.log("no-mock-data: OK");
