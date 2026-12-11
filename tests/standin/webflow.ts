import { LOCALES, SECOND_SITE_ID, seed, SITE_ID, SITE_NAME, SITE_SHORT_NAME, type SeedLocale } from './seed.js';

/**
 * A stand-in for the Webflow calls the app makes: OAuth (authorization page, token, revoke), the
 * token's details, and the Data API v2 for sites, pages (metadata and DOM), components (DOM and
 * properties) and CMS collections and items, with the sample site of seed.ts. Behaves like
 * Webflow where the app depends on it (docs/DEVELOPER.md → Webflow APIs):
 *
 * - tokens don't expire; a revoked token gets 401 `not_authorized`;
 * - pages and components are written in secondary locales only (the primary gets 400), and a text
 *   node's HTML must keep the original's tags (else the node is listed in `errors`, HTTP 200);
 * - a page's slug in a secondary locale is ignored unless `advancedLocalization()`;
 * - a CMS item has a variant only in the locales it was created in: `PATCH /items` for a locale
 *   without one is refused, `POST /items/insert` with an existing variant gets 400;
 * - `rateLimit(n)` answers the next n API calls with 429 and `Retry-After`.
 *
 * Not covered: anything the app doesn't call.
 */

type Item = Record<string, unknown> & { id: string };
type Node = Record<string, unknown> & { id: string; type: string };

export interface WebflowStandin {
  handle(request: Request): Promise<Response>;
  /** Every API request (method, path with query, body) after OAuth. */
  requests: { method: string; path: string; body?: unknown }[];
  /** The user who authorizes next. */
  user: { id: string; email: string };
  /** The sites the next authorization covers (the sample site by default). */
  authorizeSites: string[];
  /** Revokes every token (as removing the app in Webflow does). */
  revoke(): void;
  /** Page content written into a locale (tag, e.g. "de-CH"): node ID → the update, and the metadata. */
  pageLocale(pageId: string, tag: string): { nodes: Record<string, Record<string, unknown>>; meta: Record<string, unknown> };
  /** Component content written into a locale: node updates and property values. */
  componentLocale(componentId: string, tag: string): { nodes: Record<string, Record<string, unknown>>; properties: Record<string, string> };
  /** A CMS item's variant in a locale, or undefined. */
  variant(collectionId: string, itemId: string, tag: string): Item | undefined;
  /** CMS variants published: `<item ID>:<cmsLocaleId>`. */
  published: string[];
  /** Pages: localized slugs are written (Localization Advanced / Enterprise). */
  advancedLocalization(): void;
  /** Removes the site's secondary locales (a site without Localization). */
  withoutLocalization(): void;
  /** The next `times` API calls get HTTP 429 with `Retry-After: retryAfter` seconds. */
  rateLimit(times: number, retryAfter?: number): void;
  /** Answers the next calls about an ID (page, component, item) with a status. */
  failItem(id: string, status: number, times?: number): void;
  /** Changes the primary content of a page's text node (an editor's change in the Designer). */
  editNode(pageId: string, nodeId: string, html: string): void;
  /** Adds a CMS item in the primary locale. */
  addItem(collectionId: string, item: Item): void;
}

export function createWebflowStandin(): WebflowStandin {
  const data = seed();
  const locales: { primary: SeedLocale; secondary: SeedLocale[] } = structuredClone(LOCALES);
  const pages = new Map(data.pages.map((p) => [p.page.id, structuredClone(p)]));
  const components = new Map(data.components.map((c) => [c.component.id, structuredClone(c)]));
  const collections = new Map(data.collections.map((c) => [c.collection.id, structuredClone(c)]));
  /** CMS variants: collection → item → cmsLocaleId → item. The primary variants come from the seed. */
  const variants = new Map<string, Map<string, Map<string, Item>>>();
  for (const { collection, items } of collections.values()) {
    const byItem = new Map<string, Map<string, Item>>();
    for (const item of items) byItem.set(item.id, new Map([[locales.primary.cmsLocaleId, structuredClone(item)]]));
    variants.set(collection.id, byItem);
  }
  // One item already has a German variant (made by hand in Webflow): the app updates it.
  const story = variants.get(data.collections[0].collection.id)!.get(data.collections[0].items[0].id)!;
  story.set(locales.secondary[0].cmsLocaleId, {
    ...structuredClone(story.get(locales.primary.cmsLocaleId)!),
    cmsLocaleId: locales.secondary[0].cmsLocaleId,
  });
  const pageLocales = new Map<string, { nodes: Record<string, Record<string, unknown>>; meta: Record<string, unknown> }>();
  const componentLocales = new Map<string, { nodes: Record<string, Record<string, unknown>>; properties: Record<string, string> }>();

  const tokens = new Map<string, { sites: string[]; scope: string; userId: string; email: string }>();
  const codes = new Map<string, { sites: string[] }>();
  let tokenCount = 0;
  let advanced = false;
  let limited = 0;
  let limitedRetry = 0;
  const failing = new Map<string, { status: number; left: number }>();

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const error = (status: number, message: string, code = 'bad_request', details: unknown[] = []) =>
    json({ message, code, externalReference: null, details }, status);
  const allLocales = () => [locales.primary, ...locales.secondary];
  const byLocaleId = (localeId: string | null) => (localeId ? allLocales().find((l) => l.id === localeId) : locales.primary);
  const byCmsLocaleId = (cmsLocaleId: string) => allLocales().find((l) => l.cmsLocaleId === cmsLocaleId);
  const paged = <T,>(list: T[], url: URL, key: string) => {
    const limit = Math.min(100, Number(url.searchParams.get('limit') ?? 100) || 100);
    const offset = Number(url.searchParams.get('offset') ?? 0) || 0;
    return { [key]: list.slice(offset, offset + limit), pagination: { limit, offset, total: list.length } };
  };
  const localeKey = (id: string, tag: string) => `${id}|${tag}`;
  const pageLocale = (pageId: string, tag: string) => {
    const key = localeKey(pageId, tag);
    if (!pageLocales.has(key)) pageLocales.set(key, { nodes: {}, meta: {} });
    return pageLocales.get(key)!;
  };
  const componentLocale = (componentId: string, tag: string) => {
    const key = localeKey(componentId, tag);
    if (!componentLocales.has(key)) componentLocales.set(key, { nodes: {}, properties: {} });
    return componentLocales.get(key)!;
  };
  /** The tag sequence of an HTML string (`h1,/h1,a,/a`): Webflow wants the same tags back. */
  const tags = (html: string) => [...html.matchAll(/<\/?([a-z0-9-]+)/gi)].map((m) => (m[0].startsWith('</') ? '/' : '') + m[1].toLowerCase()).join(',');

  /** Applies DOM node updates for a page or component in a secondary locale; returns Webflow's `errors`. */
  const writeNodes = (original: Node[], updates: Record<string, unknown>[], store: Record<string, Record<string, unknown>>): string[] => {
    const errors: string[] = [];
    for (const update of updates) {
      const nodeId = String(update.nodeId ?? '');
      const source = original.find((n) => n.id === nodeId);
      if (!source) {
        errors.push(`Node ${nodeId} not found`);
        continue;
      }
      if (typeof update.text === 'string' && source.type === 'text') {
        const html = String((source.text as { html?: string }).html ?? '');
        if (tags(html) !== tags(update.text)) {
          errors.push(`Node ${nodeId}: the HTML tags must be the same as the original's`);
          continue;
        }
      }
      store[nodeId] = { ...(store[nodeId] ?? {}), ...update };
    }
    return errors;
  };

  /** A node in a locale: the primary's, with the locale's update applied. */
  const localizedNode = (node: Node, update: Record<string, unknown> | undefined): Node => {
    if (!update) return node;
    const copy = structuredClone(node);
    if (typeof update.text === 'string' && copy.type === 'text') copy.text = { html: update.text, text: update.text.replace(/<[^>]*>/g, '') };
    if (typeof update.placeholder === 'string') copy.placeholder = update.placeholder;
    if (Array.isArray(update.choices)) copy.choices = update.choices;
    if (typeof update.value === 'string') copy.value = update.value;
    if (typeof update.waitingText === 'string') copy.waitingText = update.waitingText;
    if (Array.isArray(update.propertyOverrides)) {
      copy.propertyOverrides = ((copy.propertyOverrides as Record<string, unknown>[]) ?? []).map((p) => {
        const o = (update.propertyOverrides as { propertyId: string; text: string }[]).find((x) => x.propertyId === p.propertyId);
        return o ? { ...p, text: p.type === 'Rich Text' ? { html: o.text, text: null } : { html: null, text: o.text } } : p;
      });
    }
    return copy;
  };

  const pageView = (page: Item, localeId: string | null): Item => {
    const locale = byLocaleId(localeId);
    if (!locale || locale === locales.primary) return { ...page, localeId: locales.primary.id };
    const meta = pageLocales.get(localeKey(page.id, locale.tag))?.meta ?? {};
    return {
      ...page,
      ...(meta.title ? { title: meta.title } : {}),
      ...(meta.slug ? { slug: meta.slug } : {}),
      seo: { ...(page.seo as object), ...((meta.seo as object) ?? {}) },
      openGraph: { ...(page.openGraph as object), ...((meta.openGraph as object) ?? {}) },
      localeId: locale.id,
      publishedPath: `/${locale.subdirectory}/${String(meta.slug ?? page.slug)}`,
    };
  };

  const authorized = (request: Request) => {
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    return tokens.get(token);
  };

  const state: WebflowStandin = {
    requests: [],
    user: { id: '650000000000000000000001', email: 'editor@swiss-chocolate.example' },
    authorizeSites: [SITE_ID],
    published: [],
    revoke: () => tokens.clear(),
    pageLocale: (pageId, tag) => structuredClone(pageLocale(pageId, tag)),
    componentLocale: (componentId, tag) => structuredClone(componentLocale(componentId, tag)),
    variant: (collectionId, itemId, tag) => {
      const locale = allLocales().find((l) => l.tag.toLowerCase() === tag.toLowerCase());
      const item = locale ? variants.get(collectionId)?.get(itemId)?.get(locale.cmsLocaleId) : undefined;
      return item ? structuredClone(item) : undefined;
    },
    advancedLocalization: () => {
      advanced = true;
    },
    withoutLocalization: () => {
      locales.secondary = [];
    },
    rateLimit: (times, retryAfter = 0) => {
      limited = times;
      limitedRetry = retryAfter;
    },
    failItem: (id, status, times = 1) => failing.set(id, { status, left: times }),
    editNode: (pageId, nodeId, html) => {
      const node = pages.get(pageId)?.nodes.find((n) => n.id === nodeId);
      if (node) node.text = { html, text: html.replace(/<[^>]*>/g, '') };
    },
    addItem: (collectionId, item) => {
      collections.get(collectionId)?.items.push(item);
      variants.get(collectionId)?.set(item.id, new Map([[locales.primary.cmsLocaleId, { ...structuredClone(item), cmsLocaleId: locales.primary.cmsLocaleId }]]));
    },

    async handle(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;

      // --- OAuth ------------------------------------------------------------
      if (request.method === 'GET' && path === '/oauth/authorize') {
        // The user picks the sites and approves at once.
        const redirect = new URL(url.searchParams.get('redirect_uri') ?? '');
        const code = `code-${++tokenCount}`;
        codes.set(code, { sites: [...state.authorizeSites] });
        redirect.searchParams.set('code', code);
        if (url.searchParams.get('state')) redirect.searchParams.set('state', url.searchParams.get('state')!);
        return new Response(null, { status: 302, headers: { Location: redirect.toString() } });
      }
      if (request.method === 'POST' && path === '/oauth/access_token') {
        const body = (await request.json().catch(() => ({}))) as Record<string, string>;
        const grant = codes.get(body.code ?? '');
        if (!grant || !body.client_id || !body.client_secret || body.grant_type !== 'authorization_code') {
          return json({ error: 'invalid_grant', error_description: 'Invalid code' }, 400);
        }
        codes.delete(body.code);
        const token = `standin-token-${++tokenCount}`;
        tokens.set(token, {
          sites: grant.sites,
          scope: 'sites:read,pages:read,pages:write,components:read,components:write,cms:read,cms:write,authorized_user:read',
          userId: state.user.id,
          email: state.user.email,
        });
        return json({ access_token: token, token_type: 'bearer' });
      }
      if (request.method === 'POST' && path === '/oauth/revoke_authorization') {
        const body = (await request.json().catch(() => ({}))) as Record<string, string>;
        tokens.delete(body.access_token ?? '');
        return json({ did_revoke: true });
      }

      // --- Data API v2 --------------------------------------------------------
      if (!path.startsWith('/v2/')) return error(404, 'Not found', 'resource_not_found');
      const auth = authorized(request);
      if (!auth) return error(401, 'Request not authorized', 'not_authorized');
      const body = request.method === 'GET' ? undefined : await request.json().catch(() => undefined);
      state.requests.push({ method: request.method, path: path.slice(3) + url.search, ...(body !== undefined ? { body } : {}) });
      if (limited > 0) {
        limited--;
        return json({ message: 'Too Many Requests', code: 'too_many_requests', externalReference: null, details: [] }, 429, { 'Retry-After': String(limitedRetry) });
      }
      for (const [id, fail] of failing) {
        if (path.includes(id) && fail.left > 0) {
          fail.left--;
          return error(fail.status, `HTTP ${fail.status}`, fail.status === 404 ? 'resource_not_found' : 'internal_error');
        }
      }
      const parts = path.slice(4).split('/').map(decodeURIComponent);
      const siteOk = (siteId: string) => auth.sites.includes(siteId);
      const localeId = url.searchParams.get('localeId');

      if (parts[0] === 'token' && parts[1] === 'introspect') {
        return json({
          authorization: {
            id: 'auth-1',
            grantType: 'authorization_code',
            rateLimit: 120,
            scope: auth.scope,
            authorizedTo: { siteIds: auth.sites, workspaceIds: [], userIds: [auth.userId] },
          },
          application: { id: 'app-1', displayName: 'Supertext Translation' },
        });
      }
      if (parts[0] === 'token' && parts[1] === 'authorized_by') {
        return json({ id: auth.userId, email: auth.email, firstName: 'Erika', lastName: 'Editor' });
      }

      if (parts[0] === 'sites') {
        const siteId = parts[1];
        if (!siteOk(siteId)) return error(404, 'Requested resource not found: The site cannot be found', 'resource_not_found');
        if (parts.length === 2 && request.method === 'GET') {
          const second = siteId === SECOND_SITE_ID;
          return json({
            id: siteId,
            displayName: second ? 'Chocolate Workshop Blog' : SITE_NAME,
            shortName: second ? 'chocolate-workshop-blog' : SITE_SHORT_NAME,
            lastPublished: '2026-11-25T10:00:00.000Z',
            locales: second ? { primary: locales.primary, secondary: [] } : { primary: locales.primary, secondary: locales.secondary },
          });
        }
        if (parts[2] === 'pages' && request.method === 'GET') {
          const list = siteId === SITE_ID ? [...pages.values()].map((p) => p.page) : [];
          return json(paged(list, url, 'pages'));
        }
        if (parts[2] === 'collections' && request.method === 'GET') {
          const list = siteId === SITE_ID ? [...collections.values()].map(({ collection }) => ({ id: collection.id, displayName: collection.displayName, singularName: collection.singularName, slug: collection.slug })) : [];
          return json({ collections: list });
        }
        if (parts[2] === 'components') {
          if (parts.length === 3 && request.method === 'GET') {
            const list = siteId === SITE_ID ? [...components.values()].map((c) => c.component) : [];
            return json(paged(list, url, 'components'));
          }
          const component = components.get(parts[3]);
          if (!component) return error(404, 'Component not found', 'resource_not_found');
          const locale = byLocaleId(localeId);
          if (!locale) return error(400, 'Invalid localeId', 'validation_error');
          if (parts[4] === 'dom' && request.method === 'GET') {
            const store = componentLocales.get(localeKey(component.component.id, locale.tag));
            return json({ componentId: component.component.id, ...paged(component.nodes.map((n) => localizedNode(n, store?.nodes[n.id])), url, 'nodes') });
          }
          if (parts[4] === 'properties' && request.method === 'GET') {
            const store = componentLocales.get(localeKey(component.component.id, locale.tag));
            const props = component.properties.map((p) => {
              const value = store?.properties[String(p.propertyId)];
              return value === undefined ? p : { ...p, text: p.type === 'Rich Text' ? { html: value, text: null } : { html: null, text: value } };
            });
            return json({ componentId: component.component.id, name: component.component.name, ...paged(props, url, 'properties') });
          }
          if (request.method === 'POST' && (parts[4] === 'dom' || parts[4] === 'properties')) {
            if (!localeId || locale === locales.primary) return error(400, 'A secondary locale is required', 'validation_error');
            if (component.component.readonly) return error(403, 'Component is read-only', 'forbidden');
            const store = componentLocale(component.component.id, locale.tag);
            if (parts[4] === 'dom') {
              return json({ errors: writeNodes(component.nodes, ((body as { nodes?: Record<string, unknown>[] })?.nodes ?? []), store.nodes) });
            }
            const errors: string[] = [];
            for (const p of (body as { properties?: { propertyId: string; text: string }[] })?.properties ?? []) {
              if (!component.properties.some((x) => x.propertyId === p.propertyId)) errors.push(`Property ${p.propertyId} not found`);
              else store.properties[p.propertyId] = p.text;
            }
            return json({ errors });
          }
        }
        return error(404, 'Not found', 'resource_not_found');
      }

      if (parts[0] === 'pages') {
        const page = pages.get(parts[1]);
        if (!page) return error(404, 'Requested resource not found: The page cannot be found', 'resource_not_found');
        const locale = byLocaleId(localeId);
        if (!locale) return error(400, 'Invalid localeId', 'validation_error');
        if (parts.length === 2 && request.method === 'GET') return json(pageView(page.page, localeId));
        if (parts.length === 2 && request.method === 'PUT') {
          if (!localeId || locale === locales.primary) {
            // Primary metadata can be changed through the API too; the app never does.
            return error(400, 'The stand-in only takes secondary locales', 'validation_error');
          }
          const meta = pageLocale(page.page.id, locale.tag).meta;
          const update = (body ?? {}) as Record<string, unknown>;
          if (typeof update.title === 'string') meta.title = update.title;
          if (update.seo && typeof update.seo === 'object') meta.seo = { ...((meta.seo as object) ?? {}), ...update.seo };
          if (update.openGraph && typeof update.openGraph === 'object') meta.openGraph = { ...((meta.openGraph as object) ?? {}), ...update.openGraph };
          // Webflow ignores the slug for the home page, and without the Advanced add-on.
          if (typeof update.slug === 'string' && advanced && page.page.slug) meta.slug = update.slug;
          return json(pageView(page.page, localeId));
        }
        if (parts[2] === 'dom' && request.method === 'GET') {
          // CMS template pages: no static content.
          if (page.page.collectionId) return json({ pageId: page.page.id, nodes: [], pagination: { limit: 100, offset: 0, total: 0 } });
          const store = pageLocales.get(localeKey(page.page.id, locale.tag));
          return json({ pageId: page.page.id, lastUpdated: page.page.lastUpdated, ...paged(page.nodes.map((n) => localizedNode(n, store?.nodes[n.id])), url, 'nodes') });
        }
        if (parts[2] === 'dom' && request.method === 'POST') {
          if (!localeId || locale === locales.primary) return error(400, 'Page content can only be updated in secondary locales', 'validation_error');
          const nodes = (body as { nodes?: Record<string, unknown>[] })?.nodes ?? [];
          if (nodes.length > 1000) return error(400, 'Too many nodes', 'batch_too_large');
          return json({ errors: writeNodes(page.nodes, nodes, pageLocale(page.page.id, locale.tag).nodes) });
        }
        return error(404, 'Not found', 'resource_not_found');
      }

      if (parts[0] === 'collections') {
        const entry = collections.get(parts[1]);
        if (!entry) return error(404, 'Collection not found', 'collection_not_found');
        const byItem = variants.get(entry.collection.id)!;
        if (parts.length === 2 && request.method === 'GET') return json(entry.collection);
        if (parts[2] !== 'items') return error(404, 'Not found', 'resource_not_found');
        if (parts.length === 3 && request.method === 'GET') {
          const wanted = (url.searchParams.get('cmsLocaleId') || locales.primary.cmsLocaleId).split(',').filter(Boolean);
          const only = url.searchParams.get('filter[id][eq]');
          let list: Item[] = [];
          for (const [itemId, perLocale] of byItem) {
            if (only && itemId !== only) continue;
            for (const cmsLocaleId of wanted) {
              const item = perLocale.get(cmsLocaleId);
              if (item) list.push(item);
            }
          }
          if (url.searchParams.get('sortBy') === 'lastUpdated') {
            const desc = url.searchParams.get('sortOrder') !== 'asc';
            list = list.sort((a, b) => String(a.lastUpdated).localeCompare(String(b.lastUpdated)) * (desc ? -1 : 1));
          }
          return json(paged(list, url, 'items'));
        }
        if (parts[3] === 'insert' && request.method === 'POST') {
          const created: Item[] = [];
          for (const entryItem of ((body as { items?: Record<string, unknown>[] })?.items ?? [])) {
            const itemId = String(entryItem.id ?? '');
            const targets = (entryItem.cmsLocaleIds as string[] | undefined) ?? [];
            if (!itemId || !byItem.has(itemId) || targets.length === 0) return error(400, 'The stand-in only adds variants to existing items', 'validation_error');
            const fieldData = (entryItem.fieldData ?? {}) as Record<string, unknown>;
            if (!fieldData.name || !fieldData.slug) return error(400, 'Validation Error', 'validation_error', [{ param: 'fieldData', description: 'name and slug are required' }]);
            for (const cmsLocaleId of targets) {
              if (!byCmsLocaleId(cmsLocaleId)) return error(400, 'Invalid cmsLocaleId', 'validation_error');
              if (byItem.get(itemId)!.has(cmsLocaleId)) return error(400, 'The item already has a variant in the requested locale', 'validation_error');
            }
            for (const cmsLocaleId of targets) {
              const item: Item = {
                id: itemId,
                cmsLocaleId,
                lastPublished: null,
                lastUpdated: '2026-12-11T12:00:00.000Z',
                createdOn: '2026-12-11T12:00:00.000Z',
                isArchived: false,
                isDraft: entryItem.isDraft !== false,
                fieldData: structuredClone(fieldData),
              };
              byItem.get(itemId)!.set(cmsLocaleId, item);
              created.push(item);
            }
          }
          return json({ items: created }, 202);
        }
        if (parts[3] === 'publish' && request.method === 'POST') {
          const publishedItemIds: string[] = [];
          for (const p of ((body as { items?: { id: string; cmsLocaleIds?: string[] }[] })?.items ?? [])) {
            for (const cmsLocaleId of p.cmsLocaleIds ?? [locales.primary.cmsLocaleId]) {
              const item = byItem.get(p.id)?.get(cmsLocaleId);
              if (!item) return error(404, 'Item not found', 'item_not_found');
              item.isDraft = false;
              item.lastPublished = '2026-12-11T12:00:00.000Z';
              state.published.push(`${p.id}:${cmsLocaleId}`);
              publishedItemIds.push(p.id);
            }
          }
          return json({ publishedItemIds, errors: [] }, 202);
        }
        if (parts.length === 3 && request.method === 'PATCH') {
          const updated: Item[] = [];
          for (const u of ((body as { items?: Record<string, unknown>[] })?.items ?? [])) {
            const cmsLocaleId = String(u.cmsLocaleId ?? locales.primary.cmsLocaleId);
            const item = byItem.get(String(u.id))?.get(cmsLocaleId);
            if (!item) return error(404, 'Requested resource not found: The item has no variant in this locale', 'item_not_found');
            item.fieldData = { ...(item.fieldData as object), ...((u.fieldData as object) ?? {}) };
            item.lastUpdated = '2026-12-11T12:00:00.000Z';
            updated.push(item);
          }
          return json({ items: updated });
        }
        if (parts.length === 4 && request.method === 'GET') {
          const cmsLocaleId = url.searchParams.get('cmsLocaleId') || locales.primary.cmsLocaleId;
          const item = byItem.get(parts[3])?.get(cmsLocaleId);
          return item ? json(item) : error(404, 'Item not found', 'item_not_found');
        }
        return error(404, 'Not found', 'resource_not_found');
      }
      return error(404, 'Not found', 'resource_not_found');
    },
  };
  return state;
}
