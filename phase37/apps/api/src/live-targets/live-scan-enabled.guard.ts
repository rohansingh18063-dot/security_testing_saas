import { CanActivate, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isLiveScanEnabled } from './live-targets.config';

/** 503 body code the web app maps to "Live scanning is switched off on this platform". */
export const LIVE_SCAN_DISABLED_CODE = 'live_scan_disabled';

export class LiveScanDisabledException extends HttpException {
  constructor() {
    super({ code: LIVE_SCAN_DISABLED_CODE, message: 'Live scanning is switched off' }, HttpStatus.SERVICE_UNAVAILABLE);
  }
}

/**
 * Route-level gate on FEATURE_LIVE_SCAN_ENABLED for actions that CAUSE outbound traffic or widen live access
 * (create target, verify ownership, opt-in). Reading state, revoking, and turning the kill switch ON are never
 * blocked by it: you must always be able to see and stop things. The authoritative gate is still
 * LiveGuardService.authorize(); this guard just fails early with a clear message.
 * NOTE: HttpExceptionFilter lets only specific 503 codes through with their body; the integrator adds
 * 'live_scan_disabled' next to 'github_not_configured' (see integration note), otherwise the body becomes generic.
 */
@Injectable()
export class LiveScanEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isLiveScanEnabled()) throw new LiveScanDisabledException();
    return true;
  }
}
