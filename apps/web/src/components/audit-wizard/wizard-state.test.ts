// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  INITIAL_WIZARD_STATE,
  canAccessStep,
  firstIncompleteStep,
  guardStep,
  parseWizardState,
  serializeWizardState,
  toPlanRequest,
  wizardReducer,
  type WizardState,
} from "./wizard-state";

const withSource = wizardReducer(INITIAL_WIZARD_STATE, { type: "selectSource", projectId: "p1", snapshotId: "s1" });

describe("step gating", () => {
  it("only the first step is open on a fresh wizard", () => {
    expect(canAccessStep(INITIAL_WIZARD_STATE, 0)).toBe(true);
    expect(canAccessStep(INITIAL_WIZARD_STATE, 1)).toBe(false);
    expect(firstIncompleteStep(INITIAL_WIZARD_STATE)).toBe(0);
  });

  it("cannot advance from Source without a project and snapshot", () => {
    expect(wizardReducer(INITIAL_WIZARD_STATE, { type: "advance", from: 0 })).toBe(INITIAL_WIZARD_STATE);
  });

  it("opens Modules after Source is continued", () => {
    const s = wizardReducer(withSource, { type: "advance", from: 0 });
    expect(s.completed).toBe(1);
    expect(canAccessStep(s, 1)).toBe(true);
    expect(canAccessStep(s, 2)).toBe(false);
  });

  it("cannot advance from Modules without a profile", () => {
    const s = wizardReducer(withSource, { type: "advance", from: 0 });
    expect(wizardReducer(s, { type: "advance", from: 1 })).toBe(s);
  });

  it("custom profile needs at least one module", () => {
    let s = wizardReducer(withSource, { type: "advance", from: 0 });
    s = wizardReducer(s, { type: "setProfile", profile: "custom" });
    expect(wizardReducer(s, { type: "advance", from: 1 })).toBe(s);
    s = wizardReducer(s, { type: "toggleModule", moduleId: "06" });
    expect(wizardReducer(s, { type: "advance", from: 1 }).completed).toBe(2);
  });

  it("guards a deep link to the first incomplete step", () => {
    expect(guardStep(INITIAL_WIZARD_STATE, 4)).toBe(0);
    let s = wizardReducer(withSource, { type: "advance", from: 0 });
    s = wizardReducer(s, { type: "setProfile", profile: "quick" });
    s = wizardReducer(s, { type: "advance", from: 1 });
    expect(guardStep(s, 4)).toBe(2);
    expect(guardStep(s, 1)).toBe(1);
  });

  it("rejects out-of-range steps", () => {
    expect(canAccessStep(withSource, -1)).toBe(false);
    expect(canAccessStep(withSource, 9)).toBe(false);
    expect(canAccessStep(withSource, 1.5)).toBe(false);
  });
});

describe("invalidation and reset", () => {
  const done: WizardState = { projectId: "p1", snapshotId: "s1", profile: "quick", customModules: [], completed: 4 };

  it("choosing a different project clears progress", () => {
    const s = wizardReducer(done, { type: "selectSource", projectId: "p2", snapshotId: "s2" });
    expect(s.completed).toBe(0);
    expect(s.projectId).toBe("p2");
  });

  it("re-selecting the same source keeps progress", () => {
    expect(wizardReducer(done, { type: "selectSource", projectId: "p1", snapshotId: "s1" })).toBe(done);
  });

  it("a new snapshot of the same project clears progress", () => {
    expect(wizardReducer(done, { type: "selectSource", projectId: "p1", snapshotId: "s9" }).completed).toBe(0);
  });

  it("changing the profile re-opens the plan preview", () => {
    expect(wizardReducer(done, { type: "setProfile", profile: "deep" }).completed).toBe(1);
  });

  it("toggling a module keeps a sorted, unique list", () => {
    let s = wizardReducer(done, { type: "toggleModule", moduleId: "09" });
    s = wizardReducer(s, { type: "toggleModule", moduleId: "05" });
    expect(s.customModules).toEqual(["05", "09"]);
    s = wizardReducer(s, { type: "toggleModule", moduleId: "09" });
    expect(s.customModules).toEqual(["05"]);
  });

  it("reset returns the initial state", () => {
    expect(wizardReducer(done, { type: "reset" })).toEqual(INITIAL_WIZARD_STATE);
  });
});

describe("toPlanRequest", () => {
  it("is null until source and profile are chosen", () => {
    expect(toPlanRequest(INITIAL_WIZARD_STATE)).toBeNull();
    expect(toPlanRequest(withSource)).toBeNull();
  });
  it("omits modules for a named profile and includes them for custom", () => {
    expect(toPlanRequest({ ...withSource, profile: "quick", customModules: ["01"] })).toEqual({
      projectId: "p1",
      snapshotId: "s1",
      profile: "quick",
    });
    expect(toPlanRequest({ ...withSource, profile: "custom", customModules: ["01"] })).toEqual({
      projectId: "p1",
      snapshotId: "s1",
      profile: "custom",
      modules: ["01"],
    });
    expect(toPlanRequest({ ...withSource, profile: "custom", customModules: [] })).toBeNull();
  });
});

describe("sessionStorage serialisation", () => {
  it("round-trips a valid state", () => {
    const s: WizardState = { projectId: "p1", snapshotId: "s1", profile: "custom", customModules: ["01", "06"], completed: 3 };
    expect(parseWizardState(serializeWizardState(s))).toEqual(s);
  });

  it("returns the initial state for null, empty and bad JSON", () => {
    expect(parseWizardState(null)).toEqual(INITIAL_WIZARD_STATE);
    expect(parseWizardState("")).toEqual(INITIAL_WIZARD_STATE);
    expect(parseWizardState("{not json")).toEqual(INITIAL_WIZARD_STATE);
    expect(parseWizardState("[1,2]")).toEqual(INITIAL_WIZARD_STATE);
    expect(parseWizardState("42")).toEqual(INITIAL_WIZARD_STATE);
    expect(parseWizardState("null")).toEqual(INITIAL_WIZARD_STATE);
  });

  it("drops fields of the wrong type", () => {
    const s = parseWizardState(
      JSON.stringify({ projectId: 5, snapshotId: "s1", profile: "bogus", customModules: ["01", 7, "x", "01"], completed: "9" }),
    );
    expect(s.projectId).toBeNull();
    expect(s.profile).toBeNull();
    expect(s.customModules).toEqual(["01"]);
    expect(s.completed).toBe(0);
  });

  it("does not trust a stored completed count the data cannot support", () => {
    const s = parseWizardState(JSON.stringify({ projectId: "p1", snapshotId: "s1", profile: null, completed: 5 }));
    expect(s.completed).toBe(1);
    const t = parseWizardState(JSON.stringify({ completed: 5 }));
    expect(t.completed).toBe(0);
  });
});
