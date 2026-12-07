import { AuditLogPanel } from "@/components/settings/AuditLogPanel";
import { SettingsFrame } from "@/components/settings/SettingsFrame";

export default function AuditLogPage() {
  return (
    <SettingsFrame
      active="audit-log"
      title="Audit log"
      intro={
        <p>
          The audit log is a record of important actions in your organisation, such as policy changes and source
          deletion requests. Entries cannot be edited. Filter by action or date, or export the result as a CSV file.
        </p>
      }
    >
      <AuditLogPanel />
    </SettingsFrame>
  );
}
