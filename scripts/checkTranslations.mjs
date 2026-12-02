#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Checks the catalogs in src/locales/ (docs/proposals/i18n.md, "Keeping in sync"; docs/translating.md) and reports where
// each language stands. Errors fail `npm test` (tests/checkTranslations.test.mjs) and this script's exit code:
//
// - a catalog that is not a flat object of strings, or a message that does not parse (src/i18n.mjs parseMessage);
// - a key in a language that English does not have, or a note in en.context.json for no key;
// - a key named twice in one object of any file there (JSON.parse would keep the last and say nothing);
// - a translation whose arguments, or their kinds, differ from the English (a {count, plural} must stay one);
// - a plural without every case Intl.PluralRules gives that language (Japanese has only other, French one, many, other);
// - a message translating a glossary term otherwise than its language's decided word;
// - a key used in code (t('…'), new LocalizedError('…'), data-i18n) that English does not have;
// - a language in languages.json without a catalog, or a catalog not in languages.json.
//
// Reported, not failing: per language, the keys missing (shown in English), unreviewed (drafted, not yet read by its
// reviewer), stale (reviewed against an English since changed) and reviewed. A key is reviewed when <code>.sources.json
// holds the MD5 of the English it was reviewed against (`--sign-off <code>` writes it for every key the language has).
//
// node scripts/checkTranslations.mjs                 the report, and errors if any
// node scripts/checkTranslations.mjs --sign-off de   record every German message as reviewed against today's English

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { englishHash, messageArguments, parseMessage } from '../src/i18n.mjs';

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

// The glossary's decided word for `term` in `code`, as the text a translation must contain, or null.
function glossaryWord(entry, code) {
    const decided = entry[code];
    if (decided === null || decided === undefined) return null;
    return decided === 'keep' ? entry.term : decided;
}

export async function checkTranslations({ localesDirectory = join(rootDirectory, 'src', 'locales'), sourceDirectory = join(rootDirectory, 'src') } = {}) {
    const errors = [];
    const { languages } = await readJson(join(localesDirectory, 'languages.json'));
    const english = await readJson(join(localesDirectory, 'en.json'));
    const context = await readJson(join(localesDirectory, 'en.context.json'), {});
    const glossary = await readJson(join(localesDirectory, 'glossary.json'), { terms: [] });

    for (const name of (await readdir(localesDirectory)).filter((entry) => entry.endsWith('.json'))) {
        for (const key of duplicateKeys(await readFile(join(localesDirectory, name), 'utf8'))) errors.push(`${name}: ${key} appears more than once.`);
    }

    const catalogs = new Map();
    const files =(await readdir(localesDirectory)).filter((name) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*\.json$/.test(name) && !['languages.json', 'glossary.json'].includes(name));
    for (const name of files) {
        const code = name.slice(0, -'.json'.length);
        catalogs.set(code, await readJson(join(localesDirectory, name)));
        if (!languages.some((language) => language.code === code)) errors.push(`${name} is a catalog for a language languages.json does not list.`);
    }
    for (const language of languages) {
        if (!catalogs.has(language.code)) errors.push(`languages.json lists ${language.code}, which has no ${language.code}.json.`);
    }

    const parsed = new Map();
    for (const [code, catalog] of catalogs) {
        if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
            errors.push(`${code}.json is not an object of messages.`);
            catalogs.set(code, {});
            continue;
        }
        for (const [key, text] of Object.entries(catalog)) {
            if (typeof text !== 'string') { errors.push(`${code}.json: ${key} is not a string.`); continue; }
            if (code !== 'en' && !Object.hasOwn(english, key)) errors.push(`${code}.json: ${key} is not in en.json.`);
            try {
                parsed.set(`${code}\u0000${key}`, parseMessage(text));
            } catch (error) {
                errors.push(`${code}.json: ${key}: ${error.message}`);
            }
        }
    }
    for (const key of Object.keys(context)) {
        if (!Object.hasOwn(english, key)) errors.push(`en.context.json: ${key} is not in en.json.`);
    }

    for (const [code, catalog] of catalogs) {
        const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        const ordinalCategories = new Intl.PluralRules(code, { type: 'ordinal' }).resolvedOptions().pluralCategories;
        for (const [key, text] of Object.entries(catalog)) {
            const parts = parsed.get(`${code}\u0000${key}`);
            if (!parts) continue;
            const source = parsed.get(`en\u0000${key}`);
            if (code !== 'en' && source) {
                const own = messageArguments(parts);
                const expected = messageArguments(source);
                for (const [name, kinds] of expected) {
                    if (!own.has(name)) errors.push(`${code}.json: ${key} leaves out {${name}}.`);
                    else if (!sameKinds(own.get(name), kinds)) errors.push(`${code}.json: ${key} uses {${name}} as ${[...own.get(name)].join(', ')}, the English as ${[...kinds].join(', ')}.`);
                }
                for (const name of own.keys()) {
                    if (!expected.has(name)) errors.push(`${code}.json: ${key} has {${name}}, which the English does not.`);
                }
                // The elements a message places (<0>…</0>, src/i18n.mjs): each the English places, once.
                const placed = (message) => [...message.matchAll(/<(\d+)>[\s\S]*?<\/\1>/g)].map((match) => match[1]).sort().join(', ');
                if (placed(text) !== placed(english[key])) errors.push(`${code}.json: ${key} places <${placed(text) || 'none'}>, the English <${placed(english[key]) || 'none'}>.`);
            }
            for (const plural of pluralCases(parts)) {
                const needed = plural.kind === 'plural' ? categories : ordinalCategories;
                const lacking = needed.filter((category) => !Object.hasOwn(plural.options, category));
                if (lacking.length) errors.push(`${code}.json: ${key}'s {${plural.name}, ${plural.kind}} has no ${lacking.join(', ')} case.`);
            }
            if (code !== 'en' && typeof english[key] === 'string') {
                for (const entry of glossary.terms ?? []) {
                    const word = glossaryWord(entry, code);
                    if (!word) continue;
                    const inEnglish = new RegExp(`\\b${entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(english[key]);
                    if (inEnglish && !text.toLocaleLowerCase(code).includes(word.toLocaleLowerCase(code))) {
                        errors.push(`${code}.json: ${key} translates "${entry.term}" without the glossary's "${word}".`);
                    }
                }
            }
        }
    }

    for (const [key, file] of await usedKeys(sourceDirectory)) {
        if (!Object.hasOwn(english, key)) errors.push(`${file} uses the key ${key}, which en.json does not have.`);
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
        for (const key of Object.keys(sources)) {
            if (typeof catalog[key] !== 'string') errors.push(`${language.code}.sources.json: ${key} is not in ${language.code}.json.`);
        }
        report.push(row);
    }
    return { errors, report };
}

// Records every message `code` has as reviewed against the English of today.
export async function signOff(code, { localesDirectory = join(rootDirectory, 'src', 'locales') } = {}) {
    const english = await readJson(join(localesDirectory, 'en.json'));
    const catalog = await readJson(join(localesDirectory, `${code}.json`));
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
