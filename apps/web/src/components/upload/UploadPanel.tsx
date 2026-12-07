"use client";

import {
  INGEST_LIMITS,
  type RejectionCode,
  type UploadDto,
} from "@audit/shared";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { getUpload, uploadZip, UploadError } from "@/lib/uploads-api";
import { formatBytes, precheckFile } from "./precheck";
import { RejectionCard } from "./RejectionCard";
import { UploadStages } from "./UploadStages";

type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; fraction: number; filename: string }
  | { kind: "processing"; upload: UploadDto }
  | { kind: "accepted"; upload: UploadDto }
  | { kind: "rejected"; upload: UploadDto }
  | { kind: "failed"; message: string; requestId?: string };

const POLL_START_MS = 2000;
const POLL_MAX_MS = 10000;
const MAX_POLL_FAILURES = 5;
// The API exposes one 'validating' status for both the archive check and the
// malware scan, so after this long we show the scan stage as a best guess.
const SCAN_STAGE_AFTER_MS = 5000;

export default function UploadPanel({
  projectId,
  onAccepted,
}: {
  projectId: string;
  onAccepted?: (u: UploadDto) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [precheckError, setPrecheckError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scanGuess, setScanGuess] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef(0); // bumps on every new upload/cancel so stale loops stop
  const onAcceptedRef = useRef(onAccepted);
  onAcceptedRef.current = onAccepted;
  const inputId = useId();
  const limitsId = useId();

  // Stop everything on unmount.
  useEffect(
    () => () => {
      runRef.current++;
      abortRef.current?.abort();
    },
    [],
  );

  const poll = useCallback(async (first: UploadDto, run: number, signal: AbortSignal) => {
    let delay = POLL_START_MS;
    let failures = 0;
    const startedAt = Date.now();
    let current = first;
    while (run === runRef.current) {
      if (current.status === "accepted") {
        setPhase({ kind: "accepted", upload: current });
        onAcceptedRef.current?.(current);
        return;
      }
      if (current.status === "rejected") {
        setPhase({ kind: "rejected", upload: current });
        return;
      }
      if (current.status === "error") {
        setPhase({
          kind: "failed",
          message: "Something went wrong while checking your archive. Please try uploading again.",
        });
        return;
      }
      setPhase({ kind: "processing", upload: current });
      setScanGuess(current.status === "validating" && Date.now() - startedAt > SCAN_STAGE_AFTER_MS);

      await new Promise<void>((r) => {
        const t = setTimeout(r, delay);
        signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
      });
      if (run !== runRef.current || signal.aborted) return;
      try {
        current = await getUpload(first.id, signal);
        failures = 0;
        delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
      } catch {
        if (run !== runRef.current || signal.aborted) return;
        failures++;
        if (failures >= MAX_POLL_FAILURES) {
          setPhase({
            kind: "failed",
            message: "We lost contact with the server while checking your archive. Refresh the page to see the result.",
          });
          return;
        }
        delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
      }
    }
  }, []);

  const start = useCallback(
    async (file: File) => {
      const check = precheckFile(file, INGEST_LIMITS);
      if (!check.ok) {
        setPrecheckError(check.message);
        return;
      }
      setPrecheckError(null);
      setScanGuess(false);
      const run = ++runRef.current;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPhase({ kind: "uploading", fraction: 0, filename: file.name });
      try {
        const upload = await uploadZip(projectId, file, {
          signal: ctrl.signal,
          onProgress: (fraction) => {
            if (run === runRef.current) setPhase({ kind: "uploading", fraction, filename: file.name });
          },
        });
        if (run !== runRef.current) return;
        await poll(upload, run, ctrl.signal);
      } catch (e) {
        if (run !== runRef.current) return;
        if (e instanceof UploadError && e.aborted) {
          setPhase({ kind: "idle" });
          return;
        }
        if (e instanceof UploadError) {
          setPhase({ kind: "failed", message: e.message, requestId: e.requestId });
        } else {
          setPhase({ kind: "failed", message: "The upload failed. Please try again." });
        }
      }
    },
    [projectId, poll],
  );

  function cancel() {
    runRef.current++; // invalidates in-flight upload callbacks and the poll loop
    abortRef.current?.abort();
    setPhase({ kind: "idle" });
  }

  function reset() {
    setPhase({ kind: "idle" });
    setPrecheckError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const files = e.dataTransfer.files;
    if (files.length > 1) {
      setPrecheckError("Please drop a single ZIP file.");
      return;
    }
    if (files[0]) void start(files[0]);
  }

  function onZoneKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!busy) inputRef.current?.click();
    }
  }

  const busy = phase.kind === "uploading" || phase.kind === "processing";
  const L = INGEST_LIMITS;

  // Stage index for the stepper.
  let stage = 0;
  if (phase.kind === "processing") stage = phase.upload.status === "uploaded" ? 1 : scanGuess ? 2 : 1;
  if (phase.kind === "accepted") stage = 4;

  // Text for the aria-live region.
  let announce = "";
  if (phase.kind === "uploading") announce = `Uploading ${phase.filename}`;
  else if (phase.kind === "processing") announce = phase.upload.status === "uploaded" ? "Uploaded. Waiting to check the archive." : scanGuess ? "Scanning for malware." : "Checking archive.";
  else if (phase.kind === "accepted") announce = "Archive accepted.";
  else if (phase.kind === "rejected") announce = "Archive not accepted. See the explanation below.";
  else if (phase.kind === "failed") announce = `Upload problem: ${phase.message}`;

  return (
    <section aria-label="Upload a ZIP" className="rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4 text-slate-900 sm:p-6">
      <h2 className="font-heading text-lg font-semibold text-projects-teal-900">Upload your code as a ZIP</h2>

      <div id={limitsId} className="mt-2 text-sm">
        <p className="font-medium text-projects-teal-900">Before you upload, we accept:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>A ZIP up to {formatBytes(L.maxZipBytes)}</li>
          <li>Up to {L.maxFiles.toLocaleString("en-US")} files</li>
          <li>Up to {formatBytes(L.maxUncompressedBytes)} once unpacked</li>
          <li>We reject archives containing symlinks, encrypted files or paths outside the folder.</li>
        </ul>
      </div>

      <div
        onDragOver={(e) => { e.preventDefault(); if (!busy) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onKeyDown={onZoneKey}
        onClick={(e) => {
          // Clicks on the label/input already open the picker; avoid a double open.
          if (e.target === e.currentTarget && !busy) inputRef.current?.click();
        }}
        role="button"
        tabIndex={busy ? -1 : 0}
        aria-disabled={busy}
        aria-describedby={limitsId}
        aria-label="Drop a ZIP file here, or press Enter to choose one"
        className={`mt-4 flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border-2 px-4 py-6 text-center text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-projects-teal-700 ${
          dragging
            ? "border-solid border-projects-teal-700 bg-projects-teal-100"
            : "border-dashed border-projects-teal-700 bg-white"
        } ${busy ? "opacity-60" : "cursor-pointer"}`}
      >
        <span>{dragging ? "Release to upload" : "Drag and drop a ZIP file here, or"}</span>
        <label
          htmlFor={inputId}
          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-projects-teal-700 bg-projects-teal-700 px-4 text-sm font-medium text-white focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-projects-teal-900"
        >
          Choose a ZIP file
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept=".zip,application/zip"
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void start(f);
              e.target.value = ""; // allow re-choosing the same file
            }}
          />
        </label>
      </div>

      {precheckError && (
        <p role="alert" className="mt-3 rounded-lg border border-dashed border-performance-amber-700 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
          <span className="font-semibold">Cannot upload: </span>
          {precheckError}
        </p>
      )}

      {phase.kind === "uploading" && (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-sm">
            <span>Uploading {phase.filename}</span>
            <span>{Math.round(phase.fraction * 100)}%</span>
          </div>
          <progress
            aria-label="Upload progress"
            value={Math.round(phase.fraction * 100)}
            max={100}
            className="h-3 w-full appearance-none overflow-hidden rounded-full border border-projects-teal-200 [&::-webkit-progress-bar]:bg-white [&::-webkit-progress-value]:bg-projects-teal-700 [&::-moz-progress-bar]:bg-projects-teal-700"
          />
        </div>
      )}

      {(phase.kind === "processing" || phase.kind === "accepted") && (
        <div className="mt-4">
          <UploadStages current={stage} />
        </div>
      )}

      {phase.kind === "accepted" && (
        <p className="mt-3 flex items-center gap-2 rounded-lg border border-fixes-emerald-200 bg-fixes-emerald-50 p-3 text-sm font-medium text-fixes-emerald-900">
          <span aria-hidden="true">{"✓"}</span>
          Accepted: your archive passed every check.
        </p>
      )}

      {phase.kind === "rejected" && (
        <div className="mt-4">
          <RejectionCard
            code={(phase.upload.rejectionCode ?? "internal_error") as RejectionCode}
            detail={phase.upload.rejectionDetail ?? undefined}
          />
        </div>
      )}

      {phase.kind === "failed" && (
        <p role="alert" className="mt-3 rounded-lg border-2 border-security-rose-200 bg-security-rose-50 p-3 text-sm text-security-rose-900">
          <span className="font-semibold">Upload problem: </span>
          {phase.message}
          {phase.requestId && <span className="block font-mono text-xs">Reference: {phase.requestId}</span>}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {busy && (
          <button
            type="button"
            onClick={cancel}
            className="min-h-[44px] rounded-lg border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-projects-teal-700"
          >
            {phase.kind === "uploading" ? "Cancel upload" : "Stop waiting"}
          </button>
        )}
        {(phase.kind === "rejected" || phase.kind === "failed" || phase.kind === "accepted") && (
          <button
            type="button"
            onClick={reset}
            className="min-h-[44px] rounded-lg border border-projects-teal-700 bg-white px-4 text-sm font-medium text-projects-teal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-projects-teal-700"
          >
            Upload another ZIP
          </button>
        )}
      </div>

      {/* Screen-reader announcements for every state change. */}
      <div aria-live="polite" role="status" className="sr-only">
        {announce}
      </div>
    </section>
  );
}
