import { IngestResultRequestSchema } from '@audit/shared';
import type { z } from 'zod';

export { IngestResultRequestSchema };

/** Body of POST /v1/internal/ingest/result (validated by IngestResultRequestSchema from @audit/shared). */
export type IngestResultRequest = z.infer<typeof IngestResultRequestSchema>;

/** Header carrying the signed job token. */
export const INGEST_TOKEN_HEADER = 'x-ingest-token';

/** Statuses a result can move an upload into; once set, only the same report is accepted again. */
export const TERMINAL_UPLOAD_STATUSES = ['accepted', 'rejected', 'error'] as const;
export type TerminalUploadStatus = (typeof TERMINAL_UPLOAD_STATUSES)[number];
