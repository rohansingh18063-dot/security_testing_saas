import { MembersTable } from "@/components/settings/MembersTable";
import { SettingsFrame } from "@/components/settings/SettingsFrame";

export default function MembersPage() {
  return (
    <SettingsFrame
      active="members"
      title="Members"
      intro={
        <p>
          Members are the people who can sign in to your organisation. Each person has a role that decides what they may
          change. Inviting people is not available yet.
        </p>
      }
    >
      <MembersTable />
    </SettingsFrame>
  );
}
