import { verificationDisplay, type VerificationDisplay } from "../../lib/remediation/guards";
import type { PatchDto } from "../../lib/remediation/types";

/** Always-visible label on AI patches: the diff and the rationale are machine written. Template patches have no label. */
export function AiGeneratedLabel({ origin = "ai" }: { origin?: PatchDto["origin"] }) {
  if (origin !== "ai") {
    return (
      <span
        data-testid="origin-label"
        className="inline-flex items-center rounded-full border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800"
      >
        Ready-made template (no AI)
      </span>
    );
  }
  return (
    <span
      data-testid="ai-label"
      className="inline-flex items-center rounded-full border border-audits-violet-200 bg-audits-violet-50 px-2.5 py-1 text-xs font-medium text-audits-violet-900"
    >
      AI-generated
    </span>
  );
}

const BASE = "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium";
const AMBER = `${BASE} border-dashed border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900`;
const ROSE = `${BASE} border-security-rose-200 bg-security-rose-50 text-security-rose-900`;

function badgeFor(d: VerificationDisplay, origin: PatchDto["origin"]): { text: string; cls: string; title?: string } {
  switch (d.kind) {
    case "verified":
      return { text: `Verified (${d.evidenceCount} evidence ${d.evidenceCount === 1 ? "item" : "items"})`, cls: `${BASE} border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900` };
    case "fix_applied":
      return { text: "Fix applied, not verified", cls: AMBER };
    case "finding_remains":
      return { text: "Problem still detected", cls: ROSE };
    case "regressed":
      return { text: "Regressed: tests now fail", cls: ROSE };
    case "new_findings":
      return { text: "New problems found", cls: ROSE };
    case "error":
      return { text: "Verification could not complete", cls: AMBER };
    case "rolled_back":
      return { text: "Rolled back", cls: `${BASE} border-slate-300 bg-slate-50 text-slate-800` };
    case "failed":
      return { text: "Closed: rejected or failed", cls: `${BASE} border-slate-300 bg-slate-50 text-slate-800` };
    case "not_verified":
      return { text: "Not verified", cls: AMBER, title: d.why };
    default:
      return { text: origin === "ai" ? "AI-generated, not yet verified" : "Not yet verified", cls: AMBER };
  }
}

/**
 * Verification state of a patch. The word "Verified" is rendered only through verificationDisplay(), which requires
 * evidence. Border style differs per state so colour is never the only signal.
 */
export function VerificationBadge({ patch }: { patch: Pick<PatchDto, "state" | "verification"> & { origin?: PatchDto["origin"] } }) {
  const d = verificationDisplay(patch);
  const b = badgeFor(d, patch.origin ?? "ai");
  return (
    <span data-testid="verification-badge" data-state={d.kind} title={b.title} className={b.cls}>
      {b.text}
    </span>
  );
}
