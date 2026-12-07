import { z } from 'zod';

/**
 * ZIP ingestion limits. Enforced by the validator sandbox (authoritative) and
 * partly by the API upload endpoint (maxZipBytes). Keep in sync with docs/04 zone 2.
 */
export const INGEST_LIMITS = {
  maxZipBytes: 104857600, // 100 MiB compressed
  maxUncompressedBytes: 524288000, // 500 MiB total extracted
  maxFiles: 20000,
  maxFileBytes: 52428800, // 50 MiB per file
  maxRatio: 100, // uncompressed / compressed per entry
  maxPathDepth: 40,
  maxPathLength: 255,
  maxNameLength: 255,
} as const;

export type IngestLimits = { [K in keyof typeof INGEST_LIMITS]: number };

export const REJECTION_CODES = [
  'not_a_zip',
  'empty_archive',
  'encrypted_entry',
  'zip_too_large',
  'too_many_files',
  'uncompressed_too_large',
  'file_too_large',
  'compression_ratio',
  'overlapping_entries',
  'path_traversal',
  'absolute_path',
  'symlink_entry',
  'special_file',
  'path_too_long',
  'path_too_deep',
  'name_collision',
  'unsupported_compression',
  'invalid_filename',
  'malware_detected',
  'internal_error',
] as const;

export type RejectionCode = (typeof REJECTION_CODES)[number];

/** Plain-language explanation shown to users for each rejection code. */
export const REJECTION_INFO: Record<
  RejectionCode,
  { title: string; message: string; fix: string }
> = {
  not_a_zip: {
    title: 'This file is not a valid ZIP',
    message: 'The file does not have the structure of a ZIP archive, or it is damaged.',
    fix: 'Create a new .zip from your project folder (not .rar, .7z or .tar) and upload that.',
  },
  empty_archive: {
    title: 'The ZIP is empty',
    message: 'The archive contains no files we can audit.',
    fix: 'Check that your project folder has files in it, then re-create the ZIP.',
  },
  encrypted_entry: {
    title: 'The ZIP is password protected',
    message: 'At least one file inside is encrypted, so we cannot read it.',
    fix: 'Re-create the ZIP without a password.',
  },
  zip_too_large: {
    title: 'The ZIP file is too large',
    message: 'The upload is bigger than the 100 MB limit.',
    fix: 'Leave out build output and dependencies such as node_modules, .git, dist and venv, then re-create the ZIP.',
  },
  too_many_files: {
    title: 'The ZIP contains too many files',
    message: 'The archive has more than 20,000 files.',
    fix: 'Leave out dependency and build folders such as node_modules, vendor and dist, then re-create the ZIP.',
  },
  uncompressed_too_large: {
    title: 'The ZIP expands to too much data',
    message: 'The files inside add up to more than 500 MB once unpacked.',
    fix: 'Remove large assets, datasets, videos and build output from the project folder and re-create the ZIP.',
  },
  file_too_large: {
    title: 'A file inside the ZIP is too large',
    message: 'One file is bigger than the 50 MB per-file limit.',
    fix: 'Remove or shrink the large file (for example media, database dumps or binaries) and re-create the ZIP.',
  },
  compression_ratio: {
    title: 'The ZIP is compressed suspiciously tightly',
    message: 'A file expands to more than 100 times its compressed size, which is the signature of a ZIP bomb.',
    fix: 'If this is a genuine project, remove the highly repetitive or generated file and re-create the ZIP.',
  },
  overlapping_entries: {
    title: 'The ZIP has overlapping entries',
    message: 'Several entries share the same bytes inside the archive, a technique used to disguise ZIP bombs.',
    fix: 'Re-create the ZIP with a standard tool from the project folder.',
  },
  path_traversal: {
    title: 'The ZIP tries to write outside its folder',
    message: 'At least one entry uses ../ in its path to escape the project folder.',
    fix: 'Re-create the ZIP from the project folder without ../ paths.',
  },
  absolute_path: {
    title: 'The ZIP uses absolute file paths',
    message: 'At least one entry starts with / or a drive letter, so it would be written outside the project folder.',
    fix: 'Re-create the ZIP from inside the project folder so all paths are relative.',
  },
  symlink_entry: {
    title: 'The ZIP contains symbolic links',
    message: 'Symbolic links are not allowed because they can point to files outside the project.',
    fix: 'Replace symlinks with real files or remove them, then re-create the ZIP.',
  },
  special_file: {
    title: 'The ZIP contains special system files',
    message: 'Device files, pipes or sockets are not allowed in an upload.',
    fix: 'Remove those entries and re-create the ZIP from regular source files only.',
  },
  path_too_long: {
    title: 'A file path is too long',
    message: 'At least one path is longer than 255 characters.',
    fix: 'Shorten or flatten the deeply named folders and re-create the ZIP.',
  },
  path_too_deep: {
    title: 'Folders are nested too deeply',
    message: 'At least one file is more than 40 folders deep.',
    fix: 'Flatten the folder structure (or remove generated folders) and re-create the ZIP.',
  },
  name_collision: {
    title: 'Two files have the same name',
    message: 'Two entries would end up at the same path, for example names that differ only by letter case.',
    fix: 'Rename or remove the duplicates and re-create the ZIP.',
  },
  unsupported_compression: {
    title: 'The ZIP uses an unsupported compression method',
    message: 'We only accept the standard Store and Deflate methods.',
    fix: 'Re-create the ZIP with your system default "ZIP" or "Compress" option.',
  },
  invalid_filename: {
    title: 'A file name is not allowed',
    message: 'At least one name is too long or contains control characters, or an invalid encoding.',
    fix: 'Rename the offending file using plain letters, numbers and punctuation, then re-create the ZIP.',
  },
  malware_detected: {
    title: 'Malware was detected',
    message: 'The antivirus scan flagged at least one file in the upload. We did not store it for scanning.',
    fix: 'Remove the infected file, clean the project and upload again. If you believe this is a false positive, contact support.',
  },
  internal_error: {
    title: 'Something went wrong on our side',
    message: 'We could not finish checking your upload. This is not a problem with your ZIP.',
    fix: 'Try uploading again in a few minutes. If it keeps failing, contact support.',
  },
};

const RejectionCodeSchema = z.enum(REJECTION_CODES);

export const IngestManifestSchema = z
  .object({
    status: z.enum(['accepted', 'rejected']),
    rejection: z
      .object({
        code: RejectionCodeSchema,
        detail: z.string().optional(),
        entry: z.string().optional(),
      })
      .optional(),
    stats: z.object({
      fileCount: z.number().int().nonnegative(),
      totalBytes: z.number().int().nonnegative(),
      excludedCount: z.number().int().nonnegative(),
      excludedReasons: z.record(z.string(), z.number().int().nonnegative()),
    }),
    /** hex sha256 over the sorted 'path\0sha256' list */
    contentHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    files: z.array(
      z.object({
        path: z.string(),
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    ),
  })
  // A rejected manifest must say why.
  .refine((m) => m.status !== 'rejected' || m.rejection?.code !== undefined, {
    message: 'rejection.code is required when status is rejected',
    path: ['rejection', 'code'],
  });

export type IngestManifest = z.infer<typeof IngestManifestSchema>;

export const UploadStatusSchema = z.enum([
  'uploading',
  'uploaded',
  'validating',
  'accepted',
  'rejected',
  'error',
]);
export type UploadStatus = z.infer<typeof UploadStatusSchema>;
