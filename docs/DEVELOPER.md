# Developer guide — Supertext Translation for Webflow

A hosted app: a Node.js/TypeScript service (Hono, server-rendered pages) that users connect to their Webflow sites with OAuth 2 (a Webflow *Data Client* app). It reads static pages, components and CMS items in the site's primary locale through Webflow's Data API v2, translates them with the Supertext API and writes each language into the site's secondary locale (Webflow Localization). Hosted on Railway. Webflow has no extension point the app could use while editing a secondary locale (Designer Extensions can't be opened in a secondary locale), so the app has its own *Translate* page, like the HubSpot app it was built from.

## Repository layout

```
src/
  server.ts               entry: database, static files, HTTP server, the daily install check
  app.ts                  routes (Hono): Translate page, OAuth and the site chooser, settings, API for the page's script, health
  config.ts               environment variables
  version.ts              version from package.json, release link
  auth/session.ts         signed session cookies, CSRF tokens, OAuth state
  webflow/
    client.ts             OAuth (authorization URL, code exchange, revoke), token details, the site and its locales; HTTP client with 429 retries
    tokens.ts             TokenManager: the site's token (Webflow tokens don't expire), forgotten after a 401
    installs.ts           the daily check: removals noticed, data deleted 30 days later
    content.ts            the three kinds: list, read in the primary locale, what is translated, writing into a locale, publishing, Designer links
    extract.ts            Extraction: the segments of an item and putting the translations back
    rich-text.ts          HTML ↔ segments: one per paragraph, template-token placeholders, alt/title attributes, embeds left alone
  translation/
    translate.ts          one item × one language: segments → Supertext (or `produce`: an imported file) → the locale
    files.ts              translation files: export (XLIFF/HTML) and import with the SDK's TranslationFiles
    jobs.ts               a job: one item or a batch of up to 50 × languages; the site's locales
    catalog.ts            the Translate page's list: all items of a kind (kept a minute), search and filters
    languages.ts          locale codes, Supertext mapping, names
    slug.ts               translated addresses: a slug's words, ASCII slugs per language
    reviews.ts            expert review (platform API): quote, order, webhook, write-back
  supertext/client.ts     the app's layer over the Supertext SDK (forReview(): the review service)
  store/
    store.ts              Store interface, in-memory store, AES-GCM for tokens and keys
    postgres.ts           PostgreSQL store (creates its database and tables)
  reporting.ts            Commando Center glue (Supertext Plugin Health)
  i18n/                   en, de, fr, it messages; translator; LocalizedError
  views/                  server-rendered pages (hono/jsx): connect, sites, translate (with Export for translation and Expert review), import, job panel, history, settings
public/                   app.js (selection, start, polling, test connection), app.css (Supertext's look), logo, favicon, fonts/ (Inter, SIL OFL)
scripts/probe.ts          look at a real site (read-only): npm run webflow:probe
scripts/smoke.sh          the built app against the stand-ins (CI)
scripts/zap.sh            OWASP ZAP scan against the stand-ins
scripts/vendor-sdk.sh, scripts/vendor-plugin-health.sh   update vendor/
vendor/                   the Supertext SDK and Supertext Plugin Health (built), file dependencies
tests/                    Vitest tests; standin/ (Webflow and Supertext stand-ins, the sample site); e2e/ (live API); docs/screenshots.ts
```

## How it fits into Webflow

- **App registration:** a Webflow App with the **Data Client** building block, registered in a Webflow workspace (Workspace settings → Apps & Integrations → App Development → *Create an App*). Redirect URI `<APP_URL>/oauth/callback`; scopes `sites:read pages:read pages:write components:read components:write cms:read cms:write authorized_user:read` (`DEFAULT_SCOPES` in `src/config.ts`, `WEBFLOW_SCOPES` to change; Webflow refuses an authorization URL that asks for more than the app's registered scopes). The client ID and secret are in the app's settings (only workspace admins see the secret). See *Registering the app in Webflow*.
- **OAuth 2** (authorization code): `/oauth/start` redirects to `https://webflow.com/oauth/authorize` (`response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`). The user picks the **sites** on Webflow's page. The callback exchanges the code (valid 15 minutes) at `POST https://api.webflow.com/oauth/access_token` (JSON: `client_id`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri`), then reads `GET /v2/token/introspect` (`authorization.authorizedTo.siteIds`, `scope`, comma-separated) and `GET /v2/token/authorized_by` (the user's ID and email, for *Started by*). The `state` is a random value in a signed, short-lived cookie.
- **Accounts are sites.** Every site of the authorization becomes an account (`Account.accountId` = the Webflow site ID), all with the same token, each with its own settings, key and history; `Account.authorizedSites` lists the authorization's sites. With several, the callback opens `/sites` (the site chooser); `GET /sites/:id` switches the session to a sibling that has the same token. The callback reads each site (`GET /v2/sites/{id}`: name, short name, locales) and gives a new site all its secondary locales as targets.
- **Tokens:** Webflow's OAuth tokens **don't expire** and come without a refresh token. `TokenManager` hands the stored token to `WebflowClient`; a 401 (`not_authorized`: the app was removed from the site, or the token revoked) makes it forget the token (`Store.saveTokens(null)`, which records `disconnectedAt`). Tokens are written only by `Store.saveTokens`.
- **Removals:** Webflow doesn't notify apps. `scheduleInstallChecks()` (`src/webflow/installs.ts`) runs `checkInstalls()` a minute after the start and then every 24 hours: `GET /v2/token/introspect` for every connected site (a 401, or a site no longer in `authorizedTo.siteIds`, disconnects it) and deletes the data of sites disconnected for `DELETE_AFTER_DAYS` (30). Sites whose token no configured key opens are left alone and deleted after `DELETE_UNREADABLE_AFTER_DAYS` (90). *Disconnect* revokes the token (`POST https://webflow.com/oauth/revoke_authorization` with the client credentials), disconnects the sibling sites (same token) and deletes the current site's data.
- **Stored secrets, sessions, limits and headers:** as in the HubSpot app: `Secrets` encrypts the token and the API key with AES-256-GCM (`APP_ENCRYPTION_KEY`, else the client secret; `APP_ENCRYPTION_KEY_PREVIOUS` still decrypts; `PostgresStore.migrate()` re-encrypts); sessions are signed cookies (HMAC-SHA256) with the site, the Webflow user and the account's session epoch, valid 7 days (`SESSION_DAYS`), never extended; CSRF tokens on every POST; request bodies up to 1 MB (the import 10 MB); *Test connection* 10 times and job starts 30 times a minute per site, at most 5 jobs running per site; a strict Content-Security-Policy (only the app's own scripts, styles, fonts and images), cross-origin isolation (COEP `require-corp`, COOP and CORP `same-origin`: the app loads nothing from other origins), HSTS over HTTPS, `__Host-`/`__Secure-` cookie prefixes, `Clear-Site-Data` on *Log out* and *Disconnect*, `/.well-known/security.txt` (move its `Expires` forward every year).
- **API calls:** `https://api.webflow.com/v2/…` with `Authorization: Bearer <token>`. Webflow limits requests **per minute** and site plan (60 on Starter/Basic, 120 on CMS/Business/eCommerce, custom on Enterprise) and answers 429 with `Retry-After` (usually 60 s): `WebflowClient` waits that long (at most 65 s, else 2/4/8/16 s) and retries up to 4 times. Errors become `WebflowError`s with codes the UI translates (`webflowAuth`, `webflowScopes` for `missing_scopes`, `webflowForbidden`, `webflowNotFound`, `webflowRateLimited`, `webflowUnavailable`, `webflowHttp`, `webflowUnreachable`); Webflow's own `message` is shown untranslated. EU-hosted workspaces (`api.eu.webflow.com`, a separate app registration) aren't supported yet.

## Webflow APIs

Webflow Data API v2 (`https://api.webflow.com/v2`). Locale IDs come from `GET /sites/{site_id}` (`locales.primary`, `locales.secondary[]`: `id` for pages and components, `cmsLocaleId` for the CMS, `tag`, `displayName`, `enabled`, `subdirectory`). The app's language code is the tag in lower case (`de-ch`); `siteLocales()` (`src/translation/jobs.ts`) reads them at the start of every job and on the settings page and stores them with the account.

| Kind | List | Read (primary locale) | Write (secondary locale) |
| --- | --- | --- | --- |
| Pages | `GET /sites/{site}/pages` (`limit`/`offset`, 100 per page); static pages only: no `collectionId` (CMS templates have no static content), not archived, not a branch | `GET /pages/{id}` (title, slug, `seo`, `openGraph`); `GET /pages/{id}/dom` (nodes, 100 per page) | `POST /pages/{id}/dom?localeId=` (`nodes`, up to 1000 per request; the answer's `errors` list fails the language); `PUT /pages/{id}?localeId=` (`title`, `seo`, `openGraph`; `slug` separately) |
| Components | `GET /sites/{site}/components`; not `readonly` (workspace libraries) | `GET /sites/{site}/components/{id}/dom`, `…/properties` | `POST …/dom?localeId=`, `POST …/properties?localeId=` |
| CMS items | `GET /sites/{site}/collections`, then `GET /collections/{id}/items?sortBy=lastUpdated&sortOrder=desc` per collection (not archived) | `GET /collections/{id}` (fields), `GET /collections/{id}/items/{item}` | variant exists (`GET /collections/{id}/items?cmsLocaleId=<locale>&filter[id][eq]=<item>`): `PATCH /collections/{id}/items` (`id`, `cmsLocaleId`, the translated `fieldData`); else `POST /collections/{id}/items/insert` (`id`, `cmsLocaleIds: [locale]`, the original's `fieldData` with the translations; a draft) |

- **App IDs:** pages and components use Webflow's ID; a CMS item is `<collection ID>_<item ID>` (`cmsId`, `cmsKey`); `validItemId` accepts only 24-hexadecimal IDs.
- **Which texts** (`extractItem` in `content.ts`): pages: `title`, `seo.title`, `seo.description`, `openGraph.title`/`description` unless `titleCopied`/`descriptionCopied`; DOM nodes `text` (its `text.html`: rich text through `RichText`, so the element structure stays identical, as Webflow requires), `text-input` (`placeholder`), `select` (all `choices`, translated texts), `submit-button` (`value`, `waitingText`), `search-button` (`value`), `component-instance` (`propertyOverrides` of type Plain Text, Rich Text, Alt Text). `image` nodes are skipped: Webflow's API can't localize images or their alt texts. Components: the definition's nodes and its properties. CMS items: fields of type `PlainText` and `RichText` that are editable, except `slug` (multi-line plain text one segment per line). Only nodes, properties and fields with a translation are written (`Slot`s), in the original's order.
- **Rich text:** a text block (the innermost element with letters and no block element inside) is one segment with its inline tags and their attributes (`data-w-id` must survive: Webflow uses it to keep links and custom attributes across locales). Left alone: `script`, `style`, `code`, `pre`, `iframe`, `<wf-component>` (components in CMS rich text), elements with class `w-embed` or `data-rt-embed-type` (custom code), `translate="no"`, class `notranslate`. Template tokens (`{{ … }}`, `{% … %}`, `{# … #}`) travel as `<span data-hs="N" translate="no">` placeholders; a segment that loses or doubles one is refused (`tokensLost`) before anything is written.
- **"Translated before":** a page or component in a secondary locale always shows something (the primary's text where nothing was localized), and CMS variants may have been made by hand, so the app decides by **its own records** (`translations` table: kind, item, language): a recorded language is kept unless *Update existing translations* (`overwrite`). The Translate page's marks are the same records.
- **Addresses** (`Account.translateUrls`): only the first time the app translates an item into a language and, for CMS items, only into a variant it adds (`variantLocales` before translating); the slug's words travel with the other segments and come back as an ASCII slug (`slug.ts`). Pages: `PUT /pages/{id}?localeId=` with `slug`, which Webflow ignores without the Localization Advanced or Enterprise add-on, for the home page and utility pages. CMS items: `PATCH` with `fieldData.slug` after the variant is added. A refused address is logged; the translation stays.
- **Publishing** (`Account.publishTranslations`, CMS items only): `POST /collections/{id}/items/publish` with `items: [{ id, cmsLocaleIds: [locale] }]`; its `errors` become `publishError`, never a failed translation. Page and component content goes live with the next site publish; the app never calls `POST /sites/{id}/publish` (it would publish everyone's unfinished work, and Webflow allows one site publish a minute).
- **Not translated:** images and alt texts on pages (API limit), styles and classes, CMS template page static text (the DOM endpoint returns nothing for them), option field names, reference fields, ecommerce products (`ecommerce:*`, not requested yet), forms' success and error messages (not in the DOM endpoint), the site's 404 and password pages.

## The Translate page's list

`catalog.ts` loads every item of the open kind (`listAllItems`: 100 per request, up to `MAX_LISTED` = 5,000, for CMS items across all collections, sorted by `lastUpdated`) and keeps it per site and kind for a minute (`CATALOG_TTL_MS`). With Webflow's 60 to 120 requests a minute, a site with many collections or thousands of items takes several requests to list; *Reload the list* (`?refresh=1`) loads again at once, and a job's end forgets the list of its kind. Search (`?q=`) matches name, slug, the CMS collection's name or component group, and ID; filters (`?show=missing|complete`) use the app's records; 50 per page.

## How a translation runs

1. **Start:** `POST /api/jobs` with `kind`, `itemIds` (1 to 50 valid IDs) and languages (the account's targets). A job waits for running jobs of the same items. The items run one after the other, each into all languages.
2. **Site:** `siteLocales()` reads the site's locales (and stores changes); a site without a secondary locale stops the job (`noLocalization`). A language the site no longer has fails (`localeMissing`).
3. **Item:** `prepareItem` reads the list entry (`itemMissing` if gone) and the content in the primary locale (`getDraft`); the source language is the primary locale's tag.
4. **Supertext:** all segments of the language (plus the address's words, see above) in one request through the SDK (`translateSegments`), source = the primary as a bare Supertext source, target = the language's Supertext code, `politeness` where Supertext offers it. Every segment is checked before anything is written.
5. **Write:** `writeTranslation` (pages: DOM in chunks of 1000 nodes, then the metadata; components: DOM, then properties; CMS items: update or add the variant), then the address, then publishing (CMS items, with the setting). The result is stored per item and language (`created` the first time, `updated` after, `kept`, `failed`), and the app records the translation.
6. **Errors:** Supertext authentication or limit, Webflow authentication or scopes, a site without localization stop the job (`FATAL`); everything else fails the item (in a batch every language of it) or only the language. Jobs still running when the app restarts are marked *interrupted*.

## Translation files (export and import)

As in the HubSpot app (`src/translation/files.ts`, the SDK's `TranslationFiles`): segments keyed by path (`title`, `seo.description`, `dom.<node ID>.<n>`, `dom.<node ID>.<property ID>`, `properties.<property ID>`, `fieldData.<slug>.<n>`), every segment as HTML. Reference `<site ID>:<kind>:<item ID>:<language>` (URI-encoded parts); plugin `Supertext-Webflow-Translation`; file name `webflow-<item ID>[-<language>].xlf|.html`. The import writes only the keys the file brings (`produce` returns `undefined` for the others, so those nodes, properties and fields aren't written and the locale keeps what it has), through `translateItem` exactly like an API translation (records, addresses never, publishing per the setting).

## Expert review (platform API)

As in the HubSpot app (`src/translation/reviews.ts`): offered with the platform API and a key; one HTML file per source and target language with the items' segments; *Get price* (`quoteFusedFile`), *Order* (`orderFusedFile`), a Standard Webhooks endpoint `POST /webhooks/reviews/<site ID>` registered once per address and key (public https addresses only), write-back through `writeImported` on `completed`, *Update status* on the History page. Not in the live E2E run (paid).

## Interface languages

English, German, French and Italian. Webflow doesn't pass the user's language to outside pages, so the app follows the browser's `Accept-Language`, unless *Settings → Interface language* chose one for this browser (cookie `st_locale`); the connect page offers the four as links (`?lang=`). Strings live in `src/i18n/{en,de,fr,it}.ts` (typed; `tests/i18n.test.ts` checks keys, placeholders, URLs, "Supertext" and "Webflow"). **New or changed strings get all four languages in the same commit**, formal address, Webflow's menu names that have no translation in English (*Site settings → Localization*), French narrow no-break space before `? ! : ;`.

## Look and feel

The pages follow supertext.com: the deep-green header bar (`#003230`, rounded bottom corners) with Supertext's mint logo (`public/supertext-logo.svg`, the website's own SVG), the warm off-white background (`#f7f5f3`), deep-green text and outlines, mint (`#78ffaf`) for the main action, the active tab and finished translations, light grey lines (`#dfe1df`), and pill-shaped buttons and filters. Text is set in Inter, bundled in `public/fonts/` (variable font, Latin and Latin Extended; SIL Open Font License in `Inter-LICENSE.txt`), so no font is loaded from elsewhere. Supertext's heading font (ABC Ginto Nord) is licensed and not bundled; headings use Inter Bold. The colours are CSS variables at the top of `public/app.css`. The favicon is the logo's S mark on deep green.

## Supertext API protocol

Two APIs, chosen per site by **Classic API** (`Account.classicApi`, the checkbox under the API key):

- **Platform API** (API v2, opt-in: *Classic API* unticked): `https://api-platform.supertext.com/v1/`, workspace keys sent as `Authorization: Bearer st_live_…`, through the SDK's `supertext-sdk/v2`. `translateTexts` sends the segments as `POST translate/ai/text` requests of up to 10,000 characters (every segment of the app is HTML, so `tag_handling: html`; each one is still translated on its own), and a single segment longer than that through the file endpoint as an HTML document; HTTP 429 retries as with v1. The key check is `GET account`. Errors are Supertext's problem answers (`insufficient_credit` → `insufficientCredit`, `invalid_request` → `invalidRequest` with Supertext's `detail`, `authentication_failure` → `auth` …; `fromSdkV2` in `src/supertext/client.ts`).
- **Classic API** (API v1, the default), described below.

The Classic API is the default for every site: the live platform API doesn't keep links and lists reliably yet (November 2026: a linked phrase dropped with its link left on another word, a link doubled where a phrase is split, a `<li>` nested in a link in a list; `scripts/compare-links.mjs` in the SDK repository compares both APIs weekly). Sites from before the setting have no `classicApi` in their JSON, which `usesClassicApi()` in `src/config.ts` reads as checked; a new site (the OAuth callback with no stored account) gets `classicApi: true`; saving the settings stores the choice. The two APIs have different keys: the stored key stays when the checkbox changes, so the key check shows *invalid* until the matching key is entered. *Test connection* sends the checkbox's current state (`classicApi` in `/api/test`) and checks a typed key or a changed checkbox without storing or reporting anything.

The Classic API: AI file translation API v1 at `https://api.supertext.com/v1/` (upload an HTML file, poll its status, download the translation, delete the file), handled entirely by the Supertext SDK: the `Supertext-Auth-Key` header (a pasted prefix is stripped), the multipart upload with a file part of type exactly `text/html`, HTTP 429 retries, polling every 2 s with a 3-minute timeout, the delete after every upload, the HTML packing (one `<div data-st-id="N">` per segment) and the language codes. See the SDK's [integration guide](https://github.com/Supertext/Supertext-API-SDK-Guide/blob/main/docs/integration-guide.md) and [API reference](https://github.com/Supertext/Supertext-API-SDK-Guide/blob/main/docs/api-reference.md).

`src/supertext/client.ts` creates one SDK client per site, v1 or v2 by `classic`, with the key and the base URL (`SUPERTEXT_API_ENDPOINT` and `SUPERTEXT_API_V2_ENDPOINT` for stand-ins), sends `Supertext-Webflow-Translation/<version>` in the User-Agent, and turns the SDK's error codes into the app's (`authentication_failure` → `auth`, `quota_exceeded` → `limitExceeded`, `invalid_language_pair` → `languagePair`, `unsupported_language` → `unsupportedLanguage`, `unsupported_feature` → `unsupportedFeature`, `transport_error` → `unreachable`, `incomplete_response` → `incomplete` …). *Test connection* and the automatic key check are the SDK's cost-free `checkApiKey()` (`GET features` with the Classic API, `GET account` with the platform API; `Reporting.keyChecker(classic)` gives Plugin Health the matching check and fingerprint). The key is the site's own (Settings, AES-256-GCM encrypted with `APP_ENCRYPTION_KEY`, else a key derived from `WEBFLOW_CLIENT_SECRET`), else the server's key (`SUPERTEXT_API_KEY` with the Classic API, `SUPERTEXT_API_KEY_V2` with the platform API), but only for the one site `SUPERTEXT_API_KEY_ACCOUNT` names (`serverApiKey()` in `src/config.ts`); every other account, and every site when `SUPERTEXT_API_KEY_ACCOUNT` is empty, needs its own key, so whoever installs the app can't translate on the server's key.

**Translation review** (`Account.reviewLanguages`, locale codes, the checkbox per language under Settings → Languages; stored in the site's JSON, so existing accounts start with `[]` and need no migration): `jobs.ts` takes `supertext.forReview(account.reviewLanguages.includes(language))` for each language, a second SDK client with the same key, timeouts, fetch and User-Agent whose base URL is `SUPERTEXT_REVIEW_URL` (`Config.reviewUrl`, default `REVIEW_URL` in `src/config.ts`, the translation proxy of [Supertext Localization Review](https://github.com/Supertext/Localization-Review-Supertext-Translation)), created on first use. `translateSegments` uploads, polls, downloads and deletes with the same client, so a job is always collected where it was submitted. The proxy speaks the same API v1, forwards to the live Supertext API with the site's key, stores every segment per key and serves reviewers' corrections on the next upload, so nothing else changes in the app. The review service speaks API v1 only for now (its API v2 support is parked on the branch `api-v2` of Localization Review), so `forReview()` returns the direct client for accounts on the platform API, and the settings page says that Translation review needs the Classic API. `SUPERTEXT_REVIEW_URL=` (empty, or the same URL as the API) means `forReview()` always returns the direct client, and the settings page hides the column (saving then keeps the stored choice). The key check, *Test connection*, reports and file export/import never use the review service.

## Supertext SDK

All Supertext calls go through the [Supertext SDK](https://github.com/Supertext/Supertext-API-SDK-Guide) (`sdk/typescript`, npm name `supertext-sdk`, imported as `supertext-sdk/v1` for the Classic API and `supertext-sdk/v2` for the platform API), wrapped by `src/supertext/client.ts`. It isn't on npm yet, so it is a file dependency (`"supertext-sdk": "file:vendor/supertext-sdk"`): `vendor/supertext-sdk/` holds its built JavaScript and type declarations, a lean `package.json`, `LICENSE`, `COMMIT` (the SDK commit), `VERSION` and a `README.md` (SDK 0.5.0, commit `a47ca07`). The Docker image copies `vendor/` before `npm ci`. Never edit it: fix the SDK repository and copy it again:

```bash
scripts/vendor-sdk.sh                  # latest main of the SDK repository
scripts/vendor-sdk.sh <commit-or-branch>
SDK_DIR=/path/to/clone scripts/vendor-sdk.sh   # a local clone as it is
```

then `npm install`, run the tests and commit `vendor/`, `package-lock.json` and any app changes with a CHANGELOG entry. Same layout and script as the other npm plugins (e.g. Mailchimp, Directus).

## Supertext Plugin Health

[Supertext Plugin Health](https://github.com/Supertext/PluginHealth-Supertext-Translation/tree/main/plugin-health) (npm name `supertext-plugin-health`, 0.4.0, tag `plugin-health-v0.4.0`) sends the version reports and the API key check result to the Supertext Commando Center (`InstallationReporter`, `reportsEnabled()`; its ping answer isn't used, the app is hosted). `src/reporting.ts` passes it `SDK_VERSION` and a key checker built on the SDK. Like the SDK it is a file dependency from `vendor/supertext-plugin-health/`. Never edit it: fix it in PluginHealth-Supertext-Translation/plugin-health and copy it again:

```bash
scripts/vendor-plugin-health.sh <tag>                          # e.g. plugin-health-v0.4.0 (default: main)
PLUGIN_HEALTH_DIR=/path/to/clone scripts/vendor-plugin-health.sh   # a local clone as it is
```

The script inlines Plugin Health 0.4's `config.json` (the dashboard address) into the copied `index.js` as a constant, because its JSON import attribute isn't accepted everywhere.

## Language codes

Supertext accepts only the codes its `GET features` lists (the SDK's `Languages`): sources bare (`en`); targets regional only for de/en/fr/it/pt (`de-CH`, `en-US`, `pt-BR`), script for zh/sr (`zh-Hans`, `sr-Latn`), `gsw-u-sd-chzh`/`chbe`, bare for everything else (`es`, `nl`, `nb`). The site's locales (Webflow tags such as `de-CH`, `fr`, `zh-Hant`, as lower-case codes) are mapped per site, `Account.languageCodes` (locale code → Supertext code), chosen on the settings page (*Supertext code*, a searchable dropdown of `Languages.targetOptions()`), preselected with `Languages.suggestTarget`. One mapping serves both directions:

- **Target** (`supertextTarget` = `Languages.target(code, mapping)`): the mapping, else an exact match (`de-ch` → `de-CH`, `es`), else the SDK default (`de` → `de-DE`, `en` → `en-US`, `zh-cn` → `zh-Hans`, `es-mx` → `es`), else `unsupported_language`: that language fails with `unsupportedLanguage`, nothing is sent. `en-au`, `fr-be`, `no` … need a mapping.
- **Source** (`supertextSource`): the primary locale through the mapping in its source form, else its bare language (`en-us` → `en`).
- **Politeness:** only where `Languages.supportsPoliteness(target)`.
- The Webflow locale itself is what the translation is written into.

## Commando Center

Version reports, the automatic API key check and *Send configuration to Supertext* go through Plugin Health's `InstallationReporter` with the SDK's `checkApiKey()` (`src/reporting.ts`), as in the HubSpot app: one installation per connected **site**, site URL `https://webflow.com/sites/<site ID>` (stable, not personal), plugin `Supertext-Webflow-Translation`, system `Webflow` without a version, no ping endpoint, no `callbackUrl`; state in `Account.reporter` (written only by `Store.saveReporterState`); `afterSettingsSaved`, `onRequest` (in the background), `authenticationFailed`, `testConnection`; `Account.versionReports` with `SUPERTEXT_VERSION_REPORTS`. *Send configuration* sends an empty list of extensions (a hosted app) and the primary and target locales with their Supertext codes. Tests set `SUPERTEXT_REPORT_URL` to the stand-in.

## Local development

```bash
npm install
npm run standin   # stand-in Webflow (8766), Supertext Classic API (8765) and platform API (8767)
WEBFLOW_CLIENT_ID=standin WEBFLOW_CLIENT_SECRET=standin-secret \
WEBFLOW_APP_BASE=http://127.0.0.1:8766 WEBFLOW_API_BASE=http://127.0.0.1:8766 \
SUPERTEXT_API_ENDPOINT=http://127.0.0.1:8765/v1/ SUPERTEXT_API_KEY=any \
SUPERTEXT_API_V2_ENDPOINT=http://127.0.0.1:8767/v1/ SUPERTEXT_API_KEY_V2=st_live_any \
SUPERTEXT_API_KEY_ACCOUNT=64f0c0ffee0000000000a001 SUPERTEXT_REPORT_URL=http://127.0.0.1:8765/report npm run dev
# open http://127.0.0.1:8080 and click Connect Webflow (the stand-in approves at once, for the sample site)
```

Without `DATABASE_URL` everything is kept in memory.

### Looking at a real site

`WEBFLOW_TOKEN=<site API token> npm run webflow:probe` (`scripts/probe.ts`, read-only) lists the site's locales, the node types of the first pages, the components, the collections with their field types and the locales the first item of each collection has variants in. Use it before relying on Webflow behaviour the stand-in only assumes. Never commit the token or paste it in chat.

## Tests

- `npm run typecheck`, `npm test` (Vitest: `tests/*.test.ts` against the stand-ins in `tests/standin/`, the sample site of `seed.ts`), `npm run build`, `bash scripts/smoke.sh` (the built app against the stand-ins, CI). Run all four before committing.
- **The stand-in Webflow** (`tests/standin/webflow.ts`) follows Webflow's API reference where the app depends on it: tokens that don't expire and a 401 after revoking; page and component content only in secondary locales, with the original's tags (else `errors`); page slugs only with `advancedLocalization()`; CMS variants only where an item has one (insert refuses an existing variant, `PATCH` a missing one); 429 with `Retry-After` (`rateLimit(n)`). Changes to Webflow calls go through `src/webflow/` and the stand-in together.
- The Supertext stand-in returns the translations in `tests/standin/samples.json` for the sample site's texts (German, French, Italian), else `[<target>] text`.

## Screenshots

`npm run docs:screenshots` (`tests/docs/screenshots.ts`, Playwright; `CHROME=/path` or Playwright's Chromium) runs the app against the stand-in Webflow and, with `SUPERTEXT_API_KEY` (CI's secret), the real Supertext API; without it the Supertext stand-in. It connects, saves the settings, translates a page, CMS items and a batch, exports and imports a file, and writes `docs/images/*.png` (1×, cropped), then checks that every page fits a 390 px phone screen. The E2E workflow regenerates them and commits changed images to `main`. Screenshots of Webflow's own screens (Localization settings, a translated page in the Designer) are added from the demo site once it exists.

## End-to-end tests

`.github/workflows/e2e.yml` (every push to `main` that touches the app or tests, weekly, by hand):

1. `node tests/e2e/features.mjs`: the language pairs the demo uses (`en` → `de-CH`, `fr-CH`, `it-CH`) are offered by the live API (`GET features`, free).
2. `npx tsx tests/e2e/live.ts` with the Classic API (`SUPERTEXT_API_KEY`) and, without failing the run, the platform API (`E2E_API=v2`, `SUPERTEXT_API_KEY_V2`): the app and the stand-in Webflow in the test's process, the real Supertext API. Connects, keeps the site's three languages, tests the key, translates the three pages, the CTA component and three CMS items, then checks what the stand-in received: every language written, texts filled and in the target language (stop words; de-CH without ß), tags and `data-w-id` attributes identical, links kept, embeds untouched, no protocol leftovers, new variants drafts with a translated slug, the primary untouched, nothing published; then *Update existing translations* writes the same locales again. `E2E_STANDIN=1` runs it against the Supertext stand-in (no key).
3. The screenshots (see above).

All Supertext plugin repos share one API key, rate-limited per second: when the same change goes to several repos, push them at least 3 minutes apart. A run that failed with `RATE_LIMIT_EXCEEDED` collided with another repo's run: rerun it.

## CI

`.github/workflows/ci.yml` on every push and PR: `npm ci`, typecheck, tests, build, smoke test.

## Code quality and security checks

- **Base images** in the Dockerfiles are pinned by digest (`image:tag@sha256:…`, OpenSSF Scorecard: *Pinned-Dependencies*), so a build always gets the image that was tested; Dependabot's `docker` entry updates the digests and patch tags weekly (major and minor lines are ignored: a new Node or PHP line, e.g. PHP 8.6, is a decision, because the CMS has to support it first). To change a base image by hand, take the new tag's digest from the registry.
- **Scorecard** workflow (`.github/workflows/scorecard.yml`; weekly, on every push to `main` and when branch protection changes): [OpenSSF Scorecard](https://scorecard.dev) scores the repo's security practices (pinned actions, token permissions, branch protection, dependency updates, static analysis); findings appear under *Security → Code scanning*, results are published to the public Scorecard API.
- *Checks* workflow (`.github/workflows/checks.yml`): actionlint and zizmor lint the workflows on every push and PR; dependency review fails a PR that adds a package with a known vulnerability (moderate or worse).
- *Links* workflow (`.github/workflows/links.yml`): lychee checks all Markdown links weekly and when docs change; broken links open or update the issue "Broken links in the docs". Links that can't work from CI (the local app and stand-ins, API and OAuth endpoints, Webflow's dashboard and Designer behind a login) are listed in `.lycheeignore`.
- *Security scan* workflow (`.github/workflows/security-scan.yml`; on code changes, PRs, weekly on Monday and by hand): **Semgrep** (`p/default`, `p/typescript`, `p/nodejsscan`, `p/secrets`, `p/owasp-top-ten`, `p/github-actions`, `p/dockerfile`) fails on any finding; accepted ones carry a `// nosemgrep: <rule> -- <reason>` comment on the line before. **OWASP ZAP** (`scripts/zap.sh`, image pinned by digest): starts the built app with the stand-ins, logs in through the stand-in's OAuth, saves settings and runs the baseline scan (spider without form posts, so *Log out* and *Disconnect* aren't triggered, plus passive checks) with the session cookie on every request. Alerts the app accepts are in `.zap/rules.tsv` with their reason (informational ones); any other warning fails the run. In CI, ZAP updates its rules at start, so it can find more than a local run without internet access. The report is the run's artifact `zap-report`. Locally: `npm run build && bash scripts/zap.sh` (Docker), and `bash scripts/zap.sh full` adds ZAP's active scan (attacks; only against the local app).
- All workflows default to `permissions: contents: read` (the release job alone gets `contents: write`), check out with `persist-credentials: false`, and pin every action to a commit SHA with the version as a comment; Dependabot keeps the pins current.
- GitHub settings (set by Remy's setup script, not in the repo): secret scanning with push protection and CodeQL default setup.
- Before starting work in this repo, look at its open findings: code scanning alerts, secret scanning alerts, Dependabot PRs and the "Broken links in the docs" issue.
- `.github/workflows/support-triage.yml`: support requests from the Supertext integrations website arrive as issues labelled `support` (contact details stay in the Supertext CMS). Claude classifies each one: answers questions (marked `<!-- supertext:reply -->`, emailed to the sender by the CMS) and closes them, fixes bugs as pull requests for review (never merged automatically), labels feature requests `feature-request`. Only people with triage rights can add labels, so outsiders can't start it. Needs the organisation secret `ANTHROPIC_API_KEY`; the workflow is the same in every Supertext repo.

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens weekly pull requests: minor and patch updates grouped into one, GitHub Actions in another, each major update on its own. Minor and patch package updates merge themselves once every other check passed (`.github/workflows/dependabot-merge.yml`); GitHub Actions updates and majors stay for a person: merge one when CI is green and it doesn't change what the app supports.

Some major versions are ignored on purpose: TypeScript (7.x is the native compiler; stay on 5.x until the tooling here is moved to it) and `@types/node` (the types must match the oldest Node version the app supports, Node 22). Lift an ignore rule when the app moves to the new version.

## Hosting (Railway)

To be set up (see the project's to-do list): a service **Webflow** in the Railway project *supertext-cms-demos* (region Amsterdam, `ams`), building this repo's `Dockerfile` (context = repo root; set the Dockerfile path, health check `/health` and restart policy on the service: Railway ignores `railway.json`), its own database `webflow_supertext` on the shared Postgres, one instance (jobs run in the web process). Every push to `main` deploys.

| Variable | Value |
| --- | --- |
| `APP_URL` | `https://${{RAILWAY_PUBLIC_DOMAIN}}`; `APP_URL/oauth/callback` is the app's Redirect URI in Webflow |
| `PORT` | `8080` |
| `WEBFLOW_CLIENT_ID`, `WEBFLOW_CLIENT_SECRET` | from the app's settings in Webflow |
| `SESSION_SECRET` | random secret for session cookies |
| `DATABASE_URL` | `postgresql://${{Postgres.PGUSER}}:${{Postgres.PGPASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/webflow_supertext` (created on first start) |
| `APP_ENCRYPTION_KEY` | random secret for the stored tokens and keys |
| `APP_ENCRYPTION_KEY_PREVIOUS` | earlier keys, comma-separated, that still decrypt |
| `SUPERTEXT_API_KEY`, `SUPERTEXT_API_KEY_V2` | optional Classic API and platform API keys on the server, for the demo site only |
| `SUPERTEXT_API_KEY_ACCOUNT` | the Webflow site ID that may use the server's keys; empty: no site |
| `WEBFLOW_SCOPES` | optional; default `DEFAULT_SCOPES` |
| `SUPERTEXT_REVIEW_URL` | optional; the review service (default: Supertext's; empty turns Translation review off) |
| `SUPERTEXT_VERSION_REPORTS` | optional; `0` turns the version reports off for every site |
| `SUPERTEXT_API_ENDPOINT`, `SUPERTEXT_API_V2_ENDPOINT`, `WEBFLOW_APP_BASE`, `WEBFLOW_API_BASE`, `SUPERTEXT_REPORT_URL` | stand-ins only |

Never commit these values. **Changing `APP_ENCRYPTION_KEY`:** put the old key into `APP_ENCRYPTION_KEY_PREVIOUS` in the same change, then restart.

## Registering the app in Webflow

Needs admin rights in a Webflow workspace; Webflow's troubleshooting notes also ask for an email-verified account with two-factor authentication and a workspace plan that allows app development. Webflow recommends a separate development workspace (the free Developer Workspace).

1. **Workspace settings → Apps & Integrations → App Development → Create an App.** Name *Supertext Translation*, description (at most 140 characters, e.g. "Translate pages, components and CMS items into your site's locales with Supertext's Swiss AI translation."), the Supertext icon, homepage https://www.supertext.com. Leave *Restrict app installation to a specific site* off (users choose their sites when they connect).
2. **Continue → building blocks: Data Client** only (no Designer Extension).
3. **Redirect URI** `<APP_URL>/oauth/callback` (must match exactly, no trailing slash; for the Railway service https://webflow-production-515feee1.up.railway.app/oauth/callback). **Scopes:** *Sites* read, *Pages* read and write, *Components* read and write, *CMS* read and write, *Authorized user* read. Then **Create app**.
4. The app's details (Apps & Integrations → App Development) show the **client ID** and **client secret** (only workspace admins see the secret): copy them into the Railway variables `WEBFLOW_CLIENT_ID` and `WEBFLOW_CLIENT_SECRET`. Never commit them or paste them in chat.
5. **Who can install it:** until Webflow approves and publishes the app in the **Webflow App Marketplace**, only users of the app's own workspace can connect it (and sites they can reach); outside test users can be invited before submitting it for review. Scopes can't be added after publishing without a new review.

## Demo

The demo is a Webflow site with Localization set up by hand (Webflow sites can't be created from Railway variables): the sample content of `tests/standin/seed.ts` (English, with German, French and Italian for Switzerland), on a plan with CMS and the Localization add-on. Webflow users are invited by hand: a site admin for Supertext staff (`DEMO_ADMIN_EMAIL`) and an editor for tests and screenshots (`DEMO_EDITOR_EMAIL`); values never go in the repo, in chat or in logs. `SUPERTEXT_API_KEY_ACCOUNT` is the demo site's ID.

## Releasing

`package.json` holds the version (the release workflow's `VERSION_FILES`); the settings page reads it at runtime.

1. Move the *Unreleased* entries in `CHANGELOG.md` under a new `## X.Y.Z — YYYY-MM-DD` heading, leaving *Unreleased* empty.
2. Set the same version in `package.json` and `package-lock.json` (`npm version X.Y.Z --no-git-tag-version`).
3. Push to `main`. `.github/workflows/release.yml` tags `vX.Y.Z` and creates the GitHub release with the changelog section; 0.x versions are pre-releases. Railway deploys the code on the same push.

Never tag or create releases by hand.

## Known limitations / roadmap

- **Not yet tested on a real Webflow site.** Built from Webflow's Data API v2 reference (December 2026) and tested against the stand-in. To confirm on a real site (`npm run webflow:probe` and a first translation):
  - whether a CMS item that existed before localization was turned on already has variants in the secondary locales (the app updates an existing variant, adds a missing one);
  - that `GET /collections/{id}/items` with `filter[id][eq]` and several `cmsLocaleId` lists the item's variants as documented;
  - that `POST /pages/{id}/dom` accepts translated rich text whose inline tags carry the same attributes (`data-w-id`), and what its `errors` say otherwise;
  - the update of a component instance's overrides (`propertyOverrides`) and of component properties of type *Alt Text*;
  - whether page `slug` writes are silently ignored without the Localization Advanced add-on, as documented;
  - how editor links into the Designer (`webflow.com/design/<shortName>?pageId=…`, `?workflow=cms&collectionId=…&itemId=…`) behave, and whether the Designer opens in the right locale;
  - the rate limits on a CMS plan with a large batch.
- Images and their alt texts on pages can't be localized through Webflow's API; editors replace them in the Designer.
- "Translated" means translated by the app (its records); translations made by hand in Webflow aren't detected.
- Forms' success and error messages, CMS template pages' static text, option field names, reference fields and ecommerce products aren't translated (not in the endpoints the app uses, or not requested yet).
- EU-hosted workspaces need a separate app registration on `eu.webflow.com` and `api.eu.webflow.com`; not supported yet.
- The demo movies of the other plugins (`docs:movie`, `docs:movie:install`) aren't adapted yet.
- No Webflow App Marketplace listing yet: until Webflow approves it, only members of the app's workspace (and invited test users) can connect it. A Designer Extension (*Translate this page* inside the Designer) could come later; Webflow doesn't open apps while the Designer is in a secondary locale.
- Jobs run inside the web process (one Railway instance); a restart marks a running job *interrupted*. Expert review quotes are kept in memory for an hour.
