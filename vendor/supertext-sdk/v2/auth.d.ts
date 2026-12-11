export { isAsciiSpace, trimAscii } from './text.js';
export { retryDelayMs } from '../v1/auth.js';
/**
 * The `Authorization` header value for an API key as an administrator pasted it
 * (spec/v2/auth-header.json): trimmed, a pasted `Bearer ` stripped, exactly one sent.
 */
export declare function authHeader(apiKey: string): string;
