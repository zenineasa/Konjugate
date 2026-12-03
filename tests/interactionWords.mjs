/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The app's words in the language the interaction scenarios run in (tests/interactionLanguage.mjs), so a check of what a
// person reads holds in every language: tr(key, values) is the message as the app shows it there, an unreviewed language's
// drafts included as the app includes them, and English when the scenarios run in English. trIn(key, values) is the same
// words as a string literal for code run in a page. A check of a state or a count rather than of words reads the attribute
// the app sets beside the words (data-count, data-state, ...) instead.

import { languageEntry, t, useLanguage } from '../src/i18n.mjs';
import { interactionLanguage } from './interactionLanguage.mjs';

await useLanguage(interactionLanguage, { unreviewed: !languageEntry(interactionLanguage)?.reviewed });

export const tr = (key, values = {}) => t(key, values);
export const trIn = (key, values = {}) => JSON.stringify(t(key, values));

// A message with some of its values unknown to the check: each value given as ANY matches any text there. trPattern gives
// a RegExp for the whole message; trPatternIn the same as code for a page.
export const ANY = '\uE000';
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternSource = (key, values) => `^${escaped(t(key, values)).split(ANY).join('[\\s\\S]*?')}$`;
export const trPattern = (key, values = {}) => new RegExp(patternSource(key, values));
export const trPatternIn = (key, values = {}) => `new RegExp(${JSON.stringify(patternSource(key, values))})`;
