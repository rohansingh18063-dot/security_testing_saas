"use client";

import { LoginRequestSchema } from "@audit/shared";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api-client";
import { passwordStep } from "@/lib/auth/api";
import { isMfaEnrolmentRequired, isSsoRequired, mfaEnrolUrl, SSO_PATH, SSO_REQUIRED_MESSAGE } from "@/lib/auth/flow";
import { ME_QUERY_KEY } from "@/lib/session";
import { MfaChallengeForm } from "./mfa/MfaChallengeForm";
import { TextField } from "./TextField";
import { fieldErrorsFromIssues, type FieldErrors } from "./validation";

// Same text for unknown email and wrong password (no account enumeration).
const GENERIC_ERROR = "Email or password is incorrect";

/** `next` is already validated server-side by safeNextPath. */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [ssoOnly, setSsoOnly] = useState(false);
  const [challenge, setChallenge] = useState<string | null>(null);

  function finishSignIn() {
    queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
    router.replace(next);
    router.refresh();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = new FormData(e.currentTarget);
    const parsed = LoginRequestSchema.safeParse({
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) {
      // Only flag a malformed email; password-length failures get the generic
      // message so the form does not reveal more than the server would.
      const fe = fieldErrorsFromIssues(parsed.error.issues);
      setErrors(fe.email ? { email: fe.email } : {});
      setFormError(fe.email ? null : GENERIC_ERROR);
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      const result = await passwordStep(parsed.data);
      if (result.status === "mfa_required") {
        // No session cookie yet: keep the challenge in memory only.
        setChallenge(result.challenge);
        setPending(false);
        return;
      }
      if (result.status === "mfa_enrolment_required") {
        // Org rule: enrol two-factor first. Token travels in the URL fragment only and is stripped by the next page.
        router.replace(mfaEnrolUrl({ token: result.enrolToken, next }));
        return;
      }
      finishSignIn();
    } catch (err) {
      if (isMfaEnrolmentRequired(err)) {
        // A session exists but the org requires two-factor: enrol with the session (no token).
        router.replace(mfaEnrolUrl({ next }));
        return;
      }
      if (isSsoRequired(err)) {
        setFormError(SSO_REQUIRED_MESSAGE);
        setSsoOnly(true);
      } else if (err instanceof ApiError && err.status === 429) {
        setFormError("Too many attempts. Please wait a moment and try again.");
      } else if (err instanceof ApiError && (err.status === 400 || err.status === 401)) {
        setFormError(GENERIC_ERROR);
      } else {
        const id = err instanceof ApiError && err.requestId ? ` (reference ${err.requestId})` : "";
        setFormError(`Something went wrong. Please try again${id}.`);
      }
      setPending(false);
    }
  }

  if (challenge) {
    return <MfaChallengeForm challenge={challenge} onSuccess={finishSignIn} onBack={() => setChallenge(null)} />;
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {formError ? (
        <div role="alert" className="rounded-lg border border-security-rose-200 bg-security-rose-50 px-3 py-2 text-sm text-security-rose-900">
          {formError}
          {ssoOnly ? (
            <>
              {" "}
              <Link href={SSO_PATH} className="font-medium underline">
                Sign in with SSO
              </Link>
            </>
          ) : null}
        </div>
      ) : null}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        error={errors.email}
      />
      <TextField label="Password" name="password" password autoComplete="current-password" required />
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
      >
        {pending ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}
