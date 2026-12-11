import { type KeyedSegment } from '../v1/batching.js';
/** The API's limit per POST translate/ai/text. */
export declare const DEFAULT_MAX_TEXT_CHARACTERS = 10000;
export type RequestKind = 'text' | 'html' | 'file';
export interface PlannedRequest<T extends KeyedSegment = KeyedSegment> {
    /** `text`: plain texts (tag_handling none); `html`: HTML (tag_handling html); `file`: an HTML document for translate/ai/file. */
    kind: RequestKind;
    segments: T[];
}
/**
 * Splits segments into requests (spec/v2/batching.json): plain-text requests,
 * then HTML requests, each up to `maxCharacters` code points; a segment longer
 * than that goes into HTML documents for the file endpoint (v1 packing rules).
 */
export declare function planRequests<T extends KeyedSegment>(segments: Iterable<T>, maxCharacters?: number): PlannedRequest<T>[];
