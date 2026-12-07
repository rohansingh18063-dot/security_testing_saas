import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Frame for the public pages (/methodology, /status). No session, no tenant data, no client JavaScript of its own.
 * The root layout still wraps this in AppShell unless the integrator adds these paths to AppShell's BARE_PATHS
 * and the middleware PUBLIC_PATHS (see phase37/integration/7d-compliance-public.md).
 */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-overview-blue-50 text-overview-blue-900">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to main content
      </a>
      <header className="border-b border-overview-blue-200 bg-white">
        <nav aria-label="Public pages" className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 text-sm">
          <span className="font-heading font-semibold">Audit Platform</span>
          <Link className="inline-flex min-h-[44px] items-center text-overview-blue-700 underline" href="/methodology">
            How we check
          </Link>
          <Link className="inline-flex min-h-[44px] items-center text-overview-blue-700 underline" href="/status">
            Service status
          </Link>
          <Link className="inline-flex min-h-[44px] items-center text-overview-blue-700 underline" href="/login">
            Sign in
          </Link>
        </nav>
      </header>
      <main id="public-main" className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        {children}
      </main>
      <footer className="mx-auto max-w-4xl px-4 pb-10 text-xs text-overview-blue-900">
        These pages describe how the product works today. They are not a guarantee, a certification or a security report.
      </footer>
    </div>
  );
}
