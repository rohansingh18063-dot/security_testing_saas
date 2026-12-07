import { ProjectCreateRequestSchema } from '@audit/shared';
import type { z } from 'zod';
import { ZodValidationPipe } from '../auth/zod.pipe';

// Request/response shapes live in @audit/shared so the web app and API cannot drift.
export type { ProjectDto, UploadDto, SnapshotDto } from '@audit/shared';
export type CreateProjectBody = z.infer<typeof ProjectCreateRequestSchema>;

/** Pipe for POST /v1/projects: 2-80 char name, optional description <= 500. */
export const createProjectPipe = new ZodValidationPipe(ProjectCreateRequestSchema);
