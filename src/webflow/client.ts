import { randomInt } from 'node:crypto';
import { LocalizedError } from '../i18n/error.js';

/**
 * The Webflow calls this app needs: OAuth (install, token exchange, revoke), the
 * token's details (sites it may use, the user who authorized it) and a small
 * HTTP client for the Data API v2. Which content endpoints are called is in
 * content.ts; see docs/DEVELOPER.md → Webflow APIs.
 *
 * Webflow's OAuth access tokens don't expire and come without a refresh token:
 * they stay valid until the app is removed from the site (or *Disconnect* revokes
 * them). A 401 therefore means the connection is gone (`webflowAuth`).
 */

export class WebflowError extends LocalizedError {
  constructor(
    message: string,
    code: string,
    options: { status?: number; detail?: string; params?: Record<string, string | number>; category?: string } = {},
  ) {
    super(message, code, options.params ?? {}, options.detail);
    this.name = 'WebflowError';
    this.status = options.status;
    this.category = options.category;
  }

  public readonly status?: number;
  /** Webflow's error code ("resource_not_found", "validation_error" …). */
  public readonly category?: string;
}

/** The OAuth token of one Webflow authorization (it doesn't expire). */
export interface Tokens {
  accessToken: string;
}

/** A locale of a Webflow site (Site settings → Localization). */
export interface Locale {
  /** Pages and components: `localeId`. */
  id: string;
  /** CMS items: `cmsLocaleId`. */
  cmsLocaleId: string;
  /** Webflow's tag ("en", "de-CH"), the app's language code in lower case ("de-ch"). */
  tag: string;
  displayName: string;
  primary: boolean;
  enabled: boolean;
  /** The locale's folder in addresses ("de-ch"), '' for the primary. */
  subdirectory: string;
}

/** A site the authorization covers. */
export interface Site {
  id: string;
  name: string;
  /** The site's short name (webflow.com/design/<shortName>). */
  shortName: string;
  /** Primary first, then the secondary locales. Empty: the site has no localization. */
  locales: Locale[];
}

/** What the token tells about the authorization. */
export interface Installation {
  /** The sites the user authorized the app for. */
  siteIds: string[];
  scopes: string[];
  /** The Webflow user who authorized the app ('' if Webflow didn't say). */
  userId: string;
  /** Their email address (only shown in the app, as *Started by*). */
  user: string;
}

export interface OAuthOptions {
  /** https://webflow.com (the authorization page and revoking). */
  appBase: string;
  /** https://api.webflow.com (tokens and the Data API). */
  apiBase: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  fetch?: typeof fetch;
}

/** Where to send the user to install the app (they pick the sites on Webflow's page). */
export function authorizeUrl(options: OAuthOptions, state: string): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    scope: options.scopes,
    state,
  });
  return `${options.appBase}/oauth/authorize?${query}`;
}

const timeout = () => AbortSignal.timeout(30_000);

async function call(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: timeout() });
  } catch (error) {
    const reason = (error as Error).message;
    throw new WebflowError(`Could not reach Webflow: ${reason}`, 'webflowUnreachable', { params: { reason } });
  }
}

/** Exchanges the install's code for a token and reads which sites and user it is for. */
export async function exchangeCode(options: OAuthOptions, code: string): Promise<{ tokens: Tokens; installation: Installation }> {
  const response = await call(options.fetch ?? fetch, `${options.apiBase}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: options.redirectUri,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string; message?: string };
  if (!response.ok || !data.access_token) {
    const detail = data.error_description || data.message || data.error || undefined;
    throw new WebflowError('Webflow did not grant access.', 'oauthFailed', { status: response.status, detail });
  }
  const tokens = { accessToken: data.access_token };
  return { tokens, installation: await introspect(options, tokens.accessToken) };
}

/** The sites and scopes of a token, and who authorized it (`GET /v2/token/introspect`, `…/authorized_by`). */
export async function introspect(options: Pick<OAuthOptions, 'apiBase' | 'fetch'>, accessToken: string): Promise<Installation> {
  const client = new WebflowClient({ apiBase: options.apiBase, tokens: { accessToken: async () => accessToken }, fetch: options.fetch });
  const info = await client.json<{
    authorization?: { scope?: string; authorizedTo?: { siteIds?: unknown[]; userIds?: unknown[] } };
  }>('GET', '/token/introspect');
  const siteIds = (info.authorization?.authorizedTo?.siteIds ?? []).map(String).filter(Boolean);
  if (siteIds.length === 0) throw new WebflowError('The authorization covers no site.', 'noSite');
  // Webflow sends the scopes comma-separated ("sites:read,pages:read").
  const scopes = (info.authorization?.scope ?? '').split(/[,\s]+/).filter(Boolean);
  let user = '';
  let userId = String(info.authorization?.authorizedTo?.userIds?.[0] ?? '');
  try {
    const who = await client.json<{ id?: string; email?: string }>('GET', '/token/authorized_by');
    user = who.email ?? '';
    userId = who.id ?? userId;
  } catch {
    // Without authorized_user:read the jobs just don't name who started them.
  }
  return { siteIds, scopes, userId, user };
}

/** Revokes the token (*Disconnect*): the app loses access to the sites of that authorization. */
export async function revokeToken(options: OAuthOptions, accessToken: string): Promise<void> {
  const response = await call(options.fetch ?? fetch, `${options.appBase}/oauth/revoke_authorization`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: options.clientId, client_secret: options.clientSecret, access_token: accessToken }),
  });
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new WebflowError(`Webflow answered with HTTP ${response.status}.`, 'webflowHttp', { status: response.status, params: { status: response.status } });
}

/** Gives the client the account's token, and hears when Webflow refused it (the app was removed). */
export interface TokenSource {
  accessToken(): Promise<string>;
  /** Called after a 401: the token is no longer valid. */
  refused?(): Promise<void>;
}

export interface WebflowClientOptions {
  /** https://api.webflow.com */
  apiBase: string;
  tokens: TokenSource;
  /** Injected for tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Retries after HTTP 429. Webflow limits requests per minute and site plan (60 on Starter and
 * Basic, 120 on CMS and Business) and answers with `Retry-After` (usually 60 seconds).
 */
const RATE_LIMIT_RETRIES = 4;
/** Longest wait for one retry. */
const MAX_RETRY_WAIT_MS = 65_000;

/** How long to wait before retry `attempt` (0-based): Webflow's Retry-After, else 2, 4, 8, 16 s with jitter. */
export function webflowRetryDelayMs(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter !== null ? Number(retryAfter) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(MAX_RETRY_WAIT_MS, seconds * 1000 + randomInt(500));
  return Math.min(MAX_RETRY_WAIT_MS, 2000 * 2 ** attempt + randomInt(500));
}

export class WebflowClient {
  private readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: WebflowClientOptions) {
    this.base = `${options.apiBase.replace(/\/+$/, '')}/v2`;
    this.fetchFn = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.request(method, path, body);
    if (response.status === 204) return {} as T;
    return (await response.json().catch(() => ({}))) as T;
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const token = await this.options.tokens.accessToken();
    let response: Response;
    for (let attempt = 0; ; ) {
      response = await call(this.fetchFn, this.base + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (response.status !== 429 || attempt >= RATE_LIMIT_RETRIES) break;
      await response.body?.cancel().catch(() => undefined);
      await this.sleep(webflowRetryDelayMs(attempt, response.headers.get('retry-after')));
      attempt++;
    }
    if (response.ok) return response;
    if (response.status === 401) await this.options.tokens.refused?.().catch(() => undefined);
    throw await webflowError(response);
  }
}

/** A WebflowError for a failed response; Webflow's own message is kept, untranslated. */
export async function webflowError(response: Response): Promise<WebflowError> {
  const status = response.status;
  const text = await response.text().catch(() => '');
  let detail = '';
  let category: string | undefined;
  try {
    const data = JSON.parse(text) as { message?: string; msg?: string; code?: string; details?: unknown[] };
    category = data.code;
    const more = (data.details ?? [])
      .map((d) => (typeof d === 'string' ? d : d && typeof d === 'object' ? String((d as { message?: unknown; param?: unknown }).message ?? JSON.stringify(d)) : ''))
      .filter((m) => m && m !== (data.message ?? data.msg));
    detail = [data.message ?? data.msg, ...more].filter(Boolean).join(' ');
  } catch {
    detail = text.replace(/<[^>]*>/g, '').trim();
  }
  detail = detail.slice(0, 300);
  const options = { status, detail: detail || undefined, params: { status }, category };
  if (status === 401) return new WebflowError('Webflow refused the connection. Connect Webflow again.', 'webflowAuth', options);
  if (status === 403) {
    // A scope the authorization doesn't have, or a feature the site's plan lacks.
    if (category === 'missing_scopes') return new WebflowError('Webflow refused the request: connect Webflow again to grant the app the access it needs.', 'webflowScopes', options);
    return new WebflowError('Webflow refused the request.', 'webflowForbidden', options);
  }
  if (status === 404) return new WebflowError('Not found in Webflow.', 'webflowNotFound', options);
  if (status === 429) return new WebflowError('Too many requests to Webflow.', 'webflowRateLimited', options);
  if (status >= 500) return new WebflowError('Webflow is currently unavailable.', 'webflowUnavailable', options);
  return new WebflowError(`Webflow answered with HTTP ${status}.`, 'webflowHttp', options);
}

const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** The site's name and locales (`GET /v2/sites/{site_id}`). */
export async function getSite(client: WebflowClient, siteId: string): Promise<Site> {
  const data = await client.json<{
    id?: string;
    displayName?: string;
    shortName?: string;
    locales?: { primary?: Record<string, unknown> | null; secondary?: Record<string, unknown>[] | null } | null;
  }>('GET', `/sites/${encodeURIComponent(siteId)}`);
  const locale = (raw: Record<string, unknown>, primary: boolean): Locale => ({
    id: str(raw.id),
    cmsLocaleId: str(raw.cmsLocaleId),
    tag: str(raw.tag).toLowerCase().replace(/_/g, '-'),
    displayName: str(raw.displayName),
    primary,
    enabled: raw.enabled !== false,
    subdirectory: str(raw.subdirectory),
  });
  const locales: Locale[] = [];
  if (data.locales?.primary) locales.push(locale(data.locales.primary, true));
  for (const raw of data.locales?.secondary ?? []) if (raw && str(raw.id)) locales.push(locale(raw, false));
  return { id: str(data.id) || siteId, name: str(data.displayName) || str(data.shortName) || siteId, shortName: str(data.shortName), locales };
}
