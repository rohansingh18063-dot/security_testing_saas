// Single source of truth for module colour, label and icon per route prefix
// (Doc 09 section 2). Pure data + pure functions: no React, safe to import from
// server components, client components and unit tests.
//
// Tailwind only generates classes it can see as complete literal strings, so
// every class below is spelled out in full. Do not build them by concatenation.

export type ModuleKey =
  | "overview"
  | "new-audit"
  | "projects"
  | "security"
  | "performance"
  | "architecture"
  | "findings"
  | "fixes"
  | "reports"
  | "history"
  | "integrations"
  | "settings"
  | "sandbox";

/** Tailwind colour token names from tailwind.config.ts. */
export type ModuleColor =
  | "overview-blue"
  | "projects-teal"
  | "audits-violet"
  | "reports-sky"
  | "integrations-lime"
  | "security-rose"
  | "performance-amber"
  | "architecture-indigo"
  | "findings-orange"
  | "fixes-emerald"
  | "settings-cyan";

export interface ModuleTheme {
  key: ModuleKey;
  /** Route prefix; "/" matches only exactly, all others match on path segments. */
  href: string;
  label: string;
  color: ModuleColor;
  /** Icon chip (icon background + icon colour). */
  chip: string;
  /** Pastel panel (background, border, text) for headers and callouts. */
  panel: string;
  /** Accent text colour with sufficient contrast on white. */
  accentText: string;
  /** Single SVG path (24x24 viewBox, stroke icon). */
  iconPath: string;
}

export const MODULES: readonly ModuleTheme[] = [
  { key: "overview", href: "/", label: "Overview", color: "overview-blue", chip: "bg-overview-blue-100 text-overview-blue-700", panel: "bg-overview-blue-50 border-overview-blue-200 text-overview-blue-900", accentText: "text-overview-blue-700", iconPath: "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z" },
  { key: "new-audit", href: "/audits/new", label: "New audit", color: "audits-violet", chip: "bg-audits-violet-100 text-audits-violet-700", panel: "bg-audits-violet-50 border-audits-violet-200 text-audits-violet-900", accentText: "text-audits-violet-700", iconPath: "M12 5v14M5 12h14" },
  { key: "projects", href: "/projects", label: "Projects", color: "projects-teal", chip: "bg-projects-teal-100 text-projects-teal-700", panel: "bg-projects-teal-50 border-projects-teal-200 text-projects-teal-900", accentText: "text-projects-teal-700", iconPath: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" },
  { key: "security", href: "/security", label: "Security Center", color: "security-rose", chip: "bg-security-rose-100 text-security-rose-700", panel: "bg-security-rose-50 border-security-rose-200 text-security-rose-900", accentText: "text-security-rose-700", iconPath: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" },
  { key: "performance", href: "/performance", label: "Performance Center", color: "performance-amber", chip: "bg-performance-amber-100 text-performance-amber-700", panel: "bg-performance-amber-50 border-performance-amber-200 text-performance-amber-900", accentText: "text-performance-amber-700", iconPath: "M13 2L4 14h7l-1 8 9-12h-7l1-8z" },
  { key: "architecture", href: "/architecture", label: "Architecture Explorer", color: "architecture-indigo", chip: "bg-architecture-indigo-100 text-architecture-indigo-700", panel: "bg-architecture-indigo-50 border-architecture-indigo-200 text-architecture-indigo-900", accentText: "text-architecture-indigo-700", iconPath: "M4 4h6v6H4zM14 4h6v6h-6zM9 14h6v6H9zM7 10v2h10v-2M12 12v2" },
  { key: "findings", href: "/findings", label: "Findings", color: "findings-orange", chip: "bg-findings-orange-100 text-findings-orange-700", panel: "bg-findings-orange-50 border-findings-orange-200 text-findings-orange-900", accentText: "text-findings-orange-700", iconPath: "M12 3l10 18H2L12 3zM12 10v4M12 17.5h.01" },
  { key: "fixes", href: "/remediation", label: "AI Fix Center", color: "fixes-emerald", chip: "bg-fixes-emerald-100 text-fixes-emerald-700", panel: "bg-fixes-emerald-50 border-fixes-emerald-200 text-fixes-emerald-900", accentText: "text-fixes-emerald-700", iconPath: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.4 2.4-2.6-.6-.6-2.6 2.6-2.2z" },
  { key: "reports", href: "/reports", label: "Reports", color: "reports-sky", chip: "bg-reports-sky-100 text-reports-sky-700", panel: "bg-reports-sky-50 border-reports-sky-200 text-reports-sky-900", accentText: "text-reports-sky-700", iconPath: "M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6" },
  { key: "history", href: "/history", label: "Audit History", color: "audits-violet", chip: "bg-audits-violet-100 text-audits-violet-700", panel: "bg-audits-violet-50 border-audits-violet-200 text-audits-violet-900", accentText: "text-audits-violet-700", iconPath: "M3 12a9 9 0 109-9M3 4v5h5M12 7v5l3 2" },
  { key: "integrations", href: "/integrations", label: "Integrations", color: "integrations-lime", chip: "bg-integrations-lime-100 text-integrations-lime-700", panel: "bg-integrations-lime-50 border-integrations-lime-200 text-integrations-lime-900", accentText: "text-integrations-lime-700", iconPath: "M9 3v5M15 3v5M7 8h10v4a5 5 0 01-10 0V8zM12 17v4" },
  { key: "settings", href: "/settings", label: "Settings", color: "settings-cyan", chip: "bg-settings-cyan-100 text-settings-cyan-700", panel: "bg-settings-cyan-50 border-settings-cyan-200 text-settings-cyan-900", accentText: "text-settings-cyan-700", iconPath: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" },
  { key: "sandbox", href: "/sandbox", label: "Test sandbox (Mode B)", color: "settings-cyan", chip: "bg-settings-cyan-100 text-settings-cyan-700", panel: "bg-settings-cyan-50 border-settings-cyan-200 text-settings-cyan-900", accentText: "text-settings-cyan-700", iconPath: "M4 7l8-4 8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10" },
];

/** Look up a module by key. Throws on an unknown key (programmer error). */
export function getModule(key: ModuleKey): ModuleTheme {
  const found = MODULES.find((m) => m.key === key);
  if (!found) throw new Error(`Unknown module key: ${key}`);
  return found;
}

/** Pages that belong to Overview but live outside the "/" prefix (no menu module of their own). */
export const OVERVIEW_EXTRA_ROUTES: readonly { href: string; label: string }[] = [
  { href: "/coverage", label: "Coverage" },
  { href: "/risk-trends", label: "Risk and trends" },
];

/**
 * Extra menu links shown under a module (Phase 2 pages that have no module of their own).
 * Each href must be an existing page.tsx; matchModule() resolves them to the parent module.
 */
export const MODULE_SUBLINKS: Readonly<Partial<Record<ModuleKey, readonly { href: string; label: string }[]>>> = {
  projects: [{ href: "/projects/new/github", label: "Import from GitHub" }],
  performance: [{ href: "/live-targets", label: "Live targets" }],
  security: [
    { href: "/security/api", label: "API" },
    { href: "/security/database", label: "Database" },
    { href: "/security/standards", label: "Standards" },
    { href: "/security/auth", label: "Login and permissions" },
    { href: "/security/errors", label: "Errors and logging" },
    { href: "/security/reliability", label: "Reliability" },
    { href: "/security/ai-security", label: "AI and LLM security" },
    { href: "/security/tests", label: "Tests" },
    { href: "/accuracy", label: "Accuracy of our checks" },
  ],
  architecture: [
    { href: "/quality", label: "Code quality" },
    { href: "/advisory", label: "Advisory" },
  ],
  reports: [{ href: "/readiness", label: "Production readiness" }],
  findings: [{ href: "/findings/suppressions", label: "Suppressions" }],
  // Phase 3-7 settings pages. /settings/compliance is a text-only readiness page (no customer API; see docs/test-run/pages-compliance-note.md).
  settings: [
    { href: "/ai", label: "AI assistant" },
    { href: "/settings/ai", label: "AI settings" },
    { href: "/settings/sso", label: "Single sign-on" },
    { href: "/settings/security", label: "Sign-in security" },
    { href: "/settings/roles", label: "Roles and members" },
    { href: "/settings/keys", label: "Keys and region" },
    { href: "/settings/billing", label: "Billing" },
    { href: "/settings/notifications", label: "Notifications" },
    { href: "/settings/monitoring", label: "Monitoring" },
    { href: "/settings/support-access", label: "Support access" },
    { href: "/settings/support-access/log", label: "Support access log" },
    { href: "/settings/compliance", label: "Compliance readiness" },
  ],
};

/** Routes owned by a module although they do not sit under its prefix. */
const MODULE_ALIASES: readonly { href: string; key: ModuleKey }[] = [
  { href: "/quality", key: "architecture" },
  { href: "/advisory", key: "architecture" },
  { href: "/readiness", key: "reports" },
  { href: "/live-targets", key: "performance" },
  { href: "/ai", key: "settings" },
  { href: "/accuracy", key: "security" },
];

/** Drop query/hash and any trailing slash so "/projects/" equals "/projects". */
function normalise(pathname: string): string {
  const bare = pathname.split(/[?#]/, 1)[0] ?? "";
  const trimmed = bare.length > 1 ? bare.replace(/\/+$/, "") : bare;
  return trimmed === "" ? "/" : trimmed;
}

/**
 * Module owning a pathname: the longest matching route prefix, matched on whole
 * path segments ("/projects/42" -> Projects, "/projectsX" -> none). "/" only
 * matches exactly, otherwise it would claim every route. Returns undefined for
 * unknown paths and for a null/undefined pathname.
 */
export function matchModule(pathname: string | null | undefined): ModuleTheme | undefined {
  if (!pathname) return undefined;
  const path = normalise(pathname);
  let best: ModuleTheme | undefined;
  for (const m of MODULES) {
    const hit = m.href === "/" ? path === "/" : path === m.href || path.startsWith(`${m.href}/`);
    if (hit && (!best || m.href.length > best.href.length)) best = m;
  }
  if (!best) {
    const alias = MODULE_ALIASES.find((a) => path === a.href || path.startsWith(`${a.href}/`));
    if (alias) best = MODULES.find((m) => m.key === alias.key);
  }
  if (!best && OVERVIEW_EXTRA_ROUTES.some((r) => path === r.href || path.startsWith(`${r.href}/`))) {
    best = MODULES[0];
  }
  return best;
}
