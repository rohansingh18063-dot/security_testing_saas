"use client";

import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { DeleteSourceBlock } from "@/components/settings/DeleteSourceBlock";
import { RetentionForm } from "@/components/settings/RetentionForm";
import { ReadOnlyNotice, SettingsFrame, Skeleton } from "@/components/settings/SettingsFrame";
import { usePolicy, useSettingsMe } from "@/lib/settings-api";

export default function RetentionPage() {
  const policy = usePolicy();
  const me = useSettingsMe();
  const canEdit = me.data?.role === "owner";

  return (
    <SettingsFrame
      active="retention"
      title="Retention"
      intro={
        <p>
          Retention is how long we keep your data. Raw source is your uploaded code. You can keep it for a number of days
          or delete it as soon as an audit finishes. Findings, scores and reports are not source code and are kept
          separately.
        </p>
      }
    >
      {policy.isPending || me.isPending ? (
        <Skeleton label="Loading retention settings" />
      ) : policy.error ? (
        <ErrorNotice title="Could not load retention settings" error={policy.error} onRetry={() => void policy.refetch()} />
      ) : me.error ? (
        <ErrorNotice title="Could not check your role" error={me.error} onRetry={() => void me.refetch()} />
      ) : (
        <>
          {canEdit ? null : <ReadOnlyNotice />}
          <RetentionForm policy={policy.data} canEdit={canEdit} />
          <DeleteSourceBlock canEdit={canEdit} />
        </>
      )}
    </SettingsFrame>
  );
}
