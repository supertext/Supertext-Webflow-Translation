# Working on this repository

Part of Supertext's translation plugins project: Supertext AI translation for the top open source CMS, PIM, shop and email systems. Each system has its own repo named `Supertext/<System>-Supertext-Translation`.

This repo (`Supertext/Supertext-Webflow-Translation`, named so by Remy when he created it) is a **hosted Webflow app**: a Node.js/TypeScript service (Hono, server-rendered pages), a Webflow *Data Client* app that users connect to their sites with OAuth. It translates static pages, component definitions and CMS items from the site's primary locale into its secondary locales (Webflow Localization) through Webflow's Data API v2, started on the app's *Translate* page. Built from the HubSpot app (`Supertext/HubSpot-Supertext-Translation`) and kept close to its features. Hosted on Railway. See `docs/DEVELOPER.md`.

## Documentation rule (always)

Every plugin repo keeps three guides, and **every change that affects behaviour, settings, installation or the code structure updates them in the same commit**:

| File | Audience | Must cover |
| --- | --- | --- |
| `docs/INSTALLATION.md` | Administrators | Requirements, install/update/uninstall, API key, language setup, all settings, troubleshooting |
| `docs/USER_GUIDE.md` | Editors | How to translate and review in the CMS's own UI, what is and isn't translated, what errors mean |
| `docs/DEVELOPER.md` | Developers | Architecture, Supertext API protocol, local setup, tests, CI/deploy, releasing, known limitations/roadmap |

Also: `README.md` stays a short overview linking the three guides, and `CHANGELOG.md` gets an entry under *Unreleased* for every user-visible change. Before finishing any task, check the docs still match the code.

## Supertext account and API key links (always)

Everywhere an administrator enters or is told about the API key — the settings field's help text, the "no API key" / "authentication failed" messages, `docs/INSTALLATION.md`, `README.md` and `.env.example` — show both links (same as the WordPress plugin):

- Create a Supertext account (or log in): https://www.supertext.com/person/en/account/signin
- Generate the AI API key: https://www.supertext.com/en/integrations/api (supertext.com → Integrations → API; requires the **Admin** role)

Wording: "No Supertext account yet? Create one at supertext.com. Generate your API key at supertext.com → Integrations → API (requires the Admin role)." In the UI, links open in a new tab (`target="_blank" rel="noopener"`).

## UI languages (always)

The app's pages are in English, German, French and Italian. Webflow doesn't pass a language, so the app follows the browser's `Accept-Language`, unless *Settings → Interface language* chose one for that browser (cookie `st_locale`; the connect page has the same choice as links, `?lang=`). Strings live in `src/i18n/{en,de,fr,it}.ts` (typed: a missing key fails `npm run typecheck`; `tests/i18n.test.ts` checks placeholders, URLs, "Supertext" and "Webflow"). **New or changed strings get all four languages in the same commit.** Formal address (Sie, vous, Lei), Webflow's own terms, Webflow menu names in English (*Site settings → Localization*), "Supertext", placeholders and URLs never translated. Errors shown in the UI are `LocalizedError`s with a `code` (`error.<code>`).

## Plugin version on the settings screen (always)

The settings page shows the version from `package.json` (read at runtime by `src/version.ts`, never a second copy) and links it to the GitHub release.

## Plugin list (always)

`README.md` ends with the shared list of all Supertext plugins (between the `<!-- supertext-plugins:start -->` and `<!-- supertext-plugins:end -->` markers). It is identical in every Supertext plugin repo: when a plugin is added, renamed or its description changes, update the list in **all** repos and on the org profile, not just this one. Webflow is listed under *CMS* with *In development* until it has been tested on a real Webflow site.

## Releases (always)

Releases are published by `.github/workflows/release.yml`: never tag or create a GitHub release by hand. To release, follow `docs/DEVELOPER.md` → *Releasing* (new version section in `CHANGELOG.md`, same number in `package.json`) and push to `main`. A push without a new version releases nothing. A hosted app has no installable file: Railway deploys the code.

## Repo setup (always)

`LICENSE` (MIT, as `package.json` declares), `SECURITY.md`, `.github/dependabot.yml` (npm and GitHub Actions, weekly, minor and patch grouped), `.github/workflows/checks.yml` (actionlint + zizmor on every push and PR, dependency review on PRs) and `.github/workflows/links.yml` (lychee weekly and on docs changes; broken links open the issue "Broken links in the docs", exclusions in `.lycheeignore`). Third-party actions are pinned to commit SHAs; checkouts use `persist-credentials: false`; workflows default to `permissions: contents: read`. On GitHub: About box, ruleset "Protect main", Wiki and Projects off, Dependabot alerts, private vulnerability reporting, secret scanning with push protection and CodeQL default setup on, social preview image. Claude sessions can't change GitHub repo settings (HTTP 403): the repo is in Remy's setup script (`set-github-about`) and the social preview cards in the project docs.

## Checks and alerts (always)

Before starting work in this repo, look at its open findings and fix what the task touches or what is quick: code scanning alerts (`gh api 'repos/Supertext/Supertext-Webflow-Translation/code-scanning/alerts?state=open'`), secret scanning alerts (`…/secret-scanning/alerts?state=open`), open Dependabot PRs and the issue "Broken links in the docs". New workflows and workflow changes must pass actionlint and zizmor. See `docs/DEVELOPER.md` → *Code quality and security checks*.

## Demo accounts rule (always)

The demo is a Webflow site with Localization set up by hand (see `docs/DEVELOPER.md` → *Demo*): Webflow users are invited by hand, so the `DEMO_*` accounts are Webflow users (a site admin for Supertext staff, an editor for tests and screenshots). Values never go in the repo, in chat or in logs.

## Screenshots rule (always)

The user guide and installation guide include screenshots, taken by `npm run docs:screenshots` (Playwright, `tests/docs/screenshots.ts`) against the stand-in Webflow API and the real Supertext API (CI secret `SUPERTEXT_API_KEY`, *Classic API* ticked as in a new installation; the Supertext stand-in, which returns translations of the sample site from `tests/standin/samples.json`, only without a key), stored in `docs/images/` at 1× scale with alt text, and regenerated in the same commit whenever the UI they show changes. Demo movies aren't adapted yet. Screenshots of Webflow's own screens (Localization settings, a translated page in the Designer) are added from the demo site once it exists. No secrets, no customer data, no local URLs.

## Shared Supertext protocol

Two Supertext APIs, chosen per account by **Classic API** (`Account.classicApi`, `usesClassicApi()` in `src/config.ts`; checked by default for new and existing accounts, because the platform API doesn't keep links and lists reliably yet): the **platform API** (API v2, opt-in by unticking, `supertext-sdk/v2`, `Bearer st_live_…` workspace keys, `SUPERTEXT_API_KEY_V2`, text requests) and the **Classic API** (API v1, the default, same as the WordPress plugin: POST HTML file → poll status → GET translation → DELETE; `SUPERTEXT_API_KEY`). Translation review only with the Classic API until the review service speaks v2. The E2E run covers both (secrets `SUPERTEXT_API_KEY` and `SUPERTEXT_API_KEY_V2`). Details in `docs/DEVELOPER.md`. Never commit API keys or the Webflow client secret; use environment variables or the app's settings (stored encrypted).

Lessons from the live API, apply them here: header `Authorization: Supertext-Auth-Key <key>` (strip a pasted prefix), retry HTTP 429, keep a whole paragraph in one `data-st-id` element with formatting as inline tags (`src/webflow/rich-text.ts`: one segment per text block), and **languages:** only the codes Supertext's `GET features` lists (the SDK's `Languages`): bare sources; targets regional only for de/en/fr/it/pt, script for zh/sr, bare for the rest. **Defaults only where obvious:** the account's mapping (`Account.languageCodes`, the *Supertext code* dropdown under Settings → Languages, preselected with `Languages.suggestTarget`), else an exact match of the locale code (`de-ch` → `de-CH`), else the SDK default (`de` → `de-DE`, `en` → `en-US`, `zh-cn` → `zh-Hans`, `es-mx` → `es` …), else the error `unsupported_language` (nothing sent; `fr-be`, `en-au`, `no` need a mapping). See `docs/DEVELOPER.md` → *Language codes*.

**Commando Center:** version reports and the automatic API key check go through Supertext Plugin Health's `InstallationReporter` with the SDK's `checkApiKey()` in `src/reporting.ts` (one installation per Webflow site, site URL `https://webflow.com/sites/<site id>`, state in `Account.reporter`, written only by `Store.saveReporterState`). A hosted app: no ping endpoint, no callback URL. Tests set `SUPERTEXT_REPORT_URL` to the stand-in.

## This repo

- Before committing: `npm run typecheck`, `npm test`, `npm run build`, `bash scripts/smoke.sh`.
- End-to-end tests against the real Supertext API: `.github/workflows/e2e.yml` with `tests/e2e/` (the app and the stand-in Webflow in the test's process, the real API; see "End-to-end tests" in `docs/DEVELOPER.md`). The key is only the GitHub secret `SUPERTEXT_API_KEY`, set by Remy; sessions don't use a live key (`E2E_STANDIN=1` runs it against the Supertext stand-in). Behaviour changes need matching checks in `tests/e2e/live.ts`.
- All Supertext API calls go through the Supertext SDK (`vendor/supertext-sdk`) wrapped by `src/supertext/client.ts`; version reports through Supertext Plugin Health (`vendor/supertext-plugin-health`). Never edit `vendor/`: run `scripts/vendor-sdk.sh` / `scripts/vendor-plugin-health.sh <tag>`.
- **Webflow's rules the app depends on:** pages and components are written only into secondary locales (never the primary); a text node's HTML must keep the original's tags (`RichText` replaces only the inner HTML of text blocks; keep `data-w-id` attributes); images and alt texts on pages can't be localized; CMS variants share the item's ID (`PATCH …/items` with `cmsLocaleId` for an existing variant, `POST …/items/insert` with `id` + `cmsLocaleIds` for a new one); OAuth tokens don't expire (a 401 means the app was removed); rate limits are per minute (60/120) with `Retry-After`. Template tokens (`{{ … }}`) travel as `<span data-hs="N">` placeholders and a segment that loses one is refused; keep checking every segment before anything is written.
- "Translated before" is the app's own record (`translations`), not what Webflow shows. CMS item translations are drafts unless *Publish CMS item translations right away*; the app never publishes the whole site.
- Changes to Webflow calls go through `src/webflow/` and the stand-in (`tests/standin/webflow.ts`) together. Check real Webflow behaviour with `npm run webflow:probe` before relying on it (see *Known limitations* in `docs/DEVELOPER.md` for what is still unconfirmed).
- Tokens are written only by `Store.saveTokens`.
- Translation review: the checkbox per language under Settings → Languages (`Account.reviewLanguages`) picks `SupertextClient.forReview()`; key check, reports and file export/import never use it.
- New settings go in `src/store/store.ts` (`Account`), `src/views/settings.tsx`, the form handler in `src/app.ts` **and** the settings table in `docs/INSTALLATION.md`.
- Every page and API call needs the session cookie; POSTs also the CSRF token (`src/auth/session.ts`).
- Hosting: a Railway service *Webflow* in *supertext-cms-demos* (to be set up), building the `Dockerfile`, health check `/health`, its own database `webflow_supertext` on the shared Postgres, one instance. Don't export-ignore anything the Dockerfile copies.

## Live E2E runs share one API key (always)

Every push to `main` that touches the plugin, the demo or the tests starts the live E2E run, and all Supertext plugin repos share one Supertext API key, which is rate-limited per second. When the same kind of change goes to several repos, push them one repo at a time, at least 3 minutes apart (a loop with `sleep 180`), never in parallel. Docs-only changes (`docs/`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`) don't start it and can go together. A live run that failed with `RATE_LIMIT_EXCEEDED` collided with another repo's run, it isn't a bug: rerun it on its own.
