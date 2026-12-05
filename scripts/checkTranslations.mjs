#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Checks the catalogs in src/locales/ (docs/proposals/i18n.md, "Keeping in sync"; docs/translating.md) and reports where
// each language stands. Errors fail `npm test` (tests/checkTranslations.test.mjs) and this script's exit code:
//
// - a catalog that is not a flat object of strings, or a message that does not parse (src/i18n.mjs parseMessage);
// - a key in a language that English does not have, or a note in en/<area>.context.json for no key;
// - a key named twice in one object of any file there (JSON.parse would keep the last and say nothing), or in two of a
//   language's area files;
// - a key in an area file other than its prefix's (src/locales/areas.json), a language without a file for every area, a file
//   for no area, or areas.json and src/i18n.mjs's imports naming different areas;
// - a translation whose arguments, or their kinds, differ from the English (a {count, plural} must stay one);
// - a plural without every case Intl.PluralRules gives that language (Japanese has only other, French one, many, other);
// - a message translating a glossary term otherwise than its language's decided word;
// - a key used in code (t('…'), new LocalizedError('…'), data-i18n) that English does not have;
// - a language in languages.json without a catalog, or a catalog not in languages.json.
//
// Each language's catalog is the folder src/locales/<code>/, one file per area (<area>.json), English's notes for translators
// beside its messages (en/<area>.context.json).
//
// Reported, not failing: per language, the keys missing (shown in English), unreviewed (drafted, not yet read by its
// reviewer), stale (reviewed against an English since changed) and reviewed. A key is reviewed when <code>.sources.json
// holds the MD5 of the English it was reviewed against (`--sign-off <code>` writes it for every key the language has).
// <code>.drafted.json holds the MD5 of the English each message was drafted from (scripts/translateLocale.mjs apply), so a
// draft from an English since changed is found to translate again.
//
// The README's translations (readme/, scripts/readmeTranslations.mjs) are reported too: for each language, the sections whose
// English has changed since they were translated, and whether the tour GIF's captions have; a README version not as its sources
// make it is an error here (tests/readmeTranslations.test.mjs fails on it in npm test).
//
// node scripts/checkTranslations.mjs                 the report, and errors if any
// node scripts/checkTranslations.mjs --sign-off de   record every German message as reviewed against today's English

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogAreas, englishHash, messageArguments, parseMessage } from '../src/i18n.mjs';

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');

// The keys a JSON text names twice within one object, at any depth. JSON.parse keeps the last and says nothing, so a key merged
// in twice (a note kept in two places, one of them stale) would go unseen.
export function duplicateKeys(text) {
    const duplicates = [];
    const objects = []; // for each object open, the keys it has named; null for an array
    let index = 0;
    while (index < text.length) {
        const character = text[index];
        if (character === '"') {
            let end = index + 1;
            while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
            const literal = text.slice(index, end + 1);
            index = end + 1;
            let after = index;
            while (/\s/.test(text[after] ?? '')) after += 1;
            const keys = objects.at(-1);
            if (text[after] === ':' && keys) {
                const key = JSON.parse(literal);
                if (keys.has(key)) duplicates.push(key);
                keys.add(key);
            }
            continue;
        }
        if (character === '{') objects.push(new Set());
        else if (character === '[') objects.push(null);
        else if (character === '}' || character === ']') objects.pop();
        index += 1;
    }
    return duplicates;
}

const readJson = async (path, fallback = undefined) => {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
        throw error;
    }
};

const isLanguageCode = (name) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$/.test(name);

// A language's catalog: its area files (<code>/<area>.json, or with `suffix` '.context' English's notes) merged, the file each
// key came from, and the errors found putting them together.
export async function readCatalog(localesDirectory, code, { suffix = '' } = {}) {
    const errors = [];
    const { areas } = await readJson(join(localesDirectory, 'areas.json'));
    const areaOf = new Map(areas.flatMap((area) => area.prefixes.map((prefix) => [prefix, area.name])));
    const messages = {};
    const files = new Map();
    let names = [];
    try {
        names = (await readdir(join(localesDirectory, code))).filter((name) => name.endsWith('.json'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    for (const area of areas) {
        const name = `${area.name}${suffix}.json`;
        const file = `${code}/${name}`;
        if (!names.includes(name)) {
            if (!suffix) errors.push(`${code} has no ${file} (every language has a file for each area in areas.json).`);
            continue;
        }
        const text = await readFile(join(localesDirectory, code, name), 'utf8');
        for (const key of duplicateKeys(text)) errors.push(`${file}: ${key} appears more than once.`);
        const catalog = JSON.parse(text);
        if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
            errors.push(`${file} is not an object of messages.`);
            continue;
        }
        for (const [key, value] of Object.entries(catalog)) {
            if (files.has(key)) errors.push(`${file}: ${key} is in ${files.get(key)} too.`);
            const belongs = areaOf.get(key.split('.')[0]);
            if (belongs !== area.name) {
                errors.push(belongs ? `${file}: ${key} belongs in ${code}/${belongs}${suffix}.json, by its prefix.`
                    : `${file}: ${key}'s prefix ${key.split('.')[0]} is no area's (add it to an area in areas.json).`);
            }
            messages[key] = value;
            files.set(key, file);
        }
    }
    return { messages, files, errors };
}

// Keys the code names literally. A key built at run time cannot be checked here.
const keyUses = [
    /\bt\(\s*['"]([A-Za-z][\w.-]*)['"]/g,
    /\benglishText\(\s*['"]([A-Za-z][\w.-]*)['"]/g,
    /\bLocalizedError\(\s*['"]([A-Za-z][\w.-]*)['"]/g,
    /\bdata-i18n="([A-Za-z][\w.-]*)"/g,
    /\bdata-i18n-attr="([^"]+)"/g
];

async function* codeFiles(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'generated' && entry.name !== 'locales') yield* codeFiles(path);
        } else if (/\.(mjs|cjs|js|html)$/.test(entry.name)) {
            yield path;
        }
    }
}

export async function usedKeys(sourceDirectory = join(rootDirectory, 'src')) {
    const used = new Map();
    for await (const path of codeFiles(sourceDirectory)) {
        const text = await readFile(path, 'utf8');
        for (const pattern of keyUses) {
            for (const match of text.matchAll(pattern)) {
                const keys = pattern.source.includes('i18n-attr') ? match[1].split(';').map((pair) => pair.split(':')[1]?.trim()).filter(Boolean) : [match[1]];
                for (const key of keys) if (!used.has(key)) used.set(key, relative(rootDirectory, path));
            }
        }
    }
    return used;
}

function pluralCases(parts, found = []) {
    for (const part of parts) {
        if (typeof part === 'string' || part.kind === 'pound') continue;
        if (part.kind === 'plural' || part.kind === 'selectordinal') found.push(part);
        for (const option of Object.values(part.options ?? {})) pluralCases(option, found);
    }
    return found;
}

const sameKinds = (a, b) => a.size === b.size && [...a].every((kind) => b.has(kind));

// What is wrong with one translation against its English, as sentences naming the key: the arguments it leaves out, adds or
// uses as another kind, the elements it places (<0>…</0>, src/i18n.mjs), and the plural cases `code` needs that it lacks.
// `parts` and `source`: the translation and the English parsed (parseMessage); `where` says which file.
export function messageProblems(code, key, { text, parts, englishText, source, where = `${code}/` }) {
    const problems = [];
    if (code !== 'en' && source) {
        const own = messageArguments(parts);
        const expected = messageArguments(source);
        for (const [name, kinds] of expected) {
            if (!own.has(name)) problems.push(`${where}: ${key} leaves out {${name}}.`);
            else if (!sameKinds(own.get(name), kinds)) problems.push(`${where}: ${key} uses {${name}} as ${[...own.get(name)].join(', ')}, the English as ${[...kinds].join(', ')}.`);
        }
        for (const name of own.keys()) {
            if (!expected.has(name)) problems.push(`${where}: ${key} has {${name}}, which the English does not.`);
        }
        const placed = (message) => [...message.matchAll(/<(\d+)>[\s\S]*?<\/\1>/g)].map((match) => match[1]).sort().join(', ');
        if (placed(text) !== placed(englishText)) problems.push(`${where}: ${key} places <${placed(text) || 'none'}>, the English <${placed(englishText) || 'none'}>.`);
    }
    const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    const ordinalCategories = new Intl.PluralRules(code, { type: 'ordinal' }).resolvedOptions().pluralCategories;
    for (const plural of pluralCases(parts)) {
        const needed = plural.kind === 'plural' ? categories : ordinalCategories;
        const lacking = needed.filter((category) => !Object.hasOwn(plural.options, category));
        if (lacking.length) problems.push(`${where}: ${key}'s {${plural.name}, ${plural.kind}} has no ${lacking.join(', ')} case.`);
    }
    return problems;
}

// Whether an English message names a glossary term (as a word, in any case).
export const namesTerm = (englishText, term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(englishText);

// The glossary's decided word for `term` in `code`, as the text a translation must contain, or null.
export function glossaryWord(entry, code) {
    const decided = entry[code];
    if (decided === null || decided === undefined) return null;
    return decided === 'keep' ? entry.term : decided;
}

// `importedAreas`: the areas src/i18n.mjs imports English from, which areas.json must name in the same order (null skips this,
// for a catalog that is not the app's).
export async function checkTranslations({ localesDirectory = join(rootDirectory, 'src', 'locales'), sourceDirectory = join(rootDirectory, 'src'), importedAreas = catalogAreas } = {}) {
    const errors = [];
    const { languages } = await readJson(join(localesDirectory, 'languages.json'));
    const glossary = await readJson(join(localesDirectory, 'glossary.json'), { terms: [] });
    for (const name of ['languages.json', 'glossary.json', 'areas.json']) {
        const text = await readFile(join(localesDirectory, name), 'utf8').catch(() => '');
        for (const key of duplicateKeys(text)) errors.push(`${name}: ${key} appears more than once.`);
    }
    const { areas } = await readJson(join(localesDirectory, 'areas.json'));
    const areaNames = areas.map((area) => area.name);
    if (importedAreas && areaNames.join() !== importedAreas.join()) errors.push(`areas.json names the areas ${areaNames.join(', ')}; src/i18n.mjs imports ${importedAreas.join(', ')}.`);
    const prefixes = areas.flatMap((area) => area.prefixes);
    for (const prefix of new Set(prefixes.filter((prefix, index) => prefixes.indexOf(prefix) !== index))) errors.push(`areas.json gives the prefix ${prefix} to more than one area.`);

    const catalogs = new Map();
    const fileOf = new Map(); // `${code}\u0000${key}` → the file it is in, for saying where an error is
    const entries = await readdir(localesDirectory, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.isDirectory()) {
            if (!isLanguageCode(entry.name)) { errors.push(`${entry.name}/ is no language's catalog.`); continue; }
            const code = entry.name;
            const { messages, files, errors: found } = await readCatalog(localesDirectory, code);
            errors.push(...found);
            catalogs.set(code, messages);
            for (const [key, file] of files) fileOf.set(`${code}\u0000${key}`, file);
            const known = new Set(areaNames.flatMap((name) => [`${name}.json`, ...(code === 'en' ? [`${name}.context.json`] : [])]));
            for (const name of await readdir(join(localesDirectory, code))) {
                if (!known.has(name)) errors.push(`${code}/${name} is no area's file (areas.json lists the areas).`);
            }
            if (!languages.some((language) => language.code === code)) errors.push(`${code}/ is a catalog for a language languages.json does not list.`);
        } else if (!['languages.json', 'glossary.json', 'areas.json'].includes(entry.name) && !/^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*\.(sources|drafted)\.json$/.test(entry.name)) {
            errors.push(`${entry.name} is not where a catalog goes: a language's messages are in <code>/<area>.json.`);
        }
    }
    for (const language of languages) {
        if (!catalogs.has(language.code)) errors.push(`languages.json lists ${language.code}, which has no catalog ${language.code}/.`);
    }
    const english = catalogs.get('en') ?? {};
    const { messages: context, files: contextFiles, errors: contextErrors } = await readCatalog(localesDirectory, 'en', { suffix: '.context' });
    errors.push(...contextErrors);
    const where = (code, key) => fileOf.get(`${code}\u0000${key}`) ?? `${code}/`;

    const parsed = new Map();
    for (const [code, catalog] of catalogs) {
        for (const [key, text] of Object.entries(catalog)) {
            if (typeof text !== 'string') { errors.push(`${where(code, key)}: ${key} is not a string.`); continue; }
            if (code !== 'en' && !Object.hasOwn(english, key)) errors.push(`${where(code, key)}: ${key} is not in English.`);
            try {
                parsed.set(`${code}\u0000${key}`, parseMessage(text));
            } catch (error) {
                errors.push(`${where(code, key)}: ${key}: ${error.message}`);
            }
        }
    }
    for (const key of Object.keys(context)) {
        if (!Object.hasOwn(english, key)) errors.push(`${contextFiles.get(key)}: ${key} is a note for no English message.`);
    }

    for (const [code, catalog] of catalogs) {
        for (const [key, text] of Object.entries(catalog)) {
            const parts = parsed.get(`${code}\u0000${key}`);
            if (!parts) continue;
            errors.push(...messageProblems(code, key, { text, parts, englishText: english[key], source: parsed.get(`en\u0000${key}`), where: where(code, key) }));
            if (code !== 'en' && typeof english[key] === 'string') {
                for (const entry of glossary.terms ?? []) {
                    const word = glossaryWord(entry, code);
                    if (!word) continue;
                    if (namesTerm(english[key], entry.term) && !text.toLocaleLowerCase(code).includes(word.toLocaleLowerCase(code))) {
                        errors.push(`${where(code, key)}: ${key} translates "${entry.term}" without the glossary's "${word}".`);
                    }
                }
            }
        }
    }

    for (const [key, file] of await usedKeys(sourceDirectory)) {
        if (!Object.hasOwn(english, key)) errors.push(`${file} uses the key ${key}, which English does not have.`);
    }

    const report = [];
    for (const language of languages) {
        if (language.code === 'en') continue;
        const catalog = catalogs.get(language.code) ?? {};
        const sources = await readJson(join(localesDirectory, `${language.code}.sources.json`), {});
        const row = { code: language.code, reviewedLanguage: Boolean(language.reviewed), total: Object.keys(english).length, missing: [], unreviewed: [], stale: [], reviewed: [] };
        for (const key of Object.keys(english)) {
            if (typeof catalog[key] !== 'string') row.missing.push(key);
            else if (!sources[key]) row.unreviewed.push(key);
            else if (sources[key] !== englishHash(english[key])) row.stale.push(key);
            else row.reviewed.push(key);
        }
        // The English each message was drafted from (scripts/translateLocale.mjs apply): only for messages the language has.
        const drafted = await readJson(join(localesDirectory, `${language.code}.drafted.json`), {});
        for (const [file, hashes] of [['sources', sources], ['drafted', drafted]]) {
            for (const key of Object.keys(hashes)) {
                if (typeof catalog[key] !== 'string') errors.push(`${language.code}.${file}.json: ${key} is not in ${language.code}/.`);
            }
        }
        report.push(row);
    }
    return { errors, report };
}

// Records every message `code` has as reviewed against the English of today.
export async function signOff(code, { localesDirectory = join(rootDirectory, 'src', 'locales') } = {}) {
    const { messages: english } = await readCatalog(localesDirectory, 'en');
    const { messages: catalog } = await readCatalog(localesDirectory, code);
    const sources = Object.fromEntries(Object.keys(catalog).filter((key) => typeof english[key] === 'string').sort().map((key) => [key, englishHash(english[key])]));
    await writeFile(join(localesDirectory, `${code}.sources.json`), `${JSON.stringify(sources, null, 4)}\n`);
    return Object.keys(sources).length;
}

export function reportTable(report) {
    const lines = ['| Language | Messages | Reviewed | Unreviewed | Stale | Missing (shown in English) |', '| --- | ---: | ---: | ---: | ---: | ---: |'];
    for (const row of report) {
        lines.push(`| ${row.code}${row.reviewedLanguage ? '' : ' (unreviewed)'} | ${row.total} | ${row.reviewed.length} | ${row.unreviewed.length} | ${row.stale.length} | ${row.missing.length} |`);
    }
    return lines.join('\n');
}

// The README's translations, a row per language: the sections behind the English (scripts/readmeTranslations.mjs).
export function readmeTable({ sections, translations }) {
    const lines = ['| README | Sections | Behind the English | Tour captions |', '| --- | ---: | --- | --- |'];
    for (const translation of translations) {
        lines.push(`| ${translation.code} | ${sections.length} | ${translation.behind.length ? translation.behind.join(', ') : 'none'} | ${translation.tourBehind ? 'behind' : 'current'} |`);
    }
    return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const signOffAt = process.argv.indexOf('--sign-off');
    if (signOffAt >= 0) {
        const code = process.argv[signOffAt + 1];
        if (!code || code === 'en') {
            console.error('Name the language to sign off, such as --sign-off de.');
            process.exit(2);
        }
        console.log(`Recorded ${await signOff(code)} ${code} messages as reviewed against today's English. Set "reviewed": true for ${code} in src/locales/languages.json so the picker no longer marks it unreviewed.`);
    }
    const { errors, report } = await checkTranslations();
    console.log(reportTable(report));
    const { checkReadmes } = await import('./readmeTranslations.mjs');
    const readmes = await checkReadmes();
    errors.push(...readmes.problems);
    console.log(`\n${readmeTable(readmes.state)}`);
    for (const row of report) {
        for (const [what, keys] of [['stale', row.stale], ['missing', row.missing]]) {
            if (keys.length && process.argv.includes('--keys')) console.log(`\n${row.code} ${what}:\n  ${keys.join('\n  ')}`);
        }
    }
    if (errors.length) {
        console.error(`\n${errors.length} error${errors.length === 1 ? '' : 's'}:\n  ${errors.join('\n  ')}`);
        process.exit(1);
    }
}
