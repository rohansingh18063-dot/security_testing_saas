import { Breadcrumb, type Crumb } from "./Breadcrumb";
import { getModule, type ModuleKey } from "./ModuleTheme";

/** Inline stroke icon shared by Sidebar and PageHeader. Decorative only. */
export function ModuleIcon({ path, size = 18 }: { path: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

/**
 * Page title block: breadcrumb, module-coloured icon chip and the page h1.
 * The left padding on small screens keeps the title clear of the fixed mobile
 * menu button rendered by Sidebar.
 */
export function PageHeader({
  module: moduleKey,
  title,
  trail,
}: {
  module: ModuleKey;
  title?: string;
  /** Crumbs after "Overview"; defaults to the module label as the current page. */
  trail?: readonly Crumb[];
}) {
  const theme = getModule(moduleKey);
  const heading = title ?? theme.label;
  return (
    <header className="space-y-3 pl-14 md:pl-0">
      <Breadcrumb items={trail ?? [{ label: theme.label }]} />
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${theme.chip}`}>
          <ModuleIcon path={theme.iconPath} size={20} />
        </span>
        <h1 className="font-heading text-2xl font-semibold">{heading}</h1>
      </div>
    </header>
  );
}
