import type { AuditSummaryDto } from "@audit/shared";
import { formatDateTime } from "@/components/projects/format";
import { isComparable } from "./history-helpers";

const label = (a: AuditSummaryDto) => `${a.projectName} · ${formatDateTime(a.createdAt)} · ${a.profile}`;

function AuditSelect({
  id,
  text,
  value,
  onChange,
  audits,
}: {
  id: string;
  text: string;
  value: string;
  onChange: (v: string) => void;
  audits: readonly AuditSummaryDto[];
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {text}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm">
        <option value="">Choose an audit</option>
        {audits.map((a) => (
          <option key={a.id} value={a.id}>
            {label(a)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Two selects. Only finished audits are offered; the head list is limited to the base's project once a base is chosen. */
export default function ComparePicker({
  audits,
  baseId,
  headId,
  onBase,
  onHead,
}: {
  audits: readonly AuditSummaryDto[];
  baseId: string;
  headId: string;
  onBase: (v: string) => void;
  onHead: (v: string) => void;
}) {
  const finished = audits
    .filter(isComparable)
    .sort((a, b) => a.projectName.localeCompare(b.projectName) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const baseAudit = finished.find((a) => a.id === baseId);
  const headChoices = baseAudit ? finished.filter((a) => a.projectId === baseAudit.projectId) : finished;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <AuditSelect id="compare-base" text="Earlier audit (compare from)" value={baseId} onChange={onBase} audits={finished} />
      <AuditSelect id="compare-head" text="Later audit (compare to)" value={headId} onChange={onHead} audits={headChoices} />
    </div>
  );
}
