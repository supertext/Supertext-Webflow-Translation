/**
 * Screenshots of the app's pages for the guides (docs/images), taken with Playwright against the
 * stand-in Webflow API (the sample site of tests/standin/seed.ts) and the real Supertext API when
 * SUPERTEXT_API_KEY is set (CI's secret), so the guides show real translations. Without a key the
 * Supertext stand-in translates (the sample site's texts from tests/standin/samples.json). Version
 * reports always go to the stand-in.
 *
 *   npm run docs:screenshots
 *
 * Chromium: Playwright's own (npx playwright install chromium), or CHROME=/path.
 */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, type Locator, type Page } from 'playwright';
import { LIVE_BASE_URL } from 'supertext-sdk/v1';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { MemoryStore } from '../../src/store/store.js';
import { createSupertextStandin } from '../standin/supertext.js';
import { createWebflowStandin } from '../standin/webflow.js';
import { cms, COLLECTION_BLOG, COMPONENT_CTA, PAGE_ABOUT, PAGE_CONTACT, PAGE_HOME, POST_ORIGINS, POST_STORY } from '../standin/seed.js';

const out = new URL('../../docs/images/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const listen = (fetch: (request: Request) => Response | Promise<Response>, port = 0) =>
  new Promise<string>((resolve) => {
    const server = serve({ fetch, port, hostname: '127.0.0.1' }, () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });

async function main() {
  const webflow = createWebflowStandin();
  const supertext = createSupertextStandin();
  const webflowUrl = await listen((request) => webflow.handle(request));
  const supertextUrl = await listen((request) => supertext.handle(request));
  const reviewUrl = await listen((request) => supertext.handle(request));
  // CI: the real Supertext API with the secret (typed into the key field below, a password field
  // that never shows it). The review service is pointed at the API itself, so Translation review
  // languages are translated for real too, without involving the review service.
  const liveKey = process.env.SUPERTEXT_API_KEY?.trim() ?? '';
  const port = 8790;
  const appUrl = `http://127.0.0.1:${port}`;
  const app = createApp({
    config: loadConfig({
      APP_URL: appUrl,
      WEBFLOW_CLIENT_ID: 'screenshots',
      WEBFLOW_CLIENT_SECRET: 'screenshots-secret',
      WEBFLOW_APP_BASE: webflowUrl,
      WEBFLOW_API_BASE: webflowUrl,
      ...(liveKey ? { SUPERTEXT_REVIEW_URL: LIVE_BASE_URL } : { SUPERTEXT_API_ENDPOINT: `${supertextUrl}/v1/`, SUPERTEXT_REVIEW_URL: `${reviewUrl}/v1/` }),
      SUPERTEXT_REPORT_URL: `${supertextUrl}/report`,
    }),
    store: new MemoryStore(),
  });
  app.use('/static/*', serveStatic({ root: new URL('../../public/', import.meta.url).pathname, rewriteRequestPath: (path) => path.replace(/^\/static/, '') }));
  await listen(app.fetch, port);

  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await browser.newPage({ viewport: { width: 1120, height: 900 }, deviceScaleFactor: 1, locale: 'en-US' });
  const shot = async (name: string, target: Locator | Page = page) => {
    await target.screenshot({ path: `${out}${name}.png`, animations: 'disabled' });
    console.log(`docs/images/${name}.png`);
  };
  const runJob = async () => {
    await page.click('#translate-button');
    await page.waitForURL(/[?&]job=/, { timeout: 300_000 });
    await page.waitForSelector('.job .notice', { timeout: 300_000 });
  };

  // Start page, then connect (the stand-in approves at once; a new site opens the Translate page).
  await page.goto(appUrl);
  await shot('connect', page.locator('.connect'));
  await page.click('text=Connect Webflow');
  await page.waitForURL(`${appUrl}/`);

  // Settings: key, the site's languages (Italian isn't public in Webflow yet: unticked), a connection test.
  await page.goto(`${appUrl}/settings`);
  await page.fill('input[name="apiKey"]', liveKey || 'Supertext-Auth-Key 0123456789abcdef');
  await page.uncheck('#t-it-ch');
  await page.check('input[name="review"][value="de-ch"]');
  await page.click('form.settings button.primary');
  await page.waitForSelector('.notice.success');
  await page.click('#test-button');
  await page.waitForSelector('#test-result.ok');
  await shot('settings', page.locator('main'));

  // Translate page: the About us page, German and French (Switzerland).
  await page.goto(`${appUrl}/?kind=page`);
  await page.check(`input[name="item"][value="${PAGE_ABOUT}"]`);
  await shot('translate-page', page.locator('#translate-form'));
  await runJob();
  await shot('translate-results', page.locator('.job'));
  await shot('translated-state', page.locator('table.items'));
  // Update existing translations is ticked by default, with its warning.
  await shot('overwrite-warning', page.locator('#translate-form'));

  // A component, in German.
  await page.goto(`${appUrl}/?kind=component&lang=de`);
  await page.check(`input[name="item"][value="${COMPONENT_CTA}"]`);
  await shot('translate-component-de', page.locator('#translate-form'));

  // CMS items: a batch of two blog posts.
  await page.goto(`${appUrl}/?kind=cms-item&lang=en`);
  await page.check(`input[name="item"][value="${cms(COLLECTION_BLOG, POST_STORY)}"]`);
  await page.check(`input[name="item"][value="${cms(COLLECTION_BLOG, POST_ORIGINS)}"]`);
  await shot('translate-cms', page.locator('#translate-form'));
  await runJob();
  await shot('cms-results', page.locator('.job'));

  // A batch of pages.
  await page.goto(`${appUrl}/?kind=page&lang=en`);
  await page.check(`input[name="item"][value="${PAGE_HOME}"]`);
  await page.check(`input[name="item"][value="${PAGE_CONTACT}"]`);
  await shot('translate-batch', page.locator('#translate-form'));
  await runJob();
  await shot('batch-results', page.locator('.job'));

  // Translation files: export the contact page as HTML for German, "translate" it with the sample
  // translations (as a translator would), import it.
  await page.goto(`${appUrl}/?kind=page&lang=en`);
  await page.check(`input[name="item"][value="${PAGE_CONTACT}"]`);
  await page.uncheck('input[name="language"][value="fr-ch"]');
  await page.check('input[name="format"][value="html"]');
  await shot('export-section', page.locator('#export-section'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-button')]);
  const exported = readFileSync(await download.path(), 'utf8');
  const german = JSON.parse(readFileSync(new URL('../standin/samples.json', import.meta.url), 'utf8')).de as Record<string, string>;
  const translated = exported.replace(/(<div data-st-id="\d+">)([\s\S]*?)(<\/div>)/g, (all, open: string, text: string, close: string) =>
    german[text] ? open + german[text] + close : all,
  );
  const file = join(mkdtempSync(join(tmpdir(), 'supertext-')), `webflow-${PAGE_CONTACT}-de-ch.html`);
  writeFileSync(file, translated);
  await page.goto(`${appUrl}/import`);
  await page.setInputFiles('input[name="file"]', file);
  await shot('import-form', page.locator('#import-form'));
  await page.click('#import-form button.primary');
  await page.waitForSelector('.job');
  await shot('import-results', page.locator('.job'));

  // History.
  await page.goto(`${appUrl}/history?lang=en`);
  await shot('history', page.locator('main'));

  // Phones: every page must fit a 390 px wide screen (wide tables scroll inside their card).
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await phone.context().addCookies(await page.context().cookies());
  for (const path of ['/?lang=en', '/?kind=cms-item', '/import', '/history', '/settings']) {
    await phone.goto(`${appUrl}${path}`);
    const width = await phone.evaluate(() => document.documentElement.scrollWidth);
    if (width > 390) throw new Error(`${path} is ${width}px wide on a phone (390px screen)`);
  }
  console.log('phone layout: all pages fit 390px');

  await browser.close();
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
