import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAiDisabledError } from "./errors";
import { assertAiEnabled } from "./gate";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

afterEach(() => vi.unstubAllGlobals());

describe("assertAiEnabled", () => {
  it("throws a local ai_disabled and makes exactly one call (the status route) when AI is off", async () => {
    const fetchMock = vi.fn(async () => json(200, { aiPatchesEnabled: false }));
    vi.stubGlobal("fetch", fetchMock);
    const qc = client();
    await expect(assertAiEnabled(qc)).rejects.toSatisfy(isAiDisabledError);
    await expect(assertAiEnabled(qc)).rejects.toSatisfy(isAiDisabledError); // cached: still one network call
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/remediation/status");
  });
  it("lets the real call go ahead when AI is on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { aiPatchesEnabled: true })));
    await expect(assertAiEnabled(client())).resolves.toBeUndefined();
  });
  it("lets the server decide when the status cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(403, { error: { code: "forbidden", message: "no" } })));
    await expect(assertAiEnabled(client())).resolves.toBeUndefined();
  });
});
