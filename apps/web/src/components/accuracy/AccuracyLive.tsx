"use client";

import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useAccuracySummary } from "@/lib/accuracy/api";
import { AccuracyTable } from "./AccuracyTable";

export function AccuracyLive() {
  const q = useAccuracySummary();
  if (q.isPending) return <div role="status" aria-label="Loading accuracy" className="h-40 animate-pulse rounded-xl bg-overview-blue-50" />;
  if (q.error) return <ErrorNotice title="Could not load accuracy" error={q.error} onRetry={() => void q.refetch()} />;
  return <AccuracyTable data={q.data} />;
}
