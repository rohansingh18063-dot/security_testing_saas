"use client";

import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { SettingsForm } from "@/components/remediation/SettingsForm";
import { useRemediationStatus, useSandboxGate, useViewer } from "@/lib/remediation/api";

export default function RemediationSettingsPage() {
  const status = useRemediationStatus();
  const gate = useSandboxGate();
  const viewer = useViewer();
  return (
    <div className="space-y-6">
      <PageHeader
        module="fixes"
        title="Fix settings"
        trail={[{ label: "AI Fix Center", href: "/remediation" }, { label: "Fix settings" }]}
      />
      <WhatIsThisPage>
        <p>
          Here you see what the AI Fix Center may do for your organisation. Everything is off until it is switched on, and some things also need a switch on the server
          and a safety check that is outside your control. Organisation owners make the choices; everyone else can read them.
        </p>
        <p className="mt-2">
          Even when everything is on, a person must approve each fix, pull requests go to a new branch only, and nothing runs your code unless every safety gate is met.
        </p>
      </WhatIsThisPage>
      <p className="text-sm">
        <Link href="/sandbox" className="underline">Mode B status and runs</Link>
      </p>
      {status.isPending || gate.isPending ? (
        <div role="status" aria-label="Loading settings" className="h-32 animate-pulse rounded-xl bg-fixes-emerald-50" />
      ) : (
        <SettingsForm status={status.data} sandbox={gate.data} viewer={viewer} />
      )}
    </div>
  );
}
