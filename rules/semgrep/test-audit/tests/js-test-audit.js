// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-test-audit.yml. Fake data only. Each annotation applies to the line below it.
// This file is only parsed by semgrep, never executed.
import assert from "node:assert";

describe("focus", () => {
  // ruleid: t2-test-focused-only
  it.only("runs alone", () => {
    expect(1 + 1).toBe(2);
  });

  // ruleid: t2-test-focused-only
  fit("also focused", () => {
    expect(compute()).toBe(4);
  });

  // ok: t2-test-focused-only
  it("normal", () => {
    expect(compute()).toBe(4);
  });
});

describe("skips", () => {
  // ruleid: t2-test-skipped
  it.skip("not now", () => {
    expect(compute()).toBe(4);
  });

  // ruleid: t2-test-skipped
  xit("disabled", () => {
    expect(compute()).toBe(4);
  });

  // ok: t2-test-skipped
  it("enabled", () => {
    expect(compute()).toBe(4);
  });
});

describe("empty", () => {
  // ruleid: t2-test-empty-body
  it("does nothing", () => {});

  // ruleid: t2-test-empty-body
  test("async nothing", async () => {});

  // ok: t2-test-empty-body
  it("does something", () => {
    expect(compute()).toBe(4);
  });
});

describe("trivial", () => {
  it("tautology", () => {
    // ruleid: t2-test-trivial-assertion
    expect(true).toBe(true);
  });

  it("self compare", () => {
    const x = compute();
    // ruleid: t2-test-trivial-assertion
    expect(x).toBe(x);
  });

  it("real compare", () => {
    // ok: t2-test-trivial-assertion
    expect(compute()).toBe(4);
  });
});

describe("no assertion", () => {
  // ruleid: t2-test-no-assertion
  it("only runs code", () => {
    compute();
  });

  // ruleid: t2-test-no-assertion
  test("async only runs code", async () => {
    await compute();
  });

  // ok: t2-test-no-assertion
  it("should expect a value (name only mentions it, body asserts)", () => {
    expect(compute()).toBe(4);
  });

  // ok: t2-test-no-assertion
  it("uses node assert", () => {
    assert.equal(compute(), 4);
  });

  // ok: t2-test-no-assertion
  it("delegates to a helper", () => {
    checkInvariants(compute());
  });

  // ok: t2-test-no-assertion
  it("rejects bad input", async () => {
    await expect(compute(-1)).rejects.toThrow();
  });
});

describe("snapshots and helpers", () => {
  // ruleid: t2-test-snapshot-only
  it("only snapshots", () => {
    expect(compute()).toMatchSnapshot();
  });

  // ok: t2-test-snapshot-only
  it("snapshot plus assertion", () => {
    const out = compute();
    expect(out).toBe(4);
    expect(out).toMatchSnapshot();
  });

  // ok: t2-test-no-assertion
  it("uses a project assertion helper", () => {
    expectValid(compute());
  });

  // ok: t2-test-no-assertion
  it("uses node assert functions", () => {
    strictEqual(compute(), 4);
  });
});
