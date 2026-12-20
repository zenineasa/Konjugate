/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The app's words in the language the interaction scenarios run in (tests/interactionLanguage.mjs), so a check of what a
// person reads holds in every language: tr(key, values) is the message as the app shows it there, an unreviewed language's
// drafts included as the app includes them, and English when the scenarios run in English. trIn(key, values) is the same
// words as a string literal for code run in a page. A check of a state or a count rather than of words reads the attribute
// the app sets beside the words (data-count, data-state, ...) instead.

import { formatNumber, languageEntry, t, useLanguage } from '../src/i18n.mjs';
import { interactionLanguage } from './interactionLanguage.mjs';
import { pageLiteral } from './pageLiteral.mjs';

await useLanguage(interactionLanguage, { unreviewed: !languageEntry(interactionLanguage)?.reviewed });

export const tr = (key, values = {}) => t(key, values);
export const trIn = (key, values = {}) => pageLiteral(t(key, values));
// A message that places elements (<0>…</0>, src/i18n.mjs) as its words read on screen: each placed part's own words, or what
// `parts` gives for it by number (a name the app fills in there).
const placed = (text, parts) => text.replace(/<(\d+)>([\s\S]*?)<\/\1>/g, (whole, index, inner) => (index in parts ? parts[index] : inner));
export const trShown = (key, values = {}, parts = {}) => placed(t(key, values), parts);
// A number as the app writes it in that language (0.5 is "0,5" in German).
export const trNumber = (value, options = {}) => formatNumber(value, options);

// A message with some of its values unknown to the check: each value given as ANY matches any text there. trPattern gives
// a RegExp for the whole message, or for the message anywhere in the text with { within: true }; trPatternIn the same as
// code for a page.
export const ANY = '\uE000';
// Words as a RegExp source that matches them as they are.
export const escapeForPattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A value the message names but the check did not give is left as {name}: a mistake in the check, said at once.
// A value given as ANY is formatted as a number no message holds, so a plural or a number takes it like any other, and the
// number, however the language writes it, matches any text.
const anyNumber = 7777777;
const anyNumberWritten = /7[\s.,'\u00a0\u202f]?777[\s.,'\u00a0\u202f]?777/g;
const patternSource = (key, values, within, parts = {}) => {
    const text = placed(t(key, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value === ANY ? anyNumber : value]))), parts).replace(anyNumberWritten, ANY);
    const missing = text.match(/\{[A-Za-z]\w*\}/);
    if (missing) throw new Error(`trPattern('${key}') was given no value for ${missing[0]}: give one, or ANY.`);
    const source = escapeForPattern(text).split(ANY).join('[\\s\\S]*?');
    return within ? source : `^${source}$`;
};
export const trPattern = (key, values = {}, { within = false, parts = {} } = {}) => new RegExp(patternSource(key, values, within, parts));
export const trPatternIn = (key, values = {}, { within = false, parts = {} } = {}) => `new RegExp(${pageLiteral(patternSource(key, values, within, parts))})`;
// A message whose count (the value `name`) is not known to the check: a RegExp for each plural form it may take, the count any number.
// The other words given stand aside while the count is found, so a number in them is not taken for it.
const anyCountSource = (key, values, name, options) => [1, 2, 5].map((count) => {
    const standIns = Object.entries(values).filter(([, value]) => typeof value === 'string' && value !== ANY);
    const marked = { ...values, ...Object.fromEntries(standIns.map(([field], index) => [field, `\uE001${index}\uE001`])), [name]: count };
    let source = patternSource(key, marked, options.within ?? false, options.parts ?? {}).replace(escapeForPattern(formatNumber(count)), '\\d+');
    standIns.forEach(([, value], index) => { source = source.replace(`\uE001${index}\uE001`, escapeForPattern(value)); });
    return `(?:${source})`;
}).join('|');
export const trAnyCount = (key, values, name, options = {}) => new RegExp(anyCountSource(key, values, name, options));
export const trAnyCountIn = (key, values, name, options = {}) => `new RegExp(${pageLiteral(anyCountSource(key, values, name, options))})`;

// The word a pasted copy's name adds to the copied one's (canvas.paste.copyName with no name): "copy", "Kopie", ... so a
// check can tell the original from its copy in any language.
export const copyWord = t('canvas.paste.copyName', { name: '' }).trim();
