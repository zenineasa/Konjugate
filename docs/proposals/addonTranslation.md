---
type: Proposal
title: Add-ons, plugins and toolboxes in the person's language
description: "Proposed, design only, for a later release: what the app gives an extension so it can speak the person's language (the language in its bridges and importers, a manifest's words per language, its help pages, guides and registry entry per language, and the app's translation tool pointed at its catalog), and the order the five extension repositories are translated in, the logistics toolbox left to its own coordinator."
tags: [proposals, i18n, addons, plugins, toolboxes, registry]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Add-ons, plugins and toolboxes in the person's language

**Status: proposed 11 December 2026, design only. The maintainer answered all three questions on 11 December 2026 (below); to be built in a later release, for all five extensions together.**

## The problem

Konjugate speaks nine languages ([Konjugate in nine languages](i18n.md)), but the extensions it installs speak only English, by design: that proposal left them out ("Add-ons are not translated by this proposal; the add-on API can tell an add-on the language later"). A person who has chosen German opens the Fintech Toolbox from a rail button labelled "Fintech", whose tooltip says "Open the Fintech Toolbox", into a window, its help pages and its example guides all in English; the Extensions Explorer describes it in English; and nothing an add-on can call tells it which language the person chose, so even an author who wanted to translate could not.

What a person reads in each extension repository (visible strings counted roughly in code and pages, before guides):

| Repository | What it is | Roughly |
| --- | --- | --- |
| `konjugate-helloworld` | a result visualizer: one window, the add-on API's walk-through ([Hello World add-on](../helloWorldAddon.md)) | 10 |
| `konjugate-resultplotviewer` | a result visualizer, one window | 40 |
| `konjugate-posevisualizer` | a result visualizer, one window | 55 |
| `konjugate-robotics` | a launcher add-on (the toolbox window), 3 guides | 125, and the guides |
| `konjugate-fintech` | a launcher add-on (7 pages, help pages), its engine plugin with library components and 2 examples, 8 guides | 400, and the guides |
| `konjugate-logistics` | a launcher add-on and plugin, 6 guides | not part of this: it has a coordinator of its own (decided 26 November 2026) |

Each also has English in its manifests, which the app shows as it is: an add-on's name, its rail button's label and tooltip, a launcher's importers (their names, file roles, labels and descriptions), scenarios (names and effect sentences) and help pages, and a plugin's name, examples (name, description, guide) and library components; and its entry in the registry (`registry/<id>.json`: title, description, screenshot captions), which the Extensions Explorer shows.

## What exists

- **The bridges.** A result visualizer gets `window.konjugateVisualizer` (`src/addonPreload.cjs`), whose `getContext()` gives the session, the run and the model as drawn; a launcher gets `window.konjugateLauncher` (`src/launcherPreload.cjs`), and on the web the same calls through `src/webAddonBridge.mjs` and `src/webLauncherBridge.mjs`. A launcher's importer module runs in a worker the host starts. None of them is told the language.
- **The manifests** are read as they are (`addon.json` by the add-on host, `plugin.json` by `discoverPluginExamples` in `src/main.mjs` and the plugin providers), on the desktop and the web; nothing in them can be per language.
- **Help pages and guides.** A launcher's `contributes.pages` opens bundled HTML pages; a plugin's example `guide` is one markdown file, opened as it is (`src/main.mjs`, `openGuideWindow`). The app's own guides already have a language rule: `<name>.<code>.md` beside the English, the English where there is none (`src/exampleGuide/guideLanguage.mjs`), with a test holding each translation to its English guide (same title, sections, list items, equations, names in code and data).
- **The translation tool.** `scripts/translateLocale.mjs` prepares, checks and applies an agent's drafts for the app's catalog (`src/locales/<code>/<area>.json`), with the glossary, the room each label has, the plural cases and back translations; `scripts/checkTranslations.mjs` checks every message parses and keeps its values. Both know only the app's own catalog.
- **What stays English** ([I18N, decision 7](i18n.md)): a model's own content, the names of nodes, relationships and parameters in a file, and the library parts' names as the library has them.

## The idea

The app does four things so that any extension can speak the person's language, and then each of the five repositories uses them, with its drafts made the way the app's were (by agents, checked). The language is chosen once, in the app; an extension shows a word in it where it has a translation and in English where it has none, and leaves marking a language unreviewed to the app.

### 1. The language, in every bridge

- `getContext()` on both bridges, desktop and web, gives `language`: `{ code }`, the code the app runs in (`de`, `pt-BR`, …, `en`). Whether the language is signed off is not passed: the app marks an unreviewed language in its own language picker ([languages.json](../../src/locales/languages.json)), and an extension marks nothing of its own. An extension has no language setting of its own either. The app restarts to change language, so the value does not change while a window is open, and no event is needed.
- An importer is given the same `language` with the files it reads, so the model it makes and the reasons it gives for refusing a file can be in the language. The names it gives the model's nodes and parameters stay English, as decision 7 keeps a model's content.
- An add-on from before this, or an app from before this, simply does not see the field: the add-on stays in English, and an add-on that reads it on an older app finds nothing and stays in English too. Nothing needs `requires`.

### 2. A manifest's words, per language

Beside `addon.json` or `plugin.json`, an extension may carry `locales/<code>.json`. Its `manifest` part repeats only the words, each found by the id the manifest already gives it:

```json
{
    "manifest": {
        "name": "Fintech-Werkzeugkasten",
        "toolstrip": { "openFintechToolbox": { "label": "Fintech", "tooltip": "Fintech-Werkzeugkasten öffnen" } },
        "importers": { "balanceSheets": { "name": "Bilanzen und Forderungen", "files": { "institutions": { "label": "Institute", "description": "…" } } } },
        "scenarios": { "deposit-run": { "name": "…", "effects": ["…"] } }
    }
}
```

- The app lays the language's words over the manifest's English when it reads it, field by field, and keeps the English for any word the file leaves out. Only words are taken: an id, a permission, a file, a number or anything that changes what the extension does is never read from it, so a translation cannot change behaviour.
- A word for an id the manifest does not have is left out, with a diagnostic on the console, as an invalid manifest is today.
- A plugin's file covers its name, its examples' names and descriptions, and its library components' names and descriptions. A component's name in the manifest stays its English name at core: placed, it becomes the node's name in English, which decision 7 keeps as written. Its translated name is only what the person reads in the component library, with the English in brackets after it ("Einlagenabzug (Deposit Run)"), and the library's search finds the component by either name, so a person who knows the English name, from a paper, a guide or a colleague, finds it in any language.
- The rest of `locales/<code>.json` is the extension's own catalog for its window (below); the app reads only `manifest`.

### 3. Pages, guides and the registry, per language

- **Help pages.** A launcher's page `help/gettingStarted.html` may have `help/gettingStarted.<code>.html` beside it; the host opens the language's file, else the English, by the same rule as the guides.
- **Example guides.** A plugin example's `guide` may have `<guide>.<code>.md` beside it, chosen by `guideFileNames`, on the desktop and the web.
- **The registry.** An entry in `registry/<id>.json` may carry `localized: { "<code>": { "title", "description", "screenshots": ["<caption>", …] } }`; the Extensions Explorer shows the language's, else the English. To be checked in stage 1 that an older app reading an entry with the field ignores it (the registry client's validation).

### 4. The app's translation tool, for an extension's catalog

`translateLocale.mjs` and `checkTranslations.mjs` take `--catalog <directory>`: an extension's `locales/` (`en.json` the source, `<code>.json` each language, `<code>.drafted.json` the English each draft was made from), with the app's glossary, the rooms and plural rules, and the same checks. So an extension's drafts are made, checked and kept up to date exactly as the app's are, and a change to an English word shows as stale in the extension's own table. Each repository gets a test that runs the check on its catalog, and one that holds each translated guide to its English guide by the app's rules.

### In each extension

An extension is self-contained (it shares no code with the app at run time), so each carries a small `i18n.mjs` of its own: it reads `language` from `getContext()`, loads its `locales/<code>.json` (the English for any message it lacks), formats numbers and dates with `Intl` in that language, and gives `t(key, values)`. The Hello World add-on carries the reference copy, walked through in its guide, for others to copy. Its strings move into `locales/en.json`, the eight drafts are made with the tool, and its pages, guides and registry entry are translated beside their English.

## Recommendations

1. **The language in both bridges and in importers**, as `language: { code }`, on the desktop and the web; the language is chosen only in the app.
2. **`locales/<code>.json` beside a manifest**, its `manifest` part laid over the English by id, words only; the rest the extension's own catalog.
3. **Component names stay English at core**: placed, a component's node is named in English (decision 7). The library shows the translated name with the English in brackets, and its search finds a component by either name; descriptions are translated.
4. **The app marks unreviewed languages, extensions do not**: an extension shows its translation where it has one and the English where it has none.
5. **Help pages, plugin example guides and registry entries per language**, beside their English, chosen as the app's guides are.
6. **The app's translation tool with `--catalog`**, so extensions use the same glossary, checks and drafted records; a test in each repository.
7. **Each extension carries its own small `i18n.mjs`**, the Hello World add-on the reference copy.
8. **The logistics toolbox is not part of this**: its coordinator is told the API is there.
9. **READMEs stay English**: they are for developers on GitHub, as the app's add-on and plugin API documentation is.

## Order of work

1. **The app.** `language` in `getContext()` on both bridges, desktop and web, and in importers; the manifest overlay for add-ons and plugins, read by the add-on host, `discoverPluginExamples` and the plugin providers, on the desktop and the web, with its diagnostics; help pages and example guides by language; `localized` registry entries in the Extensions Explorer; `--catalog` in the translation tools. Documentation in [Add-on development](../addonDevelopment.md), [Plugin development](../pluginDevelopment.md), [Konjugate packages](../packageDevelopment.md) and the registry's format. Tests: unit tests of the overlay (a word laid over, a word missing, an id the manifest lacks, a field that is not a word refused), of page and guide choice, and of the registry entry; an interaction scenario in German with a test add-on carrying a `locales/de.json`, its rail button and tooltip in German and its window told `de`; one with a test plugin whose component the library shows as "<German> (<English>)", found by searching either name and placed with its English name; round trip: an extension with locales installed in the 2.3.5 app still installs and runs in English.
2. **Hello World**, the reference: its `i18n.mjs`, catalog, drafts, manifest words and registry entry; its guide in the app ([Hello World add-on](../helloWorldAddon.md)) walks through it.
3. **The result plot viewer and the pose visualizer**: catalog, drafts, manifest words, registry entries. The app's interaction scenarios that use them (`KONJUGATE_INTERACTION_ADDONS`) still pass, in English and in German.
4. **The robotics toolbox**: window, importers, scenarios, help pages, 3 guides in eight languages, registry entry.
5. **The fintech toolbox**: its 7 pages and help pages, importers, scenarios, its engine plugin's components and 2 examples, 8 guides in eight languages, registry entry.

Each stage is a commit of its own in each repository it touches, with its tests, the repository's own suite, and, for the app, `npm test` and the affected scenarios; each extension's release carries its translations, and the registry entries change with the app.

## Not part of this

- **The logistics toolbox**, which has its own coordinator.
- **Translating what a model holds**: node, relationship, parameter and component names (decision 7).
- **READMEs and developer documentation** of the extensions.
- **A shared run-time library for extensions**: an extension stays self-contained, and copying a small `i18n.mjs` keeps it so.

## Questions for the maintainer

1. ~~Should component names stay English, or be translated in the library and placed in the person's language?~~ **Answered 11 December 2026:** they stay English at core and are placed in English; the library shows the translated name with the English in brackets, and search finds a component by either name.
2. ~~Should an extension's drafts be marked unreviewed in its own window, or follow the app's marking alone?~~ **Answered 11 December 2026:** the app's alone. The language is chosen only in the app; an extension shows its translation where it has one and English otherwise.
3. ~~Is the order right, with the two toolboxes last, or should a toolbox come before the two visualizers?~~ **Answered 11 December 2026:** the order stands; all five extensions are translated in the same release.
