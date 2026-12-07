/**
 * GitHub App configuration, read from process.env at call time (same approach as ingest/job-token.ts and
 * worker-auth/worker-token.ts: plain functions outside DI, so tests and late .env loading work).
 *
 * Errors name the variable only, never its value (the private key and the secrets must not reach logs).
 * A missing/short value is a server misconfiguration: a plain Error (surfaces as a generic 500), never a 4xx.
 */

export interface GithubConfig {
  appId: string;
  appSlug: string;
  /** PEM text with real newlines (literal "\n" sequences from a one-line env value are expanded). */
  privateKeyPem: string;
  webhookSecret: string;
  stateSecret: string;
  /** No trailing slash. */
  apiBase: string;
}

const MIN_SECRET_LENGTH = 32;
const DEFAULT_API_BASE = 'https://api.github.com';

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${name} is not set`);
  return v;
}

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (typeof v !== 'string' || v.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} must be set to at least ${MIN_SECRET_LENGTH} characters`);
  }
  return v;
}

/**
 * The API base must be https. The only exception is a loopback host AND NODE_ENV === 'test'
 * (unit tests / a local GitHub stub may use http://localhost). Installation tokens and the App JWT are sent to
 * this URL, so a plain-http or attacker-chosen base would leak them.
 */
export function assertSafeApiBase(raw: string, nodeEnv: string | undefined): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('GITHUB_API_BASE is not a valid URL');
  }
  const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback && nodeEnv === 'test')) {
    throw new Error('GITHUB_API_BASE must use https');
  }
  // SSRF guard: outside tests an https base must be a DNS name, never loopback or an IP literal (metadata
  // endpoints, internal services). GitHub Enterprise Server by hostname still works.
  if (nodeEnv !== 'test' && (loopback || /^\[.*\]$/.test(u.hostname) || /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || !u.hostname.includes('.'))) {
    throw new Error('GITHUB_API_BASE must be a public DNS host name');
  }
  if (u.username || u.password || u.search || u.hash) {
    throw new Error('GITHUB_API_BASE must not carry credentials, a query or a fragment');
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** The five GitHub App variables that must be set together (GITHUB_API_BASE is optional, it has a default). */
export const GITHUB_APP_ENV_NAMES = [
  'GITHUB_APP_ID',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_WEBHOOK_SECRET',
  'GITHUB_STATE_SECRET',
] as const;

/** True only when the whole group is present. Reports nothing about values. */
export function isGithubConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return GITHUB_APP_ENV_NAMES.every((n) => typeof env[n] === 'string' && env[n]!.trim() !== '');
}

export function getGithubConfig(env: NodeJS.ProcessEnv = process.env): GithubConfig {
  const appId = required(env, 'GITHUB_APP_ID');
  if (!/^\d{1,20}$/.test(appId)) throw new Error('GITHUB_APP_ID must be numeric');
  const appSlug = required(env, 'GITHUB_APP_SLUG');
  if (!/^[A-Za-z0-9-]{1,100}$/.test(appSlug)) throw new Error('GITHUB_APP_SLUG has an invalid format');
  const privateKeyPem = required(env, 'GITHUB_APP_PRIVATE_KEY').replace(/\\n/g, '\n');
  return {
    appId,
    appSlug,
    privateKeyPem,
    webhookSecret: secret(env, 'GITHUB_WEBHOOK_SECRET'),
    stateSecret: secret(env, 'GITHUB_STATE_SECRET'),
    apiBase: assertSafeApiBase(env.GITHUB_API_BASE?.trim() || DEFAULT_API_BASE, env.NODE_ENV),
  };
}

/** Webhook verification needs only the webhook secret (works even if the private key is not configured). */
export function getWebhookSecret(env: NodeJS.ProcessEnv = process.env): string {
  return secret(env, 'GITHUB_WEBHOOK_SECRET');
}

export function getStateSecret(env: NodeJS.ProcessEnv = process.env): string {
  return secret(env, 'GITHUB_STATE_SECRET');
}

// ---------------------------------------------------------------- OAuth-on-install (installation ownership proof)

const DEFAULT_OAUTH_BASE = 'https://github.com';

/** Optional group: both must be set for the install/link flow to be available (D-2026-27, ownership proof). */
export const GITHUB_OAUTH_ENV_NAMES = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'] as const;

export function isGithubOAuthConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return GITHUB_OAUTH_ENV_NAMES.every((n) => typeof env[n] === 'string' && env[n]!.trim() !== '');
}

export interface GithubOAuthConfig {
  clientId: string;
  clientSecret: string;
  /** Where POST /login/oauth/access_token lives. No trailing slash. GITHUB_OAUTH_BASE overrides (same https rules). */
  oauthBase: string;
}

export function getGithubOAuthConfig(env: NodeJS.ProcessEnv = process.env): GithubOAuthConfig {
  const clientId = required(env, 'GITHUB_CLIENT_ID').trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(clientId)) throw new Error('GITHUB_CLIENT_ID has an invalid format');
  const clientSecret = required(env, 'GITHUB_CLIENT_SECRET').trim();
  return {
    clientId,
    clientSecret,
    oauthBase: assertSafeApiBase(env.GITHUB_OAUTH_BASE?.trim() || DEFAULT_OAUTH_BASE, env.NODE_ENV),
  };
}
