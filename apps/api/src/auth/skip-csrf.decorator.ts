import { SetMetadata } from '@nestjs/common';

/** Reflector metadata key read by CsrfGuard. */
export const SKIP_CSRF_KEY = 'auth:skipCsrf';

/**
 * Marks a handler or controller as exempt from the double-submit-cookie CSRF check.
 * ONLY for routes that do not use the browser session cookie and authenticate by another
 * secret that a cross-site request cannot attach (e.g. the signed ingest job token header).
 * Never put it on a route that SessionGuard protects.
 */
export const SkipCsrf = (): MethodDecorator & ClassDecorator => SetMetadata(SKIP_CSRF_KEY, true);
