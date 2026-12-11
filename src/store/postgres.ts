import pg from 'pg';
import type { ReporterState } from 'supertext-plugin-health';
import type { Tokens } from '../webflow/client.js';
import type { Kind } from '../webflow/content.js';
import type { ErrorInfo } from '../i18n/error.js';
import { defaultAccount, type Account, type Job, type JobQuery, type Review, type ReviewWebhook, type Secrets, type Store, type Translation } from './store.js';

/**
 * PostgreSQL store (the shared Railway Postgres; its own database, created on
 * first start). Accounts (Webflow sites) keep the OAuth token and the Supertext key
 * encrypted; the other settings are JSON.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  access_token TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS translations (
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  language TEXT NOT NULL,
  target_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, kind, source_id, language)
);
CREATE TABLE IF NOT EXISTS translation_jobs (
  id UUID PRIMARY KEY,
  account_id TEXT NOT NULL,
  status TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS translation_jobs_account ON translation_jobs (account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY,
  account_id TEXT NOT NULL,
  status TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_account ON reviews (account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS review_webhooks (
  account_id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL,
  url TEXT NOT NULL,
  key_tag TEXT NOT NULL,
  secret TEXT NOT NULL
);
`;

/** Creates the database named in the URL if it doesn't exist (the shared server has several). */
export async function ensureDatabase(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!name || name === 'postgres') return;
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
      console.log(`Created database ${name}.`);
    }
  } finally {
    await admin.end();
  }
}

interface AccountRow {
  account_id: string;
  access_token: string;
  api_key: string;
  data: Partial<Account>;
}

export class PostgresStore implements Store {
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string, private readonly secrets: Secrets) {
    this.pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
  }

  async migrate(): Promise<void> {
    await this.pool.query(SCHEMA);
    await this.reencrypt();
  }

  /** Re-encrypts tokens and API keys that aren't on the current key (after a key change, or from before key IDs). */
  async reencrypt(): Promise<number> {
    const { rows } = await this.pool.query('SELECT account_id, access_token, api_key FROM accounts');
    let changed = 0;
    for (const row of rows as { account_id: string; access_token: string; api_key: string }[]) {
      const fields = [row.access_token, row.api_key];
      if (fields.every((value) => this.secrets.isCurrent(value))) continue;
      const plain = fields.map((value) => this.secrets.decrypt(value));
      // A value no key opens stays as it is (it may open again once its key is configured).
      const next = fields.map((value, i) => (plain[i] || !value ? this.secrets.encrypt(plain[i]) : value));
      await this.pool.query('UPDATE accounts SET access_token = $2, api_key = $3 WHERE account_id = $1', [row.account_id, ...next]);
      changed++;
    }
    if (changed) console.log(`Supertext: re-encrypted the stored secrets of ${changed} account(s) with key ${this.secrets.currentKeyId}.`);
    return changed;
  }

  private account(row: AccountRow): Account {
    return {
      ...defaultAccount(row.account_id),
      ...row.data,
      accountId: row.account_id,
      accessToken: this.secrets.decrypt(row.access_token),
      apiKey: this.secrets.decrypt(row.api_key),
      ...(this.secrets.unreadable(row.api_key) ? { apiKeyUnreadable: true } : {}),
    };
  }

  async getAccount(accountId: string) {
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE account_id = $1', [accountId]);
    return rows[0] ? this.account(rows[0] as AccountRow) : undefined;
  }

  async saveAccount(account: Account) {
    // The token is written only by saveTokens and the reporter's state only by saveReporterState:
    // a settings save that started before a reconnect or a background report finished must not
    // put back older values.
    // A stored key no configured encryption key opens reads as '': writing that back would erase
    // what APP_ENCRYPTION_KEY_PREVIOUS could still recover, so it stays unless a new key replaces it.
    const { accessToken: _a, apiKey, apiKeyUnreadable, reporter: _reporter, disconnectedAt: _d, unreadableSince: _u, ...data } = account;
    const keepStoredKey = Boolean(apiKeyUnreadable) && !apiKey;
    await this.pool.query(
      `INSERT INTO accounts (account_id, api_key, data, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (account_id) DO UPDATE SET api_key = CASE WHEN $4::boolean THEN accounts.api_key ELSE $2 END,
         data = $3::jsonb || jsonb_strip_nulls(jsonb_build_object('reporter', accounts.data->'reporter', 'disconnectedAt', accounts.data->'disconnectedAt', 'unreadableSince', accounts.data->'unreadableSince')),
         updated_at = now()`,
      [account.accountId, this.secrets.encrypt(apiKey), data, keepStoredKey],
    );
  }

  async saveTokens(accountId: string, tokens: Tokens | null) {
    await this.pool.query(
      `UPDATE accounts SET access_token = $2,
         data = CASE WHEN $3::boolean THEN data - 'disconnectedAt'
                     WHEN data ? 'disconnectedAt' THEN data
                     ELSE jsonb_set(data, '{disconnectedAt}', to_jsonb($4::text), true) END,
         updated_at = now() WHERE account_id = $1`,
      [accountId, this.secrets.encrypt(tokens?.accessToken ?? ''), tokens !== null, new Date().toISOString()],
    );
  }

  async accountStates() {
    const { rows } = await this.pool.query("SELECT account_id, access_token, data->>'disconnectedAt' AS disconnected_at, data->>'unreadableSince' AS unreadable_since FROM accounts");
    return rows.map((row) => {
      const stored = String(row.access_token ?? '');
      // A token no key opens must not read as "no token": installs.ts would erase it.
      const unreadable = this.secrets.unreadable(stored);
      return {
        accountId: String(row.account_id),
        connected: !unreadable && this.secrets.decrypt(stored) !== '',
        ...(unreadable ? { unreadable: true } : {}),
        ...(row.disconnected_at ? { disconnectedAt: String(row.disconnected_at) } : {}),
        ...(row.unreadable_since ? { unreadableSince: String(row.unreadable_since) } : {}),
      };
    });
  }

  async setUnreadableSince(accountId: string, at: string | null) {
    await this.pool.query(
      `UPDATE accounts SET data = CASE WHEN $2::text IS NULL THEN data - 'unreadableSince'
                                       ELSE jsonb_set(data, '{unreadableSince}', to_jsonb($2::text), true) END
       WHERE account_id = $1`,
      [accountId, at],
    );
  }

  async saveReporterState(accountId: string, state: ReporterState) {
    await this.pool.query(
      `UPDATE accounts SET data = jsonb_set(data, '{reporter}', $2::jsonb, true) WHERE account_id = $1`,
      [accountId, JSON.stringify(state)],
    );
  }

  async deleteAccount(accountId: string) {
    for (const table of ['accounts', 'translations', 'translation_jobs', 'reviews', 'review_webhooks']) {
      await this.pool.query(`DELETE FROM ${table} WHERE account_id = $1`, [accountId]);
    }
  }

  async translations(accountId: string, kind: Kind) {
    const { rows } = await this.pool.query(
      'SELECT source_id, language, target_id FROM translations WHERE account_id = $1 AND kind = $2',
      [accountId, kind],
    );
    const result = new Map<string, Record<string, string>>();
    for (const row of rows) {
      result.set(row.source_id, { ...(result.get(row.source_id) ?? {}), [row.language]: row.target_id });
    }
    return result;
  }

  async saveTranslation(accountId: string, translation: Translation) {
    await this.pool.query(
      `INSERT INTO translations (account_id, kind, source_id, language, target_id, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (account_id, kind, source_id, language) DO UPDATE SET target_id = $5, updated_at = $6`,
      [accountId, translation.kind, translation.sourceId, translation.language, translation.targetId, translation.updatedAt],
    );
  }

  async saveJob(job: Job) {
    await this.pool.query(
      `INSERT INTO translation_jobs (id, account_id, status, data, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET status = $3, data = $4`,
      [job.id, job.accountId, job.status, job, job.createdAt],
    );
  }

  async getJob(accountId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    const { rows } = await this.pool.query('SELECT data FROM translation_jobs WHERE id = $1 AND account_id = $2', [
      id,
      accountId,
    ]);
    return rows[0]?.data as Job | undefined;
  }

  async recentJobs(accountId: string, limit: number) {
    const { rows } = await this.pool.query(
      'SELECT data FROM translation_jobs WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2',
      [accountId, limit],
    );
    return rows.map((row) => row.data as Job);
  }

  async findJobs(accountId: string, query: JobQuery) {
    const where = ['account_id = $1'];
    const params: unknown[] = [accountId];
    if (query.kind) {
      params.push(query.kind);
      where.push(`data->>'kind' = $${params.length}`);
    }
    if (query.outcome === 'running') where.push(`status = 'running'`);
    // Stopped, or a language that failed (items is a JSON array of results).
    if (query.outcome === 'problems') where.push(`(status = 'failed' OR data->'items' @> '[{"state":"failed"}]'::jsonb)`);
    const condition = where.join(' AND ');
    const total = await this.pool.query(`SELECT count(*)::int AS n FROM translation_jobs WHERE ${condition}`, params);
    const { rows } = await this.pool.query(
      `SELECT data FROM translation_jobs WHERE ${condition} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.limit, query.offset],
    );
    return { jobs: rows.map((row) => row.data as Job), total: Number(total.rows[0]?.n ?? 0) };
  }

  async saveReview(review: Review) {
    await this.pool.query(
      `INSERT INTO reviews (id, account_id, status, data, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET status = $3, data = $4`,
      [review.id, review.accountId, review.status, review, review.createdAt],
    );
  }

  async getReview(accountId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    const { rows } = await this.pool.query('SELECT data FROM reviews WHERE id = $1 AND account_id = $2', [id, accountId]);
    return rows[0]?.data as Review | undefined;
  }

  async reviews(accountId: string, limit: number) {
    const { rows } = await this.pool.query('SELECT data FROM reviews WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2', [accountId, limit]);
    return rows.map((row) => row.data as Review);
  }

  async reviewWebhook(accountId: string) {
    const { rows } = await this.pool.query('SELECT webhook_id, url, key_tag, secret FROM review_webhooks WHERE account_id = $1', [accountId]);
    const row = rows[0] as { webhook_id: string; url: string; key_tag: string; secret: string } | undefined;
    if (!row) return undefined;
    const secret = this.secrets.decrypt(row.secret);
    // A secret no configured key opens: registered again on the next order.
    return secret ? { id: row.webhook_id, url: row.url, keyTag: row.key_tag, secret } : undefined;
  }

  async saveReviewWebhook(accountId: string, webhook: ReviewWebhook) {
    await this.pool.query(
      `INSERT INTO review_webhooks (account_id, webhook_id, url, key_tag, secret) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (account_id) DO UPDATE SET webhook_id = $2, url = $3, key_tag = $4, secret = $5`,
      [accountId, webhook.id, webhook.url, webhook.keyTag, this.secrets.encrypt(webhook.secret)],
    );
  }

  async failRunningJobs(error: ErrorInfo) {
    const { rows } = await this.pool.query("SELECT data FROM translation_jobs WHERE status = 'running'");
    for (const row of rows) {
      const job = row.data as Job;
      await this.saveJob({ ...job, status: 'failed', error, finishedAt: new Date().toISOString() });
    }
  }
}
