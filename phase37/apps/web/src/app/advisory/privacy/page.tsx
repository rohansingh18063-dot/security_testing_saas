"use client";

import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AdvisoryBanner, LegalReviewBanner } from "@/components/advisory/AdvisoryBanner";
import { EvidenceBody } from "@/components/advisory/EvidencePage";
import { ProjectGate } from "@/components/advisory/ProjectGate";

export default function PrivacyEvidencePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="architecture"
        title="Privacy evidence"
        trail={[{ label: "Advisory", href: "/advisory" }, { label: "Privacy evidence" }]}
      />
      <WhatIsThisPage>
        <p>
          This checklist helps you gather evidence about how personal data is handled: what you collect, why, who receives it and how
          people can ask you to delete it.
        </p>
        <p className="mt-2">We do not verify what you write, and this page does not tell you whether you meet any privacy law.</p>
      </WhatIsThisPage>
      <LegalReviewBanner />
      <AdvisoryBanner />
      <ProjectGate pickerId="privacy-project">{(projectId) => <EvidenceBody moduleId="18" projectId={projectId} />}</ProjectGate>
    </div>
  );
}
