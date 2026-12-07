"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { buildSsoStartUrl, normalizeOrgSlug, ORG_SLUG_MESSAGE, type SsoResult } from "../../lib/auth/flow";
import { TextField } from "./TextField";
import { Notice, WhatIsThis } from "./WhatIsThis";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

/**
 * /login/sso: asks for the organisation name (slug) and sends the browser to GET /v1/auth/sso/start.
 * The API redirects to the identity provider and later back to the web app (see lib/auth/flow.ts for result states).
 */
export function SsoStart({ next, result }: { next: string; result: SsoResult }) {
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState(false);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (going) return;
    const slug = normalizeOrgSlug(String(new FormData(e.currentTarget).get("org") ?? ""));
    if (!slug) {
      setError(ORG_SLUG_MESSAGE);
      return;
    }
    setError(null);
    setGoing(true);
    window.location.assign(buildSsoStartUrl(API_BASE, slug, next));
  }

  return (
    <div className="space-y-4">
      <WhatIsThis>
        Sign in with your company login (single sign-on) instead of a password. Type your organisation name and you will be
        sent to your company login page, then brought back here.
      </WhatIsThis>
      {result.kind === "error" ? <Notice tone="error">{result.message}</Notice> : null}
      {result.kind === "verified" ? (
        <Notice tone="ok">Test sign-in verified. Single sign-on works for your own account.</Notice>
      ) : null}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {error ? <Notice tone="error">{error}</Notice> : null}
        <TextField
          label="Organisation name"
          name="org"
          autoComplete="organization"
          autoCapitalize="none"
          spellCheck={false}
          hint="For example: acme-co. Ask an owner if you do not know it."
          required
        />
        <button
          type="submit"
          disabled={going}
          className="h-11 w-full rounded-lg bg-audits-violet-700 px-4 text-base font-medium text-white hover:bg-audits-violet-900 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 focus:ring-offset-2 disabled:opacity-60"
        >
          {going ? "Redirecting..." : "Continue with SSO"}
        </button>
      </form>
      <p className="text-center text-sm text-slate-600">
        <Link href="/login" className="font-medium text-audits-violet-700 underline">
          Sign in with email and password
        </Link>
      </p>
    </div>
  );
}
