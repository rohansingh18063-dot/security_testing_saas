// Written, not yet run.
import { describe, expect, it } from "vitest";
import { matchesProjectName, normaliseDeletionStatus } from "./deletion";

describe("matchesProjectName", () => {
  it("accepts only the exact name", () => {
    expect(matchesProjectName("My App", "My App")).toBe(true);
    expect(matchesProjectName("my app", "My App")).toBe(false);
    expect(matchesProjectName("My App ", "My App")).toBe(false);
    expect(matchesProjectName(" My App", "My App")).toBe(false);
    expect(matchesProjectName("My", "My App")).toBe(false);
  });
  it("never matches when there is no project name", () => {
    expect(matchesProjectName("", "")).toBe(false);
  });
});

describe("normaliseDeletionStatus", () => {
  it("keeps known statuses", () => {
    for (const s of ["queued", "running", "completed", "failed"] as const) {
      expect(normaliseDeletionStatus(s)).toBe(s);
    }
  });
  it("falls back to queued for anything else", () => {
    expect(normaliseDeletionStatus(undefined)).toBe("queued");
    expect(normaliseDeletionStatus("done")).toBe("queued");
    expect(normaliseDeletionStatus(3)).toBe("queued");
  });
});
