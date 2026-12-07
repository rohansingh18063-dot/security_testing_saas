import { CanActivate, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isGithubConfigured, isGithubOAuthConfigured } from './github.config';

/**
 * The GitHub App variables are OPTIONAL as a group: the API boots without them (env.schema.ts), and every route that
 * needs the App answers 503 { error: { code: 'github_not_configured' } } until all of them are set.
 * The message is fixed and names no variable and no value. The global exception filter lets exactly this code
 * through on a 503 (every other 5xx body stays generic).
 */
export const GITHUB_NOT_CONFIGURED_CODE = 'github_not_configured';

export class GithubNotConfiguredException extends HttpException {
  constructor() {
    super({ code: GITHUB_NOT_CONFIGURED_CODE, message: 'GitHub integration is not configured' }, HttpStatus.SERVICE_UNAVAILABLE);
  }
}

@Injectable()
export class GithubConfiguredGuard implements CanActivate {
  canActivate(): boolean {
    if (!isGithubConfigured()) throw new GithubNotConfiguredException();
    return true;
  }
}

/**
 * Extra guard for the install/link flow only (install-url and callback): linking needs GitHub's OAuth-on-install
 * proof of ownership (GITHUB_CLIENT_ID + GITHUB_CLIENT_SECRET). Without them the answer is the same 503
 * github_not_configured. Browsing already linked installations is not affected.
 */
@Injectable()
export class GithubOAuthConfiguredGuard implements CanActivate {
  canActivate(): boolean {
    if (!isGithubOAuthConfigured()) throw new GithubNotConfiguredException();
    return true;
  }
}
