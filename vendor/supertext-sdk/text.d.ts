/** Space, tab, line feed, carriage return, form feed. */
export declare const isAsciiSpace: (c: number) => boolean;
/** Trims ASCII whitespace (linear, no regular expression). */
export declare function trimAscii(text: string): string;
/**
 * Removes everything from a `<` to the next `>` (what `replace(/<[^>]*>/g, '')` does, in one pass).
 * A `<` without a later `>` stays, as plain text.
 */
export declare function withoutTags(text: string): string;
