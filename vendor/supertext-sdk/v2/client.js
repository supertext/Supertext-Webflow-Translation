/**
 * Client for the Supertext API v2 (api-platform.supertext.com/v1, Bearer keys):
 * text translation in one request, AI file translation, language detection,
 * human review ("fused"), quotes, the account and webhooks.
 */
import { sha256Hex, isoSeconds, KEY_CHECK_TIMEOUT_MS } from '../v1/api-key-check.js';
import { isBlank } from '../v1/batching.js';
import { build, parse } from '../v1/html-document.js';
import { authHeader, retryDelayMs, trimAscii } from './auth.js';
import { DEFAULT_MAX_TEXT_CHARACTERS, planRequests } from './batching.js';
import { errorForStatus, errorForStatusValue, SupertextError } from './errors.js';
import { contentTypeFor, encodeMultipart } from './multipart.js';
export const LIVE_BASE_URL = 'https://api-platform.supertext.com/v1/';
const SDK_USER_AGENT = 'supertext-sdk-typescript';
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const decoder = new TextDecoder();
export class SupertextClient {
    #apiKey;
    #fetch;
    #userAgent;
    baseUrl;
    pollIntervalMs;
    timeoutMs;
    requestTimeoutMs;
    maxRetries;
    #sleep;
    #now;
    /** A blank key doesn't throw here: the first request throws `missing_api_key` without sending anything. */
    constructor(apiKey, options = {}) {
        this.#apiKey = apiKey ?? '';
        const base = options.baseUrl ?? LIVE_BASE_URL;
        this.baseUrl = base.endsWith('/') ? base : `${base}/`;
        this.pollIntervalMs = options.pollIntervalMs ?? 2000;
        this.timeoutMs = options.timeoutMs ?? 180_000;
        this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
        this.maxRetries = options.maxRetries ?? 4;
        this.#userAgent = options.userAgent ? `${SDK_USER_AGENT} ${options.userAgent}` : SDK_USER_AGENT;
        this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
        this.#sleep = options.sleep ?? defaultSleep;
        this.#now = options.now ?? Date.now;
    }
    // ---- account and features
    /** The workspace and key behind the API key. Cost-free. */
    async getAccount() {
        const o = await this.#json('GET', 'account');
        return {
            workspaceId: text(o.workspace_id),
            workspaceName: text(o.workspace_name),
            apiKeyName: text(o.api_key_name),
            apiKeyPrefix: text(o.api_key_prefix),
            apiKeyExpiresAt: text(o.api_key_expires_at),
        };
    }
    /** The language pairs and their features, optionally for one source and/or target. Cost-free. */
    async getFeatures(filter = {}) {
        const query = new URLSearchParams();
        if (filter.sourceLang)
            query.set('source_lang', filter.sourceLang);
        if (filter.targetLang)
            query.set('target_lang', filter.targetLang);
        const q = query.toString();
        const list = (await this.#json('GET', q ? `features?${q}` : 'features')).supported_features;
        if (!Array.isArray(list))
            return [];
        return list.flatMap((item) => {
            const o = object(item);
            if (typeof o.source_lang !== 'string' || typeof o.target_lang !== 'string')
                return [];
            return [{ sourceLang: o.source_lang, targetLang: o.target_lang, features: strings(o.features) }];
        });
    }
    /** Throws a `SupertextError` unless the key is accepted (`GET account`). */
    async validateApiKey() {
        await this.#request('GET', 'account');
    }
    /** The automatic key check (spec/v2/api-key-check.json): never throws. */
    async checkApiKey() {
        const checkedAt = isoSeconds(this.#now());
        const fingerprint = apiKeyFingerprint(this.#apiKey);
        if (fingerprint === '')
            return { status: 'missing', checkedAt, httpStatus: null, errorCode: null, fingerprint };
        try {
            const answer = await this.#request('GET', 'account', undefined, Math.min(KEY_CHECK_TIMEOUT_MS, this.requestTimeoutMs));
            return { status: 'ok', checkedAt, httpStatus: answer.status, errorCode: null, fingerprint };
        }
        catch (error) {
            return { ...keyCheckFromError(error), checkedAt, fingerprint };
        }
    }
    // ---- text
    /** One request to POST translate/ai/text: the translations in input order. Codes are sent as given. */
    async translateText(texts, targetLang, options = {}) {
        const o = await this.#json('POST', 'translate/ai/text', jsonBody(textPayload(texts, targetLang, options)));
        const translations = strings(o.translated_text);
        if (!Array.isArray(o.translated_text) || translations.length !== texts.length) {
            throw new SupertextError('incomplete_response', { detail: `expected ${texts.length} translations` });
        }
        return {
            translations,
            detectedSourceLang: textOrNull(o.detected_source_lang),
            enforcedTerms: stringMap(o.enforced_terms),
            requestId: textOrNull(o.request_id),
        };
    }
    /** What `translateText` would cost (a free dry run). */
    async quoteText(texts, targetLang, options = {}) {
        return quote(await this.#json('POST', 'translate/ai/text/quote', jsonBody(textPayload(texts, targetLang, options))));
    }
    async translateTexts(segments, targetLang, options = {}) {
        if (trimAscii(targetLang ?? '') === '')
            throw new SupertextError('unsupported_language');
        const isMap = segments instanceof Map;
        const entries = isMap ? [...segments] : Object.entries(segments);
        const keyed = entries.map(([key, s]) => (typeof s === 'string' ? { key, text: s, html: false } : { key, text: s.text, html: s.html ?? false }));
        const translated = new Map();
        for (const request of planRequests(keyed, options.maxCharacters ?? DEFAULT_MAX_TEXT_CHARACTERS)) {
            if (request.kind === 'file') {
                const html = await this.translateHtml(build(request.segments), targetLang, options);
                const results = parse(html, request.segments);
                const missing = request.segments.filter((_, i) => results[i] === null).map((s) => s.key);
                if (missing.length > 0)
                    throw new SupertextError('incomplete_response', { detail: `missing: ${missing.join(', ')}` });
                request.segments.forEach((s, i) => translated.set(s.key, results[i]));
            }
            else {
                const result = await this.translateText(request.segments.map((s) => s.text), targetLang, { ...options, tagHandling: request.kind === 'html' ? 'html' : 'none' });
                request.segments.forEach((s, i) => translated.set(s.key, result.translations[i]));
            }
        }
        const out = keyed.map((s) => [s.key, isBlank(s.text) ? s.text : translated.get(s.key)]);
        return isMap ? new Map(out) : Object.fromEntries(out);
    }
    // ---- AI file translation
    /** Uploads a document for AI translation; returns the file id. */
    async submitFile(content, filename, targetLang, options = {}) {
        const o = await this.#json('POST', 'translate/ai/file', fileForm(content, filename, targetLang, options, true));
        const fileId = textOrNull(o.file_id);
        if (fileId === null)
            throw new SupertextError('incomplete_response', { detail: 'no file_id' });
        return fileId;
    }
    async getFileStatus(fileId) {
        const o = await this.#json('GET', `translate/ai/file/${encodeURIComponent(fileId)}/status`);
        return {
            status: text(o.status),
            error: textOrNull(o.error),
            estimatedSecondsLeft: numberOrNull(o.estimated_duration_left_in_seconds),
            detectedSourceLang: textOrNull(o.detected_source_lang),
        };
    }
    /** Polls until `done`; throws `translation_error`, `file_deleted` or `timeout`. */
    async waitForFile(fileId) {
        const started = this.#now();
        for (;;) {
            const status = await this.getFileStatus(fileId);
            if (status.status === 'done')
                return status;
            const error = errorForStatusValue('file', status.status, status.error);
            if (error)
                throw error;
            if (this.#now() - started + this.pollIntervalMs > this.timeoutMs)
                throw new SupertextError('timeout');
            await this.#sleep(this.pollIntervalMs);
        }
    }
    /** The translated document, or null while it isn't ready (HTTP 202). Available for 24 hours. */
    async downloadFile(fileId) {
        return download(await this.#request('GET', `translate/ai/file/${encodeURIComponent(fileId)}/translation`));
    }
    /** Deletes the document and its translation. Never throws (best effort; charges stay). */
    async deleteFile(fileId) {
        try {
            await this.#request('DELETE', `translate/ai/file/${encodeURIComponent(fileId)}`);
        }
        catch {
            // Best effort: files expire after 24 hours anyway.
        }
    }
    /** Full round trip for one document: upload, wait, download, and always delete. */
    async translateFile(content, filename, targetLang, options = {}) {
        const fileId = await this.submitFile(content, filename, targetLang, options);
        try {
            await this.waitForFile(fileId);
            const file = await this.downloadFile(fileId);
            if (file === null || file.content.length === 0)
                throw new SupertextError('incomplete_response', { detail: 'empty document' });
            return file;
        }
        finally {
            await this.deleteFile(fileId);
        }
    }
    /** One HTML document through the file endpoint (`translateFile` as `content.html`). */
    async translateHtml(html, targetLang, options = {}) {
        return decoder.decode((await this.translateFile(html, 'content.html', targetLang, options)).content);
    }
    async quoteFile(content, filename, targetLang, options = {}) {
        return quote(await this.#json('POST', 'translate/ai/file/quote', fileForm(content, filename, targetLang, options, true)));
    }
    // ---- language detection
    /** The language of a text (the first 500 characters are read). Empty when none was found (free). */
    async detectLanguage(textToCheck) {
        return detected(await this.#json('POST', 'detect-languages/text', jsonBody({ text: textToCheck })));
    }
    async quoteDetection(textToCheck) {
        return quote(await this.#json('POST', 'detect-languages/text/quote', jsonBody({ text: textToCheck })));
    }
    async detectFileLanguage(content, filename) {
        return detected(await this.#json('POST', 'detect-languages/file', encodeMultipart([], { filename, contentType: contentTypeFor(filename), content })));
    }
    async quoteFileDetection(content, filename) {
        return quote(await this.#json('POST', 'detect-languages/file/quote', encodeMultipart([], { filename, contentType: contentTypeFor(filename), content })));
    }
    // ---- human review ("fused")
    /** Orders a reviewed translation of a text. The source language is required. Charged when accepted. */
    async orderFusedText(textToTranslate, sourceLang, targetLang, options = {}) {
        const extra = {};
        if (options.idempotencyKey)
            extra['Idempotency-Key'] = options.idempotencyKey;
        return fusedOrder(await this.#json('POST', 'translate/fused/text', jsonBody(fusedPayload(textToTranslate, sourceLang, targetLang, options)), extra));
    }
    async getFusedTextStatus(translationId) {
        return fusedStatus(await this.#json('GET', `translate/fused/text/${encodeURIComponent(translationId)}/status`));
    }
    /** The reviewed text, or null while it isn't delivered yet (HTTP 202). */
    async getFusedText(translationId) {
        const answer = await this.#request('GET', `translate/fused/text/${encodeURIComponent(translationId)}/translation`);
        if (answer.status === 202)
            return null;
        const value = parseObject(decoder.decode(answer.bytes)).translated_text;
        if (typeof value !== 'string')
            throw new SupertextError('incomplete_response', { detail: 'no translated_text' });
        return value;
    }
    async quoteFusedText(textToTranslate, sourceLang, targetLang, options = {}) {
        return fusedQuote(await this.#json('POST', 'translate/fused/text/quote', jsonBody(fusedPayload(textToTranslate, sourceLang, targetLang, options))));
    }
    /** Orders a reviewed translation of a document; it comes back in its own format (HTML as HTML), a PDF as DOCX. */
    async orderFusedFile(content, filename, sourceLang, targetLang, options = {}) {
        return fusedOrder(await this.#json('POST', 'translate/fused/file', fusedForm(content, filename, sourceLang, targetLang, options)));
    }
    async getFusedFileStatus(translationId) {
        return fusedStatus(await this.#json('GET', `translate/fused/file/${encodeURIComponent(translationId)}/status`));
    }
    /** The reviewed document, or null until a reviewer delivers (HTTP 202). */
    async downloadFusedFile(translationId) {
        return download(await this.#request('GET', `translate/fused/file/${encodeURIComponent(translationId)}/translation`));
    }
    async quoteFusedFile(content, filename, sourceLang, targetLang, options = {}) {
        return fusedQuote(await this.#json('POST', 'translate/fused/file/quote', fusedForm(content, filename, sourceLang, targetLang, options)));
    }
    // ---- webhooks
    /** This key's webhooks. */
    async listWebhooks() {
        const items = (await this.#json('GET', 'webhooks')).items;
        return Array.isArray(items) ? items.map((i) => webhook(object(i))) : [];
    }
    /** Registers a webhook; the result carries the signing secret, shown only once. */
    async createWebhook(input) {
        const body = { url: input.url, event_types: [...input.eventTypes] };
        if (input.description !== undefined)
            body.description = input.description;
        const o = await this.#json('POST', 'webhooks', jsonBody(body));
        return { ...webhook(o), secret: text(o.secret) };
    }
    async getWebhook(webhookId) {
        return webhook(await this.#json('GET', `webhooks/${encodeURIComponent(webhookId)}`));
    }
    /** Changes only the fields given. */
    async updateWebhook(webhookId, update) {
        const body = {};
        if (update.url !== undefined)
            body.url = update.url;
        if (update.eventTypes !== undefined)
            body.event_types = [...update.eventTypes];
        if (update.description !== undefined)
            body.description = update.description;
        if (update.enabled !== undefined)
            body.enabled = update.enabled;
        return webhook(await this.#json('PATCH', `webhooks/${encodeURIComponent(webhookId)}`, jsonBody(body)));
    }
    async deleteWebhook(webhookId) {
        await this.#request('DELETE', `webhooks/${encodeURIComponent(webhookId)}`);
    }
    /** Sends a test event (at most one per 5 seconds). */
    async testWebhook(webhookId) {
        const o = await this.#json('POST', `webhooks/${encodeURIComponent(webhookId)}/test`);
        return { delivered: o.delivered === true, statusCode: numberOrNull(o.status_code), error: textOrNull(o.error), durationMs: numberOrNull(o.duration_ms) ?? 0 };
    }
    // ---- HTTP
    async #json(method, path, body, extraHeaders = {}) {
        return parseObject(decoder.decode((await this.#request(method, path, body, this.requestTimeoutMs, extraHeaders)).bytes));
    }
    /** One HTTP request with auth, retries on 429 and error mapping. Returns any 2xx answer. */
    async #request(method, path, body, timeoutMs = this.requestTimeoutMs, extraHeaders = {}) {
        const authorization = authHeader(this.#apiKey); // throws missing_api_key before anything is sent
        const key = authorization.slice('Bearer '.length);
        const scrub = (value) => value.split(key).join('***');
        const headers = { ...extraHeaders, Authorization: authorization, Accept: 'application/json, application/problem+json', 'User-Agent': this.#userAgent };
        if (body)
            headers['Content-Type'] = body.contentType;
        for (let attempt = 0;; attempt++) {
            let response;
            let bytes;
            try {
                const init = { method, headers, signal: AbortSignal.timeout(timeoutMs) };
                if (body)
                    init.body = body.body;
                response = await this.#fetch(this.baseUrl + path, init);
                bytes = new Uint8Array(await response.arrayBuffer());
            }
            catch (error) {
                throw new SupertextError('transport_error', { detail: scrub(errorMessage(error)), cause: error });
            }
            if (response.status === 429 && attempt < this.maxRetries) {
                await this.#sleep(retryDelayMs(attempt, response.headers.get('retry-after')));
                continue;
            }
            if (!response.ok)
                throw errorForStatus(response.status, scrub(decoder.decode(bytes)));
            return { status: response.status, headers: response.headers, bytes };
        }
    }
}
/** SHA-256 (hex) of the key as the v2 `authHeader()` sends it; '' for a blank key. */
export function apiKeyFingerprint(apiKey) {
    let header;
    try {
        header = authHeader(apiKey ?? '');
    }
    catch {
        return '';
    }
    return sha256Hex(header.slice('Bearer '.length));
}
/** Status, HTTP status and error code of a failed key check. */
export function keyCheckFromError(error) {
    if (!(error instanceof SupertextError))
        return { status: 'error', httpStatus: null, errorCode: null };
    const httpStatus = error.status ?? null;
    const errorCode = error.apiErrorCode ? error.apiErrorCode.slice(0, 100) : null;
    let status;
    if (error.code === 'missing_api_key')
        status = 'missing';
    else if (httpStatus === 401 || httpStatus === 403)
        status = 'invalid';
    else if (httpStatus === null || httpStatus >= 500)
        status = 'unreachable';
    else
        status = 'error';
    return { status, httpStatus, errorCode };
}
// ---- payloads
function textPayload(texts, targetLang, options) {
    const target = trimAscii(targetLang ?? '');
    if (target === '')
        throw new SupertextError('unsupported_language');
    const body = { text: [...texts], target_lang: target };
    const source = trimAscii(options.sourceLang ?? '');
    if (source !== '')
        body.source_lang = source;
    if (options.politeness === 'more' || options.politeness === 'less')
        body.politeness = options.politeness;
    if (options.glossary && Object.keys(options.glossary).length > 0)
        body.glossary = { ...options.glossary };
    if (options.tagHandling && options.tagHandling !== 'none')
        body.tag_handling = options.tagHandling;
    return body;
}
function fileForm(content, filename, targetLang, options, withGlossary) {
    const target = trimAscii(targetLang ?? '');
    if (target === '')
        throw new SupertextError('unsupported_language');
    const fields = [['target_lang', target]];
    const source = trimAscii(options.sourceLang ?? '');
    if (source !== '')
        fields.push(['source_lang', source]);
    if (options.politeness === 'more' || options.politeness === 'less')
        fields.push(['politeness', options.politeness]);
    if (withGlossary && options.glossary && Object.keys(options.glossary).length > 0)
        fields.push(['glossary', JSON.stringify(options.glossary)]);
    if (options.useOcr !== undefined)
        fields.push(['use_ocr', options.useOcr ? 'true' : 'false']);
    return encodeMultipart(fields, { filename, contentType: contentTypeFor(filename), content });
}
function fusedPayload(textToTranslate, sourceLang, targetLang, options) {
    const source = trimAscii(sourceLang ?? '');
    const target = trimAscii(targetLang ?? '');
    if (source === '' || target === '')
        throw new SupertextError('unsupported_language');
    const body = { text: textToTranslate, source_lang: source, target_lang: target };
    if (options.politeness === 'more' || options.politeness === 'less')
        body.politeness = options.politeness;
    if (options.briefing)
        body.briefing = options.briefing;
    return body;
}
function fusedForm(content, filename, sourceLang, targetLang, options) {
    const source = trimAscii(sourceLang ?? '');
    const target = trimAscii(targetLang ?? '');
    if (source === '' || target === '')
        throw new SupertextError('unsupported_language');
    const fields = [['target_lang', target], ['source_lang', source]];
    if (options.politeness === 'more' || options.politeness === 'less')
        fields.push(['politeness', options.politeness]);
    if (options.briefing)
        fields.push(['briefing', options.briefing]);
    if (options.useOcr !== undefined)
        fields.push(['use_ocr', options.useOcr ? 'true' : 'false']);
    return encodeMultipart(fields, { filename, contentType: contentTypeFor(filename), content });
}
function jsonBody(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return { body: bytes.buffer, contentType: 'application/json' };
}
// ---- answers (fields only count with the documented types)
function parseObject(body) {
    try {
        return object(JSON.parse(body));
    }
    catch {
        return {};
    }
}
function object(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
const text = (value) => (typeof value === 'string' ? value : '');
const textOrNull = (value) => (typeof value === 'string' && value !== '' ? value : null);
const numberOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);
function stringMap(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
    return Object.fromEntries(Object.entries(value).filter((e) => typeof e[1] === 'string'));
}
function prices(value) {
    return Object.fromEntries(Object.entries(object(value)).filter((e) => typeof e[1] === 'number'));
}
function quote(o) {
    return { characterCount: numberOrNull(o.character_count) ?? 0, prices: prices(o.prices) };
}
function detected(o) {
    const list = o.detected_languages;
    if (!Array.isArray(list))
        return [];
    return list.flatMap((item) => {
        const d = object(item);
        if (typeof d.lang_code !== 'string')
            return [];
        return [{ langCode: d.lang_code, confidence: numberOrNull(d.confidence), supportsTranslation: d.supports_translation === true }];
    });
}
function fusedOrder(o) {
    const translationId = textOrNull(o.translation_id);
    if (translationId === null)
        throw new SupertextError('incomplete_response', { detail: 'no translation_id' });
    return { translationId, briefingApplied: o.briefing_applied === true, serviceLabel: text(o.service_label), requestId: textOrNull(o.request_id) };
}
function fusedStatus(o) {
    return { status: text(o.status), detectedSourceLang: textOrNull(o.detected_source_lang), estimatedSecondsLeft: numberOrNull(o.estimated_duration_left_in_seconds) ?? 0, error: textOrNull(o.error) };
}
function fusedQuote(o) {
    return {
        prices: prices(o.prices),
        estimatedDurationSeconds: numberOrNull(o.estimated_duration_in_seconds) ?? 0,
        wordCount: numberOrNull(o.word_count) ?? 0,
        characterCount: numberOrNull(o.character_count),
        briefingApplied: o.briefing_applied === true,
        serviceLabel: text(o.service_label),
    };
}
function webhook(o) {
    return {
        id: text(o.id),
        url: text(o.url),
        eventTypes: strings(o.event_types),
        description: textOrNull(o.description),
        status: text(o.status),
        disabledReason: textOrNull(o.disabled_reason),
        createdAt: text(o.created_at),
        lastDeliveryAt: textOrNull(o.last_delivery_at),
        lastFailureAt: textOrNull(o.last_failure_at),
        lastFailureReason: textOrNull(o.last_failure_reason),
        consecutiveFailures: numberOrNull(o.consecutive_failures) ?? 0,
    };
}
function download(answer) {
    if (answer.status === 202)
        return null;
    return { content: answer.bytes, filename: filenameFrom(answer.headers.get('content-disposition')) };
}
/** The file name of a `Content-Disposition` header (`filename*=UTF-8''…` preferred). */
export function filenameFrom(disposition) {
    if (!disposition)
        return null;
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
    if (star) {
        try {
            return decodeURIComponent(star[1].trim());
        }
        catch {
            // fall through to the plain parameter
        }
    }
    const plain = /filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(disposition);
    return plain ? (plain[1] ?? plain[2] ?? null) : null;
}
function errorMessage(error) {
    if (error instanceof Error) {
        const cause = error.cause;
        return cause instanceof Error && cause.message ? `${error.message}: ${cause.message}` : error.message;
    }
    return String(error);
}
