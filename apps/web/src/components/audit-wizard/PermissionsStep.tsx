"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "./WizardShell";
import { useWizard } from "./WizardProvider";
import { usePlan } from "./usePlan";

const MODE_B_CODES = ["mode_b_disabled"];
const LIVE_CODES = ["live_scans_disabled", "no_live_target"];

function DisabledPermission({
  id,
  title,
  explanation,
  attestation,
}: {
  id: string;
  title: string;
  explanation: string;
  attestation: string;
}) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-slate-200 p-4">
      <legend className="px-1 text-sm font-semibold text-slate-900">{title}</legend>
      <p className="text-sm text-slate-700">{explanation}</p>
      <label htmlFor={`${id}-toggle`} className="flex min-h-[44px] items-center gap-3 text-sm text-slate-700">
        <input id={`${id}-toggle`} type="checkbox" disabled checked={false} readOnly className="h-5 w-5" />
        <span>Allow this ({" "}<strong>Available in a later phase</strong>)</span>
      </label>
      <label htmlFor={`${id}-attest`} className="flex min-h-[44px] items-start gap-3 text-sm text-slate-700">
        <input id={`${id}-attest`} type="checkbox" disabled checked={false} readOnly className="mt-1 h-5 w-5" />
        <span>{attestation}</span>
      </label>
    </fieldset>
  );
}

export function PermissionsStep() {
  const router = useRouter();
  const { advance } = useWizard();
  const plan = usePlan();

  if (plan.isPending) {
    return <div role="status" aria-label="Checking permissions" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />;
  }
  if (plan.error) {
    return <ErrorNotice title="Could not check which permissions are needed" error={plan.error} onRetry={() => void plan.refetch()} />;
  }

  const needsModeB = plan.data.willNotRun.some((m) => MODE_B_CODES.includes(m.reasonCode));
  const needsLive = plan.data.willNotRun.some((m) => LIVE_CODES.includes(m.reasonCode));

  return (
    <div className="space-y-6">
      {!needsModeB && !needsLive ? (
        <p className="rounded-xl border border-slate-200 p-4 text-sm text-slate-900">No extra permissions needed.</p>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            Some of the modules you chose need extra permission. They cannot be granted yet, so those modules
            will be recorded as Not assessed.
          </p>
          {needsModeB ? (
            <DisabledPermission
              id="mode-b"
              title="Run your project's tests"
              explanation="Some checks run your project's own tests in an isolated sandbox."
              attestation="I understand that my project's tests will run in an isolated sandbox."
            />
          ) : null}
          {needsLive ? (
            <DisabledPermission
              id="live-site"
              title="Test a live site"
              explanation="Some checks send real requests to a running website. You must prove you own it first."
              attestation="I confirm that I own this site or am allowed to test it, and I understand that testing a production host can affect real users."
            />
          ) : null}
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/audits/new/plan" className={SECONDARY_BUTTON}>
          Back
        </Link>
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => {
            advance(3);
            router.push("/audits/new/confirm");
          }}
        >
          Continue to confirm
        </button>
      </div>
    </div>
  );
}
