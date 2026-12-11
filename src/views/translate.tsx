import { editorUrl, type Kind } from '../webflow/content.js';
import type { ErrorInfo } from '../i18n/error.js';
import type { MessageKey } from '../i18n/index.js';
import type { Account, Job } from '../store/store.js';
import { ITEM_FILTERS, type CatalogRow, type ItemFilter } from '../translation/catalog.js';
import { languageName, resolvedTarget } from '../translation/languages.js';
import { History, JobPanel } from './job.js';
import { ApiKeyHelp, appUrl, Layout, Notice, splitTemplate, type PageContext } from './layout.js';

export type ItemRow = CatalogRow;

/** One page of the list (searched and filtered). */
export interface ItemList {
  rows: ItemRow[];
  /** Items matching the search and filter. */
  matching: number;
  /** All translatable items loaded. */
  total: number;
  /** Items per filter (with the search). */
  counts: Record<ItemFilter, number>;
  /** False: Webflow has more than the list loads (the most recently updated ones are listed). */
  complete: boolean;
  page: number;
  pages: number;
}

export interface TranslatePageProps {
  ctx: PageContext;
  account: Account;
  hasKey: boolean;
  /** Reviewed translation (AI + linguist) can be ordered: a key and the platform API. */
  reviews?: boolean;
  /** The kinds offered. */
  kinds: readonly Kind[];
  kind: Kind;
  list?: ItemList;
  /** Search text. */
  query: string;
  filter: ItemFilter;
  /** Most items one job translates. */
  maxBatch: number;
  /** Most items the list loads. */
  maxListed: number;
  /** Items checked (the last job's). */
  selected: string[];
  job?: Job;
  history: Job[];
  error?: ErrorInfo;
  /** The site has no secondary locales in Webflow. */
  noLocalization?: boolean;
  appBase: string;
}

export function TranslatePage(props: TranslatePageProps) {
  const { ctx, account, list, kind } = props;
  const rows = list?.rows;
  const { t } = ctx;
  const heading = t.t('translate.heading');
  const targets = account.targets;
  const selected = new Set(props.selected);
  /** This list with other search, filter or page (the kind stays). */
  const listUrl = (change: { q?: string; show?: ItemFilter; page?: number; refresh?: boolean }) => {
    const q = change.q ?? props.query;
    const show = change.show ?? props.filter;
    return appUrl('/', {
      kind,
      ...(q ? { q } : {}),
      ...(show !== 'all' ? { show } : {}),
      ...(change.page && change.page > 1 ? { page: String(change.page) } : {}),
      ...(change.refresh ? { refresh: '1' } : {}),
    });
  };

  return (
    <Layout ctx={ctx} title={heading}>
      <h1>{heading}</h1>
      <p class="intro">{t.t('translate.intro')}</p>

      {!props.hasKey && <NoKey ctx={ctx} />}
      {props.noLocalization ? <NoLocalization ctx={ctx} /> : targets.length === 0 && <NoLanguages ctx={ctx} />}

      {targets.length > 0 && <form id="search-form" method="get" action="/" hidden></form>}
      {targets.length > 0 && (
        <form id="translate-form" class="card" data-kind={kind} data-max={String(props.maxBatch)}>
          <h2>{t.t('translate.step1')}</h2>
          <nav class="kinds" aria-label={t.t('translate.step1')}>
            {props.kinds.map((k) => (
              <a href={appUrl('/', { kind: k })} class={k === kind ? 'active' : ''}>
                {t.t(`kind.${k}` as MessageKey)}
              </a>
            ))}
          </nav>
          {props.error && <Notice tone="error">{t.error(props.error)}</Notice>}
          {list && (list.total > 0 || props.query) && (
            <div class="list-tools">
              <div class="search">
                <input type="hidden" name="kind" value={kind} form="search-form" />
                {props.filter !== 'all' && <input type="hidden" name="show" value={props.filter} form="search-form" />}
                <label for="search" class="visually-hidden">
                  {t.t('translate.search')}
                </label>
                <input type="search" id="search" name="q" value={props.query} placeholder={t.t('translate.search')} form="search-form" />
                <button type="submit" form="search-form">
                  {t.t('translate.searchButton')}
                </button>
                {props.query && <a href={listUrl({ q: '' })}>{t.t('translate.clearSearch')}</a>}
              </div>
              <nav class="filters" aria-label={t.t('translate.filter')}>
                {ITEM_FILTERS.map((filter) => (
                  <a href={listUrl({ show: filter })} class={filter === props.filter ? 'active' : ''}>
                    {t.t(`translate.filter.${filter}` as MessageKey)} ({list.counts[filter]})
                  </a>
                ))}
              </nav>
            </div>
          )}
          {list && !list.complete && <p class="help">{t.t('translate.limited', { max: props.maxListed.toLocaleString(t.locale) })}</p>}
          {rows && rows.length === 0 && (
            <p class="muted">{t.t(list && list.total > 0 ? 'translate.noMatch' : 'translate.empty')}</p>
          )}
          {rows && rows.length > 0 && list && (
            <>
              <div class="table-scroll">
              <table class="items">
                <thead>
                  <tr>
                    <th class="check">
                      <input type="checkbox" id="select-all" title={t.t('translate.selectAll')} aria-label={t.t('translate.selectAll')} />
                    </th>
                    <th>{t.t('translate.name')}</th>
                    {kind !== 'page' && <th>{t.t('translate.group')}</th>}
                    {targets.map((code) => (
                      <th class="lang-code">
                      <abbr title={languageName(code, t.locale)}>{code.toUpperCase()}</abbr>
                    </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ item, versions }) => (
                    <tr>
                      <td class="check">
                        <input type="checkbox" name="item" value={item.id} id={`i-${item.id}`} checked={selected.has(item.id)} />
                      </td>
                      <td class="title">
                        <label for={`i-${item.id}`}>{item.name}</label>
                        <span class="sub">
                          <span class={`badge state-${item.state}`}>{t.t(`state.${item.state}` as MessageKey)}</span>
                        </span>
                      </td>
                      {kind !== 'page' && <td class="group">{item.group || '–'}</td>}
                      {targets.map((code) => {
                        const id = versions[code];
                        const language = languageName(code, t.locale);
                        if (!id) {
                          const label = `${language}: ${t.t('version.none')}`;
                          return (
                            <td class="version">
                              <span class="version-icon none" title={label} role="img" aria-label={label}>
                                <VersionIcon done={false} />
                              </span>
                            </td>
                          );
                        }
                        const label = `${language}: ${t.t('version.open')}`;
                        return (
                          <td class="version">
                            <a
                              class="version-icon done"
                              href={editorUrl(kind, account.siteShortName || account.accountId, id, props.appBase)}
                              target="_blank"
                              rel="noopener"
                              title={label}
                              aria-label={label}
                            >
                              <VersionIcon done={true} />
                            </a>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <p class="legend muted">
                <span class="version-icon done" aria-hidden="true">
                  <VersionIcon done={true} />
                </span>{' '}
                {t.t('version.legendDone')}
                <span class="version-icon none" aria-hidden="true">
                  <VersionIcon done={false} />
                </span>{' '}
                {t.t('version.none')}
              </p>
              <div class="pager">
                <span
                  id="selection-count"
                  class="muted"
                  role="status"
                  data-one={t.t('translate.selected.one')}
                  data-other={t.t('translate.selected.other')}
                  data-too-many={t.t('translate.tooMany', { max: String(props.maxBatch) })}
                ></span>
                <span class="spacer"></span>
                {list.pages > 1 && (
                  <span class="muted">{t.t('translate.page', { page: String(list.page), pages: String(list.pages), count: String(list.matching) })}</span>
                )}
                {list.page > 1 && <a href={listUrl({ page: list.page - 1 })}>{t.t('translate.previousPage')}</a>}
                {list.page < list.pages && <a href={listUrl({ page: list.page + 1 })}>{t.t('translate.nextPage')}</a>}
                <a href={listUrl({ page: list.page, refresh: true })} title={t.t('translate.reloadHelp')}>
                  {t.t('translate.reload')}
                </a>
              </div>
            </>
          )}

          {rows && rows.length > 0 && (
            <>
              <h2>{t.t('translate.step2')}</h2>
              <p class="muted">
                {account.sourceLanguage
                  ? t.t('translate.from', { language: languageName(account.sourceLanguage, t.locale) })
                  : t.t('translate.fromAuto')}
              </p>
              <div class="languages">
                {targets.map((code) => (
                  <label class="language">
                    <input type="checkbox" name="language" value={code} checked />
                    <span>{languageName(code, t.locale)}</span>
                    {resolvedTarget(code, account.languageCodes) ? (
                      <code>{resolvedTarget(code, account.languageCodes)}</code>
                    ) : (
                      <span class="warning-text">{t.t('translate.notMapped')}</span>
                    )}
                  </label>
                ))}
              </div>

              <label class="inline overwrite">
                <input type="checkbox" id="overwrite" name="overwrite" checked />
                {t.t('translate.overwrite')}
              </label>
              <p class="help" id="overwrite-hint" hidden>
                {t.t('translate.overwriteHint')}
              </p>
              <div id="overwrite-warning" class="notice warning">
                {t.t(account.publishTranslations && kind === 'cms-item' ? 'translate.overwriteWarningPublish' : 'translate.overwriteWarning')}
              </div>
              {kind !== 'cms-item' && <Notice tone="info">{t.t('translate.liveNotice')}</Notice>}
              {account.publishTranslations && kind === 'cms-item' && <Notice tone="info">{t.t('translate.publishNotice')}</Notice>}

              <div class="actions">
                <button
                  type="submit"
                  class="primary"
                  id="translate-button"
                  disabled={!props.hasKey}
                  data-label={t.t('translate.submit')}
                  data-label-one={t.t('translate.submitCount.one')}
                  data-label-other={t.t('translate.submitCount.other')}
                  data-batch-one={t.t('translate.submitBatch.one')}
                  data-batch-other={t.t('translate.submitBatch.other')}
                  data-starting={t.t('translate.starting')}
                  data-select={t.t('translate.selectSomething')}
                >
                  {t.t('translate.submit')}
                </button>
                <span id="form-message" class="muted" role="status"></span>
              </div>

              <div id="export-section">
              <h2>{t.t('export.heading')}</h2>
              <p class="muted">{t.t('export.intro')}</p>
              <fieldset class="formats">
                <legend>{t.t('export.format')}</legend>
                <label class="inline">
                  <input type="radio" name="format" value="xliff" checked />
                  {t.t('export.xliff')}
                </label>
                <label class="inline">
                  <input type="radio" name="format" value="html" />
                  {t.t('export.html')}
                </label>
              </fieldset>
              <div class="actions">
                <button
                  type="button"
                  id="export-button"
                  data-select={t.t('translate.selectSomething')}
                  data-one={t.t('export.oneLanguage')}
                  data-one-item={t.t('export.oneItem')}
                >
                  {t.t('export.download')}
                </button>
                <span id="export-message" class="muted" role="status"></span>
              </div>
              </div>

              {props.reviews && (
                <div id="review-section">
                  <h2>{t.t('review.heading')}</h2>
                  <p class="muted">{t.t('review.intro')}</p>
                  <label class="inline">
                    <input type="checkbox" id="review-optimise" />
                    {t.t('review.optimise')}
                  </label>
                  <p class="help">{t.t('review.optimiseHelp')}</p>
                  <div id="review-briefing-field" hidden>
                    <label for="review-briefing" class="visually-hidden">{t.t('review.briefing')}</label>
                    <textarea id="review-briefing" rows={3} maxlength={2000} placeholder={t.t('review.briefingPlaceholder')}></textarea>
                  </div>
                  <div class="actions">
                    <button type="button" id="review-quote" data-select={t.t('translate.selectSomething')} data-quoting={t.t('review.quoting')} data-briefing={t.t('review.needsBriefing')}>
                      {t.t('review.getPrice')}
                    </button>
                    <button type="button" id="review-order" class="primary" hidden data-ordering={t.t('review.ordering')}></button>
                    <span id="review-message" class="muted" role="status"></span>
                  </div>
                  <ul id="review-skipped" class="muted"></ul>
                  <p id="review-done" hidden>
                    <a href="/history#reviews">{t.t('review.seeHistory')}</a>
                  </p>
                </div>
              )}
            </>
          )}
        </form>
      )}

      <section id="job-panel" data-job={props.job?.status === 'running' ? props.job.id : undefined}>
        {props.job && <JobPanel t={t} job={props.job} site={account.siteShortName || account.accountId} appBase={props.appBase} />}
      </section>
      {(props.history.length > 0 || !props.job) && <History t={t} jobs={props.history} />}
    </Layout>
  );
}

/** A version's mark in the list: a check in a mint circle (translated), an empty circle (not yet). */
function VersionIcon(props: { done: boolean }) {
  return props.done ? (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="11" fill="currentColor" />
      <path d="M6.5 11.5l3 3 6-6.5" fill="none" stroke="#003230" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  ) : (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2.4" />
    </svg>
  );
}

function NoKey(props: { ctx: PageContext }) {
  const { t } = props.ctx;
  const [before, after] = splitTemplate(t.t('translate.noKey.text'), ['{settings}']);
  return (
    <Notice tone="warning">
      <strong>{t.t('translate.noKey.heading')}</strong>
      <p>
        {before}
        <a href="/settings">{t.t('translate.noKey.settings')}</a>
        {after}
      </p>
      <ApiKeyHelp t={t} />
    </Notice>
  );
}

function NoLocalization(props: { ctx: PageContext }) {
  const { t } = props.ctx;
  const [before, after] = splitTemplate(t.t('translate.noLocalization.text'), ['{settings}']);
  return (
    <Notice tone="info">
      <strong>{t.t('translate.noLocalization.heading')}</strong>
      <p>
        {before}
        <a href="/settings">{t.t('translate.noKey.settings')}</a>
        {after}
      </p>
    </Notice>
  );
}

function NoLanguages(props: { ctx: PageContext }) {
  const { t } = props.ctx;
  const [before, after] = splitTemplate(t.t('translate.noLanguages.text'), ['{settings}']);
  return (
    <Notice tone="info">
      <strong>{t.t('translate.noLanguages.heading')}</strong>
      <p>
        {before}
        <a href="/settings">{t.t('translate.noKey.settings')}</a>
        {after}
      </p>
    </Notice>
  );
}
