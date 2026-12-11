import type { Locale, WebflowClient } from '../webflow/client.js';
import { addressOf, canPublish, extractItem, hasAddress, publishVariant, variantLocales, writeAddress, writeTranslation, type Item, type Kind } from '../webflow/content.js';
import type { Extraction } from '../webflow/extract.js';
import { errorInfo } from '../i18n/error.js';
import type { Politeness, SupertextClient } from '../supertext/client.js';
import type { JobItem } from '../store/store.js';
import { slugify, slugWords, withLastPart } from './slug.js';

/**
 * One item × one language: translate the item's texts (read in the primary locale) in one
 * Supertext request, check every segment, then write them into the language's locale in Webflow:
 * a page's text and SEO, a component definition, or a CMS item's variant (added if it has none
 * yet). A language the app already translated the item into is kept unless `overwrite`. CMS
 * variants are published only with `publish` (Settings → Publish translations right away).
 */

export interface TranslateArgs {
  client: WebflowClient;
  siteId: string;
  /** Translates the segments (API translation); not needed with `produce`. */
  supertext?: Pick<SupertextClient, 'translateSegments'>;
  /** Supplies the translations instead of Supertext's API (an imported translation file): one per segment, `undefined` for a text not to write. */
  produce?: (extraction: Extraction) => (string | undefined)[];
  kind: Kind;
  /** The item's content in the primary locale (`getDraft`). */
  draft: Item;
  /** Set when the app translated the item into this language before (its own record). */
  existingId?: string;
  /** The app's code of the language ("de-ch"). */
  language: string;
  /** The Webflow locale of the language. */
  locale: Locale;
  /** Supertext target code ("de-CH"). */
  supertextTarget: string;
  /** Supertext source code ("en"); '' = detect. */
  sourceLanguage: string;
  politeness: Politeness;
  /** Translate again where the app translated before (else that language is kept). */
  overwrite: boolean;
  /** Translate the address the first time (Settings → Translation); not with an imported file. */
  translateUrls?: boolean;
  /** Publish a CMS item's variant once it is written (Settings → Publish translations right away). */
  publish?: boolean;
}

export type TranslateResult = Pick<JobItem, 'state' | 'targetId' | 'published' | 'publishError'>;

/** `publish` for an account and kind: the setting, for CMS items only. */
export const publishMode = (account: { publishTranslations: boolean }, kind: Kind): boolean => account.publishTranslations && canPublish(kind);

/**
 * Publishes a CMS variant the app has just written, if the account wants that. Publishing never
 * fails the translation: the variant then stays a draft and the result says why.
 */
async function published(args: TranslateArgs, result: TranslateResult): Promise<TranslateResult> {
  if (!args.publish || !canPublish(args.kind)) return result;
  try {
    await publishVariant(args.client, args.draft, args.locale);
    return { ...result, published: true };
  } catch (error) {
    // nosemgrep: unsafe-formatstring -- the format string is our own text with IDs, logged only
    console.warn(`Supertext: ${args.kind} ${args.draft.id} (${args.language}) not published:`, error instanceof Error ? error.message : error);
    return { ...result, publishError: errorInfo(error) };
  }
}

export async function translateItem(args: TranslateArgs): Promise<TranslateResult> {
  const result = await write(args);
  return result.state === 'kept' ? result : published(args, result);
}

async function write(args: TranslateArgs): Promise<TranslateResult> {
  const { client, kind, draft, existingId } = args;
  if (existingId && !args.overwrite) return { state: 'kept', targetId: existingId };
  const { extraction, fields } = extractItem(kind, draft);
  // A CMS item's variant in the language: updated if it exists (made by hand, or by the app), else added.
  const variantExists =
    kind === 'cms-item' ? (await variantLocales(client, String(draft.collectionId), String(draft.itemId), [args.locale.cmsLocaleId])).has(args.locale.cmsLocaleId) : undefined;
  // The address travels as words with the other texts, in the same request: only the first time
  // the app translates the item (and for CMS items, only into a variant it adds).
  const address = hasAddress(kind) ? addressOf(kind, draft) : '';
  const words = address && args.translateUrls && !existingId && !variantExists && !args.produce ? slugWords(address) : '';

  const texts = extraction.segments.map((segment) => segment.html);
  if (words) texts.push(words.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  const translated: (string | undefined)[] = args.produce
    ? args.produce(extraction)
    : texts.length === 0
      ? []
      : await args.supertext!.translateSegments(texts, {
          targetLanguage: args.supertextTarget,
          sourceLanguage: args.sourceLanguage,
          politeness: args.politeness,
        });
  const slugPart = words ? slugify(translated.pop() ?? '', args.language) : '';
  // Checks every segment (template tokens) before anything is written to Webflow.
  extraction.apply(translated);
  await writeTranslation(client, args.siteId, kind, draft, args.locale, fields(), variantExists);

  if (slugPart) {
    // On its own: if Webflow refuses the address (one that is taken), the locale keeps the original's.
    const translatedAddress = withLastPart(address, slugPart);
    if (translatedAddress !== address) {
      await writeAddress(client, kind, draft, args.locale, translatedAddress).catch((error: unknown) =>
        // nosemgrep: unsafe-formatstring -- the format string is our own text with IDs, logged only
        console.warn(`Supertext: address of ${kind} ${draft.id} (${args.language}) not translated:`, error instanceof Error ? error.message : error),
      );
    }
  }
  return { state: existingId ? 'updated' : 'created', targetId: draft.id };
}
