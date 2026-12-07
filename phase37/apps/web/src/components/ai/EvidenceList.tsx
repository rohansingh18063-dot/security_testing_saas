import Link from "next/link";
import { buildEvidenceHref, evidenceLabel, shortHash, type EvidenceRef } from "@/lib/ai/evidence";

/**
 * Evidence links for one AI annotation. Each item opens the code location.
 * Only file, line range and a short hash are shown, never snippet text.
 */
export function EvidenceList({ findingId, evidence }: { findingId: string | null | undefined; evidence: readonly EvidenceRef[] }) {
  if (evidence.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-slate-700">Evidence this is based on</p>
      <ul className="space-y-1">
        {evidence.map((ref, i) => {
          const href = buildEvidenceHref(findingId, ref);
          const hash = shortHash(ref.snippetHash);
          return (
            <li key={`${ref.file}:${ref.startLine}:${i}`} className="flex flex-wrap items-center gap-2 text-sm">
              {href ? (
                <Link href={href} data-evidence-link="true" className="break-all font-mono text-overview-blue-900 underline">
                  {evidenceLabel(ref)}
                </Link>
              ) : (
                <span className="break-all font-mono text-slate-800">
                  {evidenceLabel(ref)} <span className="font-sans text-xs text-slate-600">(location cannot be opened)</span>
                </span>
              )}
              {hash ? <span className="text-xs text-slate-600">code fingerprint {hash}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
