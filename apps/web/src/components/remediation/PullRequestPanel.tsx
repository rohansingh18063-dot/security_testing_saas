import { formatDateTime } from "../projects/format";
import { errorText, isGithubPrUrl } from "../../lib/remediation/guards";
import type { RemediationPrDto } from "../../lib/remediation/types";

/**
 * The pull request record for a patch (GET /remediation/patches/:id/pull-request). All values are server fixed text
 * or identifiers, shown as text. A link is made only for a https://github.com/<owner>/<repo>/pull/<n> address.
 * "merged" never reads as fixed: only the next re-scan can resolve the finding.
 */
export function PullRequestPanel({ pr }: { pr: RemediationPrDto }) {
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm" data-testid="pull-request-panel">
      <p className="font-semibold">{pr.statusLabel}</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-slate-600">Repository</dt>
          <dd className="break-all font-mono text-xs">{pr.repoFullName}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">New branch (from {pr.baseBranch})</dt>
          <dd className="break-all font-mono text-xs">{pr.headBranch}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">Pull request</dt>
          <dd>
            {pr.prNumber === null ? (
              "Not opened yet"
            ) : isGithubPrUrl(pr.prUrl) ? (
              <a href={pr.prUrl} target="_blank" rel="noopener noreferrer" className="break-all text-fixes-emerald-700 underline">
                #{pr.prNumber} on GitHub
              </a>
            ) : (
              <span>#{pr.prNumber}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">Approved</dt>
          <dd>{formatDateTime(pr.approvedAt)}</dd>
        </div>
      </dl>
      {pr.status === "merged" ? (
        <p className="text-xs text-slate-700">Merging does not make the finding resolved. Run a new audit or verification to confirm.</p>
      ) : null}
      {pr.status === "failed" ? <p className="text-xs text-security-rose-900">The delivery failed. {pr.history.at(-1)?.reason ? errorText({ code: pr.history.at(-1)?.reason }, "") : ""}</p> : null}
      {pr.history.length > 0 ? (
        <ol className="space-y-0.5 text-xs text-slate-600">
          {pr.history.map((h, i) => (
            <li key={`${h.status}-${i}`}>
              {formatDateTime(h.at)} · {h.status}
              {h.reason ? ` (${h.reason})` : ""}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
