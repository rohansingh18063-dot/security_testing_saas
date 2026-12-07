// Validates every fixtures/*/ground-truth.json against fixtures/ground-truth.schema.json.
// Dependency: 'ajv' (v8) must be in the ROOT package.json devDependencies
//   (TODO(pin on first install): add "ajv": "^8" to root devDependencies).
// Usage: node scripts/validate-fixtures.mjs
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js"; // the schema declares JSON Schema draft 2020-12

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDir = join(root, "fixtures");
const schema = JSON.parse(readFileSync(join(fixturesDir, "ground-truth.schema.json"), "utf8"));

const ajv = new Ajv2020({ allErrors: true });
const validate = ajv.compile(schema);

// Support directories that are not sample apps and have no (real) ground-truth.json; skipped on purpose:
//  - injection-corpus: hostile-text corpus (own manifest.json), validated by apps/api ai/injection-corpus.spec.ts.
//  - secrets-corpus: synthesized secrets corpus (manifest.json + build/run scripts), no ground-truth.json.
//  - infra-meta: scorer support files for the infra fixtures (category-map.json, splits.json, score.mjs); its
//    ground-truth.json is an empty placeholder, not a fixture.
// Every other directory (vuln-*, safe-*, infra-*) must have a valid ground-truth.json.
const SKIP_DIRS = new Set(["injection-corpus", "secrets-corpus", "infra-meta"]);

let failures = 0;
let checked = 0;

for (const name of readdirSync(fixturesDir).sort()) {
  const dir = join(fixturesDir, name);
  if (!statSync(dir).isDirectory()) continue;
  if (SKIP_DIRS.has(name)) continue;
  const file = join(dir, "ground-truth.json");
  if (!existsSync(file)) {
    console.error(`FAIL ${name}: missing ground-truth.json`);
    failures++;
    continue;
  }
  checked++;
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    console.error(`FAIL ${name}: invalid JSON (${e.message})`);
    failures++;
    continue;
  }
  const problems = [];
  if (!validate(data)) {
    for (const err of validate.errors) problems.push(`${err.instancePath || "/"} ${err.message}`);
  }
  // Extra rules from fixtures/README.md that the schema cannot express.
  if (data && typeof data === "object") {
    if (data.fixture !== name) problems.push(`"fixture" is "${data.fixture}" but folder is "${name}"`);
    if (data.kind === "safe" && Array.isArray(data.issues) && data.issues.length > 0) {
      problems.push("safe fixture must have issues: []");
    }
    for (const issue of data.issues ?? []) {
      if (issue.moduleId === "05") {
        if (!issue.package) problems.push(`${issue.id}: module 05 issue needs "package"`);
      } else if (issue.line === undefined) {
        problems.push(`${issue.id}: non-dependency issue needs "line"`);
      }
    }
  }
  if (problems.length) {
    failures++;
    console.error(`FAIL ${name}`);
    for (const p of problems) console.error(`  - ${p}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

if (checked === 0) {
  console.error("No fixtures with ground-truth.json found.");
  process.exit(1);
}
if (failures) {
  console.error(`${failures} fixture(s) failed validation.`);
  process.exit(1);
}
console.log(`All ${checked} fixture(s) valid.`);
