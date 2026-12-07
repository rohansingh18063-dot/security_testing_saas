"use client";

import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { PolicyForm } from "@/components/settings/PolicyForm";
import { ReadOnlyNotice, SettingsFrame, Skeleton } from "@/components/settings/SettingsFrame";
import { usePolicy, useSettingsMe } from "@/lib/settings-api";

export default function PolicyPage() {
  const policy = usePolicy();
  const me = useSettingsMe();
  const canEdit = me.data?.role === "owner";

  return (
    <SettingsFrame
      active="policy"
      title="AI and data policy"
      intro={
        <p>
          This policy controls whether any of your code or finding text may be sent to an AI provider, and how much the
          organisation may spend on AI each month. Audits that do not use AI are not affected.
        </p>
      }
    >
      {policy.isPending || me.isPending ? (
        <Skeleton label="Loading policy" />
      ) : policy.error ? (
        <ErrorNotice title="Could not load the policy" error={policy.error} onRetry={() => void policy.refetch()} />
      ) : me.error ? (
        <ErrorNotice title="Could not check your role" error={me.error} onRetry={() => void me.refetch()} />
      ) : (
        <>
          {canEdit ? null : <ReadOnlyNotice />}
          <PolicyForm policy={policy.data} canEdit={canEdit} />
        </>
      )}
    </SettingsFrame>
  );
}
