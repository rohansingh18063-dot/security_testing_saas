"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  INITIAL_WIZARD_STATE,
  WIZARD_STEPS,
  WIZARD_STORAGE_KEY,
  guardStep,
  parseWizardState,
  serializeWizardState,
  wizardReducer,
  type WizardAction,
  type WizardProfile,
  type WizardState,
} from "./wizard-state";

interface WizardApi {
  state: WizardState;
  /** False until sessionStorage has been read (avoids a flash of the wrong step on reload). */
  hydrated: boolean;
  selectSource: (projectId: string, snapshotId: string) => void;
  setProfile: (profile: WizardProfile) => void;
  toggleModule: (moduleId: string) => void;
  /** Marks `step` (0-based) finished. Call before navigating to the next step. */
  advance: (step: number) => void;
  reset: () => void;
  /** Clears the wizard after a successful create without the step guard bouncing the user back. */
  finish: () => void;
  isFinished: () => boolean;
}

const WizardContext = createContext<WizardApi | null>(null);

function readStorage(): WizardState {
  try {
    return parseWizardState(window.sessionStorage.getItem(WIZARD_STORAGE_KEY));
  } catch {
    // Storage blocked (private mode, policy): start fresh, the wizard still works in memory.
    return INITIAL_WIZARD_STATE;
  }
}

export function WizardProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(wizardReducer, INITIAL_WIZARD_STATE);
  const [hydrated, setHydrated] = useState(false);
  const finishedRef = useRef(false);
  // Latest state, kept outside React so storage is written before a navigation unmounts this
  // provider (every wizard page mounts its own provider and re-reads sessionStorage).
  const stateRef = useRef<WizardState>(INITIAL_WIZARD_STATE);

  const send = useCallback((action: WizardAction) => {
    const next = wizardReducer(stateRef.current, action);
    stateRef.current = next;
    try {
      window.sessionStorage.setItem(WIZARD_STORAGE_KEY, serializeWizardState(next));
    } catch {
      // Ignore: persistence is a convenience only.
    }
    dispatch(action);
  }, []);

  // Hydrate once on the client (not in the initial render, so server and client markup match).
  useEffect(() => {
    const stored = readStorage();
    stateRef.current = stored;
    dispatch({ type: "restore", state: stored });
    setHydrated(true);
  }, []);

  const api = useMemo<WizardApi>(
    () => ({
      state,
      hydrated,
      selectSource: (projectId, snapshotId) => send({ type: "selectSource", projectId, snapshotId }),
      setProfile: (profile) => send({ type: "setProfile", profile }),
      toggleModule: (moduleId) => send({ type: "toggleModule", moduleId }),
      advance: (step) => send({ type: "advance", from: step }),
      reset: () => send({ type: "reset" }),
      finish: () => {
        finishedRef.current = true;
        send({ type: "reset" });
      },
      isFinished: () => finishedRef.current,
    }),
    [state, hydrated, send],
  );

  return <WizardContext.Provider value={api}>{children}</WizardContext.Provider>;
}

export function useWizard(): WizardApi {
  const ctx = useContext(WizardContext);
  if (!ctx) throw new Error("useWizard must be used inside <WizardProvider>");
  return ctx;
}

/**
 * Redirects to the first incomplete step when `step` (0-based) is not reachable yet.
 * Returns true once it is safe to render the step.
 */
export function useStepGuard(step: number): boolean {
  const { state, hydrated, isFinished } = useWizard();
  const router = useRouter();
  const target = guardStep(state, step);
  const allowed = hydrated && target === step;
  useEffect(() => {
    if (hydrated && target !== step && !isFinished()) router.replace(WIZARD_STEPS[target]!.href);
  }, [hydrated, target, step, router, isFinished]);
  return allowed;
}

/** Stable callback bundle used by step components to go to a step. */
export function useGoToStep(): (step: number) => void {
  const router = useRouter();
  return useCallback((step: number) => router.push(WIZARD_STEPS[step]!.href), [router]);
}
