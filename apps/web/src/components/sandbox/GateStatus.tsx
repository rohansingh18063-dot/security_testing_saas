import { SANDBOX_NOT_APPROVED_NOTICE } from "@audit/shared";
import type { SandboxGateStatusDto } from "@audit/shared";
import { NO_CODE_RUNS_TEXT, firstClosedLayer, gateLayers, gateOpen } from "../../lib/sandbox/logic";

/**
 * Gate status for Mode B. Text only. Mode B is off by default and NOT approved until the independent G4 test passes;
 * that is stated plainly here whatever the server returns. An unloaded status claims nothing is on.
 */
export function GateStatus({ gate }: { gate: SandboxGateStatusDto | undefined }) {
  return (
    <section aria-label="Sandbox gate status" className="space-y-3" data-testid="sandbox-gate-status">
      <div className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-performance-amber-900" data-testid="not-approved">
        <p className="text-sm font-semibold">Mode B is off by default and is NOT approved to run customer code</p>
        <p className="mt-1 text-sm">
          {SANDBOX_NOT_APPROVED_NOTICE} {NO_CODE_RUNS_TEXT}
        </p>
      </div>
      {!gate ? (
        <div className="rounded-xl border border-dashed border-slate-400 bg-white p-4 text-sm text-slate-800" data-gate="unknown">
          The gate status could not be loaded. Treat every gate as closed: nothing runs.
        </div>
      ) : (
        <GateLayers gate={gate} />
      )}
    </section>
  );
}

function GateLayers({ gate }: { gate: SandboxGateStatusDto }) {
  const open = gateOpen(gate);
  const closed = firstClosedLayer(gate);
  return (
    <>
      <ul className="space-y-2" data-testid="gate-layers">
        {gateLayers(gate).map((l) => (
          <li
            key={l.id}
            data-gate={l.id}
            data-on={l.on ? "yes" : "no"}
            className={`rounded-xl border p-4 text-sm ${l.on ? "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900" : "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900"}`}
          >
            <p className="font-semibold">
              {l.label}: {l.on ? "met" : "NOT met"}
            </p>
            <p className="mt-1">{l.explain}</p>
            <p className="mt-1 text-xs">Who can change it: {l.who}.</p>
          </li>
        ))}
      </ul>
      <p className="text-sm" data-testid="gate-result" data-open={open ? "yes" : "no"}>
        Result: <strong>{open ? "all four gates are met; the sandbox may run tests" : "the gate is closed; no code runs"}</strong>
        {!open && closed ? ` The first closed gate is: ${closed.label}.` : ""}
      </p>
      {!open && gate.reason ? (
        <p className="text-xs text-slate-700" data-testid="gate-server-reason">
          Server says: {gate.reason}
        </p>
      ) : null}
      {gate.allowed && !open ? (
        <p className="text-xs text-slate-700">The server reported allowed but not every gate is met, so this page treats the gate as closed.</p>
      ) : null}
    </>
  );
}
