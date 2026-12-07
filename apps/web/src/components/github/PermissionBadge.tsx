import { accessExplanation, accessLabel, accessLevel, type AccessLevel, type GithubPermissionSet } from "./helpers";

// Full literal class strings so Tailwind can see them. The label text, not the
// colour, carries the meaning; "Can write branches" is shown in amber because it
// is the broader grant.
const STYLE: Record<AccessLevel, string> = {
  read_only: "bg-integrations-lime-100 text-integrations-lime-900 border-integrations-lime-200",
  can_write_branches: "bg-performance-amber-100 text-performance-amber-900 border-performance-amber-200",
  no_code_access: "bg-slate-100 text-slate-800 border-slate-300",
  unknown: "bg-slate-100 text-slate-800 border-slate-300",
};

/** Permission level in plain words, with the one-sentence explanation underneath. */
export function PermissionBadge({ permissions }: { permissions: GithubPermissionSet | null | undefined }) {
  const level = accessLevel(permissions);
  return (
    <div className="space-y-1">
      <span className={`inline-flex min-h-[28px] items-center rounded-full border px-3 text-sm font-medium ${STYLE[level]}`}>
        {accessLabel(level)}
      </span>
      <p className="text-xs text-slate-600">{accessExplanation(permissions)}</p>
    </div>
  );
}
