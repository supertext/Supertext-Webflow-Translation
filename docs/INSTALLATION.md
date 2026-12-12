# Installation guide — Supertext Translation for Webflow

[Supertext integrations page](https://integrations.supertext.com/en/integrations/webflow) · [User guide](https://github.com/Supertext/Supertext-Webflow-Translation/blob/main/docs/USER_GUIDE.md) · [Developer guide](https://github.com/Supertext/Supertext-Webflow-Translation/blob/main/docs/DEVELOPER.md) · [Support](https://integrations.supertext.com/en/support?platform=webflow)

For administrators of a Webflow site.

## How it works

Supertext Translation for Webflow is a hosted app: it runs on Supertext's servers, not on your site. You connect it to your Webflow sites once (OAuth, like any Webflow app). Editors then open the app, pick pages, components or CMS items and the languages, and the app:

1. reads the texts in your site's **primary language** through Webflow's Data API,
2. translates them with the Supertext API (AI translation, or AI checked by a Supertext expert),
3. writes the translations into each language's **locale** in Webflow (Webflow Localize): a page's text and SEO texts, a component's text and property defaults, or a CMS item's locale variant.

The primary language is never changed. Pages and components go live in that language with your next site publish; CMS items become drafts (or *changes in draft*) until someone publishes them, unless you turn on *Publish CMS item translations right away*.

## Requirements

- A **Webflow site with Localize** and at least one **secondary locale**: see [step 2](#2-set-up-the-languages-in-webflow-localize). The site's locales are the languages the app translates into. Publishing them (or having more than one) needs a site plan with the **Localize** add-on.
- A site plan with **CMS** for CMS items.
- Translated page addresses (slugs) need the **Localize Advanced** or **Enterprise** plan; without it Webflow keeps the original's address for pages (CMS items get translated addresses on any plan).
- A **Supertext account** and an API key (see below).
- Webflow's EU-hosted workspaces (Enterprise) aren't supported yet: they need a separate app registration.
- Until the app is approved for the Webflow App Marketplace, only members of Supertext's app workspace and invited test users can connect it.

## 1. Get a Supertext account and API key

No Supertext account yet? [Create one at supertext.com](https://www.supertext.com/person/en/account/signin). Generate your API key at [supertext.com → Integrations → API](https://www.supertext.com/en/integrations/api) (requires the Admin role).

## 2. Set up the languages in Webflow (Localize)

The app translates into the languages your site has in [Webflow Localize](https://webflow.com/feature/localize), its **secondary locales** (Webflow's guide: [Webflow Localize overview](https://help.webflow.com/hc/en-us/articles/33961240752147)). If your site already has them, go on to step 3.

1. Open the site in the **Designer**.
2. Open **Localize panel → Locales** in the left toolbar (or click the globe icon in the top bar → **Manage all locales**).
3. **Primary locale:** choose the language your site is written in (and optionally a country), then **Save** and **Save changes**. Choose carefully: Webflow can't change the primary locale later, and a secondary locale can't become the primary one. The app translates *from* this language.
4. **Add a secondary locale** for each language you want, for example *German* with the country *Switzerland* (code `de-CH`), with its subdirectory (`/de-ch`). Save.
5. **CMS items:** CMS items get a version per locale through the app; nothing more to set up.

Without a paid Localize add-on, Webflow lets you add one secondary locale but not publish it. That's enough to try the app: translations go into the locale and you can look at them in the Designer. To publish the languages, or to have more than one, the site needs a site plan and the **Localize** add-on (*Site settings → Plans*). If you also use Webflow's own AI translation, keep it off for the locales Supertext translates, so the two don't overwrite each other's texts.

The app shows each locale with its code (`de-ch`, `fr-ch`) and suggests the matching Supertext language (step 4). A locale added later appears in the app the next time you open its settings.

## 3. Connect the app to Webflow

1. Open the app (Supertext gives you its address) and click **Connect Webflow**.
2. Webflow asks you to log in and shows what the app may do: read your sites and their locales, read and write pages, components and CMS items, and read your name and email address (shown as *Started by* in the history). Choose the **sites** to translate and click **Authorize**.
3. You are back in the app. A new site translates into all its secondary locales to begin with; you can change that under **Settings → Languages**.

<img src="images/connect.png" alt="The start page: Supertext Translation for Webflow, what the app does in three steps, the Connect Webflow button and the four interface languages as links" width="640">

If you chose several sites, the app first shows the **site chooser**. Each site has its own settings, API key and history; switch sites with the site's name in the top bar.

### Who can use the app

Everyone who can log in to the app through Webflow with access to the site. Sessions last 7 days; after that, the person logs in through Webflow again, which only works while they still have access to the site.

## 4. Settings

Enter the API key, check the languages and click **Save**. Saving checks the API key automatically (free of charge, nothing is translated) and shows the result under the key: *API key checked: the connection to Supertext works.* means everything is in place. **Test connection** runs the same check again, also for a key you have typed but not saved yet.

<img src="images/settings.png" alt="Supertext settings: the saved API key with the Classic API checkbox ticked, links to create a Supertext account and generate the key, the API key check result and Test connection; the primary language English (en) set in Webflow; German (Switzerland) and French (Switzerland) ticked with their Supertext codes de-CH and fr-CH, Italian (Switzerland) unticked and marked not public in Webflow yet, Translation review ticked for German; the form of address, Translate the addresses (URLs) the first time (ticked), Publish CMS item translations right away (not ticked); Send version information to Supertext with Send configuration to Supertext; the interface language; the connected site Swiss Chocolate Co. with Connect Webflow again and Disconnect Webflow; and the version" width="720">

| Setting | Default | Purpose |
| --- | --- | --- |
| API key | – | Your Supertext key, with or without the `Bearer` or `Supertext-Auth-Key` prefix; stored encrypted. *Remove the saved key* deletes it. No Supertext account yet? Create one at supertext.com. Generate your API key at supertext.com → Integrations → API (requires the Admin role). |
| Classic API | On | On: Supertext's classic API (API v1), with a key from supertext.com → Integrations → API. Off: Supertext's new platform API, with a workspace key (`st_live_…`); it doesn't keep links and lists as reliably yet. After changing it, enter the matching key and click **Test connection**. Off also offers [expert review](USER_GUIDE.md#expert-review): the app registers a Supertext webhook at `<APP_URL>/webhooks/reviews/<Webflow site ID>`. |
| Test connection | – | Checks the key (entered or saved) with Supertext, without translating anything. |
| Primary language | from Webflow | Your site's primary locale. Everything is translated from it. Set in Webflow. |
| Translate into | all secondary locales | The site's secondary locales, as Webflow has them (the page reads them from Webflow every time it opens). A locale that isn't public in Webflow yet is marked; it can be translated anyway, to prepare it. To add a language, add it in Webflow (Localize panel → Locales), then reload the settings. |
| Supertext code | the suggestion | The language mapping: the code Supertext uses for each locale, chosen from a searchable dropdown of Supertext's languages (type part of a name or code). Until you save a code, each dropdown preselects a suggestion: the same code where the Webflow locale is a Supertext code as it is (`de-ch` → `de-CH`, `es`, `nl`), else the usual variant (`de` → `de-DE`, `en` → `en-US`, `zh-cn` → `zh-Hans`, `es-mx` → `es`). A locale with neither shows *— choose —* and isn't translated until you choose one (`fr-be`, `en-au`, `no` …). A code Supertext doesn't offer isn't saved. The same mapping gives the source language (`en-us` is sent as `en`). |
| Translation review | off | Per language: translations into a ticked language go through Supertext's review service, see [Translation review](#translation-review). Classic API only for now (hidden while *Classic API* is off). |
| Form of address | Let Supertext decide | *Formal* (German "Sie", French "vous") or *Informal* ("du", "tu"), where Supertext offers it for the language. |
| Translate the addresses (URLs) the first time | On | The first time the app translates a CMS item into a language (a variant it adds) or a page, the address is translated too: `/de-ch/about-us` → `/de-ch/ueber-uns`. Webflow ignores page slugs without the Localize Advanced or Enterprise plan (the page keeps the original's address). Later translations keep the address, so published links don't break; languages in other scripts (Japanese, Russian …) keep the original's. |
| Publish CMS item translations right away | Off | Off (recommended): CMS item translations are drafts, or *changes in draft* for an item that is live in that language, to review and publish in Webflow. On: each CMS item is published in that language as soon as it is translated (also from an imported file). Pages and components always go live with your next site publish: the app never publishes your whole site. If Webflow refuses to publish, the translation stays a draft and the result says why. |
| Send version information to Supertext | On | See *Version information* below. |
| Interface language | Automatic | The language of the app's own pages: your browser's, or English, Deutsch, Français or Italiano. Saved for this browser only. |

## Translation review

With **Translation review**, people check the translations on the website itself and correct them there, with the *Supertext Localization Review* extension for Chrome. Turn it on per language under **Settings → Languages** (column *Translation review*) and save.

- Translations into that language go through Supertext's review service instead of directly to Supertext; it answers like Supertext and passes everything on with your API key. The other languages keep going directly.
- The review service keeps every translation of your site; a corrected text is used the next time the item is translated into that language (translate again with *Update existing translations* ticked).
- Classic API only for now. *Export for translation*, *Import translation* and the key check don't use the review service.

Supertext sets the review service's address on the server (`SUPERTEXT_REVIEW_URL`); if it is turned off there, the column isn't shown.

## Version information

With **Send version information to Supertext** on, the app sends a short report to Supertext's support center when you save the settings, on the first visit after connecting, after an update, and when the result of the API key check changes. It contains the site's Webflow ID (as `https://webflow.com/sites/<site ID>`), the versions of the app, the Supertext SDK and Node.js, and the result of the key check (never the key itself). No content and no personal data. **Send configuration to Supertext** sends your languages with their Supertext codes, so support can help better. Supertext can turn the reports off for every site on the server (`SUPERTEXT_VERSION_REPORTS=0`). Reports and the configuration go to `https://pluginhealth.supertext.com`.

## Who can translate

Everyone with a session for the site (see *Who can use the app*). There are no separate permissions in the app; what someone may change in Webflow doesn't limit the app.

## Translation files (export and import)

*Export for translation* (Translate page) and *Import translation* (top bar) need no API key and don't call Supertext. Uploaded files (at most 10 MB) are read in memory and never stored. See the [user guide](USER_GUIDE.md#export-for-translation-and-import-a-translated-file).

## Updating

Supertext updates the hosted app; nothing to do on your side. The settings page shows the version, linked to its release notes.

## Connecting again

**Settings → Connect Webflow again** keeps your settings, API key and history. Use it to add another site to the authorization, or when the app needs a new permission.

## Disconnecting

**Settings → Disconnect Webflow** revokes the app's access in Webflow (for every site of that authorization) and deletes this site's settings, the stored token and the history in the app. The other sites of the authorization stay listed as disconnected until they connect again (their data is deleted after 30 days). Translations already written stay in Webflow.

If you remove the app in Webflow instead (Site settings → Apps & integrations), the app notices within a day and deletes the site's data 30 days later; connecting again before that keeps everything.

## Troubleshooting

| Message | What to do |
| --- | --- |
| *Add languages to your site in Webflow* / *The site has no other languages in Webflow* | The site has no secondary locale. Add one under Localize panel → Locales (needs the Localize add-on), then reload the app. |
| *The site has no "de-ch" language in Webflow (any more)* | The locale was removed or renamed in Webflow. Check Localize panel → Locales and Settings → Languages in the app. |
| *Webflow refused the connection. Connect Webflow again.* | The app was removed from the site or its access revoked. Click Connect Webflow. |
| *Webflow refused the request: the app lacks an access it needs* | Connect Webflow again and allow everything the app asks for. |
| *Webflow refused the request. Your site plan may not include Localize or this kind of content.* | Check the site's plan (Localize, CMS). |
| *Too many requests to Webflow* | Webflow allows 60 (Starter, Basic) or 120 (CMS, Business) requests a minute per site. The app waits and retries; for large batches, translate fewer items at a time. |
| *Webflow refused part of the translation: …* | Webflow didn't accept the text of a page or component, usually because the original changed during the translation. Translate the item again. |
| *The language "fr-be" has no Supertext code yet* | Choose its Supertext code under Settings → Languages. |
| *Authentication failed. Please check the Supertext API key.* | The key is wrong or was revoked. No Supertext account yet? Create one at https://www.supertext.com/person/en/account/signin. Generate your API key at https://www.supertext.com/en/integrations/api (requires the Admin role). |
| *Your Supertext credit is used up.* | Top up your Supertext account, then translate again. |
| *The app restarted during the translation.* | Start it again; finished languages are kept. |

## Privacy and security

The app stores per site: the settings, the Webflow token and the Supertext API key (both encrypted), which items the app translated into which languages, and the history of translations (with the email address of who started each). Texts are sent to Supertext for translation and not stored by the app. Report security problems privately: see [SECURITY.md](../SECURITY.md).
