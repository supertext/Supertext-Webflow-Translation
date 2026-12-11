import type { Account, Store } from '../store/store.js';
import { WebflowError, type TokenSource } from './client.js';

/**
 * Gives each account's WebflowClient its token. Webflow's OAuth tokens don't expire, so there is
 * nothing to refresh: when Webflow refuses one (HTTP 401: the app was removed from the site or its
 * access revoked), the token is forgotten and the site has to connect again. Tokens are written
 * only by `Store.saveTokens`.
 */
export class TokenManager {
  constructor(private readonly store: Store) {}

  /** The token source for one account's WebflowClient. */
  source(account: Pick<Account, 'accountId'>): TokenSource {
    return {
      accessToken: () => this.accessToken(account.accountId),
      refused: () => this.refused(account.accountId),
    };
  }

  private async accessToken(accountId: string): Promise<string> {
    const account = await this.store.getAccount(accountId);
    if (!account?.accessToken) throw new WebflowError('Webflow is not connected.', 'notConnected');
    return account.accessToken;
  }

  private async refused(accountId: string): Promise<void> {
    const account = await this.store.getAccount(accountId);
    if (!account?.accessToken) return;
    await this.store.saveTokens(accountId, null);
    console.warn(`Supertext: Webflow refused the token of site ${accountId}; it has to connect again.`);
  }
}
