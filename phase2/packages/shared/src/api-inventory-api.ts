// API inventory contract (Phase 2, workstream C; module 03 "API discovery").
// Every string here comes from a scanned (untrusted) repository: route paths, file names and parameter names are
// attacker-controlled. Rules: lengths are capped, paths are relative, control characters are rejected, error
// messages never echo a value, and the UI renders everything as plain text.

import { z } from 'zod';
import type { SecurityModuleProjectDto } from './security-modules-api.js';

export const API_DISCOVERY_MODULE_ID = '03';
export const API_INVENTORY_CHECK_ID = 'api_inventory';
/** Per-audit cap enforced by the ingest schema (contract: 5000 endpoints). */
export const MAX_API_ENDPOINTS = 5000;
export const MAX_API_PARAMS = 50;

export type ApiAuthHeuristic = 'none_detected' | 'middleware_detected' | 'unknown';

export interface ApiEndpointDto {
  id: string;
  /** Upper-case HTTP method, or ALL / ANY when the framework registers every method. */
  method: string;
  /** Route path exactly as found in the code (text only, may contain :id, {id}, [id], <int:id>). */
  path: string;
  /** Lower-case framework key, e.g. 'express', 'nestjs'. */
  framework: string;
  file: string;
  line: number;
  /**
   * HEURISTIC. 'none_detected' = our rules did not recognise an auth middleware/decorator on this route; it does NOT
   * mean the endpoint is unauthenticated (auth may be applied globally or elsewhere). 'unknown' = could not tell.
   */
  auth: ApiAuthHeuristic;
  params: string[];
}

export interface ApiInventoryResponse {
  auditId: string | null;
  endpoints: ApiEndpointDto[];
  /** True number of stored endpoints for the audit (not only those listed). */
  total: number;
  /** True when the list is cut (listing cap) or the audit reached the ingest cap, so it may be incomplete. */
  truncated: boolean;
  frameworks: string[];
}

/** One project on GET /v1/security/api-inventory: the same envelope as the other security pages plus the inventory. */
export interface ApiInventoryProjectDto extends SecurityModuleProjectDto {
  inventory: ApiInventoryResponse;
}

export interface ApiInventoryModuleResponse {
  moduleId: '03';
  projects: ApiInventoryProjectDto[];
}

// ---- Worker ingest (POST /v1/internal/audits/:id/api-inventory, token scope 'audit') ----

// No ASCII control characters (also blocks newlines and NUL).
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;

/** Relative path inside the scanned workspace: forward slashes, no '..', no leading '/', no drive letter. */
export const InventoryRelPathSchema = z
  .string()
  .min(1)
  .max(1000)
  .refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.includes('\0') && !/^[A-Za-z]:/.test(p), {
    message: 'path must be relative',
  })
  .refine((p) => !p.split('/').includes('..'), { message: 'path must not contain ..' })
  .refine((p) => NO_CONTROL.test(p), { message: 'control characters' });

export const ApiEndpointIngestSchema = z
  .object({
    // Normalised to upper case; letters only (GET, POST, ..., ALL, ANY).
    method: z
      .string()
      .regex(/^[A-Za-z]{1,20}$/)
      .transform((m) => m.toUpperCase()),
    path: z.string().min(1).max(1000).regex(NO_CONTROL),
    framework: z.string().regex(/^[a-z0-9_.-]{1,100}$/),
    file: InventoryRelPathSchema,
    line: z.number().int().min(1).max(10_000_000),
    auth: z.enum(['none_detected', 'middleware_detected', 'unknown']),
    params: z.array(z.string().min(1).max(100).regex(NO_CONTROL)).max(MAX_API_PARAMS),
  })
  .strict();
export type ApiEndpointIngest = z.infer<typeof ApiEndpointIngestSchema>;

export const ApiInventoryIngestRequestSchema = z
  .object({
    moduleId: z.literal('03'),
    scanner: z.string().min(1).max(100),
    scannerVersion: z.string().min(1).max(100),
    endpoints: z.array(ApiEndpointIngestSchema).max(MAX_API_ENDPOINTS),
    // Accepted for forward compatibility. Migration 0018 has no column for it, so the API cannot persist it; the
    // public 'truncated' is derived from the stored count instead (see api-inventory.service.ts).
    truncated: z.boolean().optional(),
  })
  .strict();
export type ApiInventoryIngestRequest = z.infer<typeof ApiInventoryIngestRequestSchema>;
