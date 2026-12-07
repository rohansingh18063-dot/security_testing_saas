import { describe, expect, it } from "vitest";
import {
  groupSecret,
  isPlausibleRecoveryCode,
  isValidTotpCode,
  normalizeRecoveryInput,
  normalizeTotpInput,
  recoveryCodesFileText,
} from "./format";

describe("normalizeTotpInput", () => {
  it("keeps digits only and caps at six", () => {
    expect(normalizeTotpInput("123 456")).toBe("123456");
    expect(normalizeTotpInput("12-34ab56789")).toBe("123456");
    expect(normalizeTotpInput("")).toBe("");
  });
});

describe("isValidTotpCode", () => {
  it("accepts exactly six digits", () => {
    expect(isValidTotpCode("000000")).toBe(true);
    expect(isValidTotpCode("12345")).toBe(false);
    expect(isValidTotpCode("1234567")).toBe(false);
    expect(isValidTotpCode("12345a")).toBe(false);
  });
});

describe("recovery codes", () => {
  it("strips whitespace but keeps case and dashes", () => {
    expect(normalizeRecoveryInput("  AbCd-1234 \n")).toBe("AbCd-1234");
    expect(normalizeRecoveryInput("ab cd ef gh")).toBe("abcdefgh");
  });
  it("applies a lenient shape check", () => {
    expect(isPlausibleRecoveryCode("abcd-1234")).toBe(true);
    expect(isPlausibleRecoveryCode("short")).toBe(false);
    expect(isPlausibleRecoveryCode("has space1234")).toBe(false);
    expect(isPlausibleRecoveryCode("x".repeat(41))).toBe(false);
  });
  it("builds a download body with one code per line", () => {
    const text = recoveryCodesFileText(["AAAA-1111", "BBBB-2222"]);
    expect(text.split("\n")).toEqual(expect.arrayContaining(["AAAA-1111", "BBBB-2222"]));
  });
});

describe("groupSecret", () => {
  it("groups in blocks of four", () => {
    expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
    expect(groupSecret("ABCD EFGH")).toBe("ABCD EFGH");
  });
});
