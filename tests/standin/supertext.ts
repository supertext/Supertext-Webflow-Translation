import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Languages } from 'supertext-sdk/v1';

/**
 * A stand-in for the Supertext AI file translation API v1 (`handle`) and for Supertext's platform
 * API (API v2, `handleV2`: text requests are translated the same way, one text at a time). Returns the human
 * translations in samples.json for the sample account's texts (keyed by the
 * target's primary language subtag), and "[<target>] text" for anything else.
 * Accepts only the target codes Supertext lists (the SDK's Languages), like the
 * live API. Also answers the Commando Center's `POST /report` (recorded in
 * `reports`), so local runs never report to the live center.
 */

const norm = (value: string) => value.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
const decode = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const encode = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const samples: Record<string, Map<string, string>> = Object.fromEntries(
  Object.entries(
    JSON.parse(readFileSync(new URL('samples.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>,
  ).map(([language, pairs]) => [language, new Map(Object.entries(pairs).map(([key, value]) => [norm(key), value]))]),
);

export interface SupertextStandin {
  handle(request: Request): Promise<Response>;
  /** Supertext's platform API (API v2, `Authorization: Bearer …`): account, features, text and AI file translation. */
  handleV2(request: Request): Promise<Response>;
  /** API v2 text requests received (`POST translate/ai/text`). */
  texts: { target: string; source?: string; politeness?: string; tagHandling?: string; text: string[] }[];
  /** Documents received: target language and HTML. */
  documents: { target: string; source?: string; politeness?: string; html: string }[];
  /** Version reports received on POST /report (the Commando Center's protocol). */
  reports: Record<string, unknown>[];
  /** Reviewed translations (API v2 `translate/fused/file`): quotes and orders received, and the status of each order. */
  fused: { quotes: number; orders: Map<string, { html: string; target: string; briefing: string | null; status: 'in_progress' | 'completed' | 'failed' }> };
  /** Webhooks registered (API v2 `webhooks`), with their signing secrets. */
  webhooks: Map<string, { url: string; eventTypes: string[]; secret: string }>;
  /** A webhook call for an event as Supertext signs it: the headers and the raw body. */
  signedEvent(webhookId: string, type: string, data: Record<string, unknown>): { headers: Record<string, string>; body: string };
}

export function createSupertextStandin(): SupertextStandin {
  const files = new Map<string, { html: string; target: string }>();
  const filesV2 = new Map<string, { html: string; target: string }>();
  const state: SupertextStandin = {
    documents: [],
    texts: [],
    reports: [],
    fused: { quotes: 0, orders: new Map() },
    webhooks: new Map(),
    signedEvent: (webhookId, type, data) => {
      const hook = state.webhooks.get(webhookId)!;
      const id = `msg_${randomBytes(4).toString('hex')}`;
      const timestamp = String(Math.floor(Date.now() / 1000));
      const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
      const key = Buffer.from(hook.secret.replace(/^whsec_/, ''), 'base64');
      const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
      return { headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}`, 'content-type': 'application/json' }, body };
    },
    handleV2: async (request) => {
      const path = new URL(request.url).pathname.replace(/^\/v1/, '');
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      const problem = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) =>
        new Response(JSON.stringify({ type: `urn:supertext:error:${code}`, title: code, status, detail, code, error_id: 'e-standin', ...extra }), {
          status,
          headers: { 'Content-Type': 'application/problem+json' },
        });
      const auth = request.headers.get('authorization') ?? '';
      const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!/^\S+$/.test(key) || key === 'invalid' || key.startsWith('Supertext-Auth-Key')) {
        return problem(401, 'api_key_invalid', 'The API key is missing, invalid, revoked or expired.');
      }
      if (request.method === 'GET' && path === '/account') {
        return json({ workspace_id: 'ws', workspace_name: 'Stand-in', api_key_name: 'Test', api_key_prefix: key.slice(0, 12), api_key_expires_at: null });
      }
      if (request.method === 'GET' && path === '/features') return json({ supported_features: [] });
      if (key === 'no-credit') return problem(402, 'payment_required', 'Top up.', { reason: 'insufficient_credit' });
      const check = (target: string, politeness: unknown) => {
        if (!Languages.isSupportedTarget(target)) return problem(422, 'validation_error', `body.target_lang: unsupported target language ${target}`);
        if (politeness && politeness !== 'default' && !Languages.supportsPoliteness(target)) {
          return problem(422, 'validation_error', 'body.politeness: not supported for this language');
        }
        return null;
      };
      if (request.method === 'POST' && path === '/translate/ai/text') {
        const body = (await request.json()) as { text: string[]; target_lang: string; source_lang?: string; politeness?: string; tag_handling?: string };
        const refused = check(body.target_lang, body.politeness);
        if (refused) return refused;
        state.texts.push({ target: body.target_lang, source: body.source_lang, politeness: body.politeness, tagHandling: body.tag_handling, text: body.text });
        const html = body.tag_handling === 'html';
        const translated = body.text.map((text) => {
          const inner = html ? text : encode(text);
          const out = /<div data-st-id="0">([\s\S]*)<\/div>\n/.exec(translate(`<div data-st-id="0">${inner}</div>\n`, body.target_lang))![1];
          return html ? out : decode(out);
        });
        return json({ request_id: 'r-standin', detected_source_lang: body.source_lang ?? 'en', translated_text: translated, enforced_terms: {} });
      }
      // Reviewed translation (fused): a quote, an order, its status and the reviewed file (translated like an AI file).
      if (request.method === 'POST' && (path === '/translate/fused/file' || path === '/translate/fused/file/quote')) {
        const form = await request.formData();
        const file = form.get('file') as File | null;
        const target = String(form.get('target_lang'));
        const refused = check(target, form.get('politeness'));
        if (refused) return refused;
        if (!file) return problem(422, 'validation_error', 'file: required');
        const briefing = form.get('briefing')?.toString() || null;
        const service = briefing ? 'Optimisation' : 'Verification';
        const html = await file.text();
        if (path.endsWith('/quote')) {
          state.fused.quotes++;
          const words = html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
          return json({ prices: { chf: 48 }, estimated_duration_in_seconds: 86400, word_count: words, character_count: html.length, briefing_applied: Boolean(briefing), service_label: service });
        }
        const id = `tr_${randomBytes(6).toString('hex')}`;
        state.fused.orders.set(id, { html, target, briefing, status: 'in_progress' });
        return json({ translation_id: id, briefing_applied: Boolean(briefing), service_label: service, request_id: 'r-standin' }, 202);
      }
      const fused = path.match(/^\/translate\/fused\/file\/([\w-]+)\/(status|translation)$/);
      if (fused) {
        const order = state.fused.orders.get(fused[1]);
        if (!order) return problem(404, 'not_found', 'Unknown translation.');
        if (fused[2] === 'status') {
          return json({ status: order.status, detected_source_lang: 'en', estimated_duration_left_in_seconds: 3600, error: order.status === 'failed' ? 'The linguist could not finish.' : null });
        }
        if (order.status !== 'completed') return problem(404, 'not_found', 'Not translated yet.');
        return new Response(translate(order.html, order.target), {
          headers: { 'Content-Type': 'text/html', 'Content-Disposition': 'attachment; filename="reviewed.html"' },
        });
      }
      if (request.method === 'POST' && path === '/webhooks') {
        const body = (await request.json()) as { url: string; event_types: string[] };
        const id = `wh_${randomBytes(4).toString('hex')}`;
        const secret = `whsec_${randomBytes(24).toString('base64')}`;
        state.webhooks.set(id, { url: body.url, eventTypes: body.event_types, secret });
        return json({ id, url: body.url, event_types: body.event_types, status: 'enabled', created_at: new Date().toISOString(), consecutive_failures: 0, secret }, 201);
      }
      const hookPath = path.match(/^\/webhooks\/([\w-]+)$/);
      if (request.method === 'DELETE' && hookPath) {
        state.webhooks.delete(hookPath[1]);
        return new Response(null, { status: 204 });
      }
      if (request.method === 'POST' && path === '/translate/ai/file') {
        const form = await request.formData();
        const file = form.get('file') as File | null;
        const target = String(form.get('target_lang'));
        const refused = check(target, form.get('politeness'));
        if (refused) return refused;
        if (!file) return problem(422, 'validation_error', 'file: required');
        const id = randomBytes(6).toString('hex');
        const html = await file.text();
        filesV2.set(id, { html, target });
        state.documents.push({ target, source: form.get('source_lang')?.toString(), politeness: form.get('politeness')?.toString(), html });
        return json({ file_id: id }, 202);
      }
      const match = path.match(/file\/([a-f0-9]+)(\/status|\/translation)?$/);
      const file = match ? filesV2.get(match[1]) : undefined;
      if (!match || !file) return problem(404, 'not_found', 'Unknown file.');
      if (request.method === 'DELETE') {
        filesV2.delete(match[1]);
        return new Response(null, { status: 204 });
      }
      if (match[2] === '/status') return json({ status: 'done', error: null, estimated_duration_left_in_seconds: null, detected_source_lang: 'en' });
      return new Response(translate(file.html, file.target), {
        headers: { 'Content-Type': 'text/html', 'Content-Disposition': 'attachment; filename="content.html"' },
      });
    },
    handle: async (request) => {
      const path = new URL(request.url).pathname.replace(/^\/v1/, '');
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (request.method === 'POST' && /\/report$/.test(path)) {
        state.reports.push((await request.json()) as Record<string, unknown>);
        return json({ ok: true }, 202);
      }
      if (!/^Supertext-Auth-Key \S+$/.test(request.headers.get('authorization') ?? '')) {
        return json({ detail: 'missing key' }, 401);
      }
      if (/Supertext-Auth-Key invalid/.test(request.headers.get('authorization') ?? '')) {
        return json({ detail: 'Invalid API key' }, 401);
      }
      if (path === '/features') return json({});
      if (request.method === 'POST' && path === '/translate/ai/file') {
        const form = await request.formData();
        const file = form.get('file') as File | null;
        if (!file || file.type !== 'text/html') return json({ detail: 'FILETYPE_NOT_ALLOWED' }, 415);
        const target = String(form.get('target_lang'));
        if (!Languages.isSupportedTarget(target)) {
          return json({ error_code: 'INVALID_LANGUAGE_PAIR', source_lang: form.get('source_lang'), target_lang: target }, 404);
        }
        const politeness = form.get('politeness');
        if (politeness && !Languages.supportsPoliteness(target)) {
          return json({ error_code: 'FEATURE_ERROR', detail: 'politeness' }, 400);
        }
        const id = randomBytes(6).toString('hex');
        const html = await file.text();
        files.set(id, { html, target });
        state.documents.push({
          target,
          source: form.get('source_lang')?.toString(),
          politeness: form.get('politeness')?.toString(),
          html,
        });
        return json({ file_id: id });
      }
      const match = path.match(/file\/([a-f0-9]+)(\/status|\/translation)?$/);
      const file = match ? files.get(match[1]) : undefined;
      if (!match || !file) return json({}, 404);
      if (request.method === 'DELETE') {
        files.delete(match[1]);
        return json({});
      }
      if (match[2] === '/status') return json({ status: 'done' });
      return new Response(translate(file.html, file.target), { headers: { 'Content-Type': 'text/html' } });
    },
  };
  return state;
}

export function translate(html: string, target: string): string {
  const known = samples[target.split('-')[0]] ?? new Map<string, string>();
  return html.replace(/(<div data-st-id="\d+">)([\s\S]*?)(<\/div>\n)/g, (_all, open: string, inner: string, close: string) => {
    const hit = known.get(norm(inner)) ?? known.get(norm(decode(inner)));
    if (hit !== undefined) return open + (known.has(norm(inner)) ? hit : encode(hit)) + close;
    return (
      open +
      inner
        .replace(/>([^<]+)</g, (m: string, text: string) => (text.trim() ? `>[${target}] ${text}<` : m))
        .replace(/^([^<]+)/, `[${target}] $1`) +
      close
    );
  });
}
