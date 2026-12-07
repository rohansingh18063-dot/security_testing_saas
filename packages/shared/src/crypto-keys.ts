// Phase 7b shared contract: per-tenant keys, BYOK LLM keys, self-hosted LLM endpoints, data residency.
// Rules that hold for every type here:
//  - No DTO carries a secret value, a wrapped key or a ciphertext. Requests carry a secret exactly once (set/replace) and
//    the server never returns it.
//  - Zod messages never echo submitted values (the services build error text from path + message only).

import { z } from 'zod';
import { BYOK_REF_RE } from './llm.js';

/**
 * What a ciphertext is for. It is part of the AAD, so a ciphertext made for one purpose cannot be decrypted as another
 * (e.g. an IdP secret cannot be replayed into the MFA column).
 */
export const KEY_PURPOSES = ['mfa_secret', 'idp_client_secret', 'byok_llm_key', 'llm_endpoint_key'] as const;
export type KeyPurpose = (typeof KEY_PURPOSES)[number];
export const KeyPurposeSchema = z.enum(KEY_PURPOSES);

// ------------------------------------------------------------------------------------------------ BYOK keys

export const BYOK_PROVIDERS = ['anthropic', 'openai_compatible'] as const;
export type ByokProvider = (typeof BYOK_PROVIDERS)[number];

/** Printable ASCII only: a key with whitespace or control characters could split an HTTP header. */
const SECRET_RE = /^[\x21-\x7e]{8,512}$/;

export const ByokKeySetRequestSchema = z
  .object({
    /** Reference name the org's AI settings point at (same pattern as llm.ts BYOK_REF_RE, e.g. 'ref:acme/anthropic-key'). */
    ref: z.string().regex(BYOK_REF_RE, 'must look like ref:<name>'),
    provider: z.enum(BYOK_PROVIDERS),
    /** The provider API key. Accepted on set/replace only; never returned, logged or sent to an LLM. */
    secret: z.string().regex(SECRET_RE, 'must be 8-512 printable characters without spaces'),
  })
  .strict();
export type ByokKeySetRequest = z.infer<typeof ByokKeySetRequestSchema>;

export const ByokKeyRevokeRequestSchema = z.object({ ref: z.string().regex(BYOK_REF_RE, 'must look like ref:<name>') }).strict();
export type ByokKeyRevokeRequest = z.infer<typeof ByokKeyRevokeRequestSchema>;

export interface ByokKeyDto {
  ref: string;
  provider: ByokProvider;
  status: 'active' | 'revoked';
  createdAt: string;
  /** Last replace time; null when never replaced. */
  rotatedAt: string | null;
  // Deliberately no fingerprint, prefix or last-4: even a partial key is a secret fragment.
}

// ------------------------------------------------------------------------------------------ self-hosted endpoint

export const LLM_ENDPOINT_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;

export const LlmEndpointSetRequestSchema = z
  .object({
    name: z.string().regex(LLM_ENDPOINT_NAME_RE, 'must be 2-63 characters: a-z, 0-9, dot, dash, underscore'),
    /** https URL of an OpenAI-compatible server. No credentials, query or fragment (checked by the endpoint guard). */
    baseUrl: z.string().min(8).max(300),
    model: z.string().min(1).max(200),
    /** Optional BYOK reference for a server that needs a key. A raw key here fails the pattern. */
    apiKeyRef: z.string().regex(BYOK_REF_RE, 'must look like ref:<name>').nullable().optional(),
  })
  .strict();
export type LlmEndpointSetRequest = z.infer<typeof LlmEndpointSetRequestSchema>;

export const LlmEndpointNameRequestSchema = z.object({ name: z.string().regex(LLM_ENDPOINT_NAME_RE) }).strict();

export type LlmEndpointNetworkPolicy = 'public' | 'operator_allowlisted';

export interface LlmEndpointDto {
  name: string;
  baseUrl: string;
  model: string;
  apiKeyRef: string | null;
  status: 'active' | 'disabled';
  /** How the address passed the SSRF rules. 'operator_allowlisted' means a platform operator approved a private host. */
  networkPolicy: LlmEndpointNetworkPolicy;
  /** When the address was last checked. The check repeats before every use, so this is informational. */
  validatedAt: string;
}

/** Fixed reason codes the endpoint guard can return (never user text). */
export const ENDPOINT_REJECTION_REASONS = [
  'invalid_url',
  'not_https',
  'credentials_in_url',
  'query_or_fragment',
  'port_not_allowed',
  'ip_literal_not_allowed',
  'internal_name',
  'does_not_resolve',
  'private_address',
  'metadata_address',
  'dns_error',
] as const;
export type EndpointRejectionReason = (typeof ENDPOINT_REJECTION_REASONS)[number];

// ------------------------------------------------------------------------------------------------ encryption status

export interface EncryptionStatusDto {
  /** 'none' until the org stores its first encrypted value (keys are created lazily). */
  keyState: 'none' | 'active' | 'shredded';
  activeKeyVersion: number | null;
  activeSince: string | null;
  /** Number of older key versions still needed to read existing values. */
  olderVersionsRetained: number;
  kekProvider: 'local-dev' | 'cloud-kms';
  /** Plain-language note. local-dev must never be described as production protection. */
  note: string;
}

// ------------------------------------------------------------------------------------------------ data residency

/** Region ids are operator-defined (DATA_REGIONS_ENABLED); this only checks the shape, e.g. 'eu', 'us', 'eu-central'. */
export const DataRegionSchema = z.string().regex(/^[a-z]{2,4}(-[a-z0-9]{2,12}){0,2}$/, 'must be a region id such as eu or us');

export const ResidencySetRequestSchema = z.object({ region: DataRegionSchema }).strict();
export type ResidencySetRequest = z.infer<typeof ResidencySetRequestSchema>;

export interface ResidencyDto {
  /** The org's effective region. */
  region: string;
  /** 'default' = the org never chose; the deployment default applies and nothing is recorded yet. */
  source: 'chosen' | 'default';
  /** Set when the first customer data was stored; after that the region cannot be changed from the app. */
  lockedAt: string | null;
  enabledRegions: string[];
  /** The region this deployment (cell) serves. */
  deploymentRegion: string;
  /**
   * 'enforced'     : requests for an org whose region differs from this deployment's are refused, and storage/queue
   *                  targets are resolved per region.
   * 'recorded_only': the choice is stored and shown, but nothing yet stops data being handled elsewhere. The page must say
   *                  so plainly and must NOT claim data stays in the region.
   */
  enforcement: 'enforced' | 'recorded_only';
}
