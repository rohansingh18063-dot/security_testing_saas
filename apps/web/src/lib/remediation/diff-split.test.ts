// Written, not yet run.
import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diff";
import { splitDiffByFile } from "./diff-split";

const TWO = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n x\n-old\n+new\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1 +1,2 @@\n y\n+added\n";
const GIT = "diff --git a/f.ts b/f.ts\n--- a/f.ts\n+++ b/f.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/g.ts b/g.ts\n--- a/g.ts\n+++ b/g.ts\n@@ -1 +1 @@\n-c\n+d\n";

describe("splitDiffByFile", () => {
  it("splits a plain multi-file diff and counts lines per file", () => {
    const files = splitDiffByFile(TWO);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(files[0]).toMatchObject({ additions: 1, deletions: 1 });
    expect(files[1]).toMatchObject({ additions: 1, deletions: 0 });
  });

  it("splits diff --git style and does not split a header into two files", () => {
    expect(splitDiffByFile(GIT).map((f) => f.path)).toEqual(["f.ts", "g.ts"]);
  });

  it("empty diff gives no files; headerless text gives one named piece", () => {
    expect(splitDiffByFile("")).toEqual([]);
    expect(splitDiffByFile("@@ -1 +1 @@\n-a\n+b\n", "x.ts")[0]?.path).toBe("x.ts");
  });
});

describe("parseUnifiedDiff with several files", () => {
  it("treats the second file header as metadata, not as a deleted line", () => {
    const kinds = parseUnifiedDiff(TWO).lines.map((l) => l.kind);
    expect(kinds).toEqual(["meta", "meta", "hunk", "ctx", "del", "add", "meta", "meta", "hunk", "ctx", "add"]);
  });
});
