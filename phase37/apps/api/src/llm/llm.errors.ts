import { HttpException, HttpStatus } from '@nestjs/common';
import type { LlmErrorCode } from '@audit/shared';

const STATUS: Record<LlmErrorCode, number> = {
  ai_disabled: HttpStatus.SERVICE_UNAVAILABLE,
  ai_not_enabled_for_org: HttpStatus.FORBIDDEN,
  policy_blocked: HttpStatus.FORBIDDEN,
  standard_not_accepted: HttpStatus.FORBIDDEN,
  redaction_blocked: HttpStatus.UNPROCESSABLE_ENTITY,
  budget_exceeded: HttpStatus.TOO_MANY_REQUESTS,
  invalid_request: HttpStatus.BAD_REQUEST,
  ai_provider_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  output_rejected: HttpStatus.UNPROCESSABLE_ENTITY,
};

// Fixed, value-free messages. Nothing from a prompt, a reply, a provider body or a key is ever put in a message.
const MESSAGE: Record<LlmErrorCode, string> = {
  ai_disabled: 'AI features are switched off',
  ai_not_enabled_for_org: 'AI is not enabled for this organisation',
  policy_blocked: 'No AI provider satisfies this organisation\'s data policy',
  standard_not_accepted: 'The standard AI policy has not been accepted for the current terms',
  redaction_blocked: 'The content could not be made safe to send and was not sent',
  budget_exceeded: 'The AI budget for this audit or month is used up',
  invalid_request: 'Invalid AI request',
  ai_provider_unavailable: 'AI analysis is unavailable right now',
  output_rejected: 'The AI reply failed validation and was discarded',
};

/**
 * The single error type the gateway throws. It is an HttpException so controllers need no mapping, and it carries
 * a stable machine `code` that the global filter forwards for 4xx. 5xx codes (ai_disabled, ai_provider_unavailable)
 * need a one-line allowlist in http-exception.filter.ts (integration note), otherwise they surface as internal_error.
 */
export class LlmGatewayError extends HttpException {
  readonly code: LlmErrorCode;
  /** Redaction facts for redaction_blocked (counts only, never content). */
  readonly redactedCount?: number;
  constructor(code: LlmErrorCode, extra?: { redactedCount?: number }) {
    super({ code, message: MESSAGE[code] }, STATUS[code]);
    this.code = code;
    this.redactedCount = extra?.redactedCount;
  }
}

export class AiDisabledException extends LlmGatewayError {
  constructor() {
    super('ai_disabled');
  }
}

/** Thrown by adapters. `message` is built from fixed text only: never a response body, header or key. */
export type ProviderErrorKind =
  | 'rate_limited' // 429; retryable
  | 'timeout' // retryable
  | 'server' // 5xx; retryable
  | 'auth' // 401/403: our key or the org's key is wrong; not retryable, try next candidate
  | 'bad_request' // 400/422: our request is malformed; abort, do not try other providers with the same payload
  | 'refused' // the model declined or returned nothing usable; not retryable
  | 'bad_response' // unparsable provider reply; not retryable
  | 'not_wired'; // no HttpClient wired yet

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly providerId: string,
    readonly retryAfterMs?: number,
  ) {
    super(`provider ${providerId} failed: ${kind}`);
    this.name = 'ProviderError';
  }
  get retryable(): boolean {
    return this.kind === 'rate_limited' || this.kind === 'timeout' || this.kind === 'server';
  }
}
