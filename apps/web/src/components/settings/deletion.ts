// Pure helpers for the "Delete source now" block. No React.

/** Exact, case-sensitive match. No trimming: the API compares the exact project name. */
export function matchesProjectName(typed: string, projectName: string): boolean {
  return projectName.length > 0 && typed === projectName;
}

export type DeletionStatus = "queued" | "running" | "completed" | "failed";

const STATUSES: readonly DeletionStatus[] = ["queued", "running", "completed", "failed"];

/**
 * The delete-source response body is not fixed by the contract. Accept a status when
 * it is one of the four known values; otherwise treat the request as queued, because
 * the API only answers success after it has created the row and enqueued the job.
 */
export function normaliseDeletionStatus(raw: unknown): DeletionStatus {
  return typeof raw === "string" && (STATUSES as readonly string[]).includes(raw) ? (raw as DeletionStatus) : "queued";
}

export const DELETION_STATUS_TEXT: Record<DeletionStatus, string> = {
  queued: "Deletion queued. The raw source files will be removed shortly.",
  running: "Deletion is running.",
  completed: "The raw source files were deleted. Findings and reports are kept.",
  failed: "Deletion failed. Nothing is lost; try again or contact support with the request ID.",
};
