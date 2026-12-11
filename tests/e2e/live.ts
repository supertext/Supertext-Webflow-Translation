/**
 * End-to-end test against the REAL Supertext API. There is no Webflow site in CI, so the app talks
 * to the stand-in Webflow (tests/standin/webflow.ts with the sample site of seed.ts, in this
 * process) and to the real Supertext API (SUPERTEXT_API_KEY, or with E2E_API=v2
 * SUPERTEXT_API_KEY_V2, on the app, never typed into a page). Version reports go to a stand-in.
 *
 * Through the app's own pages and API, like an editor: connect Webflow (the stand-in's OAuth),
 * keep the site's languages (German, French and Italian for Switzerland) in the settings, test
 * the connection, then translate the sample pages, a component and the CMS items. Then what the
 * stand-in Webflow received is checked: every language written, every text the app translates
 * filled and mostly changed, tags (and Webflow's data-w-id attributes) kept exactly, links kept,
 * nothing of the protocol left, really in the target language (de-CH without "ß"), the primary
 * locale untouched. Translating again with "Update existing translations" writes the same
 * locales in place. See "End-to-end tests" in docs/DEVELOPER.md.
 *
 *   SUPERTEXT_API_KEY=… npx tsx tests/e2e/live.ts                  (Classic API, the default)
 *   E2E_API=v2 SUPERTEXT_API_KEY_V2=… npx tsx tests/e2e/live.ts    (platform API)
 *   E2E_STANDIN=1 npx tsx tests/e2e/live.ts                        (the Supertext stand-in, for a dry run)
 */
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { MemoryStore } from '../../src/store/store.js';
import { createSupertextStandin } from '../standin/supertext.js';
import { createWebflowStandin } from '../standin/webflow.js';
import { cms, COLLECTION_BLOG, COLLECTION_PRODUCTS, COMPONENT_CTA, PAGE_ABOUT, PAGE_CONTACT, PAGE_HOME, POST_ORIGINS, POST_STORY, PRODUCT_DARK, seed, SITE_ID } from '../standin/seed.js';

const classic = process.env.E2E_API !== 'v2';
const standin = process.env.E2E_STANDIN === '1';
const keyName = classic ? 'SUPERTEXT_API_KEY' : 'SUPERTEXT_API_KEY_V2';
const key = standin ? (classic ? 'stand-in' : 'st_live_stand-in') : (process.env[keyName] ?? '');
if (!key.trim()) {
  console.log(`::error::${keyName} is not set`);
  process.exit(1);
}
console.log(`note API: ${classic ? 'Classic API (v1)' : 'platform API (v2)'}${standin ? ', Supertext stand-in' : ''}`);

const TAGS: Record<string, string> = { 'de-ch': 'de-CH', 'fr-ch': 'fr-CH', 'it-ch': 'it-CH' };
const LANGUAGES = Object.keys(TAGS);

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): boolean {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

const STOPWORDS: Record<string, string[]> = {
  en: ['the', 'and', 'is', 'are', 'with', 'for', 'you', 'your', 'our', 'of', 'to', 'we', 'from', 'in', 'on', 'since', 'us'],
  de: ['der', 'die', 'das', 'und', 'ist', 'sind', 'mit', 'für', 'sie', 'ihre', 'unser', 'unsere', 'wir', 'eine', 'ein', 'den', 'zu', 'von', 'im', 'aus', 'seit', 'uns', 'in', 'bei'],
  fr: ['le', 'la', 'les', 'et', 'est', 'sont', 'avec', 'pour', 'vous', 'votre', 'notre', 'nos', 'nous', 'des', 'une', 'un', 'du', 'de', 'dans', 'depuis', 'à', 'en'],
  it: ['il', 'lo', 'la', 'gli', 'le', 'e', 'è', 'sono', 'con', 'per', 'sua', 'nostro', 'nostra', 'nostri', 'noi', 'una', 'un', 'del', 'della', 'di', 'dal', 'nel', 'a', 'in'],
};
const words = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];
const score = (text: string, lang: string) => words(text).filter((w) => STOPWORDS[lang].includes(w)).length;
const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const tagsOf = (html: string) => [...html.matchAll(/<\/?([a-z0-9-]+)/gi)].map((m) => m[0].toLowerCase()).join(',');
const attrs = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1]).sort().join(' ');
const LEFTOVERS = ['data-st-id', 'data-hs=', 'data-st-ph', 'st-ph-'];

// --- Stand-ins and the app -------------------------------------------------------------------
const listen = (fetch: (request: Request) => Response | Promise<Response>) =>
  new Promise<string>((resolve) => {
    const server = serve({ fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
const webflow = createWebflowStandin();
const supertextStandin = createSupertextStandin();
const webflowUrl = await listen((request) => webflow.handle(request));
const standinUrl = await listen((request) => (new URL(request.url).pathname.startsWith('/v2/') ? supertextStandin.handleV2(new Request(request.url.replace('/v2/', '/v1/'), request)) : supertextStandin.handle(request)));

const config = loadConfig({
  APP_URL: 'http://127.0.0.1:8791',
  WEBFLOW_CLIENT_ID: 'e2e',
  WEBFLOW_CLIENT_SECRET: 'e2e-secret',
  WEBFLOW_APP_BASE: webflowUrl,
  WEBFLOW_API_BASE: webflowUrl,
  SESSION_SECRET: 'e2e-session',
  [keyName]: key,
  SUPERTEXT_API_KEY_ACCOUNT: SITE_ID,
  SUPERTEXT_REPORT_URL: `${standinUrl}/report`,
  // Translation review is a separate service; the live test translates directly.
  SUPERTEXT_REVIEW_URL: '',
  ...(standin ? { SUPERTEXT_API_ENDPOINT: `${standinUrl}/v1/`, SUPERTEXT_API_V2_ENDPOINT: `${standinUrl}/v2/` } : {}),
});
const app = createApp({ config, store: new MemoryStore() });
let cookies = '';
const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
  const response = await app.request(`http://127.0.0.1:8791${path}`, { ...init, headers: { Cookie: cookies, 'Accept-Language': 'en', ...(init.headers ?? {}) } });
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const [name] = pair.split('=');
    const rest = cookies.split('; ').filter((c) => c && !c.startsWith(`${name}=`));
    cookies = [...rest, ...(/Max-Age=0/i.test(line) ? [] : [pair])].join('; ');
  }
  return response;
};
const csrf = async () => /data-csrf="([^"]+)"/.exec(await (await request('/settings')).text())?.[1] ?? '';

// --- Connect and set up, as an administrator ------------------------------------------------------
const start = await request('/oauth/start');
const authorize = await webflow.handle(new Request(start.headers.get('location')!));
const callback = new URL(authorize.headers.get('location')!);
check('connects through OAuth', (await request(callback.pathname + callback.search)).status === 302);
const token = await csrf();
const form = new URLSearchParams([['csrf', token], ...(classic ? [['classicApi', '1']] : []), ...LANGUAGES.map((l) => ['target', l]), ['tone', 'default'], ['translateUrls', '1'], ['versionReports', '1']]);
await request('/settings', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
const tested = (await (await request('/api/test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token }, body: '{}' })).json()) as { ok: boolean; message: string };
check('Test connection: the key works', tested.ok, tested.message);

// --- Translate, as an editor ----------------------------------------------------------------------
async function translate(kind: string, itemIds: string[], overwrite = false) {
  const started = await request('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify({ kind, itemIds, languages: LANGUAGES, overwrite }),
  });
  const { id } = (await started.json()) as { id?: string };
  if (!check(`${kind}: job started`, Boolean(id))) return undefined;
  for (let i = 0; i < 300; i++) {
    const status = (await (await request(`/api/jobs/${id}`)).json()) as { status: string; html: string };
    if (status.status !== 'running') return status;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  check(`${kind}: job finished within 5 minutes`, false);
  return undefined;
}

const data = seed();
const pageNodes = (id: string) => data.pages.find((p) => p.page.id === id)!.nodes;

function checkText(name: string, lang: string, source: string, translated: string | undefined, html = false) {
  if (!check(`${name} (${lang}) written`, typeof translated === 'string' && translated.trim() !== '')) return;
  const target = translated!;
  for (const leftover of LEFTOVERS) check(`${name} (${lang}) has no ${leftover}`, !target.includes(leftover));
  if (html) {
    check(`${name} (${lang}) keeps the tags`, tagsOf(target) === tagsOf(source), `${tagsOf(source)} → ${tagsOf(target)}`);
    check(`${name} (${lang}) keeps links and data-w-id`, attrs(target, 'href') === attrs(source, 'href') && attrs(target, 'data-w-id') === attrs(source, 'data-w-id'));
  }
  const base = lang.split('-')[0];
  if (plain(source).split(' ').length >= 4) {
    check(`${name} (${lang}) is ${base}`, score(plain(target), base) >= score(plain(target), 'en'), plain(target).slice(0, 80));
  }
  if (lang === 'de-ch') check(`${name} (de-ch) has no ß`, !target.includes('ß'));
}

for (const [label, ids] of [
  ['pages', [PAGE_ABOUT, PAGE_HOME, PAGE_CONTACT]],
] as const) {
  const done = await translate('page', [...ids]);
  check(`${label}: all languages translated`, Boolean(done?.html.includes('0 failed')), done?.html.match(/Done: [^<]*/)?.[0]);
}
for (const lang of LANGUAGES) {
  const locale = webflow.pageLocale(PAGE_ABOUT, TAGS[lang]);
  checkText('About us: title', lang, 'About us', locale.meta.title as string);
  checkText('About us: SEO description', lang, 'Family-run chocolate makers in Bern since 1932.', (locale.meta.seo as Record<string, string> | undefined)?.description);
  for (const node of pageNodes(PAGE_ABOUT).filter((n) => n.type === 'text' && /\p{L}/u.test(String((n.text as { text: string }).text)))) {
    checkText(`About us: node ${node.id.slice(-2)}`, lang, String((node.text as { html: string }).html), locale.nodes[node.id]?.text as string, true);
  }
  const overrides = locale.nodes['a245c12d-995b-55ee-5ec7-000000000005']?.propertyOverrides as { text: string }[] | undefined;
  checkText('About us: CTA heading override', lang, 'Made in Bern since 1932', overrides?.[0]?.text);
  checkText('About us: CTA body override', lang, '<div><p>Taste our <em>dark chocolate</em> today.</p></div>', overrides?.[1]?.text, true);
  const contact = webflow.pageLocale(PAGE_CONTACT, TAGS[lang]);
  checkText('Contact: placeholder', lang, 'Your email address', contact.nodes['a245c12d-995b-55ee-5ec7-000000000022']?.placeholder as string);
  checkText('Contact: button', lang, 'Send', contact.nodes['a245c12d-995b-55ee-5ec7-000000000024']?.value as string);
}

const component = await translate('component', [COMPONENT_CTA]);
check('component: all languages translated', Boolean(component?.html.includes('0 failed')));
for (const lang of LANGUAGES) {
  const locale = webflow.componentLocale(COMPONENT_CTA, TAGS[lang]);
  checkText('CTA banner: body property', lang, '<div><p>Free delivery in Switzerland.</p></div>', locale.properties['990900000000000000000002'], true);
}

const items = await translate('cms-item', [cms(COLLECTION_BLOG, POST_STORY), cms(COLLECTION_BLOG, POST_ORIGINS), cms(COLLECTION_PRODUCTS, PRODUCT_DARK)]);
check('CMS items: all languages translated', Boolean(items?.html.includes('0 failed')), items?.html.match(/Done: [^<]*/)?.[0]);
const story = data.collections[0].items[0].fieldData as Record<string, string>;
for (const lang of LANGUAGES) {
  const variant = webflow.variant(COLLECTION_BLOG, POST_STORY, TAGS[lang])?.fieldData as Record<string, unknown> | undefined;
  checkText('Story: name', lang, story.name, variant?.name as string);
  checkText('Story: body', lang, story['post-body'].replace(/<div class="w-embed">.*<\/div>/, ''), String(variant?.['post-body'] ?? '').replace(/<div class="w-embed">.*<\/div>/, ''), true);
  check(`Story: body (${lang}) keeps the embed untouched`, String(variant?.['post-body'] ?? '').includes('<div class="w-embed"><script>track()</script></div>'));
  const origins = webflow.variant(COLLECTION_BLOG, POST_ORIGINS, TAGS[lang]);
  check(`Origins (${lang}): new variant is a draft`, origins?.isDraft === true);
  check(`Origins (${lang}): address translated`, typeof origins?.fieldData === 'object' && (origins.fieldData as Record<string, string>).slug !== 'where-our-cocoa-comes-from', String((origins?.fieldData as Record<string, string> | undefined)?.slug));
}
check('the primary locale is untouched', (webflow.variant(COLLECTION_BLOG, POST_STORY, 'en')!.fieldData as Record<string, string>).name === story.name);
check('nothing published', webflow.published.length === 0);

// --- Again, with "Update existing translations" ------------------------------------------------------
const again = await translate('page', [PAGE_ABOUT], true);
check('update: the same locales written again', Boolean(again?.html.includes('3 updated')), again?.html.match(/Done: [^<]*/)?.[0]);

if (failures.length) {
  console.log(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.log(`::error::${failure}`);
  process.exit(1);
}
console.log('\nAll checks passed.');
process.exit(0);
