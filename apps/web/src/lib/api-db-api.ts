"use client";

// Client for the Phase 2 public endpoints GET /v1/security/api-inventory and
// GET /v1/security/database (owner c5-api-api-db).
//
// ASSUMPTION (c5 must match, or this file is adjusted at integration): both endpoints
// follow the Secrets/Dependencies pattern { projects: [...] } with one entry per
// project (latest terminal audit). The contract fixes the inner DTOs
// (ApiInventoryResponse, DbSchemaResponse) but not the per-project wrapper below.
// Findings are NOT part of the wrapper: the pages read them through the existing
// GET /v1/audits/:id/findings?moduleId= endpoint (useAuditFindings).

import type { ApiInventoryResponse, DbSchemaResponse } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";

/** One check result, same shape as the Secrets and Dependencies check DTOs. */
export interface ApiDbCheckDto {
  checkId: string;
  name: string;
  outcome: string; // validated on the client by toOutcome(); unknown values become "not assessed"
  reasonCode: string | null;
  reason: string | null;
}

interface ProjectBase {
  projectId: string;
  projectName: string;
  /** null when no terminal audit exists for the project. */
  auditId: string | null;
  auditFinishedAt: string | null;
  checks: ApiDbCheckDto[];
}

export interface ApiInventoryProjectDto extends ProjectBase {
  /** null when the module produced no inventory (not run, unsupported framework, error). */
  inventory: ApiInventoryResponse | null;
}

export interface DatabaseProjectDto extends ProjectBase {
  schema: DbSchemaResponse | null;
}

export interface SecurityApiInventoryResponse {
  projects: ApiInventoryProjectDto[];
}

export interface SecurityDatabaseResponse {
  projects: DatabaseProjectDto[];
}

export const securityApiInventoryQueryKey = (projectId?: string | null) =>
  ["security", "api-inventory", projectId ?? "all"] as const;
export const securityDatabaseQueryKey = (projectId?: string | null) =>
  ["security", "database", projectId ?? "all"] as const;

export function getSecurityApiInventory(projectId?: string, signal?: AbortSignal): Promise<SecurityApiInventoryResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecurityApiInventoryResponse>(`/security/api-inventory${qs}`, { signal });
}

export function getSecurityDatabase(projectId?: string, signal?: AbortSignal): Promise<SecurityDatabaseResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecurityDatabaseResponse>(`/security/database${qs}`, { signal });
}

/** `enabled` lets a page wait for its project list. */
export function useSecurityApiInventory(projectId?: string | null, enabled = true): UseQueryResult<SecurityApiInventoryResponse> {
  return useQuery({
    queryKey: securityApiInventoryQueryKey(projectId),
    queryFn: ({ signal }) => getSecurityApiInventory(projectId ?? undefined, signal),
    enabled,
  });
}

export function useSecurityDatabase(projectId?: string | null, enabled = true): UseQueryResult<SecurityDatabaseResponse> {
  return useQuery({
    queryKey: securityDatabaseQueryKey(projectId),
    queryFn: ({ signal }) => getSecurityDatabase(projectId ?? undefined, signal),
    enabled,
  });
}
