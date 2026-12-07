import { describe, expect, it } from "vitest";
import { formatBytes, precheckFile } from "./precheck";

const limits = { maxZipBytes: 100 * 1024 * 1024 };

describe("precheckFile", () => {
  it("accepts a normal zip", () => {
    expect(precheckFile({ name: "app.zip", size: 1234 }, limits)).toEqual({ ok: true });
  });

  it("accepts an upper-case extension", () => {
    expect(precheckFile({ name: "APP.ZIP", size: 10 }, limits).ok).toBe(true);
  });

  it("accepts a file exactly at the limit", () => {
    expect(precheckFile({ name: "a.zip", size: limits.maxZipBytes }, limits).ok).toBe(true);
  });

  it("rejects a wrong extension", () => {
    const r = precheckFile({ name: "app.tar.gz", size: 10 }, limits);
    expect(r).toMatchObject({ ok: false, reason: "wrong_extension" });
  });

  it("rejects a name that only contains .zip in the middle", () => {
    expect(precheckFile({ name: "a.zip.exe", size: 10 }, limits).ok).toBe(false);
  });

  it("rejects zero bytes", () => {
    expect(precheckFile({ name: "a.zip", size: 0 }, limits)).toMatchObject({
      ok: false,
      reason: "empty",
    });
  });

  it("rejects over the limit and names the limit", () => {
    const r = precheckFile({ name: "a.zip", size: limits.maxZipBytes + 1 }, limits);
    expect(r).toMatchObject({ ok: false, reason: "too_large" });
    if (!r.ok) expect(r.message).toContain("100 MB");
  });
});

describe("formatBytes", () => {
  it("formats KB, MB and GB", () => {
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5 MB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.0 GB");
  });
});
