import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next-path";

describe("safeNextPath", () => {
  it("accepts same-origin relative paths", () => {
    expect(safeNextPath("/projects")).toBe("/projects");
    expect(safeNextPath("/projects/1?tab=a#x")).toBe("/projects/1?tab=a#x");
  });

  it.each([
    "//evil.com",
    "https://evil.com",
    "http://evil.com/x",
    "/\\evil",
    "\\\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "javascript:alert(1)",
    "projects",
    "",
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("rejects null, undefined and overlong input", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath("/" + "a".repeat(3000))).toBe("/");
  });

  it("does not redirect back into auth pages", () => {
    expect(safeNextPath("/login")).toBe("/");
    expect(safeNextPath("/signup?x=1")).toBe("/");
    expect(safeNextPath("/loginx")).toBe("/loginx");
  });

  it("uses the supplied fallback", () => {
    expect(safeNextPath("//evil.com", "/home")).toBe("/home");
  });
});
