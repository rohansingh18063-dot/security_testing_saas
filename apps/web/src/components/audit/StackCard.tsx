import type { DetectionResult } from "@audit/shared";
import type { ReactNode } from "react";

type Confidence = "high" | "medium" | "low";

// Icon + text so confidence is never conveyed by colour alone.
const CONFIDENCE: Record<Confidence, { label: string; box: string; icon: string }> = {
  high: { label: "High confidence", box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900", icon: "●" },
  medium: { label: "Medium confidence", box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900", icon: "◐" },
  low: { label: "Low confidence", box: "border-dashed border-slate-400 bg-white text-slate-800", icon: "○" },
};

function ConfidenceChip({ level }: { level: Confidence }) {
  const c = CONFIDENCE[level];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${c.box}`}>
      <span aria-hidden="true">{c.icon}</span>
      {c.label}
    </span>
  );
}

/** Evidence file names, rendered strictly as text (never as links or HTML). */
function EvidenceChips({ files }: { files: readonly string[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1" aria-label="Evidence files">
      {files.map((f) => (
        <li key={f} className="max-w-full break-all rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-700">
          {f}
        </li>
      ))}
    </ul>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-audits-violet-900">{title}</h3>
      {children}
    </section>
  );
}

const None = ({ text }: { text: string }) => <p className="text-sm text-slate-600">{text}</p>;

const INFRA_LABELS: ReadonlyArray<[keyof DetectionResult["infra"], string]> = [
  ["docker", "Docker"],
  ["dockerCompose", "Docker Compose"],
  ["terraform", "Terraform"],
  ["kubernetes", "Kubernetes"],
  ["githubActions", "GitHub Actions"],
];

const PROJECT_TYPE: Record<DetectionResult["projectType"], string> = {
  "web-app": "Web app",
  api: "API",
  library: "Library",
  cli: "Command-line tool",
  unknown: "Unknown",
};

/** Compact, honest view of what the detector found, and what it could not classify. */
export default function StackCard({ detection }: { detection: DetectionResult | null }) {
  if (!detection) {
    return (
      <section aria-labelledby="stack-title" className="rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4">
        <h2 id="stack-title" className="font-heading text-lg font-semibold text-audits-violet-900">
          Detected stack
        </h2>
        <p role="status" className="mt-2 text-sm text-slate-700">
          Stack detection pending. It runs automatically after a ZIP is accepted; until it finishes,
          we do not know which checks apply to this code.
        </p>
      </section>
    );
  }

  const infraOn = INFRA_LABELS.filter(([key]) => detection.infra[key] === true);
  const hasNotDetected = detection.unsupported.length > 0 || detection.unknown.length > 0;

  return (
    <section aria-labelledby="stack-title" className="space-y-4 rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="stack-title" className="font-heading text-lg font-semibold text-audits-violet-900">
          Detected stack
        </h2>
        <p className="text-xs text-slate-700">
          Project type: <span className="font-medium">{PROJECT_TYPE[detection.projectType]}</span> · {detection.stats.filesScanned.toLocaleString()} files scanned
          {detection.stats.filesSkipped > 0 ? `, ${detection.stats.filesSkipped.toLocaleString()} skipped` : ""}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Languages">
          {detection.languages.length === 0 ? (
            <None text="No supported language detected." />
          ) : (
            <ul className="space-y-2">
              {detection.languages.map((l) => (
                <li key={l.name}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium capitalize">{l.name}</span>
                    <span className="text-slate-600">{l.fileCount.toLocaleString()} files</span>
                    <ConfidenceChip level={l.confidence} />
                  </div>
                  <EvidenceChips files={l.evidence} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Frameworks">
          {detection.frameworks.length === 0 ? (
            <None text="No known framework detected." />
          ) : (
            <ul className="space-y-2">
              {detection.frameworks.map((f) => (
                <li key={`${f.language}-${f.name}`}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{f.name}</span>
                    <span className="text-slate-600 capitalize">({f.language})</span>
                    <ConfidenceChip level={f.confidence} />
                  </div>
                  <EvidenceChips files={f.evidence} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Package managers">
          {detection.packageManagers.length === 0 ? (
            <None text="No package manager detected." />
          ) : (
            <ul className="space-y-2">
              {detection.packageManagers.map((p) => (
                <li key={p.name}>
                  <span className="text-sm font-medium">{p.name}</span>
                  <EvidenceChips files={p.evidence} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Infrastructure">
          {infraOn.length === 0 ? (
            <None text="No Docker, Terraform, Kubernetes or GitHub Actions files detected." />
          ) : (
            <div>
              <ul className="flex flex-wrap gap-2">
                {infraOn.map(([key, label]) => (
                  <li key={key} className="rounded-full border border-audits-violet-200 bg-white px-2.5 py-0.5 text-sm">
                    {label}
                  </li>
                ))}
              </ul>
              <EvidenceChips files={detection.infra.evidence} />
            </div>
          )}
        </Section>

        <Section title="Monorepo">
          {detection.monorepo.isMonorepo ? (
            <div className="text-sm">
              <p>Yes, with {detection.monorepo.workspaces.length} workspace pattern(s).</p>
              <EvidenceChips files={detection.monorepo.workspaces} />
            </div>
          ) : (
            <None text="Not a monorepo." />
          )}
        </Section>
      </div>

      <div
        className="space-y-2 rounded-lg border border-dashed border-slate-400 bg-white p-3"
        role="group"
        aria-labelledby="stack-undetected-title"
      >
        <h3 id="stack-undetected-title" className="text-sm font-semibold text-slate-900">
          Not detected / not supported
        </h3>
        {hasNotDetected ? (
          <ul className="space-y-2 text-sm">
            {detection.unsupported.map((u) => (
              <li key={`u-${u.name}`}>
                <span className="font-medium">{u.name}</span>
                <span className="text-slate-700">: {u.reason}</span>
                <EvidenceChips files={u.evidence} />
              </li>
            ))}
            {detection.unknown.map((u, i) => (
              <li key={`k-${i}`} className="text-slate-700">
                {u.note}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">
            Nothing flagged. This only covers what the detector looks for; it is not a guarantee that
            nothing else is in the code.
          </p>
        )}
      </div>
    </section>
  );
}
