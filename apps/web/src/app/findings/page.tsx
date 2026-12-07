"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { BulkBar } from "@/components/findings/BulkBar";
import { FindingsFilterBar } from "@/components/findings/FindingsFilters";
import { FindingsTable } from "@/components/findings/FindingsTable";
import { FixPromptButton } from "@/components/findings/FixPromptButton";
import { buildBulkFixPrompt } from "@/lib/findings/fix-prompt";
import { canBulkAcknowledge, EMPTY_FILTERS, hasActiveFilters, PAGE_SIZE, type FindingFilters } from "@/components/findings/filters";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { downloadFindingsCsv, useBulkAcknowledge, useFindings } from "@/lib/findings-api";
import { useProjects } from "@/lib/projects-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-findings-orange-700 px-4 text-sm font-medium text-white hover:bg-findings-orange-900 focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2";
const pageBtn =
  "min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700";

export default function FindingsPage() {
  const [filters, setFilters] = useState<FindingFilters>(EMPTY_FILTERS);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);

  const projects = useProjects();
  const result = useFindings(filters, offset);
  const ack = useBulkAcknowledge();

  // Any filter change starts again from the first page and drops the selection.
  const changeFilters = useCallback((next: FindingFilters) => {
    setFilters(next);
    setOffset(0);
    setSelected(new Set());
    setNotice(null);
  }, []);

  const findings = result.data?.findings ?? [];
  const total = result.data?.total ?? 0;
  const ackableCount = useMemo(() => findings.filter((f) => selected.has(f.id) && canBulkAcknowledge(f.status)).length, [findings, selected]);
  const filtered = hasActiveFilters(filters);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = (checked: boolean) => setSelected(checked ? new Set(findings.map((f) => f.id)) : new Set());

  const acknowledge = () => {
    const ids = findings.filter((f) => selected.has(f.id) && canBulkAcknowledge(f.status)).map((f) => f.id);
    if (ids.length === 0) return;
    setNotice(null);
    ack.mutate(ids, {
      onSuccess: () => {
        setSelected(new Set());
        setNotice(`${ids.length} finding${ids.length === 1 ? "" : "s"} acknowledged.`);
      },
    });
  };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadFindingsCsv(filters);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_SIZE, total);

  return (
    <div className="space-y-6">
      <PageHeader module="findings" />
      <WhatIsThisPage>
        <p>
          Findings are the individual problems audits turn up, across all projects. Each one shows how
          serious it is and why, where it is in the code, and its history across audits. A finding is
          only marked resolved when a later audit that checked the same area no longer finds it.
        </p>
        <p className="mt-2">
          An empty list means no issues were found in the areas that were assessed. It does not cover
          modules that were not run.
        </p>
      </WhatIsThisPage>

      <p>
        <Link
          href="/findings/suppressions"
          className="inline-flex min-h-[44px] items-center text-sm font-medium text-findings-orange-700 underline hover:text-findings-orange-900"
        >
          Manage suppressions (hidden findings and accepted baselines)
        </Link>
      </p>

      <FindingsFilterBar filters={filters} onChange={changeFilters} projects={projects.data?.projects ?? []} />

      <BulkBar
        selectedCount={selected.size}
        ackableCount={ackableCount}
        busy={ack.isPending}
        exporting={exporting}
        onAcknowledge={acknowledge}
        onExport={() => void exportCsv()}
        onClear={() => setSelected(new Set())}
      />
      {notice ? <p role="status" className="text-sm text-slate-800">{notice}</p> : null}
      {ack.error ? <ErrorNotice title="Could not acknowledge the selected findings" error={ack.error} /> : null}
      {exportError ? <ErrorNotice title="Could not export the list" error={exportError} /> : null}

      {result.isPending ? (
        <div role="status" aria-label="Loading findings" className="h-40 animate-pulse rounded-xl bg-findings-orange-50" />
      ) : result.error && !result.data ? (
        <ErrorNotice title="Could not load findings" error={result.error} onRetry={() => void result.refetch()} />
      ) : findings.length === 0 ? (
        offset > 0 ? (
          <EmptyState
            title="No more findings on this page"
            description="The list changed since you opened it."
            action={
              <button type="button" className={linkBtn} onClick={() => setOffset(0)}>
                Back to the first page
              </button>
            }
          />
        ) : filtered ? (
          <EmptyState
            title="No findings match these filters"
            description="Try removing a filter. Findings that were not detected are not listed."
            action={
              <button type="button" className={linkBtn} onClick={() => changeFilters(EMPTY_FILTERS)}>
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            title="No findings yet"
            description="Findings appear after an audit has run. If audits have finished and this list is empty, no issues were found in the areas they assessed."
            action={
              <Link href="/audits/new" className={linkBtn}>
                Start an audit
              </Link>
            }
          />
        )
      ) : (
        <section aria-label="Findings list" className="space-y-3">
          {result.error ? <ErrorNotice title="Could not refresh the list. Showing the last result." error={result.error} onRetry={() => void result.refetch()} /> : null}
          <FixPromptButton label="Copy all shown (max 10)" prompt={buildBulkFixPrompt(findings)} />
          <FindingsTable findings={findings} selected={selected} onToggle={toggle} onToggleAll={toggleAll} />
          <nav aria-label="Pagination" className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={pageBtn}
              disabled={offset === 0}
              onClick={() => {
                setOffset(Math.max(0, offset - PAGE_SIZE));
                setSelected(new Set());
              }}
            >
              Previous
            </button>
            <p className="text-sm" aria-live="polite">
              Showing {from} to {to} of {total}
            </p>
            <button
              type="button"
              className={pageBtn}
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => {
                setOffset(offset + PAGE_SIZE);
                setSelected(new Set());
              }}
            >
              Next
            </button>
          </nav>
        </section>
      )}
    </div>
  );
}
