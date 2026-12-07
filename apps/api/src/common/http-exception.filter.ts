import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { getRequestId } from './request-id.middleware';

// Stable error codes (Doc 07 section 4). Unlisted 4xx fall back to bad_request.
const CODE_BY_STATUS: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  422: 'validation_failed',
  429: 'rate_limited',
};

/**
 * The only 5xx bodies meant for clients: an optional integration or feature that is switched off or not usable right now.
 * Code -> fixed text (never taken from the exception). Every other 5xx stays a generic internal_error.
 */
const SAFE_503: Readonly<Record<string, string>> = {
  github_not_configured: 'GitHub integration is not configured',
  ai_disabled: 'AI features are switched off',
  ai_provider_unavailable: 'AI analysis is unavailable right now',
  live_scan_disabled: 'Live scanning is switched off',
  mode_b_disabled: 'Running tests in a sandbox is switched off',
  verification_unavailable: 'Verification is not available right now.',
  feature_disabled: 'This feature is switched off on this platform', // github-write while FEATURE_REMEDIATION_WRITE_ENABLED is off
};

/** Shape of errors raised by body-parser / http-errors (not Nest HttpExceptions). */
function parserStatus(e: unknown): number | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const s = (e as { status?: unknown; statusCode?: unknown }).status ?? (e as { statusCode?: unknown }).statusCode;
  return typeof s === 'number' && s >= 400 && s < 500 ? s : undefined;
}

/**
 * Uniform error envelope: { error: { code, message, request_id } }.
 * Never returns stack traces or internal messages. 5xx bodies are always generic;
 * details are logged server-side with the request id for correlation.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const request_id = getRequestId(req);

    const send = (status: number, code: string, message: string): void => {
      res.status(status).json({ error: { code, message, request_id } });
    };

    // Zod validation failures -> 400 with "field: message" pairs (field names only, no input values).
    if (exception instanceof ZodError) {
      const message = exception.issues
        .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
        .join('; ');
      send(HttpStatus.BAD_REQUEST, 'validation_failed', message);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      // The 5xx bodies meant for clients (a feature switched off): fixed text from SAFE_503, looked up by own key only.
      const raw = exception.getResponse();
      const code503 =
        status === HttpStatus.SERVICE_UNAVAILABLE && typeof raw === 'object' && raw !== null
          ? (raw as { code?: unknown }).code
          : undefined;
      if (typeof code503 === 'string' && Object.prototype.hasOwnProperty.call(SAFE_503, code503)) {
        send(status, code503, SAFE_503[code503] as string);
        return;
      }
      if (status >= 500) {
        this.logger.error(`[${request_id}] ${exception.message}`, exception.stack);
        send(status, 'internal_error', 'Internal error');
        return;
      }
      // Services may attach a stable machine code (e.g. project_name_taken, zip_too_large).
      const body = exception.getResponse();
      const custom =
        typeof body === 'object' && body !== null ? (body as { code?: unknown }).code : undefined;
      const code =
        typeof custom === 'string' && /^[a-z][a-z0-9_]{1,63}$/.test(custom)
          ? custom
          : (CODE_BY_STATUS[status] ?? 'bad_request');
      send(status, code, exception.message);
      return;
    }

    // Body-parser errors (oversized body, malformed JSON): client errors with fixed safe messages.
    const status = parserStatus(exception);
    if (status !== undefined) {
      const message = status === 413 ? 'Request body too large' : 'Malformed request';
      send(status, CODE_BY_STATUS[status] ?? 'bad_request', message);
      return;
    }

    // Anything else is a bug: log it, tell the client nothing beyond the request id.
    this.logger.error(`[${request_id}] unhandled error`, exception instanceof Error ? exception.stack : undefined);
    send(HttpStatus.INTERNAL_SERVER_ERROR, 'internal_error', 'Internal error');
  }
}
