// Written, not yet run.
import { describe, expect, it } from "vitest";
import { centsToDollarsText, describeSourceRetention, parseBudgetDollarsToCents, parseDays } from "./policy-format";

describe("parseBudgetDollarsToCents", () => {
  it("blank is no limit", () => expect(parseBudgetDollarsToCents("  ")).toBeNull());
  it("parses dollars", () => {
    expect(parseBudgetDollarsToCents("12.5")).toBe(1250);
    expect(parseBudgetDollarsToCents("0")).toBe(0);
  });
  it("rejects junk", () => {
    expect(parseBudgetDollarsToCents("-1")).toBeUndefined();
    expect(parseBudgetDollarsToCents("1.234")).toBeUndefined();
    expect(parseBudgetDollarsToCents("abc")).toBeUndefined();
  });
  it("round trips", () => expect(centsToDollarsText(1250)).toBe("12.50"));
});

describe("parseDays", () => {
  it("respects the minimum", () => {
    expect(parseDays("0", 0)).toBe(0);
    expect(parseDays("0", 1)).toBeUndefined();
    expect(parseDays("30", 1)).toBe(30);
  });
  it("rejects non-integers and huge values", () => {
    expect(parseDays("1.5", 0)).toBeUndefined();
    expect(parseDays("99999", 0)).toBeUndefined();
    expect(parseDays("", 0)).toBeUndefined();
  });
});

describe("describeSourceRetention", () => {
  it("explains zero", () => expect(describeSourceRetention(0)).toMatch(/as soon as/));
  it("pluralises", () => {
    expect(describeSourceRetention(1)).toMatch(/1 day,/);
    expect(describeSourceRetention(30)).toMatch(/30 days/);
  });
});
