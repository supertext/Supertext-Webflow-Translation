/**
 * Looks at a real Webflow site, read-only, to confirm what the app relies on (docs/DEVELOPER.md →
 * Known limitations): the site's locales, the static pages and the node types of their content, the
 * components, the CMS collections with their field types, and which locales an item has variants in.
 * Nothing is written.
 *
 *   WEBFLOW_TOKEN=… [WEBFLOW_SITE_ID=…] npm run webflow:probe
 *
 * WEBFLOW_TOKEN: a site API token (Site settings → Apps & integrations → API access) with read
 * access to sites, pages, components and CMS, or an app token. Never commit it or paste it in chat.
 */
import { getSite, WebflowClient } from '../src/webflow/client.js';
import { getDraft, listAllItems, listCollections, variantLocales, type DomNode } from '../src/webflow/content.js';

const token = process.env.WEBFLOW_TOKEN?.trim();
if (!token) {
  console.error('Set WEBFLOW_TOKEN (a site API token with read access).');
  process.exit(1);
}
const client = new WebflowClient({ apiBase: process.env.WEBFLOW_API_BASE || 'https://api.webflow.com', tokens: { accessToken: async () => token } });

const info = await client.json<{ authorization?: { scope?: string; authorizedTo?: { siteIds?: string[] } } }>('GET', '/token/introspect').catch(() => ({}) as Record<string, never>);
const siteId = process.env.WEBFLOW_SITE_ID || info.authorization?.authorizedTo?.siteIds?.[0];
if (!siteId) {
  console.error('No site: set WEBFLOW_SITE_ID.');
  process.exit(1);
}
console.log(`Scopes: ${info.authorization?.scope ?? '(unknown)'}`);
const site = await getSite(client, siteId);
console.log(`\nSite: ${site.name} (${site.shortName}, ${site.id})`);
for (const locale of site.locales) {
  console.log(`  ${locale.primary ? 'primary  ' : 'secondary'} ${locale.tag.padEnd(8)} ${locale.displayName} enabled=${locale.enabled} subdirectory=${locale.subdirectory || '-'} id=${locale.id} cms=${locale.cmsLocaleId}`);
}

const pages = await listAllItems(client, siteId, 'page', 200);
console.log(`\nStatic pages: ${pages.items.length}${pages.complete ? '' : '+'}`);
for (const page of pages.items.slice(0, 3)) {
  const draft = await getDraft(client, siteId, 'page', page.id);
  const types = new Map<string, number>();
  for (const node of (draft.nodes as DomNode[]) ?? []) types.set(node.type, (types.get(node.type) ?? 0) + 1);
  console.log(`  ${page.name} (/${page.slug ?? ''}): ${[...types].map(([t, n]) => `${t}×${n}`).join(', ') || 'no nodes'}`);
  const sample = ((draft.nodes as DomNode[]) ?? []).find((n) => n.type === 'text');
  if (sample) console.log(`    first text node: ${JSON.stringify((sample.text as { html?: string }).html).slice(0, 160)}`);
}

const components = await listAllItems(client, siteId, 'component', 200);
console.log(`\nEditable components: ${components.items.length}`);
for (const component of components.items.slice(0, 5)) console.log(`  ${component.name}${component.group ? ` (${component.group})` : ''}`);

const collections = await listCollections(client, siteId);
console.log(`\nCollections: ${collections.length}`);
const secondary = site.locales.filter((l) => !l.primary).map((l) => l.cmsLocaleId);
for (const collection of collections) {
  const full = await client.json<{ fields?: { slug: string; type: string; isEditable?: boolean }[] }>('GET', `/collections/${collection.id}`);
  console.log(`  ${collection.displayName}: ${(full.fields ?? []).map((f) => `${f.slug}:${f.type}`).join(', ')}`);
  const first = await client.json<{ items?: { id: string; fieldData?: { name?: string } }[] }>('GET', `/collections/${collection.id}/items?limit=1`);
  const item = first.items?.[0];
  if (item && secondary.length) {
    const has = await variantLocales(client, collection.id, item.id, [site.locales.find((l) => l.primary)!.cmsLocaleId, ...secondary]);
    const tags = site.locales.filter((l) => has.has(l.cmsLocaleId)).map((l) => l.tag);
    console.log(`    "${item.fieldData?.name}" has variants in: ${tags.join(', ') || '(none listed)'}`);
  }
}
