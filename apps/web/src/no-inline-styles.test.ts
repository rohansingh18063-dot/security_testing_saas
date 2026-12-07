import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

it("apps/web/src has no inline style attributes (CSP forbids them)", () => {
  const script = join(__dirname, "..", "..", "..", "scripts", "check-no-inline-styles.mjs");
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(r.stderr).toBe("");
  expect(r.status).toBe(0);
});
