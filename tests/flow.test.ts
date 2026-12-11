import { SDK_VERSION } from 'supertext-sdk';
import { describe, expect, it } from 'vitest';
import { services } from '../src/app.js';
import { SESSION_COOKIE, Sessions } from '../src/auth/session.js';
import { REVIEW_URL } from '../src/config.js';
import { checkInstalls, DELETE_AFTER_DAYS } from '../src/webflow/installs.js';
import { setup, SITE_ID, STANDARD_SETTINGS, V2_SETTINGS } from './helpers.js';
import {
  cms,
  COLLECTION_BLOG,
  COLLECTION_PRODUCTS,
  COMPONENT_CTA,
  COMPONENT_FOOTER,
  PAGE_ABOUT,
  PAGE_CONTACT,
  PAGE_HOME,
  POST_ORIGINS,
  POST_STORY,
  POST_TASTING,
  PRODUCT_DARK,
  SECOND_SITE_ID,
} from './standin/seed.js';

type Env = ReturnType<typeof setup>;

async function ready(env: Env = setup(), settings: [string, string][] = STANDARD_SETTINGS) {
  await env.connect();
  await env.saveSettings(settings);
  return env;
}

const post = (env: Env, path: string, csrf: string) =>
  env.request(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }).toString() });

describe('connecting Webflow', () => {
  it('authorizes through OAuth, reads the site and its languages, and opens the Translate page', async () => {
    const env = setup();
    expect(await (await env.request('/')).text()).toContain('Connect Webflow');
    const begin = await env.request('/oauth/start');
    const location = new URL(begin.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://webflow.test/oauth/authorize');
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe('sites:read pages:read pages:write components:read components:write cms:read cms:write authorized_user:read');
    expect(location.searchParams.get('redirect_uri')).toBe('https://app.test/oauth/callback');

    const done = await env.connect();
    // A new site translates into all its languages: straight to the Translate page.
    expect(done.headers.get('location')).toBe('/');
    const account = (await env.store.getAccount(SITE_ID))!;
    expect(account).toMatchObject({ accountName: 'Swiss Chocolate Co.', siteShortName: 'swiss-chocolate', sourceLanguage: 'en', targets: ['de-ch', 'fr-ch', 'it-ch'], classicApi: true });
    expect(account.accessToken).toMatch(/^standin-token-/);
    expect(account.locales.map((l) => [l.tag, l.primary])).toEqual([['en', true], ['de-ch', false], ['fr-ch', false], ['it-ch', false]]);
    const settings = await (await env.request('/settings')).text();
    expect(settings).toContain('Connected to the Webflow site <strong>Swiss Chocolate Co.</strong>');
    expect(settings).toContain('English (en)');
    expect(settings).toContain('German (Switzerland)');
    expect(settings).toContain('(not public in Webflow yet)');
  });

  it('refuses a forged OAuth state', async () => {
    const env = setup();
    const response = await env.request('/oauth/callback?code=code-1&state=forged');
    expect(response.headers.get('location')).toBe('/?error=session');
  });

  it('refuses API calls without a session or CSRF token', async () => {
    const env = setup();
    expect((await env.request('/api/jobs', { method: 'POST', body: '{}' })).status).toBe(401);
    await env.connect();
    const response = await env.request('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(403);
  });

  it('lets one authorization switch between its sites, each with its own settings', async () => {
    const env = setup();
    env.webflow.authorizeSites = [SITE_ID, SECOND_SITE_ID];
    const done = await env.connect();
    expect(done.headers.get('location')).toBe('/sites');
    const chooser = await (await env.request('/sites')).text();
    expect(chooser).toContain('Swiss Chocolate Co.');
    expect(chooser).toContain('Chocolate Workshop Blog');
    const second = await env.request(`/sites/${SECOND_SITE_ID}`);
    // The second site has no other languages yet: its settings first, and the Translate page says why.
    expect(second.headers.get('location')).toBe('/settings');
    expect(await (await env.request('/settings')).text()).toContain('This site has no other languages yet');
    const home = await (await env.request('/')).text();
    expect(home).toContain('Add languages to your site in Webflow');
    expect(home).toContain('href="/sites"');
    // A site the authorization doesn't cover can't be opened.
    expect((await env.request('/sites/64f0c0ffee0000000000ffff')).headers.get('location')).toBe('/sites');
    await env.request(`/sites/${SITE_ID}`);
    expect(await (await env.request('/settings')).text()).toContain('Swiss Chocolate Co.');
  });
});

describe('the Translate page', () => {
  it('lists static pages, editable components and the CMS items of every collection', async () => {
    const env = await ready();
    const pages = await (await env.request('/')).text();
    expect(pages).toContain('About us');
    expect(pages).toContain('Contact');
    expect(pages).not.toContain('Blog Posts Template');
    const components = await (await env.request('/?kind=component')).text();
    expect(components).toContain('CTA banner');
    expect(components).toContain('Marketing');
    expect(components).not.toContain('Shared logo');
    const items = await (await env.request('/?kind=cms-item')).text();
    expect(items).toContain('The story of our pralines');
    expect(items).toContain('Dark chocolate 72%');
    expect(items).toContain('Blog Posts');
    expect(await (await env.request('/?kind=cms-item&q=products')).text()).not.toContain('The story of our pralines');
    expect(pages).toContain('Translated pages and components appear on your live site the next time you publish the site in Webflow.');
  });

  it('marks the languages the app translated, linking into the Designer', async () => {
    const env = await ready();
    await env.translate('page', PAGE_ABOUT, ['de-ch']);
    const html = await (await env.request('/?refresh=1')).text();
    expect(html).toContain(`href="https://webflow.com/design/swiss-chocolate?pageId=${PAGE_ABOUT}"`);
    const missing = await (await env.request('/?show=missing')).text();
    expect(missing).toContain(`for="i-${PAGE_ABOUT}"`);
    // German only: French is still missing.
    const complete = await (await env.request('/?show=complete')).text();
    expect(complete).not.toContain(`for="i-${PAGE_ABOUT}"`);
  });
});

describe('pages', () => {
  it('writes the text, form fields, component overrides and SEO texts into the language, never the primary', async () => {
    const env = await ready();
    const { job } = await env.translate('page', PAGE_ABOUT, ['de-ch', 'fr-ch']);
    expect(job.items.map((item) => [item.language, item.state])).toEqual([['de-ch', 'created'], ['fr-ch', 'created']]);
    const german = env.webflow.pageLocale(PAGE_ABOUT, 'de-CH');
    expect(german.meta).toEqual({
      title: 'Über uns',
      seo: { title: 'Über Swiss Chocolate Co.', description: 'Familienbetrieb für Schokolade in Bern seit 1932.' },
    });
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000001'].text).toBe('<h1>Unsere Geschichte</h1>');
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000002'].text).toBe(
      '<p>Wir stellen in unserer Werkstatt in Bern <strong>Bean-to-Bar</strong>-Schokolade her. <a href="https://example.com/visit" data-w-id="b31070f2-1">Besuchen Sie uns</a> samstags.</p>',
    );
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000005'].propertyOverrides).toEqual([
      { propertyId: '990900000000000000000001', text: 'Seit 1932 in Bern gemacht' },
      { propertyId: '990900000000000000000002', text: '<div><p>Probieren Sie noch heute unsere <em>dunkle Schokolade</em>.</p></div>' },
    ]);
    // The image and the number aren't sent; the primary locale is never written.
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000003']).toBeUndefined();
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000004']).toBeUndefined();
    const writes = env.webflow.requests.filter((r) => r.method !== 'GET');
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((r) => /localeId=10c00000000000000000000(2|3)$/.test(r.path))).toBe(true);
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'fr-CH').meta.title).toBe('À propos de nous');
    expect(job.items[0].targetId).toBe(PAGE_ABOUT);
  });

  it('translates forms: placeholders, choices and button texts', async () => {
    const env = await ready();
    await env.translate('page', PAGE_CONTACT, ['fr-ch']);
    const nodes = Object.values(env.webflow.pageLocale(PAGE_CONTACT, 'fr-CH').nodes);
    expect(nodes).toContainEqual({ nodeId: 'a245c12d-995b-55ee-5ec7-000000000022', placeholder: 'Votre adresse e-mail' });
    expect(nodes).toContainEqual({ nodeId: 'a245c12d-995b-55ee-5ec7-000000000023', choices: [{ value: 'order', text: 'Une commande' }, { value: 'visit', text: 'Une visite' }] });
    expect(nodes).toContainEqual({ nodeId: 'a245c12d-995b-55ee-5ec7-000000000024', value: 'Envoyer', waitingText: 'Veuillez patienter…' });
  });

  it('writes the Open Graph texts only where the page has its own', async () => {
    const env = await ready();
    await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(env.webflow.pageLocale(PAGE_HOME, 'de-CH').meta).toEqual({
      title: 'Startseite',
      seo: { title: 'Swiss Chocolate Co.', description: 'Handgemachte Schokolade aus Bern.' },
      openGraph: { title: 'Frisch aus unserer Werkstatt' },
    });
  });

  it('fails the language when Webflow refuses part of the text, with its reason', async () => {
    const env = await ready();
    // The original changed meanwhile: the translation's tags no longer match (Webflow lists it in `errors`).
    const handle = env.webflow.handle;
    env.webflow.handle = async (request) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/dom')) {
        return new Response(JSON.stringify({ errors: ['Node a245: the HTML tags must be the same as the original\'s'] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return handle(request);
    };
    const { job } = await env.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(job.items[0]).toMatchObject({ state: 'failed', error: { code: 'webflowRefused' } });
    expect(await (await env.api('GET', `/api/jobs/${job.id}`)).text()).toContain('Webflow refused part of the translation');
  });

  it("translates the address the first time, where the site's plan allows it, and keeps it later", async () => {
    const env = await ready();
    env.webflow.advancedLocalization();
    await env.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.slug).toBe('ueber-uns');
    // The home page has no address.
    await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(env.webflow.pageLocale(PAGE_HOME, 'de-CH').meta.slug).toBeUndefined();
    // A later update keeps the address (published links stay valid).
    env.supertext.documents.length = 0;
    await env.translate('page', PAGE_ABOUT, ['de-ch'], true);
    expect(env.supertext.documents[0].html).not.toContain('about us<');
  });

  it("keeps the original address when the site's plan doesn't allow localized slugs, or the setting is off", async () => {
    const env = await ready();
    const { job } = await env.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(job.items[0].state).toBe('created');
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.slug).toBeUndefined();
    const off = await ready(setup(), STANDARD_SETTINGS.filter(([name]) => name !== 'translateUrls'));
    off.webflow.advancedLocalization();
    await off.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(off.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.slug).toBeUndefined();
  });

  it('keeps languages translated before unless asked to update them', async () => {
    const env = await ready();
    await env.translate('page', PAGE_ABOUT, ['de-ch']);
    env.supertext.documents.length = 0;
    const kept = await env.translate('page', PAGE_ABOUT, ['de-ch', 'fr-ch']);
    expect(kept.job.items.map((item) => item.state)).toEqual(['kept', 'created']);
    expect(env.supertext.documents.map((d) => d.target)).toEqual(['fr-CH']);
    env.webflow.editNode(PAGE_ABOUT, 'a245c12d-995b-55ee-5ec7-000000000001', '<h1>About us</h1>');
    const updated = await env.translate('page', PAGE_ABOUT, ['de-ch'], true);
    expect(updated.job.items[0].state).toBe('updated');
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').nodes['a245c12d-995b-55ee-5ec7-000000000001'].text).toBe('<h1>Über uns</h1>');
  });
});

describe('components', () => {
  it('translates the definition and its property defaults for every page that uses it', async () => {
    const env = await ready();
    const { job } = await env.translate('component', COMPONENT_CTA, ['de-ch']);
    expect(job.items[0].state).toBe('created');
    const german = env.webflow.componentLocale(COMPONENT_CTA, 'de-CH');
    expect(Object.values(german.nodes)).toEqual([{ nodeId: 'a245c12d-995b-55ee-5ec7-000000000041', text: '<div>Jetzt bestellen</div>' }]);
    expect(german.properties).toEqual({
      '990900000000000000000001': 'Frisch aus unserer Werkstatt',
      '990900000000000000000002': '<div><p>Kostenlose Lieferung in der Schweiz.</p></div>',
      '990900000000000000000003': 'Eine Tafel dunkle Schokolade',
    });
    await env.translate('component', COMPONENT_FOOTER, ['fr-ch']);
    expect(env.webflow.componentLocale(COMPONENT_FOOTER, 'fr-CH').nodes['a245c12d-995b-55ee-5ec7-000000000032'].text).toBe('<a href="/contact" data-w-id="b31070f2-3">Contactez-nous</a>');
  });
});

describe('CMS items', () => {
  it('adds a variant in the language as a draft, with the other fields of the original', async () => {
    const env = await ready();
    const { job } = await env.translate('cms-item', cms(COLLECTION_BLOG, POST_ORIGINS), ['fr-ch']);
    expect(job.items[0]).toMatchObject({ state: 'created', targetId: cms(COLLECTION_BLOG, POST_ORIGINS) });
    const french = env.webflow.variant(COLLECTION_BLOG, POST_ORIGINS, 'fr-CH')!;
    expect(french.isDraft).toBe(true);
    expect(french.fieldData).toMatchObject({
      name: 'D’où vient notre cacao',
      slug: 'd-ou-vient-notre-cacao',
      'post-body': '<p>Nous achetons le cacao directement auprès d’agriculteurs en <strong>Équateur</strong>.</p>',
      'post-summary': 'Un cacao équitable, de la ferme à Berne.',
    });
    // The original is unchanged.
    expect(env.webflow.variant(COLLECTION_BLOG, POST_ORIGINS, 'en')!.fieldData).toMatchObject({ name: 'Where our cocoa comes from' });
  });

  it('updates a variant that exists already, only the translated fields; the embed and the image stay', async () => {
    const env = await ready();
    await env.translate('cms-item', cms(COLLECTION_BLOG, POST_STORY), ['de-ch']);
    expect(env.webflow.requests.some((r) => r.method === 'POST' && r.path.includes('/items/insert'))).toBe(false);
    const patch = env.webflow.requests.find((r) => r.method === 'PATCH')!;
    expect(Object.keys((patch.body as { items: { fieldData: object }[] }).items[0].fieldData).sort()).toEqual(['name', 'post-body', 'post-summary']);
    const german = env.webflow.variant(COLLECTION_BLOG, POST_STORY, 'de-CH')!.fieldData as Record<string, unknown>;
    expect(german.name).toBe('Die Geschichte unserer Pralinen');
    expect(german['post-body']).toContain('<div class="w-embed"><script>track()</script></div>');
    expect(german['post-body']).toContain('alt="Pralinen auf einem Tablett"');
    expect(german['main-image']).toEqual({ fileId: expect.any(String), url: 'https://cdn.example/praline.jpg', alt: 'Pralines' });
    // A variant made by hand keeps its address (only new ones get a translated one).
    expect(german.slug).toBe('the-story-of-our-pralines');
  });

  it('is published right away only with the setting, and pages never', async () => {
    const env = await ready();
    await env.translate('cms-item', cms(COLLECTION_PRODUCTS, PRODUCT_DARK), ['de-ch']);
    expect(env.webflow.published).toEqual([]);
    await env.saveSettings([...STANDARD_SETTINGS, ['publishTranslations', '1']]);
    const { job, html } = await env.translate('cms-item', cms(COLLECTION_BLOG, POST_TASTING), ['de-ch']);
    expect(job.items[0]).toMatchObject({ state: 'created', published: true });
    expect(env.webflow.published).toEqual([`${POST_TASTING}:c10c00000000000000000002`]);
    expect(html).toContain('Translated and published');
    const page = await env.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(page.job.items[0].published).toBeUndefined();
    expect(env.webflow.published).toHaveLength(1);
  });
});

describe('batches', () => {
  it('translates several items in one job, and an item that fails does not stop the others', async () => {
    const env = await ready();
    env.webflow.failItem(PAGE_CONTACT, 404, 10);
    const { job, html } = await env.translate('page', [PAGE_ABOUT, PAGE_CONTACT, PAGE_HOME], ['de-ch', 'fr-ch']);
    expect(job.status).toBe('done');
    const states = (id: string) => job.items.filter((item) => item.itemId === id).map((item) => item.state);
    expect(states(PAGE_ABOUT)).toEqual(['created', 'created']);
    expect(states(PAGE_CONTACT)).toEqual(['failed', 'failed']);
    expect(states(PAGE_HOME)).toEqual(['created', 'created']);
    expect(job.items.find((item) => item.itemId === PAGE_CONTACT)!.error).toMatchObject({ code: 'itemMissing' });
    expect(html).toContain('About us and 2 more');
  });

  it('refuses more than 50 items, items that are not IDs and kinds that do not exist', async () => {
    const env = await ready();
    const many = Array.from({ length: 51 }, (_, i) => `64f0c0ffee0000000000${String(i).padStart(4, '0')}`);
    expect((await env.api('POST', '/api/jobs', { kind: 'page', itemIds: many, languages: ['de-ch'] })).status).toBe(400);
    expect((await env.api('POST', '/api/jobs', { kind: 'page', itemIds: ['../sites'], languages: ['de-ch'] })).status).toBe(400);
    expect((await env.api('POST', '/api/jobs', { kind: 'cms-item', itemIds: [POST_STORY], languages: ['de-ch'] })).status).toBe(400);
    expect((await env.api('POST', '/api/jobs', { kind: 'site-page', itemIds: [PAGE_ABOUT], languages: ['de-ch'] })).status).toBe(400);
    expect((await env.api('POST', '/api/jobs', { kind: 'page', itemIds: [PAGE_ABOUT], languages: ['ja'] })).status).toBe(400);
  });
});

describe("Webflow's limits", () => {
  it("waits as long as Webflow's Retry-After says and goes on", async () => {
    const env = await ready();
    env.webflow.rateLimit(2);
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(job.items[0].state).toBe('created');
    expect(env.sleeps.length).toBe(2);
    expect(env.sleeps.every((ms) => ms < 1000)).toBe(true);
  });

  it('says so when Webflow keeps refusing', async () => {
    const env = await ready();
    env.webflow.rateLimit(50);
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(job).toMatchObject({ status: 'failed', error: { code: 'webflowRateLimited' } });
  });
});

describe('languages', () => {
  it('offers only the site\'s languages, and sends nothing for one without a Supertext code', async () => {
    const env = await ready();
    // A language the site doesn't have is dropped.
    await env.saveSettings([['classicApi', '1'], ['target', 'de-ch'], ['target', 'ja'], ['code:de-ch', 'de-DE'], ['tone', 'more']]);
    const account = (await env.store.getAccount(SITE_ID))!;
    expect(account.targets).toEqual(['de-ch']);
    expect(account.languageCodes).toEqual({ 'de-ch': 'de-DE' });
    await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(env.supertext.documents.map((d) => [d.target, d.source, d.politeness])).toEqual([['de-DE', 'en', 'more']]);
  });

  it("refuses codes Supertext doesn't offer", async () => {
    const env = await ready();
    const saved = await env.saveSettings([['target', 'de-ch'], ['code:de-ch', 'de-XX']]);
    expect(saved.headers.get('location')).toContain('invalid=de-XX');
  });

  it('fails a language the site no longer has in Webflow', async () => {
    const env = await ready();
    env.webflow.withoutLocalization();
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(job).toMatchObject({ status: 'failed', error: { code: 'noLocalization' } });
  });
});

describe('Translation review', () => {
  it('sends languages with review on through the review service, the others directly', async () => {
    const env = setup({ SUPERTEXT_REVIEW_URL: 'https://review.test/v1/' });
    await ready(env, [...STANDARD_SETTINGS, ['review', 'de-ch']]);
    expect((await env.store.getAccount(SITE_ID))!.reviewLanguages).toEqual(['de-ch']);
    env.supertextRequests.length = 0;
    const { job } = await env.translate('page', PAGE_ABOUT, ['de-ch', 'fr-ch']);
    expect(job.items.map((item) => item.state)).toEqual(['created', 'created']);
    expect(env.supertextRequests.filter((call) => call.startsWith('POST review.test'))).toHaveLength(1);
    expect(env.supertextRequests.filter((call) => call.startsWith('POST supertext.test'))).toHaveLength(1);
  });

  it("defaults to Supertext's review service, off for every language until ticked", async () => {
    const env = setup({ SUPERTEXT_REVIEW_URL: undefined as unknown as string });
    expect(env.config.reviewUrl).toBe(REVIEW_URL);
    await env.connect();
    expect((await env.store.getAccount(SITE_ID))!.reviewLanguages).toEqual([]);
  });
});

describe('interface language', () => {
  it('follows the browser, and Settings can choose another one for this browser only', async () => {
    const env = await ready();
    await env.saveSettings([...STANDARD_SETTINGS, ['uiLanguage', 'de']]);
    const german = await (await env.request('/settings')).text();
    expect(german).toContain('Supertext-Einstellungen');
    expect(await (await env.request('/')).text()).toContain('Mit Supertext übersetzen');
    expect(await (await env.request('/?lang=fr')).text()).toContain('Traduire avec Supertext');
  });

  it('offers the four languages as links on the connect page', async () => {
    const env = setup();
    expect(await (await env.request('/')).text()).toContain('href="/?lang=fr"');
    expect(await (await env.request('/?lang=it')).text()).toContain('Connettere Webflow');
  });
});

describe('Webflow tokens', () => {
  it('forgets the token when Webflow refuses it (the app was removed from the site)', async () => {
    const env = await ready();
    env.webflow.revoke();
    const page = await (await env.request('/?kind=component&refresh=1')).text();
    expect(page).toContain('Webflow refused the connection');
    expect((await env.store.getAccount(SITE_ID))!.accessToken).toBe('');
    expect(await (await env.request('/')).text()).toContain('Connect Webflow');
  });
});

describe('disconnecting', () => {
  it('revokes the token in Webflow and deletes the site and its data', async () => {
    const env = await ready();
    await env.translate('page', PAGE_HOME, ['de-ch']);
    const response = await post(env, '/disconnect', await env.csrf());
    expect(response.headers.get('location')).toBe('/?disconnected=1');
    expect(await env.store.getAccount(SITE_ID)).toBeUndefined();
    expect(await env.store.recentJobs(SITE_ID, 5)).toEqual([]);
    // The token no longer works in Webflow.
    expect((await env.fetchFn('https://webflow.test/v2/token/introspect', { headers: { Authorization: 'Bearer standin-token-2' } })).status).toBe(401);
  });

  it('notices a removal in Webflow within a day and deletes the data 30 days later', async () => {
    let now = Date.now();
    const env = await ready();
    await env.translate('page', PAGE_HOME, ['de-ch']);
    const { webflow } = services({ config: env.config, store: env.store, fetch: env.fetchFn });
    expect(await checkInstalls({ store: env.store, webflow, now: () => now })).toEqual({ checked: 1, uninstalled: [], deleted: [], unreadable: [] });

    env.webflow.revoke();
    expect(await checkInstalls({ store: env.store, webflow, now: () => now })).toMatchObject({ uninstalled: [SITE_ID], deleted: [] });
    const account = await env.store.getAccount(SITE_ID);
    expect(account?.accessToken).toBe('');
    expect(account?.disconnectedAt).toBeTruthy();
    expect((await env.request('/settings')).headers.get('location')).toBe('/');

    now += (DELETE_AFTER_DAYS - 1) * 86_400_000;
    expect((await checkInstalls({ store: env.store, webflow, now: () => now })).deleted).toEqual([]);
    now += 2 * 86_400_000;
    expect((await checkInstalls({ store: env.store, webflow, now: () => now })).deleted).toEqual([SITE_ID]);
    expect(await env.store.getAccount(SITE_ID)).toBeUndefined();
  });

  it('keeps everything when the site connects again within the grace period', async () => {
    const env = await ready();
    await env.saveSettings([...STANDARD_SETTINGS.filter(([n, v]) => !(n === 'target' && v === 'fr-ch'))]);
    env.webflow.revoke();
    await env.store.saveTokens(SITE_ID, null);
    await env.connect();
    const account = await env.store.getAccount(SITE_ID);
    expect(account?.disconnectedAt).toBeUndefined();
    // The settings made before stay (a returning site keeps its own choice of languages).
    expect(account?.targets).toEqual(['de-ch']);
  });
});

describe('people and sessions', () => {
  it('knows who logged in: shown in the header and in History, with Log out', async () => {
    const env = setup();
    env.webflow.user = { id: '650000000000000000000101', email: 'anna@swiss-chocolate.example' };
    await ready(env);
    const settings = await (await env.request('/settings')).text();
    expect(settings).toContain('anna@swiss-chocolate.example');
    expect(settings).toContain('action="/logout"');
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(job.startedBy).toBe('anna@swiss-chocolate.example');
    expect(await (await env.request('/history')).text()).toContain('Started by anna@swiss-chocolate.example');
  });

  it('gives each person their own session; Log out ends only this one', async () => {
    const env = setup();
    env.webflow.user = { id: '650000000000000000000101', email: 'anna@swiss-chocolate.example' };
    await ready(env);
    const anna = env.saveCookies();
    env.clearCookies();
    env.webflow.user = { id: '650000000000000000000102', email: 'ben@swiss-chocolate.example' };
    await env.connect();
    expect(await (await env.request('/settings')).text()).toContain('ben@swiss-chocolate.example');
    const loggedOut = await post(env, '/logout', await env.csrf());
    expect(loggedOut.headers.get('location')).toBe('/?loggedOut=1');
    expect(await (await env.request('/?loggedOut=1')).text()).toContain('You are logged out');
    env.restoreCookies(anna);
    expect(await (await env.request('/settings')).text()).toContain('anna@swiss-chocolate.example');
  });

  it('ends every earlier session on Disconnect, also after connecting again', async () => {
    const env = await ready();
    const before = env.saveCookies();
    await post(env, '/disconnect', await env.csrf());
    await env.connect();
    expect((await env.request('/settings')).status).toBe(200);
    env.restoreCookies(before);
    expect((await env.request('/settings')).headers.get('location')).toBe('/');
    expect(await (await env.request('/')).text()).toContain('Your session has ended');
  });

  it('ends a session after 7 days: logging in with Webflow again is required', async () => {
    const now = Date.now();
    const env = setup();
    await env.connect();
    const cookie = env.saveCookies();
    const account = await env.store.getAccount(SITE_ID);
    const old = new Sessions('session-secret').create(SITE_ID, account!.sessionEpoch!, { userId: '1', user: 'editor@swiss-chocolate.example' }, now - 8 * 86_400_000);
    const name = Object.keys(cookie).find((k) => k.endsWith(SESSION_COOKIE))!;
    env.restoreCookies({ ...cookie, [name]: old });
    expect((await env.request('/settings')).headers.get('location')).toBe('/');
  });
});

describe('history', () => {
  it('lists every translation, filtered by kind and outcome, each one opening its results', async () => {
    const env = await ready();
    env.webflow.failItem(PAGE_CONTACT, 404, 10);
    await env.translate('page', PAGE_CONTACT, ['de-ch']);
    await env.translate('component', COMPONENT_CTA, ['de-ch']);
    const all = await (await env.request('/history')).text();
    expect(all).toContain('2 translations');
    expect(await (await env.request('/history?kind=component')).text()).toContain('1 translation');
    expect(await (await env.request('/history?outcome=problems')).text()).toContain('1 translation');
    const id = /href="\/history\/([0-9a-f-]{36})"/.exec(all)![1];
    expect((await env.request(`/history/${id}`)).status).toBe(200);
  });
});

describe('Commando Center', () => {
  it('checks the key and reports "installed", then "settings_saved", with the site as the site', async () => {
    const env = await ready();
    await env.saveSettings(STANDARD_SETTINGS);
    await env.settle();
    expect(env.supertext.reports.map((report) => report.event)).toEqual(['installed', 'settings_saved', 'settings_saved']);
    expect(env.supertext.reports[0]).toMatchObject({
      event: 'installed',
      site_url: `https://webflow.com/sites/${SITE_ID}`,
      plugin: { name: 'Supertext-Webflow-Translation' },
      system: { name: 'Webflow' },
      api_key_check: { status: 'ok' },
      sdk_version: SDK_VERSION,
    });
    expect(JSON.stringify(env.supertext.reports)).not.toContain('server-key');
    expect(JSON.stringify(env.supertext.reports)).not.toContain('Swiss Chocolate');
  });

  it('sends the language mapping with Send configuration to Supertext', async () => {
    const env = await ready();
    await post(env, '/settings/configuration', await env.csrf());
    await env.settle();
    const report = env.supertext.reports.find((r) => r.event === 'extensions')!;
    expect(report.extensions).toEqual([]);
    expect(report.languages).toEqual(
      expect.arrayContaining([
        { code: 'en', supertext: 'en' },
        { code: 'de-ch', supertext: 'de-CH' },
      ]),
    );
  });

  it("uses the server's key only for the site SUPERTEXT_API_KEY_ACCOUNT names", async () => {
    const env = await ready(setup({ SUPERTEXT_API_KEY_ACCOUNT: '64f0c0ffee0000000000ffff' }));
    const response = await env.api('POST', '/api/jobs', { kind: 'page', itemIds: [PAGE_HOME], languages: ['de-ch'] });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'noApiKey' } });
  });

  it('stops the job when Supertext rejects the key', async () => {
    const env = await ready(setup({ SUPERTEXT_API_KEY: 'invalid' }));
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch', 'fr-ch']);
    expect(job).toMatchObject({ status: 'failed', error: { code: 'auth' } });
    expect(job.items.length).toBe(1);
    expect(env.webflow.pageLocale(PAGE_HOME, 'de-CH').nodes).toEqual({});
  });
});

describe('Classic API and the platform API', () => {
  it('starts new sites on the Classic API; unticked, it uses the platform API with the workspace key', async () => {
    const env = await ready(setup(), V2_SETTINGS);
    expect((await env.store.getAccount(SITE_ID))!.classicApi).toBe(false);
    env.supertextRequests.length = 0;
    const { job } = await env.translate('page', PAGE_ABOUT, ['de-ch']);
    expect(job.items[0].state).toBe('created');
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.title).toBe('Über uns');
    expect(env.supertextRequests.filter((call) => call.includes('/translate/')).every((call) => call === 'POST supertext-v2.test/v1/translate/ai/text')).toBe(true);
    expect(env.supertext.documents).toEqual([]);
  });

  it('shows what to do when the credit is used up', async () => {
    const env = await ready(setup({ SUPERTEXT_API_KEY_V2: 'no-credit' }), V2_SETTINGS);
    const { job } = await env.translate('page', PAGE_HOME, ['de-ch']);
    expect(job.items[0]).toMatchObject({ state: 'failed', error: { code: 'insufficientCredit' } });
  });
});
