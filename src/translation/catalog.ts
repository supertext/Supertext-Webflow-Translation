import type { WebflowClient } from '../webflow/client.js';
import { listAllItems, MAX_LISTED, type ContentSummary, type Kind } from '../webflow/content.js';
import type { Account, Store } from '../store/store.js';

/**
 * The Translate page's list: every item of a kind that can be translated (static pages, editable
 * components, CMS items of every collection), loaded from Webflow in pages of 100 (up to
 * {@link MAX_LISTED}) and kept for a minute, so searching, filtering and paging don't ask Webflow
 * again (Webflow allows 60 to 120 requests a minute). Forgotten when a job of the account ends,
 * and by "Reload the list". Which languages an item has is what the app translated (its records).
 */

export interface CatalogRow {
  item: ContentSummary;
  /** Language (the account's code) → the item's ID, for the languages the app translated it into. */
  versions: Record<string, string>;
}

/** Which items the list shows. */
export type ItemFilter = 'all' | 'missing' | 'complete';
export const ITEM_FILTERS: readonly ItemFilter[] = ['all', 'missing', 'complete'];

export const CATALOG_TTL_MS = 60_000;

interface Entry {
  at: number;
  items: ContentSummary[];
  complete: boolean;
}

export class Catalog {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  /** All translatable items of the kind with their versions; `complete` is false past {@link MAX_LISTED}. */
  async rows(client: WebflowClient, store: Store, account: Account, kind: Kind, fresh = false): Promise<{ rows: CatalogRow[]; complete: boolean }> {
    const key = `${account.accountId}|${kind}`;
    // Lists of accounts nobody is looking at any more are not kept (up to MAX_LISTED items each).
    for (const [other, { at }] of this.entries) {
      if (other !== key && this.now() - at > CATALOG_TTL_MS) this.entries.delete(other);
    }
    let entry = this.entries.get(key);
    if (fresh || !entry || this.now() - entry.at > CATALOG_TTL_MS) {
      const list = await listAllItems(client, account.accountId, kind);
      entry = { at: this.now(), ...list };
      this.entries.set(key, entry);
    }
    // What the app translated (read every time: it's the app's own database).
    const records = await store.translations(account.accountId, kind);
    const rows = entry.items.map((item) => {
      const known = records.get(item.id) ?? {};
      const versions: Record<string, string> = {};
      for (const code of account.targets) if (known[code]) versions[code] = known[code];
      return { item: { ...item, language: account.sourceLanguage }, versions };
    });
    return { rows, complete: entry.complete };
  }

  /** The account's lists (one kind, or all) are loaded again next time. */
  forget(accountId: string, kind?: Kind): void {
    for (const key of [...this.entries.keys()]) {
      if (key === `${accountId}|${kind ?? ''}` || (!kind && key.startsWith(`${accountId}|`))) this.entries.delete(key);
    }
  }
}

/** Search (name, slug, group or ID, any case) and filter, as on the Translate page. */
export function filterRows(rows: CatalogRow[], targets: readonly string[], query: string, filter: ItemFilter): CatalogRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(({ item, versions }) => {
    const missing = targets.some((code) => !versions[code]);
    if (filter === 'missing' && !missing) return false;
    if (filter === 'complete' && missing) return false;
    if (words.length === 0) return true;
    const text = `${item.name} ${item.slug ?? ''} ${item.group ?? ''} ${item.id}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
