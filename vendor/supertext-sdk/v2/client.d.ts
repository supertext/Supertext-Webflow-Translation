/**
 * Client for the Supertext API v2 (api-platform.supertext.com/v1, Bearer keys):
 * text translation in one request, AI file translation, language detection,
 * human review ("fused"), quotes, the account and webhooks.
 */
import { type ApiKeyCheck } from '../v1/api-key-check.js';
import { type Segment } from '../v1/html-document.js';
export declare const LIVE_BASE_URL = "https://api-platform.supertext.com/v1/";
/** `more`: formal address (Sie, vous, Lei). `less`: informal (du, tu). `default`: Supertext decides. */
export type Politeness = 'default' | 'more' | 'less';
/** How inline markup in texts is handled: `none` (plain text), `xml` (strict), `html` (tolerant). */
export type TagHandling = 'none' | 'xml' | 'html';
/** Source → target terms, at most 100 per request. */
export type Glossary = Readonly<Record<string, string>>;
/** A document: bytes, or a string (sent as UTF-8). */
export type FileContent = string | Uint8Array;
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
export interface SupertextClientOptions {
    /** Default: the live API. A trailing slash is added if missing. */
    baseUrl?: string;
    /** Wait between status polls. Default 2000 ms. */
    pollIntervalMs?: number;
    /** Give up waiting for an AI file translation after this long. Default 180000 ms. */
    timeoutMs?: number;
    /** Timeout of a single HTTP request. Default 30000 ms. */
    requestTimeoutMs?: number;
    /** Retries after HTTP 429. Default 4. */
    maxRetries?: number;
    /** Appended to the User-Agent, e.g. `Payload-Supertext-Translation/1.2.0`. */
    userAgent?: string;
    fetch?: FetchLike;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
}
export interface TranslateOptions {
    /** Source language (BCP 47), sent as given. Omitted or empty: detected. */
    sourceLang?: string | null;
    politeness?: Politeness;
    glossary?: Glossary | null;
}
export interface TextOptions extends TranslateOptions {
    tagHandling?: TagHandling;
}
export interface TranslateTextsOptions extends TranslateOptions {
    /** Characters per text request. Default 10000, the API's limit. */
    maxCharacters?: number;
}
export interface FileOptions extends TranslateOptions {
    /** Read a PDF's text with OCR (scans). Changes the price: send the same on the quote. */
    useOcr?: boolean;
}
export interface FusedOptions {
    politeness?: Politeness;
    /** Instructions for the reviewer. Sending one orders Optimisation instead of Verification. */
    briefing?: string | null;
}
export interface FusedFileOptions extends FusedOptions {
    useOcr?: boolean;
}
export interface FusedTextOptions extends FusedOptions {
    /** Sent as `Idempotency-Key`: the same key never places a second order. */
    idempotencyKey?: string;
}
export interface TextTranslation {
    /** One translation per input text, same order. */
    translations: string[];
    detectedSourceLang: string | null;
    /** Glossary terms applied; null when no glossary was sent. */
    enforcedTerms: Record<string, string> | null;
    requestId: string | null;
}
export interface Quote {
    characterCount: number;
    /** Keyed by lower-case currency code; not rounded to the cent. */
    prices: Record<string, number>;
}
export interface FileStatus {
    /** `translating`, `done`, `error`, `deleted`. */
    status: string;
    error: string | null;
    estimatedSecondsLeft: number | null;
    detectedSourceLang: string | null;
}
export interface DownloadedFile {
    content: Uint8Array;
    /** From `Content-Disposition`, when present. */
    filename: string | null;
}
export interface DetectedLanguage {
    langCode: string;
    confidence: number | null;
    supportsTranslation: boolean;
}
export interface Account {
    workspaceId: string;
    workspaceName: string;
    apiKeyName: string;
    apiKeyPrefix: string;
    apiKeyExpiresAt: string;
}
/** One language pair from `GET features`. */
export interface FeatureSupport {
    sourceLang: string;
    targetLang: string;
    /** `supports_politeness`, `supports_glossary`, `supports_fused_translation`. */
    features: string[];
}
export interface FusedOrder {
    translationId: string;
    /** True: Optimisation (with briefing); false: Verification. */
    briefingApplied: boolean;
    /** For display only. */
    serviceLabel: string;
    requestId: string | null;
}
export interface FusedStatus {
    /** `in_progress`, `completed`, `failed`. */
    status: string;
    detectedSourceLang: string | null;
    /** Negative: the promised delivery time has passed. */
    estimatedSecondsLeft: number;
    error: string | null;
}
export interface FusedQuote {
    prices: Record<string, number>;
    estimatedDurationSeconds: number;
    wordCount: number;
    /** Files only. */
    characterCount: number | null;
    briefingApplied: boolean;
    serviceLabel: string;
}
export interface Webhook {
    id: string;
    url: string;
    eventTypes: string[];
    description: string | null;
    /** `active` or `disabled`. */
    status: string;
    /** `gone` or `failing` when disabled. */
    disabledReason: string | null;
    createdAt: string;
    lastDeliveryAt: string | null;
    lastFailureAt: string | null;
    lastFailureReason: string | null;
    consecutiveFailures: number;
}
export interface CreatedWebhook extends Webhook {
    /** The signing secret (`whsec_…`), returned only once: store it. */
    secret: string;
}
export interface WebhookInput {
    url: string;
    eventTypes: readonly string[];
    description?: string | null;
}
export interface WebhookUpdate {
    url?: string;
    eventTypes?: readonly string[];
    /** null clears it. */
    description?: string | null;
    /** true switches a disabled webhook back on. */
    enabled?: boolean;
}
export interface WebhookTestResult {
    delivered: boolean;
    statusCode: number | null;
    error: string | null;
    durationMs: number;
}
/** Segments for `translateTexts`: a Map or a plain object, key → segment (a string is plain text). */
export type SegmentInput = Segment | string;
export type Segments = ReadonlyMap<string, SegmentInput> | Readonly<Record<string, SegmentInput>>;
export declare class SupertextClient {
    #private;
    readonly baseUrl: string;
    readonly pollIntervalMs: number;
    readonly timeoutMs: number;
    readonly requestTimeoutMs: number;
    readonly maxRetries: number;
    /** A blank key doesn't throw here: the first request throws `missing_api_key` without sending anything. */
    constructor(apiKey: string, options?: SupertextClientOptions);
    /** The workspace and key behind the API key. Cost-free. */
    getAccount(): Promise<Account>;
    /** The language pairs and their features, optionally for one source and/or target. Cost-free. */
    getFeatures(filter?: {
        sourceLang?: string;
        targetLang?: string;
    }): Promise<FeatureSupport[]>;
    /** Throws a `SupertextError` unless the key is accepted (`GET account`). */
    validateApiKey(): Promise<void>;
    /** The automatic key check (spec/v2/api-key-check.json): never throws. */
    checkApiKey(): Promise<ApiKeyCheck>;
    /** One request to POST translate/ai/text: the translations in input order. Codes are sent as given. */
    translateText(texts: readonly string[], targetLang: string, options?: TextOptions): Promise<TextTranslation>;
    /** What `translateText` would cost (a free dry run). */
    quoteText(texts: readonly string[], targetLang: string, options?: TextOptions): Promise<Quote>;
    /**
     * Translates texts and HTML fragments keyed by your own ids (spec/v2/batching.json):
     * the same keys in the same order back, blank texts unchanged. Up to 10,000
     * characters per request; a longer segment goes through an HTML file.
     */
    translateTexts(segments: ReadonlyMap<string, SegmentInput>, targetLang: string, options?: TranslateTextsOptions): Promise<Map<string, string>>;
    translateTexts(segments: Readonly<Record<string, SegmentInput>>, targetLang: string, options?: TranslateTextsOptions): Promise<Record<string, string>>;
    /** Uploads a document for AI translation; returns the file id. */
    submitFile(content: FileContent, filename: string, targetLang: string, options?: FileOptions): Promise<string>;
    getFileStatus(fileId: string): Promise<FileStatus>;
    /** Polls until `done`; throws `translation_error`, `file_deleted` or `timeout`. */
    waitForFile(fileId: string): Promise<FileStatus>;
    /** The translated document, or null while it isn't ready (HTTP 202). Available for 24 hours. */
    downloadFile(fileId: string): Promise<DownloadedFile | null>;
    /** Deletes the document and its translation. Never throws (best effort; charges stay). */
    deleteFile(fileId: string): Promise<void>;
    /** Full round trip for one document: upload, wait, download, and always delete. */
    translateFile(content: FileContent, filename: string, targetLang: string, options?: FileOptions): Promise<DownloadedFile>;
    /** One HTML document through the file endpoint (`translateFile` as `content.html`). */
    translateHtml(html: string, targetLang: string, options?: FileOptions): Promise<string>;
    quoteFile(content: FileContent, filename: string, targetLang: string, options?: FileOptions): Promise<Quote>;
    /** The language of a text (the first 500 characters are read). Empty when none was found (free). */
    detectLanguage(textToCheck: string): Promise<DetectedLanguage[]>;
    quoteDetection(textToCheck: string): Promise<Quote>;
    detectFileLanguage(content: FileContent, filename: string): Promise<DetectedLanguage[]>;
    quoteFileDetection(content: FileContent, filename: string): Promise<Quote>;
    /** Orders a reviewed translation of a text. The source language is required. Charged when accepted. */
    orderFusedText(textToTranslate: string, sourceLang: string, targetLang: string, options?: FusedTextOptions): Promise<FusedOrder>;
    getFusedTextStatus(translationId: string): Promise<FusedStatus>;
    /** The reviewed text, or null while it isn't delivered yet (HTTP 202). */
    getFusedText(translationId: string): Promise<string | null>;
    quoteFusedText(textToTranslate: string, sourceLang: string, targetLang: string, options?: FusedOptions): Promise<FusedQuote>;
    /** Orders a reviewed translation of a document; it comes back in its own format (HTML as HTML), a PDF as DOCX. */
    orderFusedFile(content: FileContent, filename: string, sourceLang: string, targetLang: string, options?: FusedFileOptions): Promise<FusedOrder>;
    getFusedFileStatus(translationId: string): Promise<FusedStatus>;
    /** The reviewed document, or null until a reviewer delivers (HTTP 202). */
    downloadFusedFile(translationId: string): Promise<DownloadedFile | null>;
    quoteFusedFile(content: FileContent, filename: string, sourceLang: string, targetLang: string, options?: FusedFileOptions): Promise<FusedQuote>;
    /** This key's webhooks. */
    listWebhooks(): Promise<Webhook[]>;
    /** Registers a webhook; the result carries the signing secret, shown only once. */
    createWebhook(input: WebhookInput): Promise<CreatedWebhook>;
    getWebhook(webhookId: string): Promise<Webhook>;
    /** Changes only the fields given. */
    updateWebhook(webhookId: string, update: WebhookUpdate): Promise<Webhook>;
    deleteWebhook(webhookId: string): Promise<void>;
    /** Sends a test event (at most one per 5 seconds). */
    testWebhook(webhookId: string): Promise<WebhookTestResult>;
}
/** SHA-256 (hex) of the key as the v2 `authHeader()` sends it; '' for a blank key. */
export declare function apiKeyFingerprint(apiKey: string | null | undefined): string;
/** Status, HTTP status and error code of a failed key check. */
export declare function keyCheckFromError(error: unknown): Pick<ApiKeyCheck, 'status' | 'httpStatus' | 'errorCode'>;
/** The file name of a `Content-Disposition` header (`filename*=UTF-8''…` preferred). */
export declare function filenameFrom(disposition: string | null): string | null;
