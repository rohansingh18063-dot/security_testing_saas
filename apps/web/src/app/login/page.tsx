import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { LoginForm } from "@/components/auth/LoginForm";
import { Notice, WhatIsThis } from "@/components/auth/WhatIsThis";
import { parseSsoResult } from "@/lib/auth/flow";
import { safeNextPath } from "@/lib/safe-next-path";

export const metadata: Metadata = { title: "Sign in | Audit Platform" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; sso_error?: string | string[]; sso?: string | string[] }>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  // Validate on the server so only a same-origin relative path reaches the client.
  const next = safeNextPath(raw);
  const result = parseSsoResult(sp);
  return (
    <AuthCard
      title="Sign in"
      subtitle="Welcome back. Sign in to your audit workspace."
      footer={
        <>
          New here?{" "}
          <Link href="/signup" className="font-medium text-audits-violet-700 underline">
            Create an account
          </Link>
        </>
      }
    >
      <WhatIsThis>
        This is the sign-in page. Use your email and password, or sign in with your company login (SSO). If your account
        has two-step sign-in you will be asked for a code next.
      </WhatIsThis>
      {result.kind === "error" ? (
        <div className="mb-4">
          <Notice tone="error">{result.message}</Notice>
        </div>
      ) : null}
      <LoginForm next={next} />
      <p className="mt-4 text-center text-sm">
        <Link href="/login/sso" className="font-medium text-audits-violet-700 underline">
          Sign in with SSO
        </Link>
      </p>
    </AuthCard>
  );
}
