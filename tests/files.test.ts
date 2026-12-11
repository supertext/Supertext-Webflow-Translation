import { TranslationFiles } from 'supertext-sdk';
import { describe, expect, it } from 'vitest';
import { formatReference, MAX_UPLOAD_BYTES, parseReference } from '../src/translation/files.js';
import { setup, SITE_ID, STANDARD_SETTINGS } from './helpers.js';
import { cms, COLLECTION_BLOG, PAGE_ABOUT, PAGE_HOME, POST_ORIGINS } from './standin/seed.js';

type Env = ReturnType<typeof setup>;

/** Translates every unit of an XLIFF file: `<target>` = fn(source content), inline codes kept. */
const translateXliff = (xliff: string, fn: (source: string, id: string) => string | null) =>
  xliff.replace(/<trans-unit id="([^"]+)"([^>]*)>\s*<source>([\s\S]*?)<\/source>/g, (all, id: string, attrs: string, src: string) => {
    const target = fn(src, id);
    return target === null ? all : `<trans-unit id="${id}"${attrs}>\n<source>${src}</source><target>${target}</target>`;
  });

async function ready() {
  const env = setup();
  await env.connect();
  await env.saveSettings(STANDARD_SETTINGS);
  return env;
}

const exportFile = (env: Env, body: Record<string, unknown>) => env.api('POST', '/api/export', body);

async function importFile(env: Env, content: string, options: { includeChanged?: boolean; overwrite?: boolean } = {}) {
  const form = new FormData();
  form.set('csrf', await env.csrf());
  form.set('file', new File([content], 'translated.xlf'));
  if (options.includeChanged) form.set('includeChanged', '1');
  if (options.overwrite !== false) form.set('overwrite', '1');
  const response = await env.request('/import', { method: 'POST', body: form });
  return { status: response.status, html: await response.text() };
}

describe('references', () => {
  it('round-trip site, kind, item and language', () => {
    const ref = { accountId: SITE_ID, kind: 'page' as const, itemId: PAGE_ABOUT, language: 'de-ch' };
    expect(formatReference(ref)).toBe(`${SITE_ID}:page:${PAGE_ABOUT}:de-ch`);
    expect(parseReference(formatReference(ref))).toEqual(ref);
    const item = { accountId: SITE_ID, kind: 'cms-item' as const, itemId: cms(COLLECTION_BLOG, POST_ORIGINS), language: 'fr-ch' };
    expect(parseReference(formatReference(item))).toEqual(item);
  });

  it.each(['', 'page:12', `${SITE_ID}:site-page:1:de-ch`, `${SITE_ID}:page::de-ch`, '%E0:page:1:de'])('refuses %j', (ref) => {
    expect(parseReference(ref)).toBeNull();
  });
});

describe('export for translation', () => {
  it('downloads XLIFF with the extraction keys and the mapped languages, without calling Supertext', async () => {
    const env = await ready();
    const response = await exportFile(env, { kind: 'page', itemId: PAGE_ABOUT, languages: ['de-ch', 'fr-ch'], format: 'xliff' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/x-xliff+xml');
    expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="webflow-${PAGE_ABOUT}.xlf"`);
    const files = TranslationFiles.read(await response.text());
    expect(files.map((f) => [f.plugin, f.reference, f.sourceLanguage, f.targetLanguage])).toEqual([
      ['Supertext-Webflow-Translation', `${SITE_ID}:page:${PAGE_ABOUT}:de-ch`, 'en', 'de-CH'],
      ['Supertext-Webflow-Translation', `${SITE_ID}:page:${PAGE_ABOUT}:fr-ch`, 'en', 'fr-CH'],
    ]);
    const keys = files[0].units.map((u) => u.key);
    expect(keys).toEqual(expect.arrayContaining(['title', 'seo.title', 'seo.description', 'dom.a245c12d-995b-55ee-5ec7-000000000001.0']));
    expect(new Set(keys).size).toBe(keys.length);
    expect(env.supertext.documents).toEqual([]);
  });

  it('exports CMS items and needs exactly one language for HTML', async () => {
    const env = await ready();
    const html = await exportFile(env, { kind: 'cms-item', itemId: cms(COLLECTION_BLOG, POST_ORIGINS), languages: ['de-ch'], format: 'html' });
    expect(html.headers.get('Content-Disposition')).toBe(`attachment; filename="webflow-${COLLECTION_BLOG}_${POST_ORIGINS}-de-ch.html"`);
    expect(await html.text()).toContain('We buy cocoa directly from farmers in <strong>Ecuador</strong>.');
    const two = await exportFile(env, { kind: 'cms-item', itemId: cms(COLLECTION_BLOG, POST_ORIGINS), languages: ['de-ch', 'fr-ch'], format: 'html' });
    expect(two.status).toBe(400);
    expect(((await two.json()) as { error: { message: string } }).error.message).toBe('Choose exactly one language for an HTML file.');
  });
});

describe('import translation', () => {
  it('writes the language like a Supertext translation', async () => {
    const env = await ready();
    const xliff = await (await exportFile(env, { kind: 'page', itemId: PAGE_ABOUT, languages: ['de-ch'], format: 'xliff' })).text();
    const result = await importFile(env, translateXliff(xliff, (s) => `DE ${s}`));
    expect(result.status).toBe(200);
    expect(result.html).toContain('Translated');
    expect(result.html).toMatch(/Imported: \d+/);
    const german = env.webflow.pageLocale(PAGE_ABOUT, 'de-CH');
    expect(german.meta.title).toBe('DE About us');
    expect(String(german.nodes['a245c12d-995b-55ee-5ec7-000000000002'].text)).toContain('<strong>');
    expect(env.supertext.documents).toEqual([]);
  });

  it('adds a CMS variant from a file', async () => {
    const env = await ready();
    const xliff = await (await exportFile(env, { kind: 'cms-item', itemId: cms(COLLECTION_BLOG, POST_ORIGINS), languages: ['fr-ch'], format: 'xliff' })).text();
    await importFile(env, translateXliff(xliff, (s) => `FR ${s}`));
    const french = env.webflow.variant(COLLECTION_BLOG, POST_ORIGINS, 'fr-CH')!;
    expect(french.fieldData).toMatchObject({ name: 'FR Where our cocoa comes from', slug: 'where-our-cocoa-comes-from' });
  });

  it('keeps languages translated before unless asked, and writes only what the file brings', async () => {
    const env = await ready();
    await env.translate('page', PAGE_ABOUT, ['de-ch']);
    const xliff = await (await exportFile(env, { kind: 'page', itemId: PAGE_ABOUT, languages: ['de-ch'], format: 'xliff' })).text();
    const file = translateXliff(xliff, (_s, id) => (id === 'title' ? 'Wer wir sind' : null));

    const kept = await importFile(env, file, { overwrite: false });
    expect(kept.html).toContain('Translated before, kept');
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.title).toBe('Über uns');

    const updated = await importFile(env, file);
    expect(updated.html).toContain('Translation updated');
    expect(updated.html).toContain('Imported: 1');
    expect(updated.html).toMatch(/Not translated in the file: \d+/);
    const german = env.webflow.pageLocale(PAGE_ABOUT, 'de-CH');
    expect(german.meta.title).toBe('Wer wir sind');
    // Untranslated in the file: what the locale had stays.
    expect((german.meta.seo as Record<string, string>).title).toBe('Über Swiss Chocolate Co.');
    expect(german.nodes['a245c12d-995b-55ee-5ec7-000000000001'].text).toBe('<h1>Unsere Geschichte</h1>');
  });

  it('imports texts whose source changed only with the option', async () => {
    const env = await ready();
    const xliff = await (await exportFile(env, { kind: 'page', itemId: PAGE_HOME, languages: ['fr-ch'], format: 'xliff' })).text();
    const file = translateXliff(xliff, (s) => `FR ${s}`);
    env.webflow.editNode(PAGE_HOME, 'a245c12d-995b-55ee-5ec7-000000000011', '<h1>Handmade chocolate from Bern, since 1932</h1>');

    const skipped = await importFile(env, file);
    expect(skipped.html).toContain('Skipped, source changed since the export: 1');
    expect(env.webflow.pageLocale(PAGE_HOME, 'fr-CH').nodes['a245c12d-995b-55ee-5ec7-000000000011']).toBeUndefined();

    const included = await importFile(env, file, { includeChanged: true });
    expect(included.html).not.toContain('Skipped');
    expect(env.webflow.pageLocale(PAGE_HOME, 'fr-CH').nodes['a245c12d-995b-55ee-5ec7-000000000011'].text).toBe('<h1>FR Handmade chocolate from Bern</h1>');
  });

  it('refuses files of other systems, other sites, unknown items and languages the site lacks', async () => {
    const env = await ready();
    const job = (plugin: string, reference: string) => ({
      plugin,
      reference,
      sourceLanguage: 'en',
      targetLanguage: 'de-CH',
      segments: [{ key: 'title', text: 'About us', html: true }],
    });
    const file = translateXliff(
      TranslationFiles.exportXliff([
        job('Mailchimp-Supertext-Translation', 'x'),
        job('Supertext-Webflow-Translation', `64f0c0ffee0000000000ffff:page:${PAGE_ABOUT}:de-ch`),
        job('Supertext-Webflow-Translation', `${SITE_ID}:page:64f0c0ffee0000000000eeee:de-ch`),
        job('Supertext-Webflow-Translation', `${SITE_ID}:page:${PAGE_ABOUT}:ja`),
      ]),
      (s) => `X ${s}`,
    );
    const result = await importFile(env, file);
    expect(result.html).toContain('This file belongs to another system (Mailchimp-Supertext-Translation).');
    expect(result.html.match(/The item this file was exported from no longer exists\./g)?.length).toBe(2);
    expect(result.html).toContain('The site has no language ja.');
    expect(env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta).toEqual({});
  });

  it('reports unreadable and too large files, and needs the session and its CSRF token', async () => {
    const env = await ready();
    expect((await importFile(env, 'hello')).html).toContain('This file isn&#39;t a valid XLIFF or HTML translation file.');
    const big = await env.request('/import', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(MAX_UPLOAD_BYTES + 100_000) },
      body: '--x--',
    });
    expect(await big.text()).toContain('The file is too large (at most 10 MB).');
    const form = new FormData();
    form.set('csrf', 'forged');
    form.set('file', new File(['<xliff/>'], 'a.xlf'));
    const forged = await env.request('/import', { method: 'POST', body: form });
    expect(forged.headers.get('location')).toBe('/?error=session');
    env.clearCookies();
    expect((await env.request('/import')).headers.get('location')).toBe('/');
  });
});
