import { describe, expect, it } from "vitest";
import * as authApi from "./auth-api";

describe("auth-api", () => {
  it("no longer exports the unused password-step login (lib/auth/api.ts passwordStep is the live one)", () => {
    expect("login" in authApi).toBe(false);
    expect(typeof authApi.mfaLogin).toBe("function");
    expect(typeof authApi.ensureCsrf).toBe("function");
  });
});
