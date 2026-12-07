// Written, not yet run.
import { describe, expect, it } from "vitest";
import { HIDDEN_LINE_TEXT, MAX_DIFF_LINES, MAX_LINE_CHARS, parseUnifiedDiff, safeLine, toSplitRows } from "./diff";

const DIFF = "--- a/f.ts\n+++ b/f.ts\n@@ -1,3 +1,3 @@\n keep\n-old1\n-old2\n+new1\n more\n";

describe("parseUnifiedDiff", () => {
  it("classifies lines and tracks line numbers", () => {
    const { lines } = parseUnifiedDiff(DIFF);
    expect(lines.map((l) => l.kind)).toEqual(["meta", "meta", "hunk", "ctx", "del", "del", "add", "ctx"]);
    expect(lines[4]).toMatchObject({ oldNo: 2, newNo: null, text: "old1" });
    expect(lines[6]).toMatchObject({ oldNo: null, newNo: 2, text: "new1" });
  });

  it("caps the number of lines", () => {
    const big = `@@ -1 +1 @@\n${"+x\n".repeat(MAX_DIFF_LINES + 10)}`;
    const r = parseUnifiedDiff(big);
    expect(r.truncated).toBe(true);
    expect(r.lines.length).toBe(MAX_DIFF_LINES);
  });

  it("pairs deletions and additions for the split view", () => {
    const rows = toSplitRows(parseUnifiedDiff(DIFF).lines);
    const pair = rows.filter((r) => !r.span && r.left?.kind === "del");
    expect(pair).toHaveLength(2);
    expect(pair[0]!.right?.text).toBe("new1");
    expect(pair[1]!.right).toBeNull();
  });
});

describe("safeLine", () => {
  it("replaces bidi override and zero-width characters", () => {
    const s = safeLine("if (isAdmin‮) {​");
    expect(s).not.toMatch(/[‮​]/);
  });

  it("hides secret-shaped lines (fake tokens)", () => {
    expect(safeLine("const k = 'AKIAFAKEFAKEFAKE1234'")).toBe(HIDDEN_LINE_TEXT);
    expect(safeLine("token ghp_FAKEFAKEFAKEFAKEFAKEFAKE1234567890")).toBe(HIDDEN_LINE_TEXT);
    expect(safeLine("-----BEGIN RSA PRIVATE KEY-----")).toBe(HIDDEN_LINE_TEXT);
  });

  it("shortens very long lines", () => {
    expect(safeLine("a".repeat(MAX_LINE_CHARS + 50)).length).toBeLessThan(MAX_LINE_CHARS + 50);
  });

  it("leaves html as text (escaping is React's job; nothing is interpreted here)", () => {
    expect(safeLine("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  });
});
