"use client";

import { useState, type FormEvent } from "react";
import { mfaLoginErrorMessage } from "../../../lib/auth/flow";
import { mfaLogin } from "@/lib/auth-api";
import { TextField } from "../TextField";
import {
  isPlausibleRecoveryCode,
  isValidTotpCode,
  normalizeRecoveryInput,
  normalizeTotpInput,
} from "./format";

/**
 * Second sign-in step. The challenge lives only in the parent's React state
 * (never storage). On success the API sets the session cookie and `onSuccess`
 * runs; `onBack` returns to the password step (also used when a challenge expires).
 */
export function MfaChallengeForm({
  challenge,
  onSuccess,
  onBack,
}: {
  challenge: string;
  onSuccess: () => void;
  onBack: () => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const cleaned = useRecovery ? normalizeRecoveryInput(value) : normalizeTotpInput(value);
    if (useRecovery ? !isPlausibleRecoveryCode(cleaned) : !isValidTotpCode(cleaned)) {
      setError(useRecovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      await mfaLogin(useRecovery ? { challenge, recoveryCode: cleaned } : { challenge, code: cleaned });
      onSuccess();
    } catch (err) {
      setError(mfaLoginErrorMessage(err, useRecovery));
      setValue("");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-slate-700">
        {useRecovery
          ? "Enter one of the recovery codes you saved when you turned on two-step sign-in. Each code works once."
          : "Open your authenticator app and enter the 6-digit code for this account."}
      </p>
      {error ? (
        <div role="alert" className="rounded-lg border border-security-rose-200 bg-security-rose-50 px-3 py-2 text-sm text-security-rose-900">
          {error}
        </div>
      ) : null}
      {useRecovery ? (
        <TextField
          key="recovery"
          label="Recovery code"
          name="recoveryCode"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- challenge screen has a single task
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : (
        <TextField
          key="totp"
          label="Authentication code"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={7}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- challenge screen has a single task
          autoFocus
          value={value}
          onChange={(e) => setValue(normalizeTotpInput(e.target.value))}
        />
      )}
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
      >
        {pending ? "Checking..." : "Verify and sign in"}
      </button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button
          type="button"
          onClick={() => {
            setUseRecovery((r) => !r);
            setValue("");
            setError(null);
          }}
          className="min-h-[44px] font-medium text-audits-violet-700 underline"
        >
          {useRecovery ? "Use an authenticator code" : "Use a recovery code"}
        </button>
        <button type="button" onClick={onBack} className="min-h-[44px] text-slate-700 underline">
          Back to sign in
        </button>
      </div>
    </form>
  );
}
