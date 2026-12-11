import { hasLetters, plainSegment, RichText, segmentResult, type Segment } from './rich-text.js';

/**
 * Collects the texts of one Webflow item (page, component, CMS item) as Supertext
 * segments, and writes the translations back through the setters it was given.
 *
 * Plain texts (a page title, an SEO description, a button label, a PlainText
 * field) are one plain-text segment each; HTML (a text node, a RichText field, a
 * rich text property) is split by RichText into one segment per paragraph.
 * Which texts an item has is decided in content.ts (`extractItem`).
 */

interface Unit {
  /** Stable key of the text in the item (translation files): field path, `.N` for the Nth text of an HTML or a line. */
  key: string;
  segment: Segment;
  apply(value: string): void;
}

export class Extraction {
  private readonly units: Unit[] = [];
  private readonly finishers: (() => void)[] = [];

  get segments(): Segment[] {
    return this.units.map((unit) => unit.segment);
  }

  /** The units' keys, in the order of `segments` (unique). */
  get keys(): string[] {
    return this.units.map((unit) => unit.key);
  }

  get size(): number {
    return this.units.length;
  }

  /** A unique key: the path, or `<path>~2`… if a text at that path exists already. */
  private keyFor(key: string | undefined): string {
    const base = key || `#${this.units.length}`;
    let candidate = base;
    for (let n = 2; this.units.some((unit) => unit.key === candidate); n++) candidate = `${base}~${n}`;
    return candidate;
  }

  /** A plain text; `set` receives the translation. Texts without letters are left out. */
  addPlain(text: unknown, set: (value: string) => void, key?: string): void {
    if (typeof text !== 'string' || !hasLetters(text)) return;
    const segment = plainSegment(text.trim());
    const lead = text.match(/^\s*/)?.[0] ?? '';
    const trail = text.match(/\s*$/)?.[0] ?? '';
    this.units.push({ key: this.keyFor(key), segment, apply: (value) => set(lead + segmentResult(segment, value) + trail) });
  }

  /** Plain text over several lines (an email's plain-text version): one segment per line. */
  addLines(text: unknown, set: (value: string) => void, key?: string): void {
    if (typeof text !== 'string' || !hasLetters(text)) return;
    const lines = text.split('\n');
    const done = [...lines];
    let changed = false;
    lines.forEach((line, index) =>
      this.addPlain(line, (value) => {
        done[index] = value;
        changed = true;
      }, key && `${key}.${index}`),
    );
    // Only written when at least one line came back (an import may bring some lines only).
    this.finishers.push(() => {
      if (changed) set(done.join('\n'));
    });
  }

  /** HTML: one segment per paragraph; `set` receives the whole translated HTML. */
  addHtml(html: unknown, set: (value: string) => void, key?: string): void {
    if (typeof html !== 'string' || !hasLetters(html)) return;
    const document = new RichText(html);
    const translations = new Map<number, string>();
    document.segments.forEach((segment, index) => {
      this.units.push({ key: this.keyFor(key && `${key}.${index}`), segment, apply: (value) => translations.set(index, value) });
    });
    // Only written when at least one paragraph came back (an import may bring some only).
    this.finishers.push(() => {
      if (translations.size > 0) set(document.apply(translations));
    });
  }

  /**
   * Writes the translations (one per segment, in order; `undefined`: not translated, that text
   * isn't written, as for an imported file that lacks it). Checks everything first (template
   * tokens): if a segment is refused, it throws before anything changes.
   */
  apply(translated: (string | undefined)[]): void {
    if (translated.length !== this.units.length) throw new Error('Translation count mismatch');
    // segmentResult throws on lost tokens: check every segment before touching anything.
    this.units.forEach((unit, index) => {
      const value = translated[index];
      if (value !== undefined) segmentResult(unit.segment, value);
    });
    this.units.forEach((unit, index) => {
      const value = translated[index];
      if (value !== undefined) unit.apply(value);
    });
    for (const finish of this.finishers) finish();
  }
}
