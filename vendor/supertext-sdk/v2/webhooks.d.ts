/** How far a webhook's timestamp may be from now, either way. */
export declare const WEBHOOK_TOLERANCE_SECONDS = 300;
/** A verified webhook event. `id` is the `webhook-id` header: de-duplicate on it (delivery is at least once). */
/**
 * The event types a webhook can subscribe to (`eventTypes` of `createWebhook` / `updateWebhook`),
 * as in Supertext's Webhooks section. There is no wildcard: list each one you handle.
 */
export declare const WebhookEventTypes: {
    /** An AI file translation finished. `data`: `{ file_id }`. */
    readonly AI_FILE_COMPLETED: 'translation.ai_file.completed';
    /** An AI file translation failed. `data`: `{ file_id, error }`. */
    readonly AI_FILE_FAILED: 'translation.ai_file.failed';
    /** A human-reviewed text (`orderFusedText`) was delivered. `data`: `{ translation_id }`. */
    readonly FUSED_TEXT_COMPLETED: 'translation.fused_text.completed';
    /** A human-reviewed document (`orderFusedFile`) was delivered. `data`: `{ translation_id }`. */
    readonly FUSED_FILE_COMPLETED: 'translation.fused_file.completed';
    /** A human-reviewed document failed. `data`: `{ translation_id, error }` (generic: ask `getFusedFileStatus`). */
    readonly FUSED_FILE_FAILED: 'translation.fused_file.failed';
    readonly WALLET_LOW_BALANCE: 'wallet.low_balance';
    readonly WALLET_TOPPED_UP: 'wallet.topped_up';
    readonly INVOICE_ISSUED: 'invoice.issued';
    readonly SUBSCRIPTION_PAYMENT_FAILED: 'subscription.payment_failed';
    readonly SUBSCRIPTION_PAYMENT_RECOVERED: 'subscription.payment_recovered';
    readonly API_KEY_EXPIRING: 'api_key.expiring';
    readonly API_KEY_REVOKED: 'api_key.revoked';
};
/** What `testWebhook` sends. Not subscribable. */
export declare const WEBHOOK_TEST_EVENT_TYPE = "webhook.test";
export interface WebhookEvent {
    id: string;
    type: string;
    timestamp: string;
    data: Record<string, unknown>;
}
export type WebhookHeaders = Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
/**
 * Verifies a webhook request the Standard Webhooks way and returns its event
 * (spec/v2/webhooks.json). Pass the raw body exactly as received, before any JSON
 * parsing. Throws `invalid_webhook` if anything doesn't match.
 */
export declare function verifyWebhook(secret: string, headers: WebhookHeaders, rawBody: string, nowSeconds?: number): Promise<WebhookEvent>;
