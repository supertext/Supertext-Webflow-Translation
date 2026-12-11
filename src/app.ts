import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { ApiKeyCheck } from 'supertext-sdk/v1';
import { MAX_BODY_BYTES, RateLimiter } from './auth/limits.js';
import { newSessionEpoch, SESSION_COOKIE, SESSION_DAYS, Sessions, STATE_COOKIE, type SessionUser } from './auth/session.js';
import { serverApiKey, usesClassicApi, type Config } from './config.js';
import { authorizeUrl, exchangeCode, getSite, revokeToken, WebflowClient, type OAuthOptions } from './webflow/client.js';
import { isKind, KINDS, MAX_LISTED, validItemId, type Kind } from './webflow/content.js';
import { TokenManager } from './webflow/tokens.js';
import { errorInfo, LocalizedError, type ErrorInfo } from './i18n/error.js';
import { localeFromRequest, translator, type Translator } from './i18n/index.js';
import { Reporting } from './reporting.js';
import { defaultAccount, type Account, type Store } from './store/store.js';
import { SupertextClient } from './supertext/client.js';
import { exportItem, importFile, MAX_UPLOAD_BYTES, tooLarge, type ImportResult } from './translation/files.js';
import { Catalog, filterRows, ITEM_FILTERS, type ItemFilter } from './translation/catalog.js';
import { jobItemIds, MAX_BATCH, siteLocales, startJob, type JobDeps } from './translation/jobs.js';
import { checkReview, handleWebhook, placeReview, quoteReview, type ReviewDeps } from './translation/reviews.js';
import { resolvedTarget, supertextCodeOf, supertextSource } from './translation/languages.js';
import { ConnectPage } from './views/connect.js';
import { JobPanel } from './views/job.js';
import { appUrl, type PageContext } from './views/layout.js';
import { KeyCheckMessage, keyCheckText, SettingsPage } from './views/settings.js';
import { ImportPage } from './views/import.js';
import { TranslatePage } from './views/translate.js';
import { HISTORY_OUTCOMES, HistoryPage, JobPage, type HistoryOutcome } from './views/history.js';
import { SitesPage } from './views/sites.js';

type ItemRowList = NonNullable<Parameters<typeof TranslatePage>[0]['list']>;

export interface AppDeps {
  config: Config;
  store: Store;
  /** Injected for tests. */
  fetch?: typeof fetch;
  /** Called with each job's (and background report's) completion promise (tests wait on it). */
  onJob?: (done: Promise<unknown>) => void;
  /** Injected for tests: the wait before a retry after Webflow's HTTP 429. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected for tests (the list's cache, rate limits). */
  now?: () => number;
}

/** Items per page on the Translate page (as many as one batch takes). */
const PAGE_SIZE = 50;

/** Everything the routes share. */
export function services(deps: AppDeps) {
  const { config } = deps;
  const oauth: OAuthOptions = {
    appBase: config.webflowAppBase,
    apiBase: config.webflowApiBase,
    clientId: config.webflowClientId,
    clientSecret: config.webflowClientSecret,
    redirectUri: `${config.appUrl}/oauth/callback`,
    scopes: config.webflowScopes,
    fetch: deps.fetch,
  };
  const tokens = new TokenManager(deps.store);
  const webflow = (account: Pick<Account, 'accountId'>) =>
    new WebflowClient({ apiBase: config.webflowApiBase, tokens: tokens.source(account), fetch: deps.fetch, sleep: deps.sleep });
  const supertext = (account: Account) =>
    new SupertextClient({
      apiKey: account.apiKey || serverApiKey(config, account.accountId, usesClassicApi(config, account)),
      classic: usesClassicApi(config, account),
      endpoint: config.supertextEndpoint || undefined,
      endpointV2: config.supertextEndpointV2 || undefined,
      // Languages with Translation review on go through the review service (see SupertextClient.forReview).
      reviewEndpoint: config.reviewUrl,
      fetch: deps.fetch,
    });
  const reporting = new Reporting({ config, store: deps.store, fetch: deps.fetch, onTask: deps.onJob });
  const catalog = new Catalog(deps.now);
  const jobDeps: JobDeps = {
    store: deps.store,
    webflow,
    supertext,
    // New versions: the Translate page's list is loaded again.
    onChanged: (accountId, kind) => catalog.forget(accountId, kind),
    onAuthenticationFailed: (account, status) => void reporting.inBackground(account, 'authenticationFailed', status),
  };
  const reviewDeps: ReviewDeps = { store: deps.store, webflow, supertext, appUrl: config.appUrl, now: deps.now };
  return { oauth, tokens, webflow, supertext, jobDeps, reviewDeps, reporting, catalog };
}

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';
/** Where browsers report what the policy blocked: Supertext Plugin Health. */
/** RFC 9116 security contact (/.well-known/security.txt). */
export function securityTxt(appUrl: string): string {
  return [
    'Contact: https://github.com/Supertext/Supertext-Webflow-Translation/security/advisories/new',
    'Contact: mailto:support@supertext.com',
    'Expires: 2027-11-28T00:00:00.000Z',
    'Preferred-Languages: en, de, fr, it',
    'Policy: https://github.com/Supertext/Supertext-Webflow-Translation/blob/main/SECURITY.md',
    ...(appUrl ? [`Canonical: ${appUrl}/.well-known/security.txt`] : []),
    '',
  ].join('\n');
}

export const CSP_REPORT_URL = 'https://pluginhealth.supertext.com/api/v1/csp-report';

/**
 * Only the app's own scripts, styles, fonts and images (and data: images: CSS icons). No inline scripts, no plugins, no other <base>, forms only to the app, and never inside
 * a frame.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // Violations go to Plugin Health's collector (CSP reports page; its developer guide → CSP reports).
  `report-uri ${CSP_REPORT_URL}`,
  'report-to csp',
].join('; ');

/**
 * `built`: the services to use, for a caller that needs them too (server.ts: the install check
 * uses the same Webflow clients).
 */
export function createApp(deps: AppDeps, built: ReturnType<typeof services> = services(deps)) {
  const { config, store } = deps;
  const app = new Hono();
  const sessions = new Sessions(config.sessionSecret || config.webflowClientSecret || 'local-development-only');
  const { oauth, webflow, jobDeps, reviewDeps, reporting, catalog } = built;
  /** Back-end requests that run the app's code: the reporter notices upgrades and changed keys (in the background). */
  const onRequest = (account: Account) => void reporting.inBackground(account, 'onRequest');
  const hasKey = (account: Account) => Boolean(account.apiKey || serverApiKey(config, account.accountId, usesClassicApi(config, account)));
  const secure = config.appUrl.startsWith('https://');
  // Over HTTPS the cookie names carry the browser-enforced prefixes (OWASP ASVS V3.3.1): __Host- (Secure,
  // Path=/, no Domain) for the session and language cookies, __Secure- for the OAuth state cookie (Path=/oauth).
  const sessionCookieName = secure ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
  const stateCookieName = secure ? `__Secure-${STATE_COOKIE}` : STATE_COOKIE;
  const localeCookieName = secure ? '__Host-st_locale' : 'st_locale';
  const configured = Boolean(config.webflowClientId && config.webflowClientSecret);
  /** The session cookie's flags, also when it is deleted (Log out, Disconnect, an ended session). */
  const sessionCookieOptions = { path: '/', httpOnly: true, sameSite: 'Lax', secure } as const;
  /** The OAuth state (only for /oauth) and the interface language: the page's script reads neither. */
  const stateCookieOptions = { path: '/oauth', httpOnly: true, sameSite: 'Lax', secure } as const;
  const localeCookieOptions = { path: '/', httpOnly: true, sameSite: 'Lax', secure } as const;
  /**
   * Before 1.6 the language cookie was the plain `st_locale`, which a browser keeps alongside
   * `__Host-st_locale` (same path) and sends first. Deleting the prefixed one would leave the old
   * value in charge for ever, so every write of the language also drops the cookie from before.
   */
  const dropLegacyLocaleCookie = (c: Context) => {
    if (secure) deleteCookie(c, 'st_locale', localeCookieOptions);
  };
  // Links into Webflow's Designer go to webflow.com, also when the authorization page is a stand-in.
  const editorBase = /^https:\/\/(eu\.)?webflow\.com$/.test(config.webflowAppBase) ? config.webflowAppBase : 'https://webflow.com';

  app.use('*', async (c, next) => {
    await next();
    c.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    c.header('Reporting-Endpoints', `csp="${CSP_REPORT_URL}"`);
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Content-Type-Options', 'nosniff');
    // Cross-origin isolation: the app loads nothing from other origins (no images from Webflow, unlike the
    // HubSpot app's Images tab), and nothing of it may be embedded or opened as another site's window.
    c.header('Cross-Origin-Embedder-Policy', 'require-corp');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    // The app needs no camera, microphone, location or other browser features.
    c.header('Permissions-Policy', PERMISSIONS_POLICY);
    // Browsers that saw the app over HTTPS never use plain HTTP for it again (for a year).
    if (secure) c.header('Strict-Transport-Security', 'max-age=31536000');
    // Pages show the account's live state: never from a cache (static files set their own, see
    // server.ts; a route that sets its own, like security.txt, keeps it).
    if (!c.req.path.startsWith('/static/') && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-cache, private');
  });

  // Request bodies: 1 MB, except the import (its own limit, MAX_UPLOAD_BYTES).
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.path === '/import') return next();
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_BODY_BYTES) return c.text('Request too large', 413);
    return bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.text('Request too large', 413) })(c, next);
  });

  // ?lang=de switches the interface language and remembers it.
  app.use('*', async (c, next) => {
    const lang = c.req.query('lang');
    if (lang && /^(en|de|fr|it)$/.test(lang)) {
      setCookie(c, localeCookieName, lang, { ...localeCookieOptions, maxAge: 365 * 86400 });
      dropLegacyLocaleCookie(c);
    } else if (secure) {
      // First request after the update: keep the language this browser chose before, under the new name.
      const legacy = getCookie(c, 'st_locale');
      if (legacy) {
        if (/^(en|de|fr|it)$/.test(legacy) && !getCookie(c, localeCookieName)) {
          setCookie(c, localeCookieName, legacy, { ...localeCookieOptions, maxAge: 365 * 86400 });
        }
        dropLegacyLocaleCookie(c);
      }
    }
    await next();
  });

  const tr = (c: Context): Translator => translator(localeFromRequest(c.req.raw));

  /** The connected account of this browser, if any. */
  const current = async (c: Context): Promise<{ account: Account; cookie: string; user: SessionUser } | undefined> => {
    const cookie = getCookie(c, sessionCookieName);
    const session = sessions.read(cookie);
    if (!session || !cookie) return undefined;
    const account = await store.getAccount(session.accountId);
    // Disconnect deletes the account and its epoch: earlier sessions end, also after connecting again.
    if (!account || !account.accessToken || !account.sessionEpoch || account.sessionEpoch !== session.epoch) return undefined;
    return { account, cookie, user: { userId: session.userId, user: session.user } };
  };

  const pageContext = (t: Translator, page: PageContext['page'], session?: { account: Account; cookie: string; user?: SessionUser }): PageContext => ({
    t,
    page,
    csrf: session ? sessions.csrf(session.cookie) : '',
    accountName: session?.account.accountName || session?.account.accountId,
    userName: session?.user?.user || undefined,
    otherSites: (session?.account.authorizedSites?.length ?? 0) > 1,
  });

  // Per account: Test connection 10 times a minute, starting translations 30 times a minute,
  // and at most MAX_RUNNING_JOBS translations running at once.
  const keyChecks = new RateLimiter(10, 60_000, deps.now);
  const jobStarts = new RateLimiter(30, 60_000, deps.now);
  const tooMany = (c: Context) =>
    c.json({ error: { ...errorInfo(new LocalizedError('Too many requests. Please wait a minute.', 'tooManyRequests')), message: tr(c).t('error.tooManyRequests') } }, 429);

  /** API calls: a session and the CSRF token in a header (POST). */
  const apiSession = async (c: Context, write: boolean) => {
    const session = await current(c);
    if (!session) return c.json({ error: { message: 'Session expired', code: 'session' } satisfies ErrorInfo }, 401);
    if (write && !sessions.checkCsrf(session.cookie, c.req.header('x-csrf-token'))) {
      return c.json({ error: { message: 'Session expired', code: 'session' } satisfies ErrorInfo }, 403);
    }
    return session;
  };

  app.get('/health', (c) => c.text('ok'));
  // Where to report a vulnerability (RFC 9116). Refresh Expires every year (the monthly security check reminds).
  app.get('/.well-known/security.txt', (c) =>
    c.text(securityTxt(config.appUrl), 200, { 'Cache-Control': 'public, max-age=86400' }),
  );

  app.get('/', async (c) => {
    const t = tr(c);
    const session = await current(c);
    if (!session) {
      // A cookie that no longer works: the session ended (after SESSION_DAYS, or the account was disconnected).
      const ended = Boolean(getCookie(c, sessionCookieName));
      if (ended) deleteCookie(c, sessionCookieName, sessionCookieOptions);
      const notice = c.req.query('denied')
        ? 'denied'
        : c.req.query('disconnected')
          ? 'disconnected'
          : c.req.query('loggedOut')
            ? 'loggedOut'
            : ended
              ? 'sessionEnded'
              : undefined;
      const error = /^[a-zA-Z]{1,40}$/.test(c.req.query('error') ?? '') ? c.req.query('error') : undefined;
      return c.html(
        page(
          ConnectPage({
            ctx: pageContext(t, 'connect'),
            notice,
            configured,
            error: error ? { message: error, code: error } : undefined,
          }),
        ),
      );
    }
    const { account } = session;
    onRequest(account);
    let error: ErrorInfo | undefined;
    // The site's languages: read from Webflow when the app doesn't know any yet (e.g. right after
    // connecting, or once someone added languages in Webflow and opens the page again).
    if (account.locales.filter((locale) => !locale.primary).length === 0) {
      await siteLocales(jobDeps, account).catch((caught: unknown) => {
        if (!(caught instanceof LocalizedError && caught.code === 'noLocalization')) error = errorInfo(caught);
      });
    }
    const noLocalization = !error && account.locales.filter((locale) => !locale.primary).length === 0;
    const requested = c.req.query('kind') ?? '';
    const kind: Kind = isKind(requested) ? requested : 'page';
    const query = (c.req.query('q') ?? '').trim().slice(0, 100);
    const requestedFilter = c.req.query('show') as ItemFilter | undefined;
    const filter: ItemFilter = requestedFilter && ITEM_FILTERS.includes(requestedFilter) ? requestedFilter : 'all';
    let rows: ItemRowList | undefined;
    if (account.targets.length > 0 && !error) {
      try {
        const list = await catalog.rows(webflow(account), store, account, kind, c.req.query('refresh') === '1');
        const matching = filterRows(list.rows, account.targets, query, filter);
        const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
        const pageNumber = Math.min(pages, Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1));
        rows = {
          rows: matching.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE),
          matching: matching.length,
          total: list.rows.length,
          counts: Object.fromEntries(
            ITEM_FILTERS.map((each) => [each, filterRows(list.rows, account.targets, query, each).length]),
          ) as Record<ItemFilter, number>,
          complete: list.complete,
          page: pageNumber,
          pages,
        };
      } catch (caught) {
        console.error('Supertext: could not load the Webflow content', caught);
        error = errorInfo(caught);
      }
    }
    const history = await store.recentJobs(account.accountId, 6);
    // `?job=`: the job that just finished (the page reloads with it), else the latest of this kind.
    const asked = /^[\w-]{1,64}$/.test(c.req.query('job') ?? '') ? await store.getJob(account.accountId, c.req.query('job')!) : undefined;
    const latest = asked ?? (await store.findJobs(account.accountId, { kind, limit: 1, offset: 0 })).jobs[0];
    // Checked: `?item=`, or the items of the job the page reloaded with (never just the latest job's).
    const selected = c.req.query('item') ? [c.req.query('item') as string] : asked?.kind === kind ? jobItemIds(asked) : [];
    return c.html(
      page(
        TranslatePage({
          ctx: pageContext(t, 'translate', session),
          account,
          hasKey: hasKey(account),
          reviews: hasKey(account) && !usesClassicApi(config, account),
          kinds: KINDS,
          kind,
          list: rows,
          query,
          filter,
          maxBatch: MAX_BATCH,
          maxListed: MAX_LISTED,
          selected,
          job: latest,
          history: history.filter((job) => job.id !== latest?.id).slice(0, 5),
          error,
          noLocalization,
          appBase: editorBase,
        }),
      ),
    );
  });

  // --- OAuth -----------------------------------------------------------------

  app.get('/oauth/start', (c) => {
    if (!configured) return c.redirect('/?error=notConfigured', 302);
    const { state, cookie } = sessions.state();
    setCookie(c, stateCookieName, cookie, { ...stateCookieOptions, maxAge: 600 });
    return c.redirect(authorizeUrl(oauth, state), 302);
  });

  app.get('/oauth/callback', async (c) => {
    const stateCookie = getCookie(c, stateCookieName);
    deleteCookie(c, stateCookieName, stateCookieOptions);
    if (c.req.query('error')) return c.redirect('/?denied=1', 302);
    const code = c.req.query('code');
    if (!code || !sessions.checkState(stateCookie, c.req.query('state'))) return c.redirect('/?error=session', 302);
    try {
      const { tokens, installation } = await exchangeCode(oauth, code);
      const user: SessionUser = { userId: installation.userId, user: installation.user };
      // One account per site of the authorization, all with the same token.
      const connected: Account[] = [];
      for (const siteId of installation.siteIds) {
        const existing = await store.getAccount(siteId);
        const account: Account = {
          // New sites start on the Classic API (the default until the platform API keeps links reliably).
          ...(existing ?? { ...defaultAccount(siteId), classicApi: true }),
          scopes: installation.scopes,
          authorizedSites: installation.siteIds,
          sessionEpoch: existing?.sessionEpoch || newSessionEpoch(),
        };
        await store.saveAccount(account);
        await store.saveTokens(siteId, tokens);
        try {
          // Name, short name and languages; a new site translates into all its languages to begin with.
          const site = await getSite(webflow(account), siteId);
          const primary = site.locales.find((locale) => locale.primary);
          Object.assign(account, {
            accountName: site.name,
            siteShortName: site.shortName,
            locales: site.locales,
            sourceLanguage: primary?.tag ?? account.sourceLanguage,
          });
          if (!existing) account.targets = site.locales.filter((locale) => !locale.primary).map((locale) => locale.tag);
          await store.saveAccount(account);
        } catch (error) {
          console.warn('Supertext: site %s: details not read:', siteId, error instanceof Error ? error.message : error);
        }
        connected.push(account);
      }
      console.log(`Supertext: Webflow sites ${installation.siteIds.join(', ')} connected (Webflow user ${installation.userId || '?'})`);
      const first = connected[0];
      setCookie(c, sessionCookieName, sessions.create(first.accountId, first.sessionEpoch!, user), {
        ...sessionCookieOptions,
        maxAge: SESSION_DAYS * 86400,
      });
      if (connected.length > 1) return c.redirect('/sites', 302);
      return c.redirect(first.targets.length > 0 ? '/' : '/settings', 302);
    } catch (error) {
      console.error('Supertext: OAuth failed', error);
      return c.redirect(`/?error=${encodeURIComponent(errorInfo(error).code ?? 'oauthFailed')}`, 302);
    }
  });

  // --- Sites of the authorization ---------------------------------------------------

  /** The sites the session may switch to: those of its authorization that are connected with the same token. */
  const siblings = async (account: Account): Promise<Account[]> => {
    const result: Account[] = [];
    for (const id of account.authorizedSites ?? [account.accountId]) {
      const other = id === account.accountId ? account : await store.getAccount(id);
      if (other && other.accessToken && other.accessToken === account.accessToken) result.push(other);
    }
    return result;
  };

  app.get('/sites', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    const sites = await siblings(session.account);
    return c.html(
      page(
        SitesPage({
          ctx: { ...pageContext(tr(c), 'sites', session), otherSites: false },
          current: session.account.accountId,
          sites: sites.map((site) => ({ id: site.accountId, name: site.accountName || site.accountId })),
        }),
      ),
    );
  });

  app.get('/sites/:id', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    const target = (await siblings(session.account)).find((site) => site.accountId === c.req.param('id'));
    if (!target || !target.sessionEpoch) return c.redirect('/sites', 302);
    setCookie(c, sessionCookieName, sessions.create(target.accountId, target.sessionEpoch, session.user), {
      ...sessionCookieOptions,
      maxAge: SESSION_DAYS * 86400,
    });
    return c.redirect(target.targets.length > 0 ? '/' : '/settings', 302);
  });

  // Log out: only this browser; the account stays connected for the others.
  app.post('/logout', async (c) => {
    const session = await current(c);
    const form = await c.req.parseBody();
    if (session && !sessions.checkCsrf(session.cookie, String(form.csrf ?? ''))) return c.redirect('/?error=session', 303);
    deleteCookie(c, sessionCookieName, sessionCookieOptions);
    // The browser forgets what it cached and stored for the app (OWASP ASVS V14.3.1); the language cookie stays.
    c.header('Clear-Site-Data', '"cache", "storage"');
    return c.redirect('/?loggedOut=1', 303);
  });

  app.post('/disconnect', async (c) => {
    const session = await current(c);
    const form = await c.req.parseBody();
    if (session && sessions.checkCsrf(session.cookie, String(form.csrf ?? ''))) {
      const { account } = session;
      // The other sites of the authorization lose the token too: they read as disconnected
      // (their data goes after DELETE_AFTER_DAYS unless they connect again).
      for (const other of await siblings(account)) if (other.accountId !== account.accountId) await store.saveTokens(other.accountId, null);
      // Revoke the token in Webflow; the data here is deleted either way.
      await revokeToken(oauth, account.accessToken).catch((error) =>
        console.warn('Supertext: Webflow site %s: revoking the token failed:', account.accountId, error instanceof Error ? error.message : error),
      );
      await store.deleteAccount(account.accountId);
      console.log(`Supertext: Webflow site ${account.accountId} disconnected; its data was deleted.`);
    }
    deleteCookie(c, sessionCookieName, sessionCookieOptions);
    // The browser forgets what it cached and stored for the app (OWASP ASVS V14.3.1); the language cookie stays.
    c.header('Clear-Site-Data', '"cache", "storage"');
    return c.redirect('/?disconnected=1', 303);
  });

  // --- Jobs --------------------------------------------------------------------

  app.post('/api/jobs', async (c) => {
    const session = await apiSession(c, true);
    if (session instanceof Response) return session;
    const { account } = session;
    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: string;
      itemId?: string;
      itemIds?: string[];
      languages?: string[];
      overwrite?: boolean;
    };
    const languages = (body.languages ?? []).filter((code) => typeof code === 'string' && account.targets.includes(code));
    const kind = typeof body.kind === 'string' && isKind(body.kind) ? body.kind : undefined;
    // `itemIds` (a batch), or `itemId` (one item, as before 1.4).
    const requested = Array.isArray(body.itemIds) ? body.itemIds : body.itemId !== undefined ? [body.itemId] : [];
    // Refuse an ID that isn't one; duplicates are dropped (JobRequest.itemIds), not an error.
    const valid = requested.filter((id): id is string => typeof id === 'string' && kind !== undefined && validItemId(kind, id));
    const itemIds = [...new Set(valid)];
    if (!kind || itemIds.length === 0 || valid.length !== requested.length || languages.length === 0) {
      return c.json({ error: { message: 'Select an item and at least one language.', code: 'select' } }, 400);
    }
    if (itemIds.length > MAX_BATCH) {
      return c.json({ error: errorInfo(new LocalizedError(`Select at most ${MAX_BATCH} items.`, 'tooMany', { max: MAX_BATCH })) }, 400);
    }
    if (!hasKey(account)) {
      return c.json({ error: errorInfo(new LocalizedError('No Supertext API key configured.', 'noApiKey')) }, 400);
    }
    if (!jobStarts.take(account.accountId)) return tooMany(c);
    onRequest(account);
    const started = await startJob(jobDeps, {
      accountId: account.accountId,
      kind,
      itemIds,
      languages,
      overwrite: Boolean(body.overwrite),
      startedBy: session.user.user || (session.user.userId ? `#${session.user.userId}` : undefined),
    }).catch((error: unknown) => (error instanceof LocalizedError && error.code === 'tooManyRequests' ? null : Promise.reject(error)));
    if (!started) return tooMany(c);
    const { job, done } = started;
    deps.onJob?.(done);
    return c.json({ id: job.id });
  });

  // --- Reviewed translation (platform API) -------------------------------------------

  /** Who is ordering: the Webflow login of the session. */
  const sessionUser = (user: SessionUser) => user.user || (user.userId ? `#${user.userId}` : '');

  app.post('/api/reviews/quote', async (c) => {
    const session = await apiSession(c, true);
    if (session instanceof Response) return session;
    const { account } = session;
    const body = (await c.req.json().catch(() => ({}))) as { kind?: string; itemIds?: unknown; languages?: unknown; briefing?: unknown };
    const kind = typeof body.kind === 'string' && isKind(body.kind) ? body.kind : undefined;
    const itemIds = Array.isArray(body.itemIds) && kind ? body.itemIds.filter((id): id is string => typeof id === 'string' && validItemId(kind, id)) : [];
    const languages = Array.isArray(body.languages) ? body.languages.filter((code): code is string => typeof code === 'string' && account.targets.includes(code)) : [];
    if (!kind || itemIds.length === 0 || languages.length === 0) {
      return c.json({ error: { message: 'Select an item and at least one language.', code: 'select' } }, 400);
    }
    if (!hasKey(account)) return c.json({ error: errorInfo(new LocalizedError('No Supertext API key configured.', 'noApiKey')) }, 400);
    if (!jobStarts.take(account.accountId)) return tooMany(c);
    onRequest(account);
    const t = tr(c);
    try {
      const quote = await quoteReview(reviewDeps, account, {
        kind,
        itemIds,
        languages,
        briefing: typeof body.briefing === 'string' ? body.briefing : undefined,
        user: sessionUser(session.user),
      });
      const price = new Intl.NumberFormat(t.locale, { style: 'currency', currency: quote.currency || 'CHF' }).format(quote.price);
      const due = new Intl.DateTimeFormat(t.locale, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(quote.due));
      return c.json({
        token: quote.token,
        summary: t.t('review.price', { price, words: String(quote.words), service: t.t(typeof body.briefing === 'string' && body.briefing.trim() ? 'review.serviceOptimised' : 'review.serviceExpert'), due }),
        orderLabel: t.t('review.order', { price }),
        skipped: quote.skipped.map((s) => t.t('review.skipped', { name: s.name, reason: t.error({ code: s.reason, message: s.reason }) })),
      });
    } catch (error) {
      const info = errorInfo(error);
      return c.json({ error: { ...info, message: t.error(info) } }, 400);
    }
  });

  app.post('/api/reviews', async (c) => {
    const session = await apiSession(c, true);
    if (session instanceof Response) return session;
    const { account } = session;
    const body = (await c.req.json().catch(() => ({}))) as { token?: unknown };
    const t = tr(c);
    try {
      const { reviews, errors } = await placeReview(reviewDeps, account, typeof body.token === 'string' ? body.token : '', sessionUser(session.user));
      return c.json({
        ordered: reviews.length,
        message: reviews.length > 0 ? t.t('review.orderedMessage') : '',
        errors: errors.map((e) => t.error(e)),
      });
    } catch (error) {
      const info = errorInfo(error);
      return c.json({ error: { ...info, message: t.error(info) } }, 400);
    }
  });

  // Supertext's webhook: a reviewed translation was delivered (or failed). Signed per account.
  app.post('/webhooks/reviews/:accountId', async (c) => {
    const accountId = c.req.param('accountId');
    if (!/^[a-f0-9]{24}$/i.test(accountId)) return c.text('Not found', 404);
    const raw = await c.req.text();
    const status = await handleWebhook(reviewDeps, accountId, c.req.raw.headers, raw, (account, review) => {
      const done = checkReview(reviewDeps, account, review).catch((error: unknown) => {
        console.error('Supertext: reviewed translation not written', error instanceof Error ? error.message : error);
      });
      deps.onJob?.(done);
      return done;
    });
    return c.text(status === 200 ? 'ok' : 'no', status as 200 | 401 | 404);
  });

  // History → Update status: checks every open reviewed translation (no webhook, or a missed call).
  app.post('/reviews/check', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 303);
    const form = await c.req.parseBody();
    if (!sessions.checkCsrf(session.cookie, String(form.csrf ?? ''))) return c.redirect('/?error=session', 303);
    let failed = false;
    for (const review of await store.reviews(session.account.accountId, 200)) {
      if (review.status !== 'ordered') continue;
      await checkReview(reviewDeps, session.account, review).catch(() => {
        failed = true;
      });
    }
    return c.redirect(appUrl('/history', { reviews: failed ? 'error' : 'checked' }) + '#reviews', 303);
  });

  app.get('/api/jobs/:id', async (c) => {
    const session = await apiSession(c, false);
    if (session instanceof Response) return session;
    const job = await store.getJob(session.account.accountId, c.req.param('id'));
    if (!job) return c.json({ error: { message: 'Not found', code: 'notFound' } }, 404);
    const html = (await JobPanel({ t: tr(c), job, site: session.account.siteShortName || session.account.accountId, appBase: editorBase })).toString();
    return c.json({ status: job.status, html });
  });

  app.post('/api/test', async (c) => {
    const session = await apiSession(c, true);
    if (session instanceof Response) return session;
    const t = tr(c);
    if (!keyChecks.take(session.account.accountId)) return c.json({ ok: false, message: t.t('error.tooManyRequests') }, 429);
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string; classicApi?: boolean };
    const typed = body.apiKey?.trim() ?? '';
    const saved = reporting.apiKey(session.account);
    const savedClassic = usesClassicApi(config, session.account);
    // The checkbox as it is on the page (it may not be saved yet).
    const classic = typeof body.classicApi === 'boolean' ? body.classicApi : savedClassic;
    let check: ApiKeyCheck | null;
    if ((!typed || typed === saved) && classic === savedClassic) {
      // The saved key: the same check as after saving, stored and reported when its status changed.
      check = (await reporting.run(session.account, 'testConnection'))?.check ?? null;
    } else {
      // A key typed (or the Classic API changed) but not saved yet: only checked, nothing stored or reported.
      const key = typed || session.account.apiKey || serverApiKey(config, session.account.accountId, classic);
      check = key
        ? await new SupertextClient({
            apiKey: key,
            classic,
            endpoint: config.supertextEndpoint || undefined,
            endpointV2: config.supertextEndpointV2 || undefined,
            fetch: deps.fetch,
          })
            .checkApiKey()
            .catch(() => null)
        : { status: 'missing', checkedAt: new Date().toISOString().slice(0, 19) + 'Z', httpStatus: null, errorCode: null, fingerprint: '' };
    }
    if (!check) return c.json({ ok: false, message: t.t('keyCheck.error', { status: '?' }) });
    return c.json({
      ok: check.status === 'ok',
      message: keyCheckText(t, check),
      html: (await KeyCheckMessage({ t, check })).toString(),
    });
  });

  // --- Translation files ------------------------------------------------------

  // Export for translation (from the Translate page): the item's texts as XLIFF 1.2 or HTML. No API key needed.
  app.post('/api/export', async (c) => {
    const session = await apiSession(c, true);
    if (session instanceof Response) return session;
    const { account } = session;
    const body = (await c.req.json().catch(() => ({}))) as { kind?: string; itemId?: string; languages?: string[]; format?: string };
    const languages = (body.languages ?? []).filter((code) => typeof code === 'string' && account.targets.includes(code));
    const kind = typeof body.kind === 'string' && isKind(body.kind) ? body.kind : undefined;
    if (!kind || typeof body.itemId !== 'string' || !validItemId(kind, body.itemId) || languages.length === 0) {
      return c.json({ error: { message: 'Select an item and at least one language.', code: 'select' } }, 400);
    }
    try {
      const file = await exportItem(jobDeps, account, { kind, itemId: body.itemId, languages, format: body.format === 'html' ? 'html' : 'xliff' });
      return new Response(file.body, {
        headers: {
          'Content-Type': file.contentType,
          'Content-Disposition': `attachment; filename="${file.filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    } catch (error) {
      if (!(error instanceof LocalizedError)) console.error('Supertext: export failed', error);
      const t = tr(c);
      const info = errorInfo(error);
      return c.json({ error: { ...info, message: t.error(info) } }, 400);
    }
  });

  // Import translation: its own page (one file, at most 10 MB, read in memory and never stored).
  const importPage = (c: Context, session: { account: Account; cookie: string }, extra: { results?: ImportResult[]; error?: ErrorInfo } = {}) =>
    c.html(
      page(
        ImportPage({
          ctx: pageContext(tr(c), 'import', session),
          account: session.account,
          appBase: editorBase,
          ...extra,
        }),
      ),
      extra.error ? 400 : 200,
    );

  app.get('/import', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    onRequest(session.account);
    return importPage(c, session);
  });

  app.post('/import', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 303);
    try {
      const raw = await readLimited(c.req.raw, MAX_UPLOAD_BYTES + 64 * 1024);
      const form = await new Request(c.req.url, { method: 'POST', headers: { 'content-type': c.req.header('content-type') ?? '' }, body: raw }).formData();
      if (!sessions.checkCsrf(session.cookie, String(form.get('csrf') ?? ''))) return c.redirect('/?error=session', 303);
      const file = form.get('file');
      if (!file || typeof file === 'string' || file.size === 0) {
        throw new LocalizedError('Choose a file.', 'fileMissing');
      }
      if (file.size > MAX_UPLOAD_BYTES) throw tooLarge();
      const results = await importFile(jobDeps, session.account, {
        content: await file.text(),
        includeChanged: form.get('includeChanged') === '1',
        overwrite: form.get('overwrite') === '1',
      });
      // The Translate page's list caches the versions each item has: an import changes them.
      for (const kind of new Set(results.map((r) => r.kind).filter((kind): kind is Kind => Boolean(kind)))) {
        catalog.forget(session.account.accountId, kind);
      }
      return importPage(c, session, { results });
    } catch (error) {
      if (!(error instanceof LocalizedError)) console.error('Supertext: import failed', error);
      return importPage(c, session, { error: errorInfo(error) });
    }
  });

  const PER_PAGE = 50;

  // History: every translation of the account, 50 per page, by kind and outcome.
  app.get('/history', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    const t = tr(c);
    const { account } = session;
    const requested = c.req.query('kind') ?? '';
    const kind = isKind(requested) ? requested : undefined;
    const outcomeQuery = c.req.query('outcome') as HistoryOutcome | undefined;
    const outcome: HistoryOutcome = outcomeQuery && HISTORY_OUTCOMES.includes(outcomeQuery) ? outcomeQuery : 'all';
    const query = { kind, outcome: outcome === 'all' ? undefined : outcome };
    const first = await store.findJobs(account.accountId, { ...query, limit: 0, offset: 0 });
    const pages = Math.max(1, Math.ceil(first.total / PER_PAGE));
    const pageNumber = Math.min(pages, Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1));
    const { jobs, total } = await store.findJobs(account.accountId, { ...query, limit: PER_PAGE, offset: (pageNumber - 1) * PER_PAGE });
    const reviews = await store.reviews(account.accountId, 50);
    // Reviewed translations: shown with the platform API, or once there are any.
    const reviewsShown = reviews.length > 0 || (hasKey(account) && !usesClassicApi(config, account));
    const reviewsFlag = c.req.query('reviews');
    return c.html(
      page(
        HistoryPage({
          ctx: pageContext(t, 'history', session),
          kinds: KINDS,
          kind,
          outcome,
          jobs,
          total,
          page: pageNumber,
          pages,
          reviews: reviewsShown ? reviews : undefined,
          reviewsChecked: reviewsFlag === 'checked' || reviewsFlag === 'error' ? reviewsFlag : undefined,
        }),
      ),
    );
  });

  app.get('/history/:id', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    const job = await store.getJob(session.account.accountId, c.req.param('id'));
    if (!job) return c.redirect('/history', 302);
    return c.html(page(JobPage({ ctx: pageContext(tr(c), 'history', session), account: session.account, job, appBase: editorBase })));
  });

  // --- Settings ----------------------------------------------------------------

  app.get('/settings', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 302);
    const t = tr(c);
    onRequest(session.account);
    // The site's languages as they are in Webflow now (shown as the targets to choose from).
    await siteLocales(jobDeps, session.account).catch(() => undefined);
    const otherSites = (await siblings(session.account))
      .filter((site) => site.accountId !== session.account.accountId)
      .map((site) => ({ id: site.accountId, name: site.accountName || site.accountId }));
    return c.html(
      page(
        SettingsPage({
          ctx: pageContext(t, 'settings', session),
          account: session.account,
          serverKey: Boolean(serverApiKey(config, session.account.accountId, usesClassicApi(config, session.account))),
          classicApi: usesClassicApi(config, session.account),
          reportsEnabled: reporting.enabled(session.account),
          reportsFixed: reporting.fixedByEnvironment,
          saved: c.req.query('saved') === '1',
          configResult: (['sent', 'off', 'failed'] as const).find((r) => r === c.req.query('config')),
          invalidCodes: c.req.query('invalid') || undefined,
          otherSites,
          review: config.reviewUrl !== '',
          uiLanguage: (() => {
            const chosen = getCookie(c, localeCookieName) ?? '';
            return /^(en|de|fr|it)$/.test(chosen) ? (chosen as 'en' | 'de' | 'fr' | 'it') : 'auto';
          })(),
        }),
      ),
    );
  });

  app.post('/settings', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 303);
    const form = await c.req.parseBody({ all: true });
    const field = (name: string) => {
      const value = form[name];
      return String(Array.isArray(value) ? value[0] : (value ?? ''));
    };
    if (!sessions.checkCsrf(session.cookie, field('csrf'))) return c.redirect('/?error=session', 303);
    const account = { ...session.account };

    const apiKey = field('apiKey').trim();
    account.classicApi = field('classicApi') === '1';
    // Removing the key also removes one that can't be decrypted (saveAccount keeps that otherwise).
    if (field('removeKey') === '1') {
      account.apiKey = '';
      account.apiKeyUnreadable = false;
    }
    if (apiKey) account.apiKey = apiKey;
    const tone = field('tone');
    account.tone = tone === 'more' || tone === 'less' ? tone : 'default';
    account.translateUrls = field('translateUrls') === '1';
    account.publishTranslations = field('publishTranslations') === '1';
    // Languages: only the site's secondary locales (the primary is set in Webflow).
    const secondary = new Set(account.locales.filter((locale) => !locale.primary).map((locale) => locale.tag));
    const isLanguage = (code: string) => secondary.has(code) || code === account.sourceLanguage;
    const chosen = form.target === undefined ? [] : Array.isArray(form.target) ? form.target : [form.target];
    account.targets = [...new Set(chosen.map(String))].filter((code) => secondary.has(code));
    const invalid: string[] = [];
    const codes: Record<string, string> = {};
    for (const [name, value] of Object.entries(form)) {
      if (!name.startsWith('code:')) continue;
      const code = String(Array.isArray(value) ? value[0] : value).trim();
      if (!code) continue;
      const language = name.slice(5);
      const exact = supertextCodeOf(code);
      if (isLanguage(language) && exact) codes[language] = exact;
      else invalid.push(code);
    }
    account.languageCodes = codes;
    // Translation review per language (the column is only shown while a review service is set).
    if (config.reviewUrl) {
      const review = form.review === undefined ? [] : Array.isArray(form.review) ? form.review : [form.review];
      account.reviewLanguages = [...new Set(review.map(String))].filter((code) => secondary.has(code));
    }
    if (!reporting.fixedByEnvironment) account.versionReports = field('versionReports') === '1';

    // The interface language belongs to this browser (each colleague picks their own), not to the account.
    const uiLanguage = field('uiLanguage');
    if (/^(en|de|fr|it)$/.test(uiLanguage)) {
      setCookie(c, localeCookieName, uiLanguage, { ...localeCookieOptions, maxAge: 365 * 86400 });
      dropLegacyLocaleCookie(c);
    } else if (uiLanguage === 'auto') {
      deleteCookie(c, localeCookieName, localeCookieOptions);
      dropLegacyLocaleCookie(c);
    }

    await store.saveAccount(account);
    // The automatic API key check (shown on the settings page) and the settings_saved report.
    await reporting.run(account, 'afterSettingsSaved');
    return c.redirect(appUrl('/settings', { saved: '1', invalid: invalid.join(', ') || undefined }), 303);
  });

  // "Send configuration to Supertext": the account's language mapping, for Supertext support.
  app.post('/settings/configuration', async (c) => {
    const session = await current(c);
    if (!session) return c.redirect('/', 303);
    const form = await c.req.parseBody();
    if (!sessions.checkCsrf(session.cookie, String(form.csrf ?? ''))) return c.redirect('/?error=session', 303);
    const account = session.account;
    let outcome: 'sent' | 'off' | 'failed' = 'off';
    if (reporting.enabled(account)) {
      const languages = [
        ...(account.sourceLanguage ? [{ code: account.sourceLanguage, supertext: supertextSource(account.sourceLanguage, account.languageCodes) || null }] : []),
        ...account.targets.map((code) => ({ code, supertext: resolvedTarget(code, account.languageCodes) })),
      ];
      const result = await reporting.sendConfiguration(account, languages);
      outcome = result?.sent ? 'sent' : 'failed';
    }
    return c.redirect(appUrl('/settings', { config: outcome }), 303);
  });

  return app;
}

/** The request body, refused (`fileTooLarge`) when the Content-Length or the body itself is larger than `limit`. */
async function readLimited(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get('content-length') ?? '0') > limit) throw tooLarge();
  if (!request.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** A full HTML page from a JSX element. */
async function page(element: { toString(): string | Promise<string> }): Promise<string> {
  return `<!doctype html>\n${await element.toString()}`;
}
