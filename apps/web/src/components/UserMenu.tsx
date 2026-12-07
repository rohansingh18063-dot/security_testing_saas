"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { logout } from "@/lib/auth-api";
import { useMe } from "@/lib/session";

export function UserMenu() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, error, isPending } = useMe();
  const [busy, setBusy] = useState(false);

  // Expired or revoked session: send the visitor to sign in (in an effect,
  // never during render).
  const unauthorized = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (unauthorized) router.replace("/login");
  }, [unauthorized, router]);
  if (unauthorized) return null;

  async function onLogout() {
    setBusy(true);
    try {
      await logout();
    } catch {
      // Even if the call fails, drop client state and go to /login; the
      // server session expires on its own.
    }
    queryClient.clear();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <div className="min-w-0 text-right" aria-live="polite">
        {isPending ? (
          <span className="text-slate-500">Loading...</span>
        ) : data ? (
          <>
            <div className="truncate font-medium text-slate-900">{data.org.name}</div>
            <div className="truncate text-xs text-slate-600">{data.user.email}</div>
          </>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onLogout}
        disabled={busy}
        className="h-11 min-w-[44px] rounded-lg border border-audits-violet-200 bg-white px-3 font-medium text-audits-violet-700 hover:bg-audits-violet-50 focus:outline-none focus:ring-2 focus:ring-audits-violet-700 disabled:opacity-60"
      >
        {busy ? "Signing out..." : "Log out"}
      </button>
    </div>
  );
}
