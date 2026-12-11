import { HTMLElement, parse, TextNode, type Node } from 'node-html-parser';
import { LocalizedError } from '../i18n/error.js';

/**
 * Finds the texts in Webflow content (a rich text field of a CMS item, a page's or
 * component's text node, a rich text property) and puts the translations back.
 *
 * Supertext translates each `data-st-id` element on its own, so a whole
 * paragraph (heading, list item, table cell) must travel as one segment with
 * its formatting and links as inline tags. A "text block" is the innermost
 * element that has text and no block-level elements inside; its inner HTML is
 * one segment, so the element structure stays exactly as it was (Webflow
 * refuses page and component text whose tags differ from the original's) and
 * inline tags keep their attributes (`data-w-id`, which Webflow uses to keep
 * links and custom attributes across locales). Loose text between blocks,
 * image alt texts and link titles are plain-text segments. Styles, scripts,
 * custom code embeds (`w-embed`), Webflow components inside rich text
 * (`<wf-component>`) and everything marked `translate="no"` or with the class
 * `notranslate` stay as they are.
 *
 * Template tokens — `{{ … }}`, `{% … %}` and `{# … #}`, as used by embeds and
 * personalization tools — must reach the site unchanged: in the text they travel
 * as `<span data-hs="N" translate="no">{{ … }}</span>` placeholders and are put
 * back afterwards; a segment that loses or doubles one is refused (`tokensLost`).
 * The placeholder carries the token's own text, so Supertext's AI keeps the
 * spaces and punctuation around it; a space the original had next to a token is
 * put back if the translation glued the token to a word.
 */

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const BLOCK = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'html',
  'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);
const SKIP = new Set(['head', 'style', 'script', 'noscript', 'template', 'svg', 'code', 'textarea', 'select', 'iframe', 'wf-component']);
const TRANSLATED_ATTRIBUTES = ['alt', 'title'];
const MARKER = 'data-st-a';

/** {{ … }}, {% … %} and {# … #}: template expressions, statements and comments. */
export const HUBL = /\{\{[\s\S]{0,400}?\}\}|\{%[\s\S]{0,400}?%\}|\{#[\s\S]{0,400}?#\}/g;
const PLACEHOLDER = /<span\b[^>]*?\bdata-hs="(\d+)"[^>]*?(?:\/>|>[^<]*<\/span>)/g;

/** A text to translate: `html` is what Supertext gets (template tokens as placeholders). */
export interface Segment {
  html: string;
  /** Plain text (a title, an attribute): the translation comes back as text. */
  plain: boolean;
  /** The template tokens replaced by placeholders, in order. */
  tags: string[];
}

/** True if the text has letters once template tokens and markup are left out. */
export const hasLetters = (text: string): boolean => /\p{L}/u.test(text.replace(HUBL, '').replace(/<[^>]*>/g, ''));

/** Template tokens → placeholders, outside of tags only (attributes keep theirs). */
export function protect(html: string): { html: string; tags: string[] } {
  const tags: string[] = [];
  const out = html
    .split(/(<[^>]*>)/)
    .map((part) =>
      part.startsWith('<')
        ? part
        : part.replace(HUBL, (tag) => {
            tags.push(tag);
            return `<span data-hs="${tags.length - 1}" translate="no">${tag}</span>`;
          }),
    )
    .join('');
  return { html: out, tags };
}

const WORD = /[\p{L}\p{N}]/u;

/** Per placeholder of the sent segment: was there white space before and after it? */
function spacing(source: string): Map<number, { before: boolean; after: boolean }> {
  const map = new Map<number, { before: boolean; after: boolean }>();
  for (const m of source.matchAll(PLACEHOLDER)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    map.set(Number(m[1]), { before: /\s/.test(source[start - 1] ?? ''), after: /\s/.test(source[end] ?? '') });
  }
  return map;
}

/**
 * Placeholders → template tokens. Every token must come back exactly once, else the segment is refused.
 * With `source` (the segment as sent), a space the original had before or after a tag is put
 * back where the translation glued the tag to a word ("Hallo{{ contact.firstname }}").
 */
export function restore(html: string, tags: string[], source?: string): string {
  const seen = new Set<number>();
  const spaces = source === undefined ? undefined : spacing(source);
  let received = 0;
  let doubled = false;
  const out = html.replace(PLACEHOLDER, (all: string, index: string, offset: number, whole: string) => {
    const i = Number(index);
    received++;
    if (i >= tags.length || seen.has(i)) {
      doubled = true;
      return '';
    }
    seen.add(i);
    const space = spaces?.get(i);
    const before = space?.before && WORD.test(whole[offset - 1] ?? '') ? ' ' : '';
    // nosemgrep: regex_dos -- WORD matches one character
    const after = space?.after && WORD.test(whole[offset + all.length] ?? '') ? ' ' : '';
    return before + tags[i] + after;
  });
  if (doubled || seen.size !== tags.length) {
    throw new LocalizedError(
      `Supertext returned ${received} of ${tags.length} protected tokens; nothing was saved for this language.`,
      'tokensLost',
      { received, sent: tags.length },
    );
  }
  return out;
}

/** A plain text as a segment (escaped, template tokens protected). */
export function plainSegment(text: string): Segment {
  const { html, tags } = protect(escapeHtml(text));
  return { html, plain: true, tags };
}

/** The translation of a segment: HTML for text blocks, decoded text for plain segments. */
export function segmentResult(segment: Segment, translated: string): string {
  const html = restore(translated, segment.tags, segment.html);
  if (!segment.plain) return html;
  return parse(html.replace(/<br\s*\/?>/gi, '\n')).text.replace(/[ \t]+/g, ' ').trim();
}

interface Slot {
  segment: Segment;
  apply(value: string): void;
}

/** The texts of a piece of rich text, and a way to write their translations back. */
export class RichText {
  private readonly root: HTMLElement;
  private readonly slots: Slot[] = [];

  constructor(html: string) {
    this.root = parse(html, { comment: true, blockTextElements: { script: true, style: true, pre: true } });
    // Elements with an alt text or title get a marker first: if they sit inside
    // a text block, the block is replaced by its translation, and the marker
    // (an attribute, which Supertext keeps) finds them again there.
    const marked: [string, string, string][] = [];
    for (const element of this.root.querySelectorAll(TRANSLATED_ATTRIBUTES.map((a) => `[${a}]`).join(','))) {
      if (skipped(element)) continue;
      for (const name of TRANSLATED_ATTRIBUTES) {
        const value = element.getAttribute(name);
        if (!value || !hasLetters(value)) continue;
        const marker = String(marked.length);
        if (!element.getAttribute(MARKER)) element.setAttribute(MARKER, marker);
        marked.push([element.getAttribute(MARKER)!, name, value]);
      }
    }
    this.walk(this.root);
    for (const [marker, name, value] of marked) {
      this.add(plainSegment(value), (translated) => {
        this.root.querySelector(`[${MARKER}="${marker}"]`)?.setAttribute(name, translated);
      });
    }
  }

  get segments(): Segment[] {
    return this.slots.map((slot) => slot.segment);
  }

  /** Writes the translations (segment index → Supertext's HTML) and returns the new HTML. */
  apply(translations: Map<number, string>): string {
    // Check every segment first, so a refused one leaves the text unchanged.
    const results = this.slots.map((slot, index) => {
      const value = translations.get(index);
      return value === undefined ? undefined : segmentResult(slot.segment, value);
    });
    this.slots.forEach((slot, index) => {
      const value = results[index];
      if (value !== undefined) slot.apply(value);
    });
    for (const element of this.root.querySelectorAll(`[${MARKER}]`)) element.removeAttribute(MARKER);
    return this.root.toString();
  }

  private add(segment: Segment, apply: (value: string) => void) {
    this.slots.push({ segment, apply });
  }

  private walk(element: HTMLElement) {
    if (isSkipped(element)) return;
    if (!hasBlockInside(element)) {
      if (hasLetters(element.text)) {
        const { html, tags } = protect(element.innerHTML.trim());
        this.add({ html, plain: false, tags }, (value) => element.set_content(value));
      }
      return;
    }
    for (const child of [...element.childNodes]) {
      if (child instanceof TextNode) {
        if (!hasLetters(child.text)) continue;
        const raw = child.rawText;
        const lead = raw.match(/^\s*/)?.[0] ?? '';
        const trail = raw.match(/\s*$/)?.[0] ?? '';
        const { html, tags } = protect(raw.trim());
        this.add({ html, plain: false, tags }, (value) =>
          element.exchangeChild(child, new TextNode(lead + value + trail, element)),
        );
      } else if (child instanceof HTMLElement) {
        this.walk(child);
      }
    }
  }
}

const tagName = (element: HTMLElement) => (element.rawTagName ?? '').toLowerCase();

function isSkipped(element: HTMLElement): boolean {
  const tag = tagName(element);
  if (SKIP.has(tag)) return true;
  if (element.getAttribute('translate') === 'no') return true;
  // Custom code embeds in Webflow rich text and on pages.
  if (element.getAttribute('data-rt-embed-type') !== undefined && element.getAttribute('data-rt-embed-type') !== null) return true;
  return /(^|\s)(notranslate|w-embed)(\s|$)/.test(element.getAttribute('class') ?? '');
}

/** True if the element or one of its ancestors is left alone. */
function skipped(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentNode as HTMLElement | null) {
    if (node.rawTagName && isSkipped(node)) return true;
  }
  return false;
}

function hasBlockInside(element: HTMLElement): boolean {
  const visit = (node: Node): boolean =>
    node instanceof HTMLElement && (BLOCK.has(tagName(node)) || SKIP.has(tagName(node)) || node.childNodes.some(visit));
  return element.childNodes.some(visit);
}
