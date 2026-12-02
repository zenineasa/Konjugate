---
type: Guide
title: Translating Konjugate
description: For a reviewer or translator of one of Konjugate's languages - the files, how a message is written, the glossary, the check that keeps the catalogs in order, signing a language off so the picker offers it, and keeping it in step with the English.
tags: [i18n, localization, translation, contributing]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Translating Konjugate

Konjugate's own words are kept in one catalog per language in `src/locales/`, English being the source ([Konjugate in nine languages](proposals/i18n.md)). This guide is for the person who reviews a language: a native speaker who knows the engineering, reading a machine draft and making it right.

## The files

| File | What it is |
| --- | --- |
| `src/locales/en.json` | Every message in English, by key. The source; translations follow it. |
| `src/locales/en.context.json` | A note for a key whose English alone is unclear: where it appears, what must stay as it is. |
| `src/locales/<code>.json` | The same keys in one language (`de.json` is German). A key it does not have is shown in English. |
| `src/locales/<code>.sources.json` | What has been reviewed: for each key, a fingerprint of the English it was reviewed against. Written by the sign-off below, never by hand. |
| `src/locales/languages.json` | Each language's code, its name in itself, its name in English, and `reviewed`, which puts it in the language picker. |
| `src/locales/glossary.json` | Konjugate's own terms (node, relationship, state, Rate, Update, settle, …), what each means, and the word each language uses. |

## Writing a message

A message is [ICU MessageFormat](https://unicode-org.github.io/icu/userguide/format_parse/messages/), the format translation tools know. Keep every part in braces as it is, only moving it where the sentence needs it:

- `{name}` is a value put in (a node's name, a number as Konjugate writes it).
- `{count, number}` is a number written your language's way (`1.234,5`).
- `{count, plural, one {# state} other {# states}}` picks a form by the number; `#` is the number. Write the cases your language has: German has `one` and `other`, French, Spanish, Italian and Portuguese also `many`, Chinese, Japanese and Korean only `other`. The check says which a message lacks. `=0 {…}` is for exactly zero.
- `{kind, select, rate {…} update {…} other {…}}` picks by a word; translate inside the cases, never the case names.
- An apostrophe is written as it is; `'{'` is a literal brace.

Keep numbers in examples as the English has them where the note says so (fields take `1.5` or `1,5` in every language). Units, symbols, equations and names stay as they are.

## The glossary

Before reviewing, decide your language's word for each term in `glossary.json`: a word, or `"keep"` to keep the English (as `FMU` is kept). Once decided, the check reports any message using the English term whose translation does not use your word, so the app says one thing one way throughout.

## Checking

```sh
node scripts/checkTranslations.mjs           # a table per language, and any errors
node scripts/checkTranslations.mjs --keys    # also the keys missing and stale, by name
```

Errors stop the tests (`npm test` runs the same check): a message that does not parse, a translation that drops or adds a `{value}`, a plural without your language's cases, a key English does not have, a glossary word not kept. The table counts, for each language, the messages reviewed, not yet reviewed (drafted), stale (reviewed against an English that has since changed) and missing (shown in English).

## Signing off

When you have read every message in place and are content with them:

```sh
node scripts/checkTranslations.mjs --sign-off de
```

records each German message as reviewed against today's English. Then set `"reviewed": true` for the language in `languages.json`; from that release the language picker offers it. A message added or changed in English later shows in English until it is reviewed and signed off again; the table counts them, so nothing goes stale unseen.

## Keeping in step

English changes with the app. Run the check before each release, review what it lists as stale or not yet reviewed, and sign off again. A language never shows a blank or a key: whatever it lacks is shown in English.
