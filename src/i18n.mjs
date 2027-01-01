/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The app's words in the person's language (docs/proposals/i18n.md). Messages are kept in one catalog per language, split
// by area into src/locales/<code>/<area>.json (the areas and the key prefixes each holds: src/locales/areas.json), each a flat
// object from a key to an ICU MessageFormat message; a language's catalog is its area files merged. English is the source,
// and a key a language does not have yet shows its English. No DOM and no Node, so the same module serves every window, the main
// process, the web edition, workers and the tests.
//
// The formatter is Konjugate's own, for the part of ICU MessageFormat the catalogs use: {name}; {name, number} with
// integer or percent; {name, date} and {name, time} with short, medium, long or full; {name, plural, …} and
// {name, selectordinal, …} with an offset, =N cases and #; {name, select, …}; and apostrophe quoting. Anything else is
// refused by parseMessage, and scripts/checkTranslations.mjs parses every message, so a catalog never holds what this
// cannot format.

import englishApp from './locales/en/app.json' with { type: 'json' };
import englishCanvas from './locales/en/canvas.json' with { type: 'json' };
import englishCards from './locales/en/cards.json' with { type: 'json' };
import englishLibrary from './locales/en/library.json' with { type: 'json' };
import englishDialogs from './locales/en/dialogs.json' with { type: 'json' };
import englishRun from './locales/en/run.json' with { type: 'json' };
import englishResults from './locales/en/results.json' with { type: 'json' };
import englishTuning from './locales/en/tuning.json' with { type: 'json' };
import englishTwin from './locales/en/twin.json' with { type: 'json' };
import englishAssistant from './locales/en/assistant.json' with { type: 'json' };
import englishSettings from './locales/en/settings.json' with { type: 'json' };
import englishCode from './locales/en/code.json' with { type: 'json' };
import englishFmi from './locales/en/fmi.json' with { type: 'json' };
import englishExtensions from './locales/en/extensions.json' with { type: 'json' };
import englishControls from './locales/en/controls.json' with { type: 'json' };
import englishWeb from './locales/en/web.json' with { type: 'json' };
import englishEngine from './locales/en/engine.json' with { type: 'json' };
import englishTutorials from './locales/en/tutorials.json' with { type: 'json' };
import englishExamples from './locales/en/examples.json' with { type: 'json' };
import languageList from './locales/languages.json' with { type: 'json' };
import { createMd5 } from './md5.mjs';
import { pseudoCatalog, pseudoLanguages } from './pseudoLanguages.mjs';

// The areas a catalog is split into, each one file (src/locales/areas.json says which key prefixes each holds; a key's prefix
// names its area, so scripts/checkTranslations.mjs finds a key in the wrong file, and these imports must list every area).
const englishAreas = {
    app: englishApp,
    canvas: englishCanvas,
    cards: englishCards,
    library: englishLibrary,
    dialogs: englishDialogs,
    run: englishRun,
    results: englishResults,
    tuning: englishTuning,
    twin: englishTwin,
    assistant: englishAssistant,
    settings: englishSettings,
    code: englishCode,
    fmi: englishFmi,
    extensions: englishExtensions,
    controls: englishControls,
    web: englishWeb,
    engine: englishEngine,
    tutorials: englishTutorials,
    examples: englishExamples
};
export const catalogAreas = Object.freeze(Object.keys(englishAreas));
// English, the source: every area's messages in one object.
export const english = Object.freeze(Object.assign({}, ...Object.values(englishAreas)));

// The languages the app has, in the order the picker lists them: { code, name (in itself), englishName, reviewed }. A
// language not yet reviewed (translated by an agent, not yet checked by a person) is offered too, labelled unreviewed.
export const languages = Object.freeze(languageList.languages.map((language) => Object.freeze({ ...language })));
export const sourceLanguage = 'en';

// A language by its code: one of the app's, or a pseudo-language (src/pseudoLanguages.mjs), which only --lang or ?lang opens.
export const languageEntry = (code) => languages.find((language) => language.code === code) ?? pseudoLanguages.find((language) => language.code === code) ?? null;

let current = { code: sourceLanguage, messages: english };
const parsedMessages = new Map();

// Use `messages` (that language's catalog, already loaded) for `code` from now on. English needs no catalog.
export function setLanguage(code, messages = null) {
    if (!languageEntry(code)) throw new Error(`Konjugate has no language '${code}'.`);
    current = { code, messages: code === sourceLanguage ? english : (messages ?? {}) };
}

export const currentLanguage = () => current.code;

// The current language's own message for `key`, parsed, or null when its catalog lacks it (t() would show the English): for
// a caller with a better English of its own to fall back on, as the engine's sentences are (src/engineMessages.mjs).
export function ownMessage(key) {
    const own = current.messages[key];
    return typeof own === 'string' ? parsedFor(current.code, key, own) : null;
}
// The locale Intl writes the current language's numbers, dates, lists and plurals in: its own code, or for a pseudo-language
// that is no locale (x-dot) the one it names.
const intlLocale = () => languageEntry(current.code)?.intl ?? current.code;

// The message for `key` in the current language, else in English, formatted with `values`. A key in no catalog gives the
// key itself, so a gap is visible in development and never blank.
// A value that is itself a message (made by messagePart), said in the same language as the message it is part of: an error
// that names "the relationship “Heat loss”" says it in German to a German reader and in English in its own message. Plain
// data, so it travels with a LocalizedError to a window.
export const messagePart = (key, values = {}) => ({ messageKey: key, values });
function withParts(values, say) {
    let resolved = values;
    for (const [name, value] of Object.entries(values ?? {})) {
        if (!value || typeof value !== 'object' || typeof value.messageKey !== 'string') continue;
        if (resolved === values) resolved = { ...values };
        resolved[name] = say(value.messageKey, value.values ?? {});
    }
    return resolved;
}

export function t(key, values = {}) {
    values = withParts(values, t);
    const own = current.messages[key];
    if (typeof own === 'string') return formatParsed(parsedFor(current.code, key, own), values, intlLocale());
    const source = english[key];
    if (typeof source === 'string') return formatParsed(parsedFor(sourceLanguage, key, source), values, sourceLanguage);
    return key;
}

// The message for `key` in language `code` from `messages` (that language's catalog, as shownMessages gives it), else in English: t() for
// a language other than the current one, as the language picker says Restart now in the language it is going to.
export function messageIn(code, messages, key, values = {}) {
    const own = messages?.[key];
    if (typeof own === 'string') return formatParsed(parseMessage(own), values, languageEntry(code)?.intl ?? code);
    return englishText(key, values);
}

// A language's catalog, its area files fetched together and merged, and what of it its reviewer has signed off
// (<code>.sources.json: for each key, the fingerprint of the English it was reviewed against). The same dynamic import serves
// Node, Electron's windows and the web edition.
export async function loadCatalog(code) {
    if (code === sourceLanguage) return { messages: english, sources: {} };
    const entry = languageEntry(code);
    if (!entry) throw new Error(`Konjugate has no language '${code}'.`);
    if (entry.pseudo) return { messages: pseudoCatalog(code, english), sources: {} };
    const [sources, ...areas] = await Promise.all([
        // A language nobody has reviewed has no .sources.json. In the packaged main process, which esbuild bundles, importing a
        // file the bundle lacks throws at once rather than rejecting, so the import is made inside a promise for .catch to see it.
        Promise.resolve().then(() => import(`./locales/${code}.sources.json`, { with: { type: 'json' } })).then((module) => module.default).catch(() => ({})),
        ...catalogAreas.map((area) => import(`./locales/${code}/${area}.json`, { with: { type: 'json' } }).then((module) => module.default))
    ]);
    return { messages: Object.assign({}, ...areas), sources };
}

export const englishHash = (text) => createMd5().update(new TextEncoder().encode(text)).digest();

// The messages to show: in a reviewed language, only those reviewed against today's English, so a message added or changed
// since the sign-off shows its English until it is reviewed; in a language not yet reviewed (labelled so in the picker),
// every message it has.
export function shownMessages(code, { messages, sources }, { unreviewed = false } = {}) {
    if (code === sourceLanguage || unreviewed) return messages;
    return Object.fromEntries(Object.entries(messages).filter(([key]) => typeof english[key] === 'string' && sources[key] === englishHash(english[key])));
}

// Loads `code`'s catalog and uses it from now on; the messages used, for handing to a window.
export async function useLanguage(code, { unreviewed = false } = {}) {
    const messages = shownMessages(code, await loadCatalog(code), { unreviewed });
    setLanguage(code, messages);
    return messages;
}

// The words of a page's HTML in the current language: an element with data-i18n naming a key gets the message as its text (its
// one run of text, when it also holds elements such as an icon, or its words around them when the message places them
// with <0>…</0>), and data-i18n-attr (title:key;aria-label:key) sets those
// attributes. The HTML keeps its English, so a key with no message changes nothing. `root` is a document or an element.
export function translateTree(root) {
    for (const element of root.querySelectorAll('[data-i18n]')) setOwnText(element, t(element.getAttribute('data-i18n')));
    for (const element of root.querySelectorAll('[data-i18n-attr]')) {
        for (const pair of element.getAttribute('data-i18n-attr').split(';')) {
            const [name, key] = pair.split(':').map((part) => part.trim());
            if (name && key) element.setAttribute(name, t(key));
        }
    }
}

// A message for an element that holds others may place them: <0>…</0> is its first child element, <1>…</1> its second,
// each given the words between the tags as its text (never read as HTML), so a sentence with a <strong> or <code> inside
// keeps its own word order in every language. A child the message does not place is left out.
const placedChild = /<(\d+)>([\s\S]*?)<\/\1>/g;

function setOwnText(element, text) {
    if (!element.children.length) {
        element.textContent = text;
        return;
    }
    if (/<\d+>/.test(text)) {
        const children = [...element.children];
        const nodes = [];
        let end = 0;
        for (const match of text.matchAll(placedChild)) {
            if (match.index > end) nodes.push(text.slice(end, match.index));
            const child = children[Number(match[1])];
            if (child) {
                child.textContent = match[2];
                nodes.push(child);
            }
            end = match.index + match[0].length;
        }
        if (end < text.length) nodes.push(text.slice(end));
        element.replaceChildren(...nodes);
        return;
    }
    const run = [...element.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
    if (run) run.data = `${/^\s*/.exec(run.data)[0]}${text}${/\s*$/.exec(run.data)[0]}`;
}

// The English of `key`, whatever language is in use: for what Konjugate writes for itself (logs, bug reports) and for an
// error's own message.
export function englishText(key, values = {}) {
    values = withParts(values, englishText);
    const source = english[key];
    return typeof source === 'string' ? formatParsed(parsedFor(sourceLanguage, key, source), values, sourceLanguage) : key;
}

function parsedFor(code, key, text) {
    const cacheKey = `${code}\u0000${key}`;
    let parsed = parsedMessages.get(cacheKey);
    if (!parsed) {
        parsed = parseMessage(text);
        parsedMessages.set(cacheKey, parsed);
    }
    return parsed;
}

// An error the person reads in their language: its `message` stays English (logs, bug reports, the CLI and tests read
// it), and the UI shows t(error.key, error.values) through localizedMessage().
export class LocalizedError extends Error {
    constructor(key, values = {}, options = undefined) {
        super(englishText(key, values), options);
        this.name = 'LocalizedError';
        this.key = key;
        this.values = values;
    }
}

// An error thrown in the main process reaches a window as its message alone: Electron passes nothing else of it across IPC, and
// the preload's contextBridge nothing else of an error either. So a LocalizedError on its way to a window carries its key and
// values at the end of its message (errorForWindow, used for every handler in src/main.mjs), and localizedMessage reads them
// back. Electron's own "Error invoking remote method 'channel': Error: " is taken off too.
const carriedKey = /\s*⟦i18n (\{.*\})⟧$/s;
const remotePrefix = /^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/;

export function errorForWindow(error) {
    if (!(error?.key && typeof error.key === 'string')) return error;
    const sent = new Error(`${error.message} ⟦i18n ${JSON.stringify({ key: error.key, values: error.values ?? {} })}⟧`, { cause: error });
    if (error.code) sent.code = error.code;
    return sent;
}

// The key and values a LocalizedError carries, wherever it was thrown (in this window or across IPC), or null: for an action offered beside
// its message, which needs to know which message it is and what it is about.
export function localizedKey(error) {
    if (error?.key && typeof error.key === 'string') return { key: error.key, values: error.values ?? {} };
    const carried = carriedKey.exec(String(error?.message ?? error ?? ''));
    if (!carried) return null;
    try {
        const { key, values } = JSON.parse(carried[1]);
        return typeof key === 'string' ? { key, values: values ?? {} } : null;
    } catch {
        return null;
    }
}

// What an error says to the person: a LocalizedError's message in their language, wherever it was thrown; any other
// error's message as it is, without Electron's prefix.
export function localizedMessage(error) {
    if (error?.key && typeof error.key === 'string') return t(error.key, error.values ?? {});
    const text = String(error?.message ?? error ?? '').replace(remotePrefix, '');
    const carried = carriedKey.exec(text);
    if (!carried) return text;
    try {
        const { key, values } = JSON.parse(carried[1]);
        const shown = typeof key === 'string' ? t(key, values ?? {}) : key;
        if (shown !== key) return shown;
    } catch {
        // Not a key after all, or one this window does not know: the English message, without the tail.
    }
    return text.slice(0, carried.index);
}

// ---- Choosing a language ------------------------------------------------------------------------------------------------

// The app's language for a list of BCP 47 tags in order of preference (the system's or the browser's): the first one
// Konjugate has, by language and then script or region; null when none matches. Simplified Chinese is zh-Hans,
// zh-CN or zh-SG; Traditional Chinese (zh-Hant, zh-TW, zh-HK, zh-MO) has no match, since Simplified does not serve its
// readers. Any Portuguese is Brazilian Portuguese. `codes` are the languages to choose from.
export function matchLanguage(preferred, codes = languages.map((language) => language.code)) {
    const available = new Set(codes);
    for (const tag of preferred ?? []) {
        const code = languageForTag(tag);
        if (code && available.has(code)) return code;
    }
    return null;
}

function languageForTag(tag) {
    let locale;
    try {
        locale = new Intl.Locale(String(tag).replace(/_/g, '-')).maximize();
    } catch {
        return null;
    }
    if (locale.language === 'zh') return locale.script === 'Hans' ? 'zh-Hans' : null;
    if (locale.language === 'pt') return 'pt-BR';
    return locale.language;
}

// ---- Lists --------------------------------------------------------------------------------------------------------------

// Words listed with "and" in the current language: "A, B and C", „A, B und C“ (or, with 'disjunction', with "or"). English as Konjugate
// has always written it, without a comma before "and".
export function formatList(items, type = 'conjunction') {
    const locale = current.code === sourceLanguage || current.code === 'en-XA' ? 'en-GB' : current.code === 'ja-XA' ? 'ja' : intlLocale();
    return new Intl.ListFormat(locale, { type }).format(items.map(String));
}

// The language's separator between items of a list with no "and" (", "; "、" in Japanese).
export const listSeparator = () => t('common.listSeparator');

// Items listed with only the language's separator between them: "2 in, 1 out".
export const joinList = (items) => items.join(listSeparator());

// ---- Numbers and dates --------------------------------------------------------------------------------------------------

// A number in a sentence or a read-only display, in the current language's way (1.234,5 in German). Fields, equations,
// code, files and exports keep the dot and never come through here.
export function formatNumber(value, options = {}) {
    return new Intl.NumberFormat(intlLocale(), options).format(value);
}

// A number with every digit it has, as JavaScript writes it ("1.5e-7", "-273.15"), with the language's decimal separator ("-273,15"
// in German): for a field, where a person edits the value and rounding would change it. A value only shown goes through
// displayNumber (src/renderer/valueFormat.mjs, docs/proposals/numberDisplay.md).
export function formatExactNumber(value) {
    return String(value).replace('.', decimalSeparator());
}

// The current language's decimal separator: "." in English, "," in German.
export function decimalSeparator() {
    return new Intl.NumberFormat(intlLocale()).formatToParts(1.5).find((part) => part.type === 'decimal')?.value ?? '.';
}

// A date and time, a date, or a time shown to the person, in the current language's way. With no options, as
// toLocaleString(), toLocaleDateString() and toLocaleTimeString() write them.
const dateParts = { year: 'numeric', month: 'numeric', day: 'numeric' };
const timeParts = { hour: 'numeric', minute: 'numeric', second: 'numeric' };
export function formatDateTime(value, options = { ...dateParts, ...timeParts }) {
    return new Intl.DateTimeFormat(intlLocale(), options).format(value instanceof Date ? value : new Date(value));
}
export const formatDate = (value, options = dateParts) => formatDateTime(value, options);
export const formatTime = (value, options = timeParts) => formatDateTime(value, options);

// A number a person typed: a dot or a comma as the decimal separator, in any language, and never a grouping separator.
// NaN for anything else, including text with both a dot and a comma, so a caller refuses it rather than guessing.
export function parseNumberInput(text) {
    const typed = String(text ?? '').trim();
    if (!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(typed)) return Number.NaN;
    return Number(typed.replace(',', '.'));
}

// ---- The formatter -----------------------------------------------------------------------------------------------------

const pluralKinds = new Set(['plural', 'selectordinal']);
const numberStyles = new Map([['integer', { maximumFractionDigits: 0 }], ['percent', { style: 'percent' }]]);
const dateStyles = new Set(['short', 'medium', 'long', 'full']);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

class MessageSyntaxError extends Error {
    constructor(problem, text, at) {
        super(`${problem} at character ${at} of "${text}".`);
        this.name = 'MessageSyntaxError';
    }
}

// A message's parts: strings and { kind, name, … } arguments; '#' inside a plural is { kind: 'pound' }. Throws a
// MessageSyntaxError naming the place for anything outside the subset above.
export function parseMessage(text) {
    const source = String(text);
    let position = 0;

    const fail = (problem) => { throw new MessageSyntaxError(problem, source, position); };
    const skipSpace = () => { while (position < source.length && /\s/.test(source[position])) position++; };
    const readWord = () => {
        skipSpace();
        const start = position;
        while (position < source.length && /[^\s{},]/.test(source[position])) position++;
        return source.slice(start, position);
    };
    const expect = (character) => {
        skipSpace();
        if (source[position] !== character) fail(`Expected '${character}'`);
        position++;
    };

    function readParts(inPlural, nested) {
        const parts = [];
        let textRun = '';
        const flush = () => { if (textRun) parts.push(textRun); textRun = ''; };
        while (position < source.length) {
            const character = source[position];
            if (character === "'") {
                const next = source[position + 1];
                if (next === "'") { textRun += "'"; position += 2; continue; }
                if (next === '{' || next === '}' || (inPlural && next === '#')) {
                    // A quoted run, to the next lone apostrophe; '' inside it is one apostrophe.
                    let cursor = position + 1;
                    for (;;) {
                        const end = source.indexOf("'", cursor);
                        if (end < 0) { position = source.length; fail('An unclosed quote'); }
                        textRun += source.slice(cursor, end);
                        if (source[end + 1] === "'") { textRun += "'"; cursor = end + 2; continue; }
                        position = end + 1;
                        break;
                    }
                    continue;
                }
                textRun += "'";
                position++;
                continue;
            }
            if (character === '{') { flush(); parts.push(readArgument()); continue; }
            if (character === '}') {
                if (!nested) fail("An unmatched '}'");
                break;
            }
            if (character === '#' && inPlural) { flush(); parts.push({ kind: 'pound' }); position++; continue; }
            textRun += character;
            position++;
        }
        flush();
        return parts;
    }

    function readOptions(kind) {
        const options = {};
        let offset = 0;
        for (;;) {
            skipSpace();
            if (source[position] === '}') break;
            if (position >= source.length) fail('An unclosed argument');
            const selector = readWord();
            if (!selector) fail('Expected a case');
            if (selector.startsWith('offset:')) {
                if (!pluralKinds.has(kind)) fail('An offset outside a plural');
                offset = Number(selector.slice('offset:'.length));
                if (!Number.isInteger(offset) || offset < 0) fail('An offset that is not a whole number');
                continue;
            }
            if (Object.hasOwn(options, selector)) fail(`The case '${selector}' twice`);
            if (pluralKinds.has(kind) && !/^(=\d+|zero|one|two|few|many|other)$/.test(selector)) fail(`'${selector}' is not a plural case`);
            if (kind === 'select' && !identifier.test(selector) && !/^[A-Za-z0-9_-]+$/.test(selector)) fail(`'${selector}' is not a select case`);
            expect('{');
            options[selector] = readParts(pluralKinds.has(kind), true);
            expect('}');
        }
        if (!Object.hasOwn(options, 'other')) fail(`A ${kind} without an 'other' case`);
        return { options, offset };
    }

    function readArgument() {
        position++; // '{'
        const name = readWord();
        if (!identifier.test(name)) fail(`'${name}' is not an argument name`);
        skipSpace();
        if (position >= source.length) fail('An unclosed argument');
        if (source[position] === '}') { position++; return { kind: 'argument', name }; }
        expect(',');
        const kind = readWord();
        skipSpace();
        if (kind === 'number' || kind === 'date' || kind === 'time') {
            let style = null;
            if (source[position] === ',') {
                position++;
                style = readWord();
                if (kind === 'number' ? !numberStyles.has(style) : !dateStyles.has(style)) fail(`'${style}' is not a ${kind} style`);
            }
            expect('}');
            return { kind, name, style };
        }
        if (kind === 'plural' || kind === 'selectordinal' || kind === 'select') {
            expect(',');
            const { options, offset } = readOptions(kind);
            expect('}');
            return { kind, name, options, offset };
        }
        return fail(`'${kind}' is not an argument type`);
    }

    const parts = readParts(false, false);
    if (position < source.length) fail("An unmatched '}'");
    return parts;
}

// The arguments a message uses, each with its type (argument, number, date, time, plural, selectordinal, select), and its
// plural and select cases: for checking that a translation keeps what the English has.
export function messageArguments(parts, found = new Map()) {
    for (const part of parts) {
        if (typeof part === 'string' || part.kind === 'pound') continue;
        const kinds = found.get(part.name) ?? new Set();
        kinds.add(part.kind);
        found.set(part.name, kinds);
        for (const option of Object.values(part.options ?? {})) messageArguments(option, found);
    }
    return found;
}

const pluralRules = new Map();
function pluralCategory(locale, type, value) {
    const cacheKey = `${locale}\u0000${type}`;
    let rules = pluralRules.get(cacheKey);
    if (!rules) {
        rules = new Intl.PluralRules(locale, { type });
        pluralRules.set(cacheKey, rules);
    }
    return rules.select(value);
}

function formatParsed(parts, values, locale, pound = null) {
    let out = '';
    for (const part of parts) {
        if (typeof part === 'string') { out += part; continue; }
        if (part.kind === 'pound') { out += pound === null ? '#' : new Intl.NumberFormat(locale).format(pound); continue; }
        const value = values?.[part.name];
        if (value === undefined) { out += `{${part.name}}`; continue; }
        switch (part.kind) {
            case 'argument': out += String(value); break;
            case 'number': out += new Intl.NumberFormat(locale, numberStyles.get(part.style) ?? {}).format(value); break;
            case 'date': out += new Intl.DateTimeFormat(locale, { dateStyle: part.style ?? 'medium' }).format(new Date(value)); break;
            case 'time': out += new Intl.DateTimeFormat(locale, { timeStyle: part.style ?? 'medium' }).format(new Date(value)); break;
            case 'select': out += formatParsed(part.options[String(value)] ?? part.options.other, values, locale, pound); break;
            default: {
                const number = Number(value);
                const exact = part.options[`=${number}`];
                const shown = number - part.offset;
                const chosen = exact ?? part.options[pluralCategory(locale, part.kind === 'plural' ? 'cardinal' : 'ordinal', shown)] ?? part.options.other;
                out += formatParsed(chosen, values, locale, shown);
            }
        }
    }
    return out;
}

// One message's text formatted in `locale`: for the checks and tests, which format messages outside the catalogs.
export const formatMessage = (text, values = {}, locale = sourceLanguage) => formatParsed(parseMessage(text), values, locale);
