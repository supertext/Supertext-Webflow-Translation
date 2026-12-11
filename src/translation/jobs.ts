import { getSite, type Locale, type WebflowClient } from '../webflow/client.js';
import { getDraft, getItem, type ContentSummary, type Item, type Kind } from '../webflow/content.js';
import { errorInfo, LocalizedError, type ErrorInfo } from '../i18n/error.js';
import { fromSdk, type SupertextClient } from '../supertext/client.js';
import { newJobId, type Account, type Job, type JobItem, type Store } from '../store/store.js';
import { localeCode, sameLanguage, supertextSource, supertextTarget, supportsPoliteness } from './languages.js';
import { publishMode, translateItem } from './translate.js';

/**
 * A translation job: one item, or a batch of up to {@link MAX_BATCH} items of one kind, into one
 * or more languages, one after the other (Supertext limits requests per second). Runs in the web
 * process; progress is saved after every language so the page can poll it.
 */

/** Most items one job translates. */
export const MAX_BATCH = 50;

export interface JobDeps {
  store: Store;
  webflow: (account: Pick<Account, 'accountId'>) => WebflowClient;
  /** `forReview(true)`: the client for a language with Translation review on (the review service). */
  supertext: (account: Account) => Pick<SupertextClient, 'translateSegments' | 'forReview'>;
  /** Supertext rejected the key (HTTP 401/403) during a translation: the Commando Center hears of it once. */
  onAuthenticationFailed?: (account: Account, httpStatus: number) => void;
  /** An item of the account got new versions (the Translate page's list is loaded again). */
  onChanged?: (accountId: string, kind: Kind) => void;
}

export interface JobRequest {
  accountId: string;
  kind: Kind;
  /** The items, in order (duplicates dropped, at most {@link MAX_BATCH}). */
  itemIds: string[];
  languages: string[];
  overwrite: boolean;
  /** The Webflow user (email) who started it. */
  startedBy?: string;
}

/**
 * Errors that make every further item and language fail too: stop the job. Any other error fails
 * only the item it happened on (itemMissing, a 404/429/5xx from Webflow ...).
 */
const FATAL = new Set([
  'noApiKey',
  'auth',
  'limitExceeded',
  'unreachable',
  'notConnected',
  'noLocalization',
  'webflowAuth',
  'webflowScopes',
  'webflowUnreachable',
]);

/** The job's items, in order. */
export const jobItemIds = (job: Job): string[] => job.itemIds ?? [job.itemId];

/** Items with a job running, so the same item isn't translated twice at once. */
const running = new Map<string, Promise<Job>>();

/** Translations running (or waiting) per account; at most MAX_RUNNING_JOBS are started. */
export const MAX_RUNNING_JOBS = 5;
const perAccount = new Map<string, number>();
export const runningJobs = (accountId: string): number => perAccount.get(accountId) ?? 0;

/** Starts the job and returns at once; `done` resolves when it has finished. */
export async function startJob(deps: JobDeps, request: JobRequest): Promise<{ job: Job; done: Promise<Job> }> {
  const itemIds = [...new Set(request.itemIds)].slice(0, MAX_BATCH);
  if (itemIds.length === 0) throw new LocalizedError('Select an item and at least one language.', 'select');
  // Counted before anything waits, so requests arriving together can't pass the limit.
  if (runningJobs(request.accountId) >= MAX_RUNNING_JOBS) throw new LocalizedError('Too many requests. Please wait a minute.', 'tooManyRequests');
  perAccount.set(request.accountId, runningJobs(request.accountId) + 1);
  const keys = itemIds.map((id) => `${request.accountId}|${request.kind}|${id}`);
  const job: Job = {
    id: newJobId(),
    accountId: request.accountId,
    status: 'running',
    kind: request.kind,
    itemId: itemIds[0],
    itemTitle: '',
    ...(itemIds.length > 1 ? { itemIds, titles: {} } : {}),
    ...(request.startedBy ? { startedBy: request.startedBy } : {}),
    languages: [...new Set(request.languages)],
    overwrite: request.overwrite,
    items: [],
    createdAt: new Date().toISOString(),
  };
  const release = () => {
    const left = runningJobs(job.accountId) - 1;
    if (left > 0) perAccount.set(job.accountId, left);
    else perAccount.delete(job.accountId);
  };
  try {
    await deps.store.saveJob(job);
  } catch (error) {
    release();
    throw error;
  }
  // Waits for the jobs that are translating any of these items.
  const previous = Promise.all(keys.map((key) => (running.get(key) ?? Promise.resolve(undefined)).catch(() => undefined)));
  const done: Promise<Job> = previous
    .then(() => runJob(deps, job))
    .catch(async (error) => {
      console.error('Supertext: job failed', error);
      job.status = 'failed';
      job.error = errorInfo(error);
      job.finishedAt = new Date().toISOString();
      await deps.store.saveJob(job).catch(() => undefined);
      return job;
    })
    .finally(() => {
      for (const key of keys) if (running.get(key) === done) running.delete(key);
      release();
      deps.onChanged?.(job.accountId, job.kind);
    });
  for (const key of keys) running.set(key, done);
  return { job, done };
}

/**
 * The site's locales, read from Webflow and stored with the account (they change when someone adds
 * a language in Webflow). Throws `noLocalization` for a site without secondary locales.
 */
export async function siteLocales(deps: Pick<JobDeps, 'store' | 'webflow'>, account: Account): Promise<Locale[]> {
  const site = await getSite(deps.webflow(account), account.accountId);
  const primary = site.locales.find((locale) => locale.primary);
  const changed =
    JSON.stringify(site.locales) !== JSON.stringify(account.locales) ||
    (primary && account.sourceLanguage !== primary.tag) ||
    (site.name && site.name !== account.accountName) ||
    (site.shortName && site.shortName !== account.siteShortName);
  if (changed) {
    account.locales = site.locales;
    if (primary) account.sourceLanguage = primary.tag;
    if (site.name) account.accountName = site.name;
    if (site.shortName) account.siteShortName = site.shortName;
    await deps.store.saveAccount(account);
  }
  if (!primary || site.locales.length < 2) {
    throw new LocalizedError('The site has no other languages in Webflow. Add them under Site settings → Localization.', 'noLocalization');
  }
  return site.locales;
}

/** The locale of a language code, if the site has it (secondary only). */
export const localeOf = (locales: Locale[], language: string): Locale | undefined =>
  locales.find((locale) => !locale.primary && locale.tag === localeCode(language));

/** An item ready to be translated: its list entry, its content in the primary locale and the languages the app translated it into. */
export interface PreparedItem {
  client: WebflowClient;
  info: ContentSummary;
  draft: Item;
  /** Code of the item's language: the site's primary locale. */
  itemLanguage: string;
  /** Languages the app translated the item into: language → the item's ID. */
  own: Record<string, string>;
}

/**
 * Loads an item for translating (by API or from a translation file). Throws `itemMissing` or
 * `noSourceLanguage`. `onName` hears the item's name early.
 */
export async function prepareItem(
  deps: Pick<JobDeps, 'store' | 'webflow'>,
  account: Account,
  kind: Kind,
  itemId: string,
  onName?: (name: string) => Promise<void>,
): Promise<PreparedItem> {
  const client = deps.webflow(account);
  const info = await getItem(client, account.accountId, kind, itemId);
  if (!info) throw new LocalizedError('The item no longer exists in Webflow.', 'itemMissing');
  await onName?.(info.name);
  const itemLanguage = account.sourceLanguage;
  if (!itemLanguage) {
    throw new LocalizedError('The site has no primary language in Webflow.', 'noSourceLanguage');
  }
  info.language = itemLanguage;
  const records = await deps.store.translations(account.accountId, kind);
  const draft = await getDraft(client, account.accountId, kind, info.id);
  return { client, info, draft, itemLanguage, own: records.get(info.id) ?? {} };
}

/** Set when the app translated the item into the language before. */
export const existingVersion = (item: PreparedItem, language: string): string | undefined => item.own[language];

export async function runJob(deps: JobDeps, job: Job): Promise<Job> {
  const { store } = deps;
  const account = await store.getAccount(job.accountId);
  if (!account) throw new LocalizedError('Webflow is not connected.', 'notConnected');
  const supertext = deps.supertext(account);
  const ids = jobItemIds(job);
  const batch = ids.length > 1;
  // The site's languages as they are now (someone may have added one in Webflow).
  const locales = await siteLocales(deps, account);

  for (const itemId of ids) {
    const outcome = await translateOne(deps, account, supertext, job, itemId, locales, batch);
    if (outcome) {
      // Stopped: the whole job (account errors), or a job of a single item that couldn't be loaded.
      if (FATAL.has(outcome.code ?? '') || !batch) return finish(store, job, 'failed', outcome);
    }
  }
  return finish(store, job, 'done');
}

/**
 * Translates one item of the job into its languages, adding a result per language. Returns the
 * error that stopped it (every language of the item failed with it), or undefined.
 */
async function translateOne(
  deps: JobDeps,
  account: Account,
  supertext: Pick<SupertextClient, 'translateSegments' | 'forReview'>,
  job: Job,
  itemId: string,
  locales: Locale[],
  batch: boolean,
): Promise<ErrorInfo | undefined> {
  const { store } = deps;
  const { kind } = job;
  const result = (language: string): JobItem => (batch ? { itemId, language, state: 'kept' } : { language, state: 'kept' });
  /** An error about the item in a batch: every remaining language of it fails with `failure`. */
  const failRest = async (failure: ErrorInfo) => {
    if (!batch || FATAL.has(failure.code ?? '')) return failure;
    const done = new Set(job.items.filter((item) => (item.itemId ?? job.itemId) === itemId).map((item) => item.language));
    for (const language of job.languages) {
      if (!done.has(language)) job.items.push({ ...result(language), state: 'failed', error: failure });
    }
    await store.saveJob(job);
    return failure;
  };

  let prepared: PreparedItem;
  let sourceLanguage: string;
  try {
    prepared = await prepareItem(deps, account, kind, itemId, async (name) => {
      if (itemId === job.itemId) job.itemTitle = name;
      if (job.titles) job.titles[itemId] = name;
      await store.saveJob(job);
    });
    // The item's language, as Supertext knows it (the same for every target).
    try {
      sourceLanguage = supertextSource(prepared.itemLanguage, account.languageCodes);
    } catch (error) {
      throw fromSdk(error);
    }
  } catch (error) {
    // In a batch only a FATAL error stops the job (failRest decides): everything else fails this
    // item and the next one still runs.
    return failRest(errorInfo(error));
  }
  const { client, info, draft, itemLanguage } = prepared;

  for (const language of job.languages) {
    const item = result(language);
    try {
      if (sameLanguage(language, itemLanguage)) {
        throw new LocalizedError('This is the language of the item itself.', 'sameLanguage');
      }
      let target: string;
      try {
        target = supertextTarget(language, account.languageCodes);
      } catch (error) {
        throw fromSdk(error); // unsupportedLanguage: nothing is sent for this language
      }
      const locale = localeOf(locales, language);
      if (!locale) throw new LocalizedError(`The site has no ${language} locale in Webflow (any more).`, 'localeMissing', { language });
      const written = await translateItem({
        client,
        siteId: account.accountId,
        // Translation review on for this language: through the review service, else directly.
        supertext: supertext.forReview(account.reviewLanguages.includes(language)),
        kind,
        draft,
        existingId: existingVersion(prepared, language),
        language,
        locale,
        supertextTarget: target,
        sourceLanguage,
        // Formal/informal only where Supertext offers it for the target.
        politeness: supportsPoliteness(target) ? account.tone : 'default',
        overwrite: job.overwrite,
        translateUrls: account.translateUrls,
        publish: publishMode(account, kind),
      });
      Object.assign(item, written);
      if (written.targetId && written.state !== 'kept') {
        await store.saveTranslation(account.accountId, {
          kind,
          sourceId: info.id,
          language,
          targetId: written.targetId,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      const failure: ErrorInfo = errorInfo(error);
      item.state = 'failed';
      item.error = failure;
      if (failure.code === 'auth') {
        const status = (error as { status?: number }).status;
        deps.onAuthenticationFailed?.(account, status === 403 ? 403 : 401);
      }
      if (failure.code && FATAL.has(failure.code)) {
        job.items.push(item);
        return failure;
      }
    }
    job.items.push(item);
    await store.saveJob(job);
  }
  return undefined;
}

async function finish(store: Store, job: Job, status: Job['status'], error?: ErrorInfo): Promise<Job> {
  job.status = status;
  if (error) job.error = error;
  job.finishedAt = new Date().toISOString();
  await store.saveJob(job);
  return job;
}

/** Results the job will have when it's done (items × languages). */
export const jobSize = (job: Job): number => jobItemIds(job).length * job.languages.length;

/** The item's name in the job ('' if not loaded yet). */
export const jobTitle = (job: Job, itemId: string): string => job.titles?.[itemId] ?? (itemId === job.itemId ? job.itemTitle : '');

/** Totals for the summary line. */
export function jobTotals(job: Job): { created: number; updated: number; kept: number; failed: number } {
  const count = (state: JobItem['state']) => job.items.filter((item) => item.state === state).length;
  return { created: count('created'), updated: count('updated'), kept: count('kept'), failed: count('failed') };
}
