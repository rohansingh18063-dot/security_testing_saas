"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { parseAuthFragment, type AuthFragment } from "../../lib/auth/flow";
import { ME_QUERY_KEY } from "../../lib/session";
import { MfaChallengeForm } from "./mfa/MfaChallengeForm";
import { Notice, WhatIsThis } from "./WhatIsThis";

/**
 * /login/mfa: second step when the API (password step or SSO callback) says two-factor is required.
 * The challenge arrives in the URL fragment, is copied into React state and removed from the address bar at once;
 * it is never put in storage, a query string or the query cache.
 */
export function MfaStep() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [frag, setFrag] = useState<AuthFragment | null>(null);

  useEffect(() => {
    setFrag(parseAuthFragment(window.location.hash));
    // Remove the challenge from the URL (history entry included) so it cannot be copied, bookmarked or leaked.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (frag === null) return null;

  return (
    <div className="space-y-4">
      <WhatIsThis>
        Your account has two-step sign-in. Your password was accepted; now enter the 6-digit code from your authenticator
        app. Lost your phone? Use one of the recovery codes you saved. Each recovery code works once.
      </WhatIsThis>
      {frag.challenge ? (
        <MfaChallengeForm
          challenge={frag.challenge}
          onSuccess={() => {
            queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
            router.replace(frag.next);
            router.refresh();
          }}
          onBack={() => router.replace("/login")}
        />
      ) : (
        <>
          <Notice tone="error">
            This page needs a sign-in step to continue from. It was opened directly, or the link has already been used or
            has expired.
          </Notice>
          <Link href="/login" className="block text-center text-sm font-medium text-audits-violet-700 underline">
            Back to sign in
          </Link>
        </>
      )}
    </div>
  );
}
