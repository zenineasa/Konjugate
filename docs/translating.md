---
type: Guide
title: Translating Konjugate
description: For a reviewer or translator of one of Konjugate's languages - the files, how a message is written, the glossary, the check that keeps the catalogs in order, signing a language off so it is no longer marked unreviewed, and keeping it in step with the English.
tags: [i18n, localization, translation, contributing]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Translating Konjugate

Konjugate's own words are kept in one catalog per language in `src/locales/`, English being the source ([Konjugate in nine languages](proposals/i18n.md)). Each language is first translated by an agent working in context: it reads where each message appears and its note, keeps every `{value}` and plural, uses the agreed glossary, translates back to catch drift, and looks at the screens for text cut off or badly wrapped. This guide is for the person who then reviews it: a native speaker who knows the engineering, first choosing the core terms in the glossary questionnaire, then skimming the app in the language and saying what is wrong.

## The files

| File | What it is |
| --- | --- |
| `src/locales/en/<area>.json` | Every message in English, by key, one file per area of the app (`en/cards.json`, `en/run.json`, …). The source; translations follow it. |
| `src/locales/en/<area>.context.json` | A note for a key whose English alone is unclear: where it appears, what must stay as it is. |
| `src/locales/<code>/<area>.json` | The same keys in one language, in the same files (`de/cards.json` is the cards in German). A key it does not have is shown in English. |
| `src/locales/areas.json` | The areas and the key prefixes each holds: a key's first part names its file, so `cards.node.title` is in `cards.json`. |
| `src/locales/<code>.sources.json` | What has been reviewed: for each key, a fingerprint of the English it was reviewed against. Written by the sign-off below, never by hand. |
| `src/locales/languages.json` | Each language's code, its name in itself, its name in English, and `reviewed`, which is false until a person has signed the language off; until then the picker marks it unreviewed. |
| `src/locales/glossary.json` | Konjugate's own terms (node, relationship, state, Rate, Update, settle, …), what each means, and the word each language uses. |

## Seeing your language in the app

Every language is in the language picker, named in English and in itself, for example German (Deutsch). One not yet signed off has a small <sub>unreviewed</sub> beside its name: translated by an agent, not yet checked by a person. A computer or browser set to a language the app has starts in it, reviewed or not. While a language is unreviewed, every drafted message is shown; once it is signed off, only the messages reviewed against today's English are.

- **Pick it:** open Settings (⌘, on a Mac, Ctrl+, elsewhere), General › Language, pick your language and press **Restart now**. The Welcome window and the web edition's first card have the same picker.
- **Desktop, for one launch:** start Konjugate with `--lang=de`, for example `open -a Konjugate --args --lang=de` on a Mac, `Konjugate.exe --lang=de` on Windows, `konjugate --lang=de` on Linux, or `npm start -- --lang=de` from a checkout. The next plain launch is back in the language picked.
- **Web edition, for one visit:** add `?lang=de` to the address.

To see the scenarios' screens in your language, `KONJUGATE_INTERACTION_LANG=de node scripts/runInteractionTests.mjs` keeps a screenshot of each in `out/interaction-de/`, with a report of anything cut off or overlapping.

To find words not yet in any catalog, open the app with `--lang=x-dot` (`?lang=x-dot` on the web): every message is a single "·", so any word still on screen is English the catalog does not hold. `npm run test:interaction:pseudo` runs the scenarios in it as well as in `en-XA` and `ja-XA`, and `out/interaction-pseudo.md` puts the three side by side.

The app's words are set when a window opens, so a change applies from the restart (on the web, the reload). Your language shows only where its words have been moved into the catalog; the rest of the app is still in English, and the check's table says how much that is.

## Writing a message

A message is [ICU MessageFormat](https://unicode-org.github.io/icu/userguide/format_parse/messages/), the format translation tools know. Keep every part in braces as it is, only moving it where the sentence needs it:

- `{name}` is a value put in (a node's name, a number as Konjugate writes it).
- `{count, number}` is a number written your language's way (`1.234,5`).
- `{count, plural, one {# state} other {# states}}` picks a form by the number; `#` is the number. Write the cases your language has: German has `one` and `other`, French, Spanish, Italian and Portuguese also `many`, Chinese, Japanese and Korean only `other`. The check says which a message lacks. `=0 {…}` is for exactly zero.
- `{kind, select, rate {…} update {…} other {…}}` picks by a word; translate inside the cases, never the case names.
- An apostrophe is written as it is; `'{'` is a literal brace.

Keep numbers in examples as the English has them where the note says so (fields take `1.5` or `1,5` in every language). Units, symbols, equations and names stay as they are.

## The glossary

Before anything is translated, your language's word for each core term is decided. The terms come as a questionnaire, one per language ([German](translationGlossary/de.md), [Simplified Chinese](translationGlossary/zh-Hans.md), [Japanese](translationGlossary/ja.md), [Spanish](translationGlossary/es.md), [Portuguese (Brazil)](translationGlossary/pt-BR.md), [French](translationGlossary/fr.md), [Korean](translationGlossary/ko.md), [Italian](translationGlossary/it.md)): each term's meaning and where it appears, two or three candidate words with sources showing how comparable engineering software and standards say it, a recommendation, and a field for your choice. Your answers go into `glossary.json`: a word, or `"keep"` to keep the English (as `FMU` is kept). Once decided, the check reports any message using the English term whose translation does not use your word, so the app says one thing one way throughout.

## Checking

```sh
node scripts/checkTranslations.mjs           # a table per language, and any errors
node scripts/checkTranslations.mjs --keys    # also the keys missing and stale, by name
```

Errors stop the tests (`npm test` runs the same check): a message that does not parse, a translation that drops or adds a `{value}`, a plural without your language's cases, a key English does not have, a glossary word not kept, a key in a file other than its area's or in two files. The table counts, for each language, the messages reviewed, not yet reviewed (drafted), stale (reviewed against an English that has since changed) and missing (shown in English).

## Translating with an agent

The drafts are an agent's, made message by message with what it needs to translate each in context, then checked; people read the result in the app. `scripts/translateLocale.mjs` gathers the work, checks it and puts it in:

```sh
node scripts/translateLocale.mjs prepare fr   # the drafts, out/translation/fr/<area>.json, and README.md, the procedure
node scripts/translateLocale.mjs check fr     # what is wrong in them, and what is left
node scripts/translateLocale.mjs apply fr     # into src/locales/fr/, once the check has no errors
```

`prepare` lists each message missing in the language, or drafted or reviewed against an English that has since changed (with the translation it had), area by area. Each comes with its English, its note from `en/<area>.context.json`, the room it has (a limit its note gives, or a short label's usual room), the plural cases the language needs, the glossary's word for each term it names (decided in `glossary.json`, else your choice or the recommendation in your language's questionnaire), and where the code uses it, to read what is around it on screen. The agent fills in each translation and its back translation (the translation put back into English without looking at the English), and runs `check` until it has no errors: every `{value}`, plural and select kept, every plural case there, a decided glossary word used, a limit kept; a recommended word not used, a label longer than usual or a missing back translation is a warning. `apply` refuses while there are errors; otherwise it writes each translation into its area's file, the English each was drafted from into `fr.drafted.json` (so a change to that English is found the next time), and `out/translation/fr/backTranslation.md`, the messages most worth comparing with their back translation: those with a plural or a select, those naming a glossary term, the longest and a sample of the rest.

Then the screens: `node scripts/runPseudoInteractionTests.mjs fr x-dot` runs the interaction scenarios in French and in x-dot (every message one "·", so any words left there are not translatable yet), keeps a screenshot of every window, and writes `out/interaction-skim-fr.md`, every scenario's screenshots in both side by side with what was found cut off or overlapping. The agent fixes what it shows, and that report is where you start skimming.

## Skimming and signing off

Use the app in your language for a while: the main window, Settings, the Welcome window, a model's cards, a run. Note anything wrong, unclear, cut off or out of place, with where you saw it; the agent fixes it and you look again. When you are content:

```sh
node scripts/checkTranslations.mjs --sign-off de
```

records each German message as reviewed against today's English. Then set `"reviewed": true` for the language in `languages.json`; from that release the picker no longer marks it unreviewed. A message added or changed in English later shows in English until it is reviewed and signed off again; the table counts them, so nothing goes stale unseen.

## The README

The README is translated too: `ReadMe.md` at the root is the English, the one GitHub shows, and `readme/ReadMe.<code>.md` is each other language's, with a line of languages at the top of every version to move between them. Do not edit `readme/ReadMe.<code>.md`; `scripts/readmeTranslations.mjs` makes it from two files:

| File | What it is |
| --- | --- |
| `readme/translations/<code>.md` | The translation, section by section. Each section opens with `<!-- section: <id> -->`, the id of the English section it translates: `intro` for everything above the first `## ` heading, else the heading in lower case with hyphens (`how-it-works`, `papers-rebuilt`). Write it as `ReadMe.md` is written, with links relative to the root; the script rewrites them for `readme/` and points the tour at the language's own GIF. |
| `readme/translations/<code>.json` | `behind`, the one-line notice shown while the translation is behind the English, its link written as `ReadMe.md`; `tour`, the tour animation's captions; `drafted`, the fingerprint of the English each section and the captions were translated from. |

Translate the prose, the headings, the alt texts and the badge labels (a label is in the badge's address, percent-encoded). Keep as the English has them: code blocks, maths, link targets, product and document names, and numbers other than how decimals are written. A language not yet signed off is marked with the app's own word for unreviewed, read from its catalog.

```sh
node scripts/readmeTranslations.mjs                 # writes every readme/ReadMe.<code>.md and the root's line of languages
node scripts/readmeTranslations.mjs --drafted fr    # records fr as translated from today's English (or name sections: --drafted fr intro tour)
node scripts/readmeTranslations.mjs --check         # says what is out of date, writing nothing
```

When `ReadMe.md` changes, run the script: every translation whose section has changed shows the notice that it may be behind, linking to the English, and a section it lacks is shown in English, until it is translated again and recorded with `--drafted`. `npm test` fails while a README version is not as the script makes it, and `checkTranslations.mjs` lists, per language, the sections behind. The tour is `assets/ForReadme/konjugateTour.<code>.webp`, recorded with the app in that language and the captions from `tour`: `npm run generate:readmeTour -- --lang fr` (or `--lang all`), which drives the app off the screen.

## Keeping in step

English changes with the app. Run the check before each release, review what it lists as stale or not yet reviewed, and sign off again. A language never shows a blank or a key: whatever it lacks is shown in English.
