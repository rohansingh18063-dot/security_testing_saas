// Relative imports only: the web vitest config runs in a node environment, so the DOM and clipboard are faked.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { copyText, FixPromptButton } from "../../components/findings/FixPromptButton";
import { buildBulkFixPrompt, buildFixPrompt, redactSecrets, type FixPromptFinding } from "./fix-prompt";

const base: FixPromptFinding = {
  title: "SQL built from user input",
  ruleId: "sql-injection-1",
  severity: "high",
  status: "open",
  filePath: "src/db/users.ts",
  line: 42,
  guidance: "Use a parameterised query.",
};

describe("buildFixPrompt", () => {
  it("contains location, rule, severity, status and the product guidance", () => {
    const p = buildFixPrompt(base);
    expect(p).toContain("src/db/users.ts:42");
    expect(p).toContain("sql-injection-1");
    expect(p).toContain("Severity: high");
    expect(p).toContain("Status: open");
    expect(p).toContain("Use a parameterised query.");
    expect(p).toContain("false positive");
    expect(p).toContain("Add or update a test");
  });

  it("says location unknown and evidence not available instead of inventing", () => {
    const p = buildFixPrompt({ ...base, filePath: null, line: null, guidance: null });
    expect(p).toContain("location unknown");
    expect(p).toContain("Evidence: not available");
    expect(p).not.toContain("Fix guidance from the product");
  });

  it("redacts secrets in evidence and caps its length", () => {
    const evidence = [
      'password = "hunter2hunter2"',
      "key AKIAABCDEFGHIJKLMNOP",
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123_-xyz",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\n-----END RSA PRIVATE KEY-----",
      "tok " + "a1".repeat(30),
    ].join("\n");
    const p = buildFixPrompt({ ...base, evidence });
    for (const leak of ["hunter2", "AKIAABCDEFGHIJKLMNOP", "eyJhbGci", "MIIEabc", "a1".repeat(30)]) expect(p).not.toContain(leak);
    expect(p).toContain("[redacted]");
    const long = buildFixPrompt({ ...base, evidence: "x ".repeat(2000) });
    expect(long).toContain("[truncated]");
    expect(long.length).toBeLessThan(3000);
  });

  it("does not make secure or compliant claims", () => {
    for (const p of [buildFixPrompt(base), buildBulkFixPrompt([base, base])]) {
      expect(p.toLowerCase()).not.toMatch(/secure|compliant|compliance/);
      expect(p).toContain("Do not claim");
    }
  });

  it("keeps plain paths intact", () => {
    expect(redactSecrets("src/components/findings/FixPromptButton.tsx")).toContain("FixPromptButton.tsx");
  });

  it("single prompt holds only that finding", () => {
    expect(buildFixPrompt(base)).not.toContain("Finding 1 of");
  });
});

describe("buildBulkFixPrompt", () => {
  it("caps at 10 and states how many were left out", () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ ...base, title: `Finding title ${i}` }));
    const p = buildBulkFixPrompt(many);
    expect(p).toContain("Finding 10 of 10");
    expect(p).not.toContain("Finding title 10");
    expect(p).toContain("3 more findings were left out");
  });
});

describe("copyText", () => {
  it("uses navigator.clipboard when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyText("hello", { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to a textarea when the clipboard is missing or rejects", async () => {
    const ta = { value: "", select: vi.fn(), setAttribute: vi.fn(), className: "" };
    const doc = {
      createElement: vi.fn(() => ta),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      execCommand: vi.fn(() => true),
    };
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    expect(await copyText("abc", { writeText }, doc)).toBe(true);
    expect(ta.value).toBe("abc");
    expect(ta.select).toHaveBeenCalled();
    expect(doc.execCommand).toHaveBeenCalledWith("copy");
    expect(doc.body.removeChild).toHaveBeenCalled();
    expect(await copyText("abc", undefined, doc)).toBe(true);
  });

  it("returns false when nothing works", async () => {
    expect(await copyText("x", undefined, undefined)).toBe(false);
  });
});

describe("FixPromptButton", () => {
  it("renders the button, the review note and the prompt in a pre", () => {
    const html = renderToStaticMarkup(<FixPromptButton prompt="PROMPT TEXT" />);
    expect(html).toContain("Copy fix prompt");
    expect(html).toContain("Show prompt");
    expect(html).toContain("Review before pasting into an AI tool: it contains code from your project.");
    expect(html).toMatch(/<pre[^>]*>PROMPT TEXT<\/pre>/);
  });
});
