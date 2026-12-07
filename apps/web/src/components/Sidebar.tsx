"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MODULES, MODULE_SUBLINKS, OVERVIEW_EXTRA_ROUTES, matchModule } from "./ModuleTheme";
import { ModuleIcon } from "./PageHeader";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900";

/**
 * Main navigation on the lavender sidebar. At md and up it is a static column.
 * Below md it collapses behind a labelled menu button and opens as an overlay.
 * The skip-to-content link lives in AppShell, before this component.
 */
export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // One active item at a time: the module that owns the current path.
  const activeHref = matchModule(pathname)?.href;

  // Close the mobile menu after navigating.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Escape closes the mobile menu.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        aria-label={open ? "Close navigation menu" : "Open navigation menu"}
        aria-expanded={open}
        aria-controls="main-nav"
        onClick={() => setOpen((v) => !v)}
        className={`fixed left-3 top-3 z-50 flex h-11 w-11 items-center justify-center rounded-xl bg-sidebar text-slate-800 shadow md:hidden ${FOCUS}`}
      >
        <ModuleIcon path={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} size={20} />
      </button>

      {open ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-slate-900/40 md:hidden"
          onClick={() => setOpen(false)}
        />
      ) : null}

      <nav
        id="main-nav"
        aria-label="Main"
        className={`w-64 shrink-0 bg-sidebar p-3 ${
          open ? "fixed inset-y-0 left-0 z-40 block overflow-y-auto pt-16 shadow-xl" : "hidden"
        } md:sticky md:top-0 md:block md:h-screen md:overflow-y-auto md:pt-3 md:shadow-none`}
      >
        <ul className="space-y-1">
          {MODULES.map((item) => {
            const active = item.href === activeHref;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-800 hover:bg-white/60 ${FOCUS} ${
                    active ? "bg-white shadow-sm" : ""
                  }`}
                >
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${item.chip}`}>
                    <ModuleIcon path={item.iconPath} />
                  </span>
                  {item.label}
                </Link>
                {item.key === "overview" ? (
                  <ul className="mt-1 space-y-1 pl-11">
                    {OVERVIEW_EXTRA_ROUTES.map((sub) => {
                      const subActive = pathname === sub.href || pathname?.startsWith(`${sub.href}/`);
                      return (
                        <li key={sub.href}>
                          <Link
                            href={sub.href}
                            aria-current={subActive ? "page" : undefined}
                            className={`flex min-h-[44px] items-center rounded-lg px-3 text-sm text-slate-800 hover:bg-white/60 ${FOCUS} ${
                              subActive ? "bg-white font-medium shadow-sm" : ""
                            }`}
                          >
                            {sub.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {MODULE_SUBLINKS[item.key] ? (
                  <ul className="mt-1 space-y-1 pl-11">
                    {(MODULE_SUBLINKS[item.key] ?? []).map((sub) => {
                      const subActive = pathname === sub.href || pathname?.startsWith(`${sub.href}/`);
                      return (
                        <li key={sub.href}>
                          <Link
                            href={sub.href}
                            aria-current={subActive ? "page" : undefined}
                            className={`flex min-h-[44px] items-center rounded-lg px-3 text-sm text-slate-800 hover:bg-white/60 ${FOCUS} ${
                              subActive ? "bg-white font-medium shadow-sm" : ""
                            }`}
                          >
                            {sub.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
