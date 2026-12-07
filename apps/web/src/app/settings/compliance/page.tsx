import { PageFrame } from "@/components/enterprise/ui";
import { NotAttestedNotice } from "@/components/compliance/ComplianceView";
import { ComplianceLive } from "@/components/compliance/ComplianceLive";

export default function CompliancePage() {
  return (
    <PageFrame
      path="/settings/compliance"
      title="Compliance readiness"
      intro={
        <>
          <p>This page lists the security controls we track for a future SOC 2 audit and where evidence for them can be found.</p>
          <p className="mt-1"><strong>This product is not SOC 2 attested.</strong> The page helps collect evidence only. A control shown as met means current evidence is on file, not that an auditor has checked it.</p>
          <p className="mt-1">Nothing is guessed: a control with no evidence is shown as not assessed. Evidence you record is customer-attested.</p>
        </>
      }
    >
      <NotAttestedNotice />
      <ComplianceLive />
    </PageFrame>
  );
}
