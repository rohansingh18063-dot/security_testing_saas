import { ConfirmStep } from "@/components/audit-wizard/ConfirmStep";
import { WizardShell } from "@/components/audit-wizard/WizardShell";

export default function NewAuditConfirmPage() {
  return (
    <WizardShell step={4} title="Confirm">
      <ConfirmStep />
    </WizardShell>
  );
}
