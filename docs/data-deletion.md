# How data deletion works

This page says plainly what is deleted when you delete source code, and what is not.

## What "source" means

When you add a project (ZIP upload or GitHub connection) we keep these stored objects:

- the uploaded ZIP (uploads),
- the unpacked copy of your code that scanners read (workspace snapshot),
- for GitHub projects, a bundle of the git history (history bundle),
- a list of file paths with sizes and hashes used for diffs and incremental scans (file list, also called manifest).

## What is deleted

"Delete source now" (owner only, you type the project name to confirm) and automatic retention both remove, for the whole project:

- every uploaded ZIP,
- every workspace snapshot,
- every git history bundle,
- every file list.

If one of these objects is already gone, that is fine. It is not an error, and the audit log records how many were removed and how many were already missing.

The audit log entry "source.deleted" holds numbers only (how many of each kind were deleted or already missing). It never holds file names, keys or contents.

## What is NOT deleted

- Reports, findings, scores, and the evidence text stored with findings (secrets are masked before storage) stay. They are your audit results.
- The database rows that describe a snapshot (ids, dates, commit hash, branch, file counts) stay. The history bundle row still shows a bundle key, but the object behind it is gone.
- The audit log stays.
- Backups of our storage and database are outside this feature. Copies in a backup disappear when that backup expires under our backup schedule; this feature does not reach into backups.
- Copies you or your tools made outside the platform (downloaded reports, SARIF files, pull requests on GitHub).
- Objects deleted before this change shipped: the first deletion run for a project after the update also removes any leftover history bundle or file list of earlier snapshots.

After a deletion, diffs against a deleted snapshot and re-scans of it are not possible.

## Retention settings

Each organisation has "source retention days" (default 30).

- A number above 0: raw source of a project is deleted once its newest upload or snapshot is older than that many days, and no audit of the project is running.
- 0: delete the source right after an audit finishes successfully ("completed" or "completed with gaps"). Findings and reports are kept. A failed or cancelled audit keeps its source so you can retry. A safety net removes leftovers older than one hour if the immediate deletion was missed.

The retention check runs once a day (03:17 UTC by default), as a scheduled job. It is safe to run twice, handles each organisation separately (a problem in one does not stop the others) and has caps on organisations, projects per organisation and run time. Anything beyond a cap is picked up in the next run.
