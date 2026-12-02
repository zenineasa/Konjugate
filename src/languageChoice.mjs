/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Which language the app speaks (docs/proposals/i18n.md, "Decisions"): the one the person picked, else the first of the
// system's (the browser's, on the web) the app has, else English. Every language is offered in the picker; one not yet
// reviewed (translated by an agent, not yet checked by a person) is labelled so there, and is used all the same, by a
// pick or by the system's language. A reviewer can also open one for a launch or a visit: --lang=de on the
// desktop's command line, ?lang=de in the web edition's address (docs/translating.md). No DOM and no Node: the main
// process and the web edition share it.

import { languageEntry, languages, matchLanguage, sourceLanguage } from './i18n.mjs';

// The language a command line asks for: --lang=de or --lang de; null when none, or one the app does not have.
export function languageArgument(argv = []) {
    for (let index = 0; index < argv.length; index++) {
        const argument = String(argv[index]);
        const code = argument.startsWith('--lang=') ? argument.slice('--lang='.length) : argument === '--lang' ? argv[index + 1] : null;
        if (code !== null && code !== undefined) return languageEntry(code) ? code : null;
    }
    return null;
}

// The command line without its --lang, for a restart that should take the language picked.
export function withoutLanguageArgument(argv = []) {
    const kept = [];
    for (let index = 0; index < argv.length; index++) {
        if (String(argv[index]).startsWith('--lang=')) continue;
        if (argv[index] === '--lang') { index++; continue; }
        kept.push(argv[index]);
    }
    return kept;
}

// { code, unreviewed, how, chosen, systemCode }: the language to use and why ('argument', 'chosen' or 'system'), and
// whether it is not yet reviewed (then every drafted message is shown, src/i18n.mjs shownMessages). `forced` is the --lang
// or ?lang asked for, `chosen` the picked language or null, `preferred` the system's or the browser's languages in order.
export function resolveLanguage({ forced = null, chosen = null, preferred = [] } = {}) {
    const systemCode = matchLanguage(preferred, languages.map((language) => language.code)) ?? sourceLanguage;
    const use = (code, how) => ({ code, unreviewed: !languageEntry(code).reviewed, how, chosen, systemCode });
    if (forced && languageEntry(forced)) return use(forced, 'argument');
    if (chosen && languageEntry(chosen)) return use(chosen, 'chosen');
    return use(systemCode, 'system');
}

// How the picker names a language: its English name with its own beside it, "German (Deutsch)", so it is found whatever
// language the app is in; English alone as "English".
export const pickerName = (language) => (language.name === language.englishName ? language.englishName : `${language.englishName} (${language.name})`);

// Every language, each { code, name, englishName, reviewed, label }, in languages.json's order.
export const pickerLanguages = () => languages.map((language) => ({ ...language, label: pickerName(language) }));
