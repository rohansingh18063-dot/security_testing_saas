import { PermissionsStep } from "@/components/audit-wizard/PermissionsStep";
import { WizardShell } from "@/components/audit-wizard/WizardShell";

export default function NewAuditPermissionsPage() {
  return (
    <WizardShell step={3} title="Permissions">
      <PermissionsStep />
    </WizardShell>
  );
}
