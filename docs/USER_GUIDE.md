# User guide — Supertext Translation for Webflow

[Supertext integrations page](https://integrations.supertext.com/en/integrations/webflow) · [Installation guide](https://github.com/Supertext/Supertext-Webflow-Translation/blob/main/docs/INSTALLATION.md) · [Support](https://integrations.supertext.com/en/support?platform=webflow)

For editors. Your administrator has connected the app to your Webflow site and chosen the languages (see the [installation guide](INSTALLATION.md)).

## Translate

1. Open the app and choose what to translate: **Pages**, **Components** or **CMS items**.
2. Tick one or more items. The columns show, per language, whether Supertext has translated the item into it (a mint check, linking into the Designer) or not yet.
3. Under **2. Choose the languages**, untick any language you don't need now.
4. Click **Translate with Supertext**.

<img src="images/translate-page.png" alt="Translate with Supertext: the tabs Pages, Components and CMS items; the pages Home, About us (ticked) and Contact, each Published, with an empty circle under DE-CH and FR-CH; German (Switzerland) de-CH and French (Switzerland) fr-CH ticked; Update existing translations ticked with its warning; the notice that pages and components appear on the live site with the next site publish; the Translate into 2 languages with Supertext button; and Export for translation" width="720">

The page shows the progress and then the result per language, with **Open in Webflow**:

<img src="images/translate-results.png" alt="Translation: About us. Done: 2 created, 0 updated, 0 kept, 0 failed. German (Switzerland) Translated, Open in Webflow; French (Switzerland) Translated, Open in Webflow" width="640">

- **Translated:** the texts are in that language in Webflow now.
- **Translation updated:** Supertext translated the item into that language before, and the new translation replaced it.
- **Translated before, kept:** *Update existing translations* was unticked, so that language stayed as it was.
- **Failed:** the reason is shown (see *When something goes wrong*).

The list marks the translated languages:

<img src="images/translated-state.png" alt="The list after translating: About us with a mint check under DE-CH and FR-CH, Home and Contact with empty circles" width="640">

## History

The **History** tab lists every translation started in the app, newest first, with who started it. Filter by kind of content and outcome; open one to see its result per item and language.

<img src="images/history.png" alt="History: the translations with their time, name, kind, languages and outcome" width="720">

## Translate many items at once

Tick up to 50 items (the box in the header ticks the whole page) and translate them into all ticked languages in one go. An item that fails doesn't stop the others.

<img src="images/batch-results.png" alt="Translation: Home and 1 more. Done: 4 created. A table with Home and Contact, each Translated in DE-CH and FR-CH with Open in Webflow" width="640">

### Long lists

Search by name, address or collection, filter with **Languages missing** or **All languages done**, and page through 50 items at a time. The list is kept for a minute; **Reload the list** shows changes made in Webflow just now.

## What is translated

| Kind | Translated | Not translated |
| --- | --- | --- |
| **Pages** (static pages) | Headings, text and rich text, the texts of form fields (placeholders, choices, button and "please wait" texts), the search button, the texts you set on component instances on the page, the page title, SEO title and description, Open Graph title and description (where they aren't copied from the SEO texts) | Images and their alt texts (Webflow's API can't localize them), styles and classes, CMS template pages (their content is the CMS items) |
| **Components** | The text in the component's definition and the default values of its text properties (plain text, rich text, alt text), for every page that uses it | Read-only components from a shared library |
| **CMS items** | PlainText and RichText fields (headings, paragraphs, lists, links, image alt texts and captions inside rich text) | The slug (only translated the first time, see *Addresses*), images, links, options, references, numbers, dates; custom code embeds and components inside rich text |

Formatting, links (with their `data-w-id`) and the structure of each text stay exactly as in the original. Links to your own pages point to the same language by themselves: Webflow takes care of that.

### Addresses

The first time an item is translated into a language, its address is translated too (`/de-ch/about-us` → `/de-ch/ueber-uns`): for CMS items, and for pages if your site's Localization plan allows localized slugs. Later translations keep the address.

## Update existing translations

Ticked (the default), a language Supertext translated before is translated again and replaces what is there, including changes made by hand in Webflow. Unticked, such languages are kept.

<img src="images/overwrite-warning.png" alt="Update existing translations ticked, with the warning that the texts Supertext translated before will be replaced" width="640">

## Review and publish

- **Pages and components:** open the item in Webflow's Designer and switch to the language in the locale switcher. The translations go live the next time the site is published.
- **CMS items:** a new language variant is a **draft**; an item already live in that language gets **changes in draft**. Review and publish it in Webflow's CMS. If your administrator turned on *Publish CMS item translations right away*, the result says **Translated and published** instead.

## Export for translation and import a translated file

To have an item translated elsewhere (a translator, a translation tool, Supertext's web app):

1. On the Translate page, tick **one** item and the languages, choose the format under **3. Or: Export for translation** and click **Download file**: XLIFF 1.2 for translation tools (several languages in one file), or HTML (exactly one language).
2. Have the file translated. Keep its tags and the header.
3. Open **Import translation** in the top bar, choose the file and click **Import translation**.

<img src="images/export-section.png" alt="Export for translation: the formats XLIFF 1.2 (for translation tools) and HTML (one language per file), and Download file" width="640">

<img src="images/import-results.png" alt="Imported files: the contact page in German (Switzerland), Translated, with the number of imported texts" width="640">

The import writes the translations into Webflow like a Supertext translation. Texts the file doesn't bring stay as they are in Webflow. The summary says what was imported and what wasn't: *source changed since the export* (tick *Also import texts whose source changed since the export* to import them anyway), *not translated in the file*, *formatting changed*, *not in the file*.

## Expert review

With Supertext's platform API (your administrator unticked *Classic API*), the Translate page offers **4. Or: Expert review**: a Supertext expert checks and corrects the AI translation before it is written into Webflow. **Get price** shows the price, the number of words and when it is expected; **Order** places one order per language. Tick *Optimise your review* for a more detailed review with stylistic fixes, and brief your reviewer. Delivered reviews are written automatically; **History → Update status** asks Supertext about the open ones.

## When something goes wrong

| Message | Meaning |
| --- | --- |
| *Webflow refused part of the translation: …* | Webflow didn't accept a text, usually because the original changed meanwhile. Translate again. |
| *Too many requests to Webflow* | Webflow allows 60 or 120 requests a minute. Wait a minute, or translate fewer items at a time. |
| *The item no longer exists in Webflow.* | It was deleted. Reload the list. |
| *The site has no "…" language in Webflow (any more).* | Ask your administrator to check the site's locales. |
| *The language "…" has no Supertext code yet* | Ask your administrator to choose it under Settings → Languages. |
| *Supertext returned 2 of 3 protected tokens; nothing was saved for this language.* | Template tokens like `{{ … }}` didn't survive; nothing was written. Translate again. |
| *Your Supertext credit is used up.* | Ask your administrator to top up the Supertext account. |
| *Your session has ended.* | Log in with Webflow again. |

## Support

Questions or problems? Use the [Supertext support form](https://integrations.supertext.com/en/support?platform=webflow): you get an answer by email, in your language.
