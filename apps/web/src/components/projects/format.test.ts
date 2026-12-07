// Written, not yet run.
import { describe, expect, it } from "vitest";
import { formatBytes, formatShortHash, isInProgress } from "./format";

describe("formatBytes", () => {
  it("formats whole bytes without decimals", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
  });
  it("uses 1024 steps and one decimal when needed", () => {
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(104857600)).toBe("100 MB");
  });
  it("handles GB and caps at TB", () => {
    expect(formatBytes(1024 ** 3)).toBe("1 GB");
    expect(formatBytes(1024 ** 5)).toBe("1024 TB");
  });
  it("rejects invalid numbers", () => {
    expect(formatBytes(-1)).toBe("unknown");
    expect(formatBytes(Number.NaN)).toBe("unknown");
  });
});

describe("formatShortHash", () => {
  it("truncates to 12 chars by default", () => {
    expect(formatShortHash("0123456789abcdef0123")).toBe("0123456789ab");
  });
  it("honours a custom length and leaves short input alone", () => {
    expect(formatShortHash("abcdef", 4)).toBe("abcd");
    expect(formatShortHash("abc")).toBe("abc");
  });
});

describe("isInProgress", () => {
  it("is true only for uploaded and validating", () => {
    expect(isInProgress("uploaded")).toBe(true);
    expect(isInProgress("validating")).toBe(true);
    expect(isInProgress("accepted")).toBe(false);
    expect(isInProgress(undefined)).toBe(false);
  });
});
