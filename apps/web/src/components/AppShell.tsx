"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Sidebar } from "./Sidebar";
import { UserMenu } from "./UserMenu";

// Pages rendered without the sidebar/header (they bring their own layout).
const BARE_PATHS = ["/login", "/signup", "/methodology", "/status"];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (BARE_PATHS.some((p) => pathname === p || pathname?.startsWith(p + "/"))) {
    return <>{children}</>;
  }
  return (
    <div className="flex min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to main content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-end border-b border-audits-violet-100 bg-white px-6 py-2 md:px-8">
          <UserMenu />
        </header>
        <main id="main" className="min-w-0 flex-1 p-6 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
