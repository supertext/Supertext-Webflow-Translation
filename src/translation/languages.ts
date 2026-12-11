// Webflow locales ↔ Supertext language codes.
//
// A Webflow site has a primary locale and secondary locales (Site settings →
// Localization), each with a tag ("en", "de-CH", "zh-Hant"). The app uses the tags
// in lower case as its language codes ("de-ch"). Supertext accepts only the codes
// its `GET features` lists (the SDK's `Languages`): targets regional only for
// de/en/fr/it/pt ("de-CH"), script for zh/sr ("zh-Hans"), bare for the rest ("es",
// "nl"); sources bare ("en"). The account's own Supertext code for the language
// (the dropdown under Settings → Languages) wins, else a locale code that is a
// Supertext code as it is ("de-ch" → "de-CH", "es"), else the SDK's default where
// one is obvious ("de" → "de-DE", "en" → "en-US", "zh-cn" → "zh-Hans", "es-mx" →
// "es"), else the SDK's error `unsupported_language` and nothing is sent ("no",
// "fr-be", "en-au" need a mapping). One mapping serves both directions (`de-CH`
// as a source is sent as `de`).

import { Languages, type LanguageMapping } from 'supertext-sdk/v1';

/** A locale tag as the app's language code ("de_CH", "de-CH" → "de-ch"). */
export const localeCode = (code: string): string => code.trim().toLowerCase().replace(/_/g, '-');

/** Same language code (case and _/- ignored). */
export const sameLanguage = (a: string, b: string): boolean => Boolean(a) && localeCode(a) === localeCode(b);

/** The language's name in the given interface language ("de-ch" in English → "German (Switzerland)"). */
export function languageName(code: string, uiLocale: string): string {
  try {
    const tag = code === 'no' ? 'nb' : code.replace(/-(\w+)$/, (_m, region: string) => `-${region.toUpperCase()}`);
    const name = new Intl.DisplayNames([uiLocale], { type: 'language', languageDisplay: 'standard' }).of(tag);
    if (name && name.toLowerCase() !== code.toLowerCase()) return name.charAt(0).toLocaleUpperCase(uiLocale) + name.slice(1);
  } catch {
    // fall through
  }
  return code;
}

/** Supertext's target codes, as they are to be chosen ("de-CH", "es", "zh-Hans"). */
export const SUPERTEXT_TARGETS: readonly string[] = Languages.targetOptions().map((language) => language.code);

/**
 * What the dropdown preselects for a locale nobody mapped yet: the exact match,
 * else the SDK's default ("de" → "de-DE"), else null ("— choose —").
 */
export const suggestedTarget = (language: string): string | null => Languages.suggestTarget(language);

/** A typed Supertext code in its exact form ("de_ch" → "de-CH"), or null if Supertext doesn't offer it. */
export const supertextCodeOf = (code: string): string | null => Languages.matchTarget(code.trim());

/**
 * The target code sent for a locale: the account's mapping, else an exact match,
 * else the SDK's default.
 * Throws the SDK's `unsupported_language` error otherwise (see supertext/client.ts → fromSdk).
 */
export const supertextTarget = (language: string, mapping: LanguageMapping): string => Languages.target(language, mapping);

/** Like `supertextTarget`, but null for a language that has no Supertext code (for the settings and translate pages). */
export function resolvedTarget(language: string, mapping: LanguageMapping): string | null {
  try {
    return supertextTarget(language, mapping);
  } catch {
    return null;
  }
}

/**
 * The source code sent for an item's language: the mapping's value in its source form
 * ("en-US" → "en"), else the bare Supertext source ("de-ch" → "de"). '' = let Supertext detect it.
 * Throws `unsupported_language` for a language Supertext doesn't translate from.
 */
export const supertextSource = (language: string, mapping: LanguageMapping): string =>
  language ? Languages.source(language, mapping) : '';

/** Whether Supertext offers formal and informal address for this target code. */
export const supportsPoliteness = (target: string): boolean => Languages.supportsPoliteness(target) === true;

const DIALECT_PLACES: Record<string, string> = { chzh: 'Zürich', chbe: 'Bern' };

/** A Supertext target code's name in the interface language ("de-CH" → "German (Switzerland)", "gsw-u-sd-chzh" → "Swiss German (Zürich)"). */
export function supertextName(code: string, uiLocale: string): string {
  const dialect = /^gsw-u-sd-(\w+)$/.exec(code);
  if (dialect) return `${languageName('gsw', uiLocale)} (${DIALECT_PLACES[dialect[1]] ?? dialect[1]})`;
  return languageName(code, uiLocale);
}

/**
 * Supertext's target codes for a locale, for the dropdown: the codes of the same
 * language first ("de" → de-CH, de-DE, de-AT and the Swiss German dialects; "no" → nb).
 */
export function suggestedTargets(language: string): string[] {
  const base = localeCode(language).split('-')[0];
  const bases = base === 'no' ? ['nb', 'no'] : base === 'de' ? ['de', 'gsw'] : [base];
  return SUPERTEXT_TARGETS.filter((code) => bases.includes(code.split('-')[0].toLowerCase()));
}
