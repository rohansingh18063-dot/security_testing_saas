import { SourceStep } from "@/components/audit-wizard/SourceStep";
import { WizardShell } from "@/components/audit-wizard/WizardShell";

export default function NewAuditPage() {
  return (
    <WizardShell step={0} title="Source">
      <SourceStep />
    </WizardShell>
  );
}
