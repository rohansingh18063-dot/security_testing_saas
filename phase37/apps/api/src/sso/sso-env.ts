import { ConfigService } from '@nestjs/config';
import { ssoMasterKey } from './sso-crypto';

/**
 * Environment reads for the SSO module, in one place so the integration note lists exactly these.
 *  SSO_ENCRYPTION_KEY  32 random bytes, base64. Required once any org configures SSO.
 *  API_PUBLIC_URL      public origin of THIS API as the browser and IdP see it, https in production
 *                      (redirect URI = API_PUBLIC_URL + /v1/auth/sso/callback).
 *  WEB_ORIGIN          already in the env schema; where the callback sends the browser afterwards.
 */
export function ssoKey(config: ConfigService): Buffer {
  return ssoMasterKey(config.get<string>('SSO_ENCRYPTION_KEY'));
}

export function apiPublicUrl(config: ConfigService): string {
  const v = config.get<string>('API_PUBLIC_URL');
  if (!v) throw new Error('API_PUBLIC_URL is not set');
  return v.replace(/\/+$/, '');
}

export function redirectUri(config: ConfigService): string {
  return `${apiPublicUrl(config)}/v1/auth/sso/callback`;
}

export function webOrigin(config: ConfigService): string {
  return (config.get<string>('WEB_ORIGIN') ?? 'http://localhost:3000').replace(/\/+$/, '');
}
