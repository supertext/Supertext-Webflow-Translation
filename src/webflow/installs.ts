import type { Account, Store } from '../store/store.js';
import { WebflowError, type WebflowClient } from './client.js';

/**
 * Removals in Webflow. Webflow doesn't tell apps when a site removes them, but the token stops
 * working (HTTP 401: TokenManager forgets it and the store records `disconnectedAt`), and a site
 * taken out of the authorization no longer appears in the token's sites. Once a day, checkInstalls():
 *
 * - asks Webflow about the token of every connected site (`GET /v2/token/introspect`), so a
 *   removal is noticed within a day;
 * - deletes the data of sites disconnected for DELETE_AFTER_DAYS (settings, the encrypted
 *   Supertext key, history). Connecting again before that keeps everything.
 *
 * Other failures (Webflow unreachable) change nothing; the next run tries again. An account whose
 * tokens no configured encryption key opens is not refreshed or marked disconnected: erasing them
 * would throw away what APP_ENCRYPTION_KEY_PREVIOUS could still recover. Its data is deleted only
 * DELETE_UNREADABLE_AFTER_DAYS after the check first found it so, if the key never comes back.
 */
export const DELETE_AFTER_DAYS = 30;
export const DELETE_UNREADABLE_AFTER_DAYS = 90;
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

export interface InstallCheck {
  checked: number;
  /** Sites whose token Webflow refused (or no longer covers) in this run. */
  uninstalled: string[];
  /** Accounts whose data was deleted in this run. */
  deleted: string[];
  /** Accounts whose stored tokens no configured encryption key opens; nothing was changed for them. */
  unreadable: string[];
}

export interface InstallDeps {
  store: Store;
  webflow: (account: Pick<Account, 'accountId'>) => WebflowClient;
  now?: () => number;
}

export async function checkInstalls(deps: InstallDeps): Promise<InstallCheck> {
  const now = deps.now ?? Date.now;
  const result: InstallCheck = { checked: 0, uninstalled: [], deleted: [], unreadable: [] };
  for (const state of await deps.store.accountStates()) {
    if (state.unreadable) {
      // Not connected, but not disconnected either: keep the tokens, they may open again. If the
      // key never comes back, the data goes after DELETE_UNREADABLE_AFTER_DAYS.
      const first = state.unreadableSince ? Date.parse(state.unreadableSince) : Number.NaN;
      if (Number.isNaN(first)) {
        await deps.store.setUnreadableSince(state.accountId, new Date(now()).toISOString());
      } else if (now() - first >= DELETE_UNREADABLE_AFTER_DAYS * 86_400_000) {
        await deps.store.deleteAccount(state.accountId);
        result.deleted.push(state.accountId);
        console.log(`Supertext: the stored tokens of Webflow site ${state.accountId} could not be decrypted for ${DELETE_UNREADABLE_AFTER_DAYS} days; its data was deleted.`);
        continue;
      }
      result.unreadable.push(state.accountId);
      console.warn(
        `Supertext: the stored tokens of Webflow site ${state.accountId} could not be decrypted; they are kept untouched (deleted after ${DELETE_UNREADABLE_AFTER_DAYS} days). Set APP_ENCRYPTION_KEY_PREVIOUS to the key they were stored with.`,
      );
      continue;
    }
    // Readable again (the key was configured): the clock stops.
    if (state.unreadableSince) await deps.store.setUnreadableSince(state.accountId, null);
    if (state.connected) {
      result.checked++;
      try {
        const info = await deps.webflow(state).json<{ authorization?: { authorizedTo?: { siteIds?: unknown[] } } }>('GET', '/token/introspect');
        const sites = (info.authorization?.authorizedTo?.siteIds ?? []).map(String);
        if (sites.length > 0 && !sites.includes(state.accountId)) {
          // The site was taken out of the authorization: the token no longer reaches it.
          await deps.store.saveTokens(state.accountId, null);
          result.uninstalled.push(state.accountId);
        }
      } catch (error) {
        // A 401 has already made the client forget the token (TokenManager.refused).
        if (error instanceof WebflowError && error.code === 'webflowAuth') result.uninstalled.push(state.accountId);
      }
      continue;
    }
    const since = state.disconnectedAt ? Date.parse(state.disconnectedAt) : Number.NaN;
    if (Number.isNaN(since)) {
      // Disconnected before the app recorded when: start the period now.
      await deps.store.saveTokens(state.accountId, null);
    } else if (now() - since >= DELETE_AFTER_DAYS * 86_400_000) {
      await deps.store.deleteAccount(state.accountId);
      result.deleted.push(state.accountId);
      console.log(`Supertext: Webflow site ${state.accountId} was disconnected for ${DELETE_AFTER_DAYS} days; its data was deleted.`);
    }
  }
  return result;
}

/** Runs checkInstalls() a minute after the start and then once a day (one instance). */
export function scheduleInstallChecks(deps: InstallDeps): () => void {
  const run = () =>
    void checkInstalls(deps).catch((error) => console.warn('Supertext: install check failed:', error instanceof Error ? error.message : error));
  const first = setTimeout(run, 60_000);
  const daily = setInterval(run, CHECK_EVERY_MS);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
