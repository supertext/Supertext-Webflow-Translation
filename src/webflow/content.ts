import { WebflowError, type Locale, type WebflowClient } from './client.js';
import { LocalizedError } from '../i18n/error.js';
import { Extraction } from './extract.js';

/**
 * The three kinds of Webflow content the app translates, and how each is read in
 * the primary locale and written into a secondary locale (Webflow Localization):
 *
 * - **Pages** (static pages): the page's text, form fields and the property
 *   overrides of component instances (`GET/POST /pages/{id}/dom`), and its title,
 *   SEO and Open Graph texts (`GET/PUT /pages/{id}`, `?localeId=`). CMS template
 *   pages have no static text (Webflow returns none): their content is the CMS items.
 * - **Components** (component definitions, site-wide): the definition's text and
 *   the default values of its properties (`…/components/{id}/dom`, `…/properties`).
 * - **CMS items**: the PlainText and RichText fields of an item. A locale variant
 *   shares the item's ID; it is updated (`PATCH /collections/{id}/items` with
 *   `cmsLocaleId`), or added (`POST …/items/insert` with the item's `id` and
 *   `cmsLocaleIds`) when the item has none in that locale yet.
 *
 * Webflow's API only writes secondary locales for pages and components; the
 * primary locale is never changed. Images can't be localized through the API.
 * Nothing is published: page and component text goes live with the next site
 * publish, CMS variants stay drafts (or *Changes in draft*) unless the account
 * turned on *Publish translations right away* (CMS items only).
 */

export type Kind = 'page' | 'component' | 'cms-item';
export const KINDS: readonly Kind[] = ['page', 'component', 'cms-item'];
export const isKind = (value: string): value is Kind => (KINDS as readonly string[]).includes(value);

export type ItemState = 'draft' | 'published' | 'scheduled' | 'other';

/** One item in a list: enough for the Translate page. */
export interface ContentSummary {
  /** Pages and components: Webflow's ID; CMS items: `<collection ID>_<item ID>`. */
  id: string;
  name: string;
  /** The app's language code of the item's language (the site's primary locale); filled in by the caller. */
  language: string;
  state: ItemState;
  /** The languages the app translated the item into: language code → the item's ID (the same item in Webflow). */
  translations: Record<string, string>;
  /** Never true in Webflow (a locale variant shares its item's ID); kept for the shared list code. */
  isVariant: boolean;
  /** URL slug (pages, CMS items), for searching. */
  slug?: string;
  /** Where it belongs: the collection's name (CMS items), the component's group. */
  group?: string;
  updatedAt?: string;
}

/** A whole item as the app reads it from Webflow (see `getDraft`). */
export type Item = Record<string, unknown> & { id: string };

const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const enc = encodeURIComponent;

/** `<collection ID>_<item ID>` → its parts (Webflow's IDs are hexadecimal, without `_`). */
export function cmsId(id: string): { collectionId: string; itemId: string } {
  const [collectionId = '', itemId = ''] = id.split('_');
  return { collectionId, itemId };
}
export const cmsKey = (collectionId: string, itemId: string): string => `${collectionId}_${itemId}`;

/** An app ID of the kind (Webflow's IDs: 24 hexadecimal characters). */
export function validItemId(kind: Kind, id: string): boolean {
  if (kind === 'cms-item') return /^[a-f0-9]{24}_[a-f0-9]{24}$/i.test(id);
  return /^[a-f0-9]{24}$/i.test(id);
}

export interface Page<T> {
  items: T[];
  total: number;
  complete: boolean;
}

/** Most items the Translate page lists of one kind (Webflow returns 100 per request). */
export const MAX_LISTED = 5000;

/** Reads `offset`-paged lists (pages, components, items, DOM nodes): `pick` returns one page's entries. */
async function paged<T>(
  client: WebflowClient,
  path: string,
  pick: (data: Record<string, unknown>) => T[],
  max = MAX_LISTED,
): Promise<{ items: T[]; complete: boolean }> {
  const items: T[] = [];
  let offset = 0;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await client.json<Record<string, unknown>>('GET', `${path}${sep}limit=100&offset=${offset}`);
    const page = pick(data);
    items.push(...page);
    const pagination = (data.pagination ?? {}) as { total?: number; limit?: number };
    const total = typeof pagination.total === 'number' ? pagination.total : undefined;
    offset += page.length;
    if (page.length === 0 || (total !== undefined && offset >= total)) return { items: items.slice(0, max), complete: items.length <= max };
    if (items.length >= max) return { items: items.slice(0, max), complete: false };
  }
}

/** Every item of a kind that can be translated, most recently updated first, up to `max`. */
export async function listAllItems(client: WebflowClient, siteId: string, kind: Kind, max = MAX_LISTED): Promise<{ items: ContentSummary[]; complete: boolean }> {
  let result: { items: ContentSummary[]; complete: boolean };
  if (kind === 'page') {
    const list = await paged(client, `/sites/${enc(siteId)}/pages`, (d) => (d.pages as Item[] | undefined) ?? [], max);
    result = { items: list.items.filter(isStaticPage).map(pageSummary), complete: list.complete };
  } else if (kind === 'component') {
    const list = await paged(client, `/sites/${enc(siteId)}/components`, (d) => (d.components as Item[] | undefined) ?? [], max);
    result = { items: list.items.filter((c) => c.readonly !== true).map(componentSummary), complete: list.complete };
  } else {
    const collections = await listCollections(client, siteId);
    const items: ContentSummary[] = [];
    let complete = true;
    for (const collection of collections) {
      if (items.length >= max) {
        complete = false;
        break;
      }
      const list = await paged(
        client,
        `/collections/${enc(collection.id)}/items?sortBy=lastUpdated&sortOrder=desc`,
        (d) => (d.items as Item[] | undefined) ?? [],
        max - items.length,
      );
      complete &&= list.complete;
      items.push(...list.items.filter((item) => item.isArchived !== true).map((item) => itemSummary(collection, item)));
    }
    result = { items, complete };
  }
  result.items.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  return result;
}

/** Static pages only: CMS template pages have no static text, branches belong to their page. */
export const isStaticPage = (page: Record<string, unknown>): boolean =>
  !str(page.collectionId) && page.archived !== true && page.isBranch !== true;

export function pageSummary(page: Item): ContentSummary {
  return {
    id: str(page.id),
    name: str(page.title) || str(page.slug) || str(page.id),
    language: '',
    state: page.draft === true ? 'draft' : 'published',
    translations: {},
    isVariant: false,
    slug: str(page.slug) || undefined,
    updatedAt: str(page.lastUpdated) || undefined,
  };
}

export function componentSummary(component: Item): ContentSummary {
  return {
    id: str(component.id),
    name: str(component.name) || str(component.id),
    language: '',
    state: 'published',
    translations: {},
    isVariant: false,
    group: str(component.group) || undefined,
  };
}

export interface Collection {
  id: string;
  displayName: string;
  singularName?: string;
  slug?: string;
  fields?: CollectionField[];
}

export interface CollectionField {
  id: string;
  slug: string;
  displayName: string;
  type: string;
  isEditable?: boolean;
}

export function itemSummary(collection: Pick<Collection, 'id' | 'displayName'>, item: Item): ContentSummary {
  const data = (item.fieldData ?? {}) as Record<string, unknown>;
  return {
    id: cmsKey(collection.id, str(item.id)),
    name: str(data.name) || str(data.slug) || str(item.id),
    language: '',
    state: item.isDraft === true ? 'draft' : item.lastPublished ? 'published' : 'draft',
    translations: {},
    isVariant: false,
    slug: str(data.slug) || undefined,
    group: collection.displayName,
    updatedAt: str(item.lastUpdated) || undefined,
  };
}

export async function listCollections(client: WebflowClient, siteId: string): Promise<Collection[]> {
  const data = await client.json<{ collections?: Collection[] }>('GET', `/sites/${enc(siteId)}/collections`);
  return (data.collections ?? []).filter((c) => c && c.id);
}

async function orMissing<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof WebflowError && error.status === 404) return undefined;
    throw error;
  }
}

/** The item's list entry (name, state), or undefined if it doesn't exist (any more). */
export async function getItem(client: WebflowClient, siteId: string, kind: Kind, id: string): Promise<ContentSummary | undefined> {
  if (kind === 'page') {
    const page = await orMissing(client.json<Item>('GET', `/pages/${enc(id)}`));
    return page && str(page.id) ? pageSummary(page) : undefined;
  }
  if (kind === 'component') {
    // No endpoint for one component: its properties answer name and existence.
    const props = await orMissing(client.json<{ componentId?: string; name?: string | null }>('GET', `/sites/${enc(siteId)}/components/${enc(id)}/properties?limit=1`));
    if (!props || props.name === null) return undefined;
    return componentSummary({ id, name: str(props.name) || id });
  }
  const { collectionId, itemId } = cmsId(id);
  const collection = await orMissing(getCollection(client, collectionId));
  if (!collection) return undefined;
  const item = await orMissing(client.json<Item>('GET', `/collections/${enc(collectionId)}/items/${enc(itemId)}`));
  return item && str(item.id) ? itemSummary(collection, item) : undefined;
}

export const getCollection = (client: WebflowClient, collectionId: string): Promise<Collection> =>
  client.json<Collection>('GET', `/collections/${enc(collectionId)}`);

/** A DOM node as Webflow's page and component content endpoints return it. */
export type DomNode = Record<string, unknown> & { id: string; type: string };

const domNodes = (data: Record<string, unknown>) => ((data.nodes as DomNode[] | undefined) ?? []).filter((n) => n && n.id);
const properties = (data: Record<string, unknown>) => ((data.properties as DomNode[] | undefined) ?? []).filter((p) => p && p.propertyId);

/**
 * What the app translates, read in the primary locale (Webflow's API returns the
 * primary when no `localeId` is given):
 * pages `{ id, title, slug, seo, openGraph, nodes }`, components `{ id, name, nodes, properties }`,
 * CMS items `{ id, collectionId, itemId, fieldData, fields }`.
 */
export async function getDraft(client: WebflowClient, siteId: string, kind: Kind, id: string): Promise<Item> {
  if (kind === 'page') {
    const page = await client.json<Item>('GET', `/pages/${enc(id)}`);
    const nodes = await paged(client, `/pages/${enc(id)}/dom`, domNodes, 100_000);
    return { ...page, id, nodes: nodes.items };
  }
  if (kind === 'component') {
    const base = `/sites/${enc(siteId)}/components/${enc(id)}`;
    const nodes = await paged(client, `${base}/dom`, domNodes, 100_000);
    const props = await paged(client, `${base}/properties`, properties, 100_000);
    return { id, nodes: nodes.items, properties: props.items };
  }
  const { collectionId, itemId } = cmsId(id);
  const collection = await getCollection(client, collectionId);
  const item = await client.json<Item>('GET', `/collections/${enc(collectionId)}/items/${enc(itemId)}`);
  return { id, collectionId, itemId, fieldData: item.fieldData ?? {}, fields: collection.fields ?? [], collectionName: collection.displayName };
}

const clone = <T>(value: T): T => (value === undefined || value === null ? value : structuredClone(value));

/** The texts of a node's or property's `text: { html, text }`: HTML when there is markup, else plain. */
function addTextValue(extraction: Extraction, value: unknown, propertyType: string, set: (text: string) => void, key: string) {
  const text = (value ?? {}) as { html?: string | null; text?: string | null };
  const html = typeof text.html === 'string' && text.html.trim() ? text.html : '';
  if (html && propertyType !== 'Plain Text' && propertyType !== 'Alt Text') extraction.addHtml(html, set, key);
  else if (typeof text.text === 'string') extraction.addPlain(text.text, set, key);
}

/** An update being collected: written only when one of its texts came back. */
interface Slot {
  update: Record<string, unknown>;
  touched: boolean;
}

/** The updates that got a translation, in the original's order. */
const touched = (slots: Slot[]) => slots.filter((slot) => slot.touched).map((slot) => slot.update);

/** The DOM nodes of a page or component definition: segments, and a slot per node to write. */
function addNodes(extraction: Extraction, nodes: DomNode[], prefix: string): Slot[] {
  const slots: Slot[] = [];
  for (const node of nodes) {
    const key = `${prefix}${node.id}`;
    const slot: Slot = { update: { nodeId: node.id }, touched: false };
    const set = (field: string) => (value: string) => {
      slot.update[field] = value;
      slot.touched = true;
    };
    switch (node.type) {
      case 'text':
        addTextValue(extraction, node.text, '', set('text'), key);
        break;
      case 'text-input':
        extraction.addPlain(node.placeholder, set('placeholder'), `${key}.placeholder`);
        break;
      case 'select': {
        // Webflow takes the whole list of choices: untranslated ones keep their text.
        const choices = clone((node.choices as { value: string; text: string }[] | undefined) ?? []);
        slot.update.choices = choices;
        choices.forEach((choice, index) =>
          extraction.addPlain(choice.text, (value) => {
            choice.text = value;
            slot.touched = true;
          }, `${key}.choices.${index}`),
        );
        break;
      }
      case 'submit-button':
      case 'search-button':
        extraction.addPlain(node.value, set('value'), `${key}.value`);
        if (node.type === 'submit-button') extraction.addPlain(node.waitingText, set('waitingText'), `${key}.waitingText`);
        break;
      case 'component-instance': {
        const overrides: Slot[] = [];
        for (const property of (node.propertyOverrides as DomNode[] | undefined) ?? []) {
          const propertyId = str(property.propertyId);
          if (!propertyId) continue;
          const override: Slot = { update: { propertyId }, touched: false };
          overrides.push(override);
          addTextValue(extraction, property.text, str(property.type), (value) => {
            override.update.text = value;
            override.touched = true;
            slot.touched = true;
          }, `${key}.${propertyId}`);
        }
        Object.defineProperty(slot.update, 'propertyOverrides', { enumerable: true, get: () => touched(overrides) });
        break;
      }
      // `image`: alt texts and images can't be localized through Webflow's API.
    }
    slots.push(slot);
  }
  return slots;
}

/** Field types whose text is translated (the others are shared or not text: options, references, links, numbers …). */
export const TEXT_FIELD_TYPES = new Set(['PlainText', 'RichText']);

/**
 * What is translated in an item of a kind, as segments, and what is written to the target
 * locale once `extraction.apply()` has run (`fields()`):
 * pages `{ meta?: {title, seo, openGraph}, nodes }`, components `{ nodes, properties }`,
 * CMS items `{ fieldData }` (only the translated fields).
 */
export function extractItem(kind: Kind, draft: Item): { extraction: Extraction; fields: () => Record<string, unknown> } {
  const extraction = new Extraction();
  const out: Record<string, unknown> = {};

  switch (kind) {
    case 'page': {
      const meta: Record<string, unknown> = {};
      const seo: Record<string, unknown> = {};
      const og: Record<string, unknown> = {};
      extraction.addPlain(draft.title, (value) => (meta.title = value), 'title');
      const draftSeo = (draft.seo ?? {}) as Record<string, unknown>;
      const draftOg = (draft.openGraph ?? {}) as Record<string, unknown>;
      extraction.addPlain(draftSeo.title, (value) => (seo.title = value), 'seo.title');
      extraction.addPlain(draftSeo.description, (value) => (seo.description = value), 'seo.description');
      // Open Graph texts copied from the SEO texts follow them: only written when the page has its own.
      if (draftOg.titleCopied !== true) extraction.addPlain(draftOg.title, (value) => (og.title = value), 'openGraph.title');
      if (draftOg.descriptionCopied !== true) extraction.addPlain(draftOg.description, (value) => (og.description = value), 'openGraph.description');
      const nodes = addNodes(extraction, (draft.nodes as DomNode[] | undefined) ?? [], 'dom.');
      // Read when `fields()` is called, after `extraction.apply()` filled the parts.
      return {
        extraction,
        fields: () => {
          const result: Record<string, unknown> = { ...meta };
          if (Object.keys(seo).length) result.seo = seo;
          if (Object.keys(og).length) result.openGraph = og;
          return { nodes: touched(nodes).map((update) => ({ ...update })), meta: result };
        },
      };
    }
    case 'component': {
      const nodes = addNodes(extraction, (draft.nodes as DomNode[] | undefined) ?? [], 'dom.');
      const props: Slot[] = [];
      for (const property of (draft.properties as DomNode[] | undefined) ?? []) {
        const propertyId = str(property.propertyId);
        const slot: Slot = { update: { propertyId }, touched: false };
        props.push(slot);
        addTextValue(extraction, property.text, str(property.type), (value) => {
          slot.update.text = value;
          slot.touched = true;
        }, `properties.${propertyId}`);
      }
      return {
        extraction,
        fields: () => ({ nodes: touched(nodes).map((update) => ({ ...update })), properties: touched(props) }),
      };
    }
    case 'cms-item': {
      const data = (draft.fieldData ?? {}) as Record<string, unknown>;
      const fieldData: Record<string, unknown> = {};
      for (const field of (draft.fields as CollectionField[] | undefined) ?? []) {
        if (!TEXT_FIELD_TYPES.has(field.type) || field.isEditable === false || field.slug === 'slug') continue;
        const value = data[field.slug];
        const set = (text: string) => (fieldData[field.slug] = text);
        if (field.type === 'RichText') extraction.addHtml(value, set, `fieldData.${field.slug}`);
        else if (typeof value === 'string' && value.includes('\n')) extraction.addLines(value, set, `fieldData.${field.slug}`);
        else extraction.addPlain(value, set, `fieldData.${field.slug}`);
      }
      out.fieldData = fieldData;
      break;
    }
  }
  return { extraction, fields: () => out };
}

/** Where an item keeps its address: a page's and a CMS item's slug; components have none. */
export const hasAddress = (kind: Kind): boolean => kind !== 'component';

/** The item's current address (slug) in the primary locale. */
export function addressOf(kind: Kind, draft: Item): string {
  if (kind === 'page') return str(draft.slug);
  if (kind === 'cms-item') return str(((draft.fieldData ?? {}) as Record<string, unknown>).slug);
  return '';
}

/** Webflow's `errors` in a 200 answer (page and component content): the first one fails the write. */
function checkErrors(data: { errors?: unknown[] }) {
  const errors = (data.errors ?? []).map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).filter(Boolean);
  if (errors.length > 0) {
    throw new WebflowError(`Webflow refused part of the translation: ${errors[0]}`, 'webflowRefused', { detail: errors.slice(0, 3).join(' '), params: { message: errors[0].slice(0, 200) } });
  }
}

/** Most nodes Webflow takes in one content update. */
const NODES_PER_REQUEST = 1000;

/**
 * Writes `fields` (from `extractItem`) into the target locale. `variantExists` (CMS items): whether
 * the item has a variant in the locale, if the caller knows (else it is looked up).
 */
export async function writeTranslation(
  client: WebflowClient,
  siteId: string,
  kind: Kind,
  draft: Item,
  locale: Locale,
  fields: Record<string, unknown>,
  variantExists?: boolean,
): Promise<void> {
  if (locale.primary) throw new LocalizedError('This is the language of the item itself.', 'sameLanguage');
  if (kind === 'page') {
    const nodes = (fields.nodes as Record<string, unknown>[] | undefined) ?? [];
    for (let i = 0; i < nodes.length; i += NODES_PER_REQUEST) {
      checkErrors(await client.json('POST', `/pages/${enc(draft.id)}/dom?localeId=${enc(locale.id)}`, { nodes: nodes.slice(i, i + NODES_PER_REQUEST) }));
    }
    const meta = (fields.meta ?? {}) as Record<string, unknown>;
    if (Object.keys(meta).length > 0) await client.json('PUT', `/pages/${enc(draft.id)}?localeId=${enc(locale.id)}`, meta);
    return;
  }
  if (kind === 'component') {
    const base = `/sites/${enc(siteId)}/components/${enc(draft.id)}`;
    const nodes = (fields.nodes as Record<string, unknown>[] | undefined) ?? [];
    for (let i = 0; i < nodes.length; i += NODES_PER_REQUEST) {
      checkErrors(await client.json('POST', `${base}/dom?localeId=${enc(locale.id)}`, { nodes: nodes.slice(i, i + NODES_PER_REQUEST) }));
    }
    const props = (fields.properties as unknown[] | undefined) ?? [];
    if (props.length > 0) checkErrors(await client.json('POST', `${base}/properties?localeId=${enc(locale.id)}`, { properties: props }));
    return;
  }
  await writeCmsVariant(client, draft, locale, (fields.fieldData ?? {}) as Record<string, unknown>, variantExists);
}

/** The CMS locales an item has a variant in (List Items with `filter[id][eq]` and several `cmsLocaleId`). */
export async function variantLocales(client: WebflowClient, collectionId: string, itemId: string, cmsLocaleIds: string[]): Promise<Set<string>> {
  const query = new URLSearchParams({ cmsLocaleId: cmsLocaleIds.join(','), 'filter[id][eq]': itemId, limit: '100' });
  const data = await client.json<{ items?: Item[] }>('GET', `/collections/${enc(collectionId)}/items?${query}`);
  return new Set((data.items ?? []).filter((item) => str(item.id) === itemId).map((item) => str(item.cmsLocaleId)).filter(Boolean));
}

/**
 * Updates the item's variant in the locale, or adds one (with the original's other fields, as
 * Webflow requires `name` and `slug`) when it has none yet. New variants are drafts.
 */
async function writeCmsVariant(client: WebflowClient, draft: Item, locale: Locale, translated: Record<string, unknown>, known?: boolean): Promise<void> {
  const collectionId = str(draft.collectionId);
  const itemId = str(draft.itemId);
  const path = `/collections/${enc(collectionId)}/items`;
  const update = () => client.json('PATCH', path, { items: [{ id: itemId, cmsLocaleId: locale.cmsLocaleId, fieldData: translated }] });
  const exists = known ?? (await variantLocales(client, collectionId, itemId, [locale.cmsLocaleId])).has(locale.cmsLocaleId);
  if (exists) {
    if (Object.keys(translated).length > 0) await update();
    return;
  }
  const fieldData = { ...((draft.fieldData ?? {}) as Record<string, unknown>), ...translated };
  try {
    await client.json('POST', `${path}/insert`, { items: [{ id: itemId, cmsLocaleIds: [locale.cmsLocaleId], fieldData }] });
  } catch (error) {
    // Made in the meantime (or the list didn't show it): update it instead.
    if (error instanceof WebflowError && (error.status === 409 || (error.status === 400 && /already/i.test(error.detail ?? '')))) {
      await update();
      return;
    }
    throw error;
  }
}

/** Writes the target locale's address (slug). Pages: ignored by Webflow without the Localization Advanced add-on. */
export async function writeAddress(client: WebflowClient, kind: Kind, draft: Item, locale: Locale, slug: string): Promise<void> {
  if (kind === 'page') {
    await client.json('PUT', `/pages/${enc(draft.id)}?localeId=${enc(locale.id)}`, { slug });
  } else if (kind === 'cms-item') {
    await client.json('PATCH', `/collections/${enc(str(draft.collectionId))}/items`, {
      items: [{ id: str(draft.itemId), cmsLocaleId: locale.cmsLocaleId, fieldData: { slug } }],
    });
  }
}

/** The kinds the app may publish (Settings → Publish translations right away): CMS items. Pages and components go live with the site. */
export const canPublish = (kind: Kind): boolean => kind === 'cms-item';

/** Publishes the CMS item's variant in the locale (`POST …/items/publish` with `cmsLocaleIds`). */
export async function publishVariant(client: WebflowClient, draft: Item, locale: Locale): Promise<void> {
  const data = await client.json<{ errors?: unknown[] }>('POST', `/collections/${enc(str(draft.collectionId))}/items/publish`, {
    items: [{ id: str(draft.itemId), cmsLocaleIds: [locale.cmsLocaleId] }],
  });
  checkErrors(data);
}

/**
 * The item in Webflow: the Designer of the site (`shortName`), on the page; CMS items in the
 * Designer's CMS panel; components in the Designer.
 */
export function editorUrl(kind: Kind, shortName: string, id: string, appBase = 'https://webflow.com'): string {
  const site = `${appBase}/design/${enc(shortName)}`;
  if (kind === 'page') return `${site}?pageId=${enc(id)}`;
  if (kind === 'cms-item') {
    const { collectionId, itemId } = cmsId(id);
    return `${site}?workflow=cms&collectionId=${enc(collectionId)}&itemId=${enc(itemId)}`;
  }
  return site;
}
