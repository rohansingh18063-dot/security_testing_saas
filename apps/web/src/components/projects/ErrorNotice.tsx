import { ApiError } from "@/lib/api-client";

/** Error state with the request id so support can trace it (Doc 09). */
export function ErrorNotice({ title, error, onRetry }: { title: string; error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-security-rose-200 bg-security-rose-50 p-4 text-security-rose-900">
      <p className="font-semibold">{title}</p>
      <p className="text-sm">{message}</p>
      {requestId ? (
        <p className="text-xs">
          Request ID: <code>{requestId}</code>
        </p>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[44px] rounded-lg border border-security-rose-700 px-4 text-sm font-medium hover:bg-security-rose-100 focus:outline-none focus:ring-2 focus:ring-security-rose-700"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}
