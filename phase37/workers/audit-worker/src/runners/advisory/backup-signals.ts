import type { AdvisorySignal } from '@audit/shared';
import { evidenceForLine, signal, type FileView } from './signal-types.js';

/**
 * Module 17 static hints that backups are configured somewhere in the repo. These are HINTS ONLY:
 * they can count toward "backup configuration evidence", never toward "a restore was tested" (that needs a
 * person's evidence, see checks 'backup_restore_test_evidence'). Presence in code does not prove a backup runs,
 * is encrypted, or can be restored.
 */
interface Rule {
  kind: string;
  category: string;
  re: RegExp;
  /** Index of a capture group used as `detail` (lower-cased, from the regex's own fixed alternatives). */
  detailGroup?: number;
}

// TODO(verify on first run): tool names are common backup tools; the list is not exhaustive and not version-checked.
const RULES: readonly Rule[] = [
  { kind: 'backup_command', category: 'backup_config', re: /\b(pg_dump|pg_basebackup|pgbackrest|wal-g|barman|mysqldump|mongodump|restic|borgbackup|velero)\b/i, detailGroup: 1 },
  { kind: 'backup_retention_setting', category: 'backup_config', re: /\b(backup_retention_period|backup_retention_days|retention_in_days|retention_days|backup_retention)\s*[:=]/i },
  { kind: 'point_in_time_recovery', category: 'backup_config', re: /\b(point_in_time_recovery|PointInTimeRecovery|enable_pitr)\b/ },
  { kind: 'backup_resource', category: 'backup_config', re: /\b(aws_backup_plan|aws_backup_selection|aws_db_snapshot|backup_configuration)\b/, detailGroup: 1 },
];

const RESTORE_RE = /\b(pg_restore|mongorestore|restore[-_]?test|restic\s+restore)\b/i;

export function backupSignals(files: readonly FileView[]): AdvisorySignal[] {
  const out: AdvisorySignal[] = [];
  for (const f of files) {
    // Docs and lockfiles are not configuration; json only counts for infra-ish names (package scripts).
    if (/\.(md|lock)$/i.test(f.path)) continue;
    f.lines.forEach((line, i) => {
      if (line.length > 2000) return; // minified or generated line
      for (const r of RULES) {
        const m = r.re.exec(line);
        if (m) out.push(signal(r.kind, r.category, evidenceForLine(f.path, i + 1, line), r.detailGroup ? m[r.detailGroup]?.toLowerCase() : undefined));
      }
      // A restore command in a script is shown as a hint with its own kind: it is not proof a restore was ever run.
      if (RESTORE_RE.test(line)) out.push(signal('restore_command_present', 'restore_hint', evidenceForLine(f.path, i + 1, line)));
    });
  }
  return dedupe(out);
}

/** Unique per (kind, file, startLine), the DB unique key. */
export function dedupe(list: AdvisorySignal[]): AdvisorySignal[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = `${s.kind}\u0000${s.evidence.file}\u0000${s.evidence.startLine}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
