// Written, not yet run.
import { describe, expect, it } from "vitest";
import { safeDownloadUrl } from "./reports-api";

const BASE = "https://api.example.test/v1";

describe("safeDownloadUrl", () => {
  it("accepts a same-origin download URL, absolute or relative", () => {
    expect(safeDownloadUrl(`${BASE}/reports/abc/download?token=t`, BASE)).toBe(`${BASE}/reports/abc/download?token=t`);
    expect(safeDownloadUrl("/v1/reports/abc/download?token=t", BASE)).toBe(`${BASE}/reports/abc/download?token=t`);
  });
  it("rejects other origins, other paths and other schemes", () => {
    expect(safeDownloadUrl("https://evil.example.test/v1/reports/abc/download?token=t", BASE)).toBeNull();
    expect(safeDownloadUrl(`${BASE}/auth/logout`, BASE)).toBeNull();
    expect(safeDownloadUrl("javascript:alert(1)", BASE)).toBeNull();
    expect(safeDownloadUrl("data:text/html,x", BASE)).toBeNull();
  });
});
