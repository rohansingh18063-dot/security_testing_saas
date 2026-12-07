"use client";

import { SignupRequestSchema } from "@audit/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api-client";
import { signup } from "@/lib/auth-api";
import { ME_QUERY_KEY } from "@/lib/session";
import { TextField } from "./TextField";
import { fieldErrorsFromIssues, type FieldErrors } from "./validation";

export function SignupForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = new FormData(e.currentTarget);
    const parsed = SignupRequestSchema.safeParse({
      email: form.get("email"),
      password: form.get("password"),
      orgName: form.get("orgName"),
    });
    if (!parsed.success) {
      setErrors(fieldErrorsFromIssues(parsed.error.issues));
      setFormError(null);
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      await signup(parsed.data);
      queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
      // The API signs the new user in (session cookie) on successful signup.
      router.replace("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setFormError("Too many attempts. Please wait a moment and try again.");
      } else if (err instanceof ApiError && err.status === 409) {
        setFormError("We could not create an account with those details. Try signing in instead.");
      } else if (err instanceof ApiError && err.status === 400) {
        setFormError("Please check the details you entered and try again.");
      } else {
        const id = err instanceof ApiError && err.requestId ? ` (reference ${err.requestId})` : "";
        setFormError(`Something went wrong. Please try again${id}.`);
      }
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {formError ? (
        <div role="alert" className="rounded-lg border border-security-rose-200 bg-security-rose-50 px-3 py-2 text-sm text-security-rose-900">
          {formError}
        </div>
      ) : null}
      <TextField label="Organization name" name="orgName" autoComplete="organization" required error={errors.orgName} />
      <TextField label="Email" name="email" type="email" autoComplete="email" required error={errors.email} />
      <TextField
        label="Password"
        name="password"
        password
        autoComplete="new-password"
        required
        hint="Use at least 12 characters."
        error={errors.password}
      />
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
      >
        {pending ? "Creating account..." : "Create account"}
      </button>
    </form>
  );
}
