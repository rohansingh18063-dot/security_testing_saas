import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { SsoStart } from "@/components/auth/SsoStart";
import { parseSsoResult } from "@/lib/auth/flow";
import { safeNextPath } from "@/lib/safe-next-path";

export const metadata: Metadata = { title: "Sign in with SSO | Audit Platform" };

export default async function SsoPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; sso_error?: string | string[]; sso?: string | string[] }>;
}) {
  const sp = await searchParams;
  const rawNext = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  return (
    <AuthCard
      title="Sign in with SSO"
      subtitle="Use your company identity provider."
      footer={<>Your organisation owner sets up single sign-on in Settings.</>}
    >
      <SsoStart next={safeNextPath(rawNext)} result={parseSsoResult(sp)} />
    </AuthCard>
  );
}
