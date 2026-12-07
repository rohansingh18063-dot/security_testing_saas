"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api-client";
import {
  getMfaStatus,
  mfaDisable,
  mfaEnrollStart,
  mfaEnrollVerify,
  mfaRegenerateRecovery,
  type MfaEnrollStart,
} from "@/lib/auth-api";
import { TextField } from "../TextField";
import { groupSecret, isValidTotpCode, normalizeTotpInput, recoveryCodesFileText } from "./format";

// Cache holds only { enabled }. Secrets and recovery codes live in component
// state and are dropped when the flow ends; nothing goes to web storage or logs.
const STATUS_KEY = ["mfa-status"] as const;

const btnPrimary =
  "h-11 rounded-lg bg-settings-cyan-700 px-4 text-base font-medium text-white hover:bg-settings-cyan-900 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 focus:ring-offset-2 disabled:opacity-60";
const btnSecondary =
  "h-11 rounded-lg border border-settings-cyan-200 bg-white px-4 text-base font-medium text-settings-cyan-900 hover:bg-settings-cyan-50 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 disabled:opacity-60";
const btnDanger =
  "h-11 rounded-lg border border-security-rose-200 bg-white px-4 text-base font-medium text-security-rose-900 hover:bg-security-rose-50 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:opacity-60";

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return "Too many attempts. Please wait a moment and try again.";
    if (err.status === 400 || err.status === 401 || err.status === 403) {
      return "That code did not work. Check the current code in your authenticator app and try again.";
    }
    return `Something went wrong. Please try again${err.requestId ? ` (reference ${err.requestId})` : ""}.`;
  }
  return "Something went wrong. Please try again.";
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border border-security-rose-200 bg-security-rose-50 px-3 py-2 text-sm text-security-rose-900">
      {children}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={btnSecondary}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          // Clipboard blocked: the text is visible on screen for manual copy.
        }
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

/** Asks for a current 6-digit code, then runs `run`. Used by verify, regenerate and disable. */
function CodeForm({
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
  danger,
}: {
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (code: string) => void;
  danger?: boolean;
}) {
  const [code, setCode] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!isValidTotpCode(code)) {
      setLocal("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setLocal(null);
    onSubmit(code);
    setCode("");
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {error || local ? <Alert>{local ?? error}</Alert> : null}
      <TextField
        label="Authentication code"
        name="code"
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={7}
        value={code}
        onChange={(e) => setCode(normalizeTotpInput(e.target.value))}
      />
      <button type="submit" disabled={pending} className={danger ? btnDanger : btnPrimary}>
        {pending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}

/** Shows recovery codes exactly once; the gate checkbox must be ticked to leave. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  function download() {
    // Blob URL only; the file never touches web storage.
    const blob = new Blob([recoveryCodesFileText(codes)], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "audit-platform-recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-800">
        Save these recovery codes now. They are shown only this once. Each code works one time if you lose your
        authenticator app.
      </p>
      <ul className="grid grid-cols-1 gap-2 rounded-lg border border-settings-cyan-200 bg-settings-cyan-50 p-4 font-mono text-sm sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={codes.join("\n")} label="Copy codes" />
        <button type="button" className={btnSecondary} onClick={download}>
          Download as text file
        </button>
      </div>
      <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-900">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-5 w-5" />I saved
        my recovery codes
      </label>
      <button type="button" disabled={!saved} onClick={onDone} className={btnPrimary}>
        Done
      </button>
    </div>
  );
}

type View =
  | { kind: "idle" }
  | { kind: "enrolling"; start: MfaEnrollStart }
  | { kind: "codes"; codes: string[] }
  | { kind: "confirm"; action: "regenerate" | "disable" };

export function MfaSettingsPanel() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: ({ signal }) => getMfaStatus(signal) });
  const [view, setView] = useState<View>({ kind: "idle" });

  const start = useMutation({
    mutationFn: mfaEnrollStart,
    gcTime: 0, // do not keep the setup secret in the mutation cache
    onSuccess: (s) => setView({ kind: "enrolling", start: s }),
  });
  const verify = useMutation({
    mutationFn: mfaEnrollVerify,
    gcTime: 0, // do not keep recovery codes in the mutation cache
    onSuccess: (r) => {
      setView({ kind: "codes", codes: r.recoveryCodes });
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
  const regenerate = useMutation({
    mutationFn: mfaRegenerateRecovery,
    gcTime: 0, // do not keep recovery codes in the mutation cache
    onSuccess: (r) => setView({ kind: "codes", codes: r.recoveryCodes }),
  });
  const disable = useMutation({
    mutationFn: mfaDisable,
    onSuccess: () => {
      setView({ kind: "idle" });
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });

  function reset() {
    start.reset();
    verify.reset();
    regenerate.reset();
    disable.reset();
    setView({ kind: "idle" });
  }

  const card = "space-y-4 rounded-xl border border-settings-cyan-200 bg-white p-4 sm:p-6";

  if (status.isPending) return <div className={card}>Loading your two-step sign-in status...</div>;
  if (status.isError) {
    return (
      <div className={card}>
        <Alert>
          We could not load your two-step sign-in status.
          {status.error instanceof ApiError && status.error.requestId ? ` (reference ${status.error.requestId})` : ""}
        </Alert>
        <button type="button" className={btnSecondary} onClick={() => void status.refetch()}>
          Try again
        </button>
      </div>
    );
  }

  // Recovery codes take priority so they are never hidden by a status refetch.
  if (view.kind === "codes") {
    return (
      <div className={card}>
        <h2 className="text-lg font-semibold text-slate-900">Your recovery codes</h2>
        <RecoveryCodes codes={view.codes} onDone={reset} />
      </div>
    );
  }

  if (view.kind === "enrolling") {
    const { otpauthUri, secretBase32 } = view.start;
    return (
      <div className={card}>
        <h2 className="text-lg font-semibold text-slate-900">Set up your authenticator app</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-800">
          <li>In an authenticator app (any app that supports time-based codes), add a new account.</li>
          <li>Choose manual entry and type the setup key below, or paste the setup link if your app accepts links.</li>
          <li>Enter the 6-digit code the app shows to finish.</li>
        </ol>
        {/* No QR code: rendering one needs an encoder library, which is not a
            dependency yet. Manual key and link work in every TOTP app. A QR
            library can be added later. */}
        <p className="text-xs text-slate-600">A QR code is not shown yet; use the setup key or link.</p>
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-900">Setup key</p>
          <p className="break-all rounded-lg bg-settings-cyan-50 p-3 font-mono text-sm" data-testid="mfa-secret">
            {groupSecret(secretBase32)}
          </p>
          <CopyButton text={secretBase32} label="Copy setup key" />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-900">Setup link</p>
          <p className="break-all rounded-lg bg-settings-cyan-50 p-3 font-mono text-xs">{otpauthUri}</p>
          <CopyButton text={otpauthUri} label="Copy setup link" />
        </div>
        <CodeForm
          submitLabel="Verify and turn on"
          pendingLabel="Checking..."
          pending={verify.isPending}
          error={verify.isError ? errorText(verify.error) : null}
          onSubmit={(c) => verify.mutate(c)}
        />
        <button type="button" className={btnSecondary} onClick={reset}>
          Cancel
        </button>
      </div>
    );
  }

  if (!status.data.enabled) {
    return (
      <div className={card}>
        <h2 className="text-lg font-semibold text-slate-900">Two-step sign-in is off</h2>
        <p className="text-sm text-slate-800">
          Add a second step to signing in: a 6-digit code from an authenticator app on your phone. This protects your
          account even if your password is stolen.
        </p>
        {start.isError ? <Alert>{errorText(start.error)}</Alert> : null}
        <button type="button" className={btnPrimary} disabled={start.isPending} onClick={() => start.mutate()}>
          {start.isPending ? "Starting..." : "Turn on two-step sign-in"}
        </button>
      </div>
    );
  }

  return (
    <div className={card}>
      <h2 className="text-lg font-semibold text-slate-900">Two-step sign-in is on</h2>
      <p className="text-sm text-slate-800">Signing in asks for a code from your authenticator app.</p>
      {view.kind === "confirm" ? (
        <div className="space-y-3 rounded-lg border border-settings-cyan-200 p-4">
          <p className="text-sm text-slate-900">
            {view.action === "regenerate"
              ? "Enter a current code to create new recovery codes. Your old recovery codes will stop working."
              : "Enter a current code to turn off two-step sign-in. Your account will be protected by your password only."}
          </p>
          <CodeForm
            danger={view.action === "disable"}
            submitLabel={view.action === "regenerate" ? "Create new recovery codes" : "Turn off two-step sign-in"}
            pendingLabel="Checking..."
            pending={regenerate.isPending || disable.isPending}
            error={
              view.action === "regenerate"
                ? regenerate.isError
                  ? errorText(regenerate.error)
                  : null
                : disable.isError
                  ? errorText(disable.error)
                  : null
            }
            onSubmit={(c) => (view.action === "regenerate" ? regenerate.mutate(c) : disable.mutate(c))}
          />
          <button type="button" className={btnSecondary} onClick={reset}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnSecondary} onClick={() => setView({ kind: "confirm", action: "regenerate" })}>
            New recovery codes
          </button>
          <button type="button" className={btnDanger} onClick={() => setView({ kind: "confirm", action: "disable" })}>
            Turn off
          </button>
        </div>
      )}
    </div>
  );
}
