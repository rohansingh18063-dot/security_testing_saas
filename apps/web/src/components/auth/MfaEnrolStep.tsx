"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  enrolStartWithSession,
  enrolStartWithToken,
  enrolVerifyWithSession,
  enrolVerifyWithToken,
} from "../../lib/auth/api";
import {
  enrolErrorMessage,
  isDeadEnd,
  parseAuthFragment,
  type AuthFragment,
} from "../../lib/auth/flow";
import { SecretHolder } from "../../lib/auth/secret-holder";
import { ME_QUERY_KEY } from "../../lib/session";
import { TextField } from "./TextField";
import { Notice, WhatIsThis } from "./WhatIsThis";
import { groupSecret, isValidTotpCode, normalizeTotpInput, recoveryCodesFileText } from "./mfa/format";

type Phase =
  | { name: "init" }
  | { name: "starting" }
  | { name: "ready" }
  | { name: "saved" }
  | { name: "dead"; message: string };

/**
 * /login/mfa-enrol: forced two-factor enrolment. Token mode (fragment token from the password or SSO step, no session
 * yet) or session mode (no token: the user already has a session and the API answered 403 mfa_enrolment_required).
 * The secret and the recovery codes live in a SecretHolder owned by this component and are wiped on unmount.
 * Nothing here uses the React Query cache, web storage or the URL.
 */
export function MfaEnrolStep() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const holder = useRef<SecretHolder>(new SecretHolder());
  const tokenRef = useRef<string | undefined>(undefined);
  const nextRef = useRef<string>("/");
  const [phase, setPhase] = useState<Phase>({ name: "init" });
  const [, bump] = useState(0);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [ack, setAck] = useState(false);

  useEffect(() => {
    const h = holder.current;
    const frag: AuthFragment = parseAuthFragment(window.location.hash);
    tokenRef.current = frag.token;
    nextRef.current = frag.next;
    window.history.replaceState(null, "", window.location.pathname);
    let cancelled = false;
    setPhase({ name: "starting" });
    (frag.token ? enrolStartWithToken(frag.token) : enrolStartWithSession())
      .then((r) => {
        if (cancelled) return;
        h.setSecret({ secretBase32: r.secretBase32, otpauthUri: r.otpauthUri });
        setPhase({ name: "ready" });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isDeadEnd(err)) setPhase({ name: "dead", message: enrolErrorMessage(err, "start") });
        else {
          setError(enrolErrorMessage(err, "start"));
          setPhase({ name: "dead", message: enrolErrorMessage(err, "start") });
        }
      });
    return () => {
      cancelled = true;
      tokenRef.current = undefined;
      h.clear();
    };
  }, []);

  async function onVerify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const cleaned = normalizeTotpInput(code);
    if (!isValidTotpCode(cleaned)) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const token = tokenRef.current;
      const res = token ? await enrolVerifyWithToken(token, cleaned) : await enrolVerifyWithSession(cleaned);
      holder.current.setSecret({ secretBase32: "", otpauthUri: "" });
      holder.current.setRecoveryCodes(res.recoveryCodes);
      tokenRef.current = undefined;
      setCode("");
      setPhase({ name: "saved" });
    } catch (err) {
      setCode("");
      if (isDeadEnd(err)) setPhase({ name: "dead", message: enrolErrorMessage(err, "verify") });
      else setError(enrolErrorMessage(err, "verify"));
    } finally {
      setPending(false);
    }
  }

  function finish() {
    holder.current.clear();
    bump((n) => n + 1);
    queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
    router.replace(nextRef.current);
    router.refresh();
  }

  function download() {
    const codes = holder.current.getRecoveryCodes();
    if (!codes) return;
    const url = URL.createObjectURL(new Blob([recoveryCodesFileText(codes)], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "audit-platform-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const secret = holder.current.getSecret();
  const codes = holder.current.getRecoveryCodes();

  return (
    <div className="space-y-4">
      <WhatIsThis>
        Your organisation requires two-step sign-in for every member. Before you can continue you must link an
        authenticator app to your account. This protects your audit results even if your password is stolen. It takes
        about a minute.
      </WhatIsThis>

      {phase.name === "dead" ? (
        <>
          <Notice tone="error">{phase.message}</Notice>
          <Link href="/login" className="block text-center text-sm font-medium text-audits-violet-700 underline">
            Back to sign in
          </Link>
        </>
      ) : null}

      {phase.name === "init" || phase.name === "starting" ? (
        <p className="text-sm text-slate-600">Preparing your setup code...</p>
      ) : null}

      {phase.name === "ready" && secret ? (
        <form onSubmit={onVerify} noValidate className="space-y-4">
          <ol className="list-decimal space-y-3 pl-5 text-sm text-slate-700">
            <li>
              Open an authenticator app (any app that supports time-based codes) and choose to add an account by typing a
              key.
            </li>
            <li>
              Enter this key. It is shown only on this page and cannot be shown again.
              <p
                data-testid="enrol-secret"
                className="mt-2 select-all break-all rounded-lg border border-audits-violet-200 bg-audits-violet-50 px-3 py-2 font-mono text-base tracking-wider text-audits-violet-900"
              >
                {groupSecret(secret.secretBase32)}
              </p>
              <details className="mt-2 text-xs text-slate-600">
                <summary className="cursor-pointer">Show the full setup link instead</summary>
                <p className="mt-1 break-all font-mono">{secret.otpauthUri}</p>
              </details>
            </li>
            <li>Type the 6-digit code the app now shows to confirm.</li>
          </ol>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField
            label="6-digit code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(normalizeTotpInput(e.target.value))}
          />
          <button
            type="submit"
            disabled={pending}
            className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
          >
            {pending ? "Checking..." : "Confirm and turn on two-step sign-in"}
          </button>
        </form>
      ) : null}

      {phase.name === "saved" && codes ? (
        <div className="space-y-4">
          <Notice tone="ok">Two-step sign-in is on. You are signed in.</Notice>
          <div>
            <p className="text-sm text-slate-700">
              Save these 10 recovery codes now. Each works once if you lose your authenticator app. They are shown only
              this one time.
            </p>
            <ul data-testid="recovery-codes" className="mt-2 grid grid-cols-1 gap-1 rounded-lg border border-audits-violet-200 bg-audits-violet-50 p-3 font-mono text-sm text-audits-violet-900 sm:grid-cols-2">
              {codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <button type="button" onClick={download} className="mt-2 min-h-[44px] text-sm font-medium text-audits-violet-700 underline">
              Download as a text file
            </button>
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1 h-4 w-4" />
            <span>I have saved my recovery codes somewhere safe.</span>
          </label>
          <button
            type="button"
            disabled={!ack}
            onClick={finish}
            className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
          >
            Continue
          </button>
        </div>
      ) : null}
    </div>
  );
}
