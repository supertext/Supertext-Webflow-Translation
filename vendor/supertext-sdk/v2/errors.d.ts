/**
 * Errors of the v2 client. Every failure is a `SupertextError` with a stable
 * `code` (spec/v2/errors.json); integrations translate the code for their users
 * and may show `detail` (the API's own explanation, safe to display).
 */
/** Stable error codes. The string values are shared by all Supertext SDKs. */
export declare const ErrorCode: {
    readonly MissingApiKey: 'missing_api_key';
    readonly AuthenticationFailure: 'authentication_failure';
    readonly InsufficientCredit: 'insufficient_credit';
    readonly InvalidRequest: 'invalid_request';
    readonly UnsupportedLanguage: 'unsupported_language';
    readonly NotFound: 'not_found';
    readonly Conflict: 'conflict';
    readonly PayloadTooLarge: 'payload_too_large';
    readonly TooManyRequests: 'too_many_requests';
    readonly ServiceUnavailable: 'service_unavailable';
    readonly UnexpectedStatus: 'unexpected_status';
    readonly TransportError: 'transport_error';
    readonly IncompleteResponse: 'incomplete_response';
    readonly TranslationError: 'translation_error';
    readonly FileDeleted: 'file_deleted';
    readonly Timeout: 'timeout';
    readonly InvalidWebhook: 'invalid_webhook';
};
export type SupertextErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
export interface SupertextErrorDetails {
    /** HTTP status, when the error comes from an HTTP answer. */
    status?: number;
    /** The API's explanation (problem+json `detail`), at most 200 characters. */
    detail?: string;
    /** The problem's `code`, e.g. `validation_error`, `webhook_limit_reached`. */
    apiErrorCode?: string;
    /** The problem's `error_id`: quote it to Supertext support. */
    errorId?: string;
    /** The problem's `reason`, e.g. `insufficient_credit`. */
    reason?: string;
    cause?: unknown;
}
export declare class SupertextError extends Error {
    readonly code: SupertextErrorCode;
    readonly status?: number;
    readonly detail?: string;
    readonly apiErrorCode?: string;
    readonly errorId?: string;
    readonly reason?: string;
    constructor(code: SupertextErrorCode, details?: SupertextErrorDetails);
}
/** Maps a non-2xx answer (problem+json) to a `SupertextError` (spec/v2/errors.json). */
export declare function errorForStatus(status: number, body: string): SupertextError;
/**
 * The error for a polled status, or `null` when it isn't a failure: AI file
 * (`file`) `error` and `deleted`, human review (`fused`) `failed`.
 */
export declare function errorForStatusValue(kind: 'file' | 'fused', status: string, error?: string | null): SupertextError | null;
