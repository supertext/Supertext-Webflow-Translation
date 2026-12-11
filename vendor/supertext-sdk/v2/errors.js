import { trimAscii, withoutTags } from './text.js';
/**
 * Errors of the v2 client. Every failure is a `SupertextError` with a stable
 * `code` (spec/v2/errors.json); integrations translate the code for their users
 * and may show `detail` (the API's own explanation, safe to display).
 */
/** Stable error codes. The string values are shared by all Supertext SDKs. */
export const ErrorCode = {
    MissingApiKey: 'missing_api_key',
    AuthenticationFailure: 'authentication_failure',
    InsufficientCredit: 'insufficient_credit',
    InvalidRequest: 'invalid_request',
    UnsupportedLanguage: 'unsupported_language',
    NotFound: 'not_found',
    Conflict: 'conflict',
    PayloadTooLarge: 'payload_too_large',
    TooManyRequests: 'too_many_requests',
    ServiceUnavailable: 'service_unavailable',
    UnexpectedStatus: 'unexpected_status',
    TransportError: 'transport_error',
    IncompleteResponse: 'incomplete_response',
    TranslationError: 'translation_error',
    FileDeleted: 'file_deleted',
    Timeout: 'timeout',
    InvalidWebhook: 'invalid_webhook',
};
const MESSAGES = {
    missing_api_key: 'No Supertext API key is configured.',
    authentication_failure: 'Supertext rejected the API key. Please check it.',
    insufficient_credit: 'The Supertext credit balance does not cover this request. Please top up.',
    invalid_request: 'Supertext rejected the request.',
    unsupported_language: 'This language has no Supertext language code. Map it to a Supertext language.',
    not_found: 'Not found at Supertext (expired or already deleted).',
    conflict: 'Supertext refused the change.',
    payload_too_large: 'The document is too large for Supertext.',
    too_many_requests: 'Too many requests to Supertext. Please try again shortly.',
    service_unavailable: 'The Supertext service is unavailable.',
    unexpected_status: 'Supertext sent an unexpected HTTP status.',
    transport_error: 'Could not reach Supertext.',
    incomplete_response: 'The Supertext answer is incomplete.',
    translation_error: 'Supertext failed to translate.',
    file_deleted: 'The Supertext file was deleted before it could be downloaded.',
    timeout: 'Timed out waiting for the Supertext translation to finish.',
    invalid_webhook: 'The webhook request is not a valid, signed Supertext event.',
};
export class SupertextError extends Error {
    code;
    status;
    detail;
    apiErrorCode;
    errorId;
    reason;
    constructor(code, details = {}) {
        let message = MESSAGES[code];
        if (details.status !== undefined)
            message += ` HTTP ${details.status}.`;
        if (details.detail)
            message += ` Details: ${details.detail}`;
        if (details.errorId)
            message += ` (error id ${details.errorId})`;
        super(message, details.cause !== undefined ? { cause: details.cause } : undefined);
        this.name = 'SupertextError';
        this.code = code;
        if (details.status !== undefined)
            this.status = details.status;
        if (details.detail)
            this.detail = details.detail;
        if (details.apiErrorCode)
            this.apiErrorCode = details.apiErrorCode;
        if (details.errorId)
            this.errorId = details.errorId;
        if (details.reason)
            this.reason = details.reason;
    }
}
const str = (value) => (typeof value === 'string' && value !== '' ? value : undefined);
const cut = (text) => trimAscii(text).slice(0, 200) || undefined;
/** Maps a non-2xx answer (problem+json) to a `SupertextError` (spec/v2/errors.json). */
export function errorForStatus(status, body) {
    let json;
    try {
        const parsed = JSON.parse(body);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
            json = parsed;
    }
    catch {
        // Not JSON: an HTML error page from a proxy, or nothing.
    }
    const details = { status };
    const detail = cut(str(json?.detail) ?? withoutTags(body));
    if (detail !== undefined)
        details.detail = detail;
    const apiErrorCode = str(json?.code);
    const errorId = str(json?.error_id);
    const reason = str(json?.reason);
    if (apiErrorCode !== undefined)
        details.apiErrorCode = apiErrorCode;
    if (errorId !== undefined)
        details.errorId = errorId;
    if (reason !== undefined)
        details.reason = reason;
    let code;
    if (status === 401 || status === 403)
        code = 'authentication_failure';
    else if (status === 402)
        code = 'insufficient_credit';
    else if (status === 404)
        code = 'not_found';
    else if (status === 409)
        code = 'conflict';
    else if (status === 413)
        code = 'payload_too_large';
    else if (status === 422)
        code = 'invalid_request';
    else if (status === 429)
        code = 'too_many_requests';
    else if (status >= 500 && status <= 599)
        code = 'service_unavailable';
    else
        code = 'unexpected_status';
    return new SupertextError(code, details);
}
/**
 * The error for a polled status, or `null` when it isn't a failure: AI file
 * (`file`) `error` and `deleted`, human review (`fused`) `failed`.
 */
export function errorForStatusValue(kind, status, error) {
    const details = {};
    const detail = cut(error ?? '');
    if (detail !== undefined)
        details.detail = detail;
    if (kind === 'file' && status === 'error')
        return new SupertextError('translation_error', details);
    if (kind === 'file' && status === 'deleted')
        return new SupertextError('file_deleted');
    if (kind === 'fused' && status === 'failed')
        return new SupertextError('translation_error', details);
    return null;
}
