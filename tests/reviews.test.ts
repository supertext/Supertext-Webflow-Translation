import { describe, expect, it } from 'vitest';
import { isPublicUrl, keyTag } from '../src/translation/reviews.js';
import { setup, SITE_ID, STANDARD_SETTINGS, V2_SETTINGS } from './helpers.js';
import { PAGE_ABOUT } from './standin/seed.js';

type Env = ReturnType<typeof setup>;

/** The page's title in the locale, as the stand-in has it (undefined: nothing written). */
const titleIn = (env: Env, tag: string) => env.webflow.pageLocale(PAGE_ABOUT, tag).meta.title;

/** A public address, so the app registers Supertext's webhook (app.test isn't one). */
const APP_URL = 'https://webflow-app.example.org';

async function platform() {
  const env = setup({ APP_URL });
  await env.connect();
  await env.saveSettings(V2_SETTINGS);
  return env;
}

async function quote(env: Env, body: Record<string, unknown> = {}) {
  const response = await env.api('POST', '/api/reviews/quote', { kind: 'page', itemIds: [PAGE_ABOUT], languages: ['de-ch'], ...body });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> & { token?: string; error?: { code?: string; message?: string } } };
}

describe('expert review', () => {
  it('is offered only with the platform API', async () => {
    const env = setup();
    await env.connect();
    await env.saveSettings(STANDARD_SETTINGS);
    expect(await (await env.request('/?kind=page')).text()).not.toContain('id="review-section"');
    const refused = await quote(env);
    expect(refused.status).toBe(400);
    expect(refused.json.error?.code).toBe('reviewNeedsPlatform');

    await env.saveSettings(V2_SETTINGS);
    expect(await (await env.request('/?kind=page')).text()).toContain('id="review-section"');
  });

  it('quotes, orders once, and writes the delivered review through the signed webhook', async () => {
    const env = await platform();
    const priced = await quote(env, { briefing: 'Keep "Bean-to-Bar" in English.' });
    expect(priced.status).toBe(200);
    expect(priced.json.summary).toMatch(/CHF.*Expert review, optimised/);
    expect(env.supertext.fused.quotes).toBe(1);

    const ordered = await env.api('POST', '/api/reviews', { token: priced.json.token });
    expect(await ordered.json()).toMatchObject({ ordered: 1 });
    // The same price orders once.
    const again = await env.api('POST', '/api/reviews', { token: priced.json.token });
    expect(again.status).toBe(400);
    expect(env.supertext.fused.orders.size).toBe(1);
    const [[translationId, order]] = [...env.supertext.fused.orders];
    expect(order.briefing).toBe('Keep "Bean-to-Bar" in English.');

    // Registered once for the app's address; the secret is stored, not shown.
    expect(env.supertext.webhooks.size).toBe(1);
    const [[webhookId, hook]] = [...env.supertext.webhooks];
    expect(hook.url).toBe(`${APP_URL}/webhooks/reviews/${SITE_ID}`);
    expect(hook.eventTypes).toEqual(['translation.fused_file.completed', 'translation.fused_file.failed']);

    // Already on its way: not quoted again.
    const twice = await quote(env);
    expect(twice.status).toBe(400);

    // An unsigned call changes nothing.
    const forged = await env.request(`/webhooks/reviews/${SITE_ID}`, { method: 'POST', body: JSON.stringify({ type: 'translation.fused_file.completed', data: { translation_id: translationId } }) });
    expect(forged.status).toBe(401);
    expect(titleIn(env, 'de-CH')).toBeUndefined();

    order.status = 'completed';
    const event = env.supertext.signedEvent(webhookId, 'translation.fused_file.completed', { translation_id: translationId });
    const delivered = await env.request(`/webhooks/reviews/${SITE_ID}`, { method: 'POST', headers: event.headers, body: event.body });
    expect(delivered.status).toBe(200);
    await env.settle();

    expect(titleIn(env, 'de-CH')).toBe('Über uns');
    expect((env.webflow.pageLocale(PAGE_ABOUT, 'de-CH').meta.seo as Record<string, string>).title).toBe('Über Swiss Chocolate Co.');
    const [review] = await env.store.reviews(SITE_ID, 10);
    expect(review).toMatchObject({ status: 'written', service: 'Optimisation', currency: 'CHF' });
    expect(review.items[0]).toMatchObject({ itemId: PAGE_ABOUT, state: 'created' });

    const history = await (await env.request('/history')).text();
    expect(history).toContain('id="reviews"');
    expect(history).toContain('Written');
  });

  it('writes with Update status when Supertext can not call the app, and reports failures', async () => {
    const env = await platform();
    const priced = await quote(env, { languages: ['de-ch', 'fr-ch'] });
    expect(priced.json.summary).toMatch(/\(Expert review\)/);
    await env.api('POST', '/api/reviews', { token: priced.json.token });
    const orders = [...env.supertext.fused.orders.values()];
    expect(orders.map((o) => o.target).sort()).toEqual(['de-CH', 'fr-CH']);
    orders.find((o) => o.target === 'de-CH')!.status = 'completed';
    orders.find((o) => o.target === 'fr-CH')!.status = 'failed';

    const form = new URLSearchParams([['csrf', await env.csrf()]]);
    const checked = await env.request('/reviews/check', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    expect(checked.headers.get('location')).toContain('reviews=checked');
    expect(titleIn(env, 'de-CH')).toBe('Über uns');
    expect(titleIn(env, 'fr-CH')).toBeUndefined();
    const reviews = await env.store.reviews(SITE_ID, 10);
    expect(reviews.map((r) => [r.language, r.status]).sort()).toEqual([
      ['de-ch', 'written'],
      ['fr-ch', 'failed'],
    ]);
  });

  it('accepts only public https addresses for the webhook, and tags keys without keeping them', () => {
    expect(isPublicUrl('https://webflow.supertext.com/webhooks/reviews/1')).toBe(true);
    expect(isPublicUrl('http://webflow.supertext.com/x')).toBe(false);
    expect(isPublicUrl('https://127.0.0.1:8080/x')).toBe(false);
    expect(isPublicUrl('https://192.168.1.4/x')).toBe(false);
    expect(isPublicUrl('https://localhost/x')).toBe(false);
    expect(isPublicUrl('https://app.internal/x')).toBe(false);
    expect(keyTag('st_live_secret')).toHaveLength(16);
    expect(keyTag('st_live_secret')).not.toContain('secret');
  });
});
