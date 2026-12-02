#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Translation in context, by an agent (docs/proposals/i18n.md, "Translation workflow"; docs/translating.md): the work for one
// language gathered, checked and put in.
//
//   node scripts/translateLocale.mjs prepare fr    a draft per area in out/translation/fr/: each message to translate (missing,
//                                                  or translated from an English since changed) with its English, its note, the
//                                                  room it has, the glossary's words it names, where the code uses it and the
//                                                  plural cases the language needs; and README.md, the procedure
//   node scripts/translateLocale.mjs check fr      the drafts' translations checked: every {value}, plural and select kept, the
//                                                  language's plural cases, the glossary's words, the room; what is left to do
//   node scripts/translateLocale.mjs apply fr      checked, then put into src/locales/fr/<area>.json; the English each was
//                                                  translated from recorded in src/locales/fr.drafted.json; and
//                                                  backTranslation.md, the messages to compare with their translation back
//
// --drafts <directory> puts the drafts elsewhere; --areas cards,run limits prepare to those areas. A language's reviewer signs
// it off afterwards with checkTranslations.mjs --sign-off, which is what <code>.sources.json records.

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { englishHash, parseMessage } from '../src/i18n.mjs';
import { glossaryWord, messageProblems, namesTerm, readCatalog } from './checkTranslations.mjs';

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');

const defaults = {
    localesDirectory: join(rootDirectory, 'src', 'locales'),
    sourceDirectory: join(rootDirectory, 'src'),
    glossaryDirectory: join(rootDirectory, 'docs', 'translationGlossary')
};
const draftsFor = (code) => join(rootDirectory, 'out', 'translation', code);

const readJson = async (path, fallback) => {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return fallback;
        throw error;
    }
};
const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 4)}\n`);
const sortedObject = (object) => Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));

// ---- The glossary ------------------------------------------------------------------------------------------------------------

// The words a language uses for Konjugate's terms: decided ones from glossary.json (the check holds a translation to them), else
// the reviewer's choice or the recommendation in the language's questionnaire (docs/translationGlossary/<code>.md), as advice.
// Each { term, word, status: 'decided' | 'chosen' | 'recommended', advice }.
export async function glossaryTerms(code, { localesDirectory = defaults.localesDirectory, glossaryDirectory = defaults.glossaryDirectory } = {}) {
    const glossary = await readJson(join(localesDirectory, 'glossary.json'), { terms: [] });
    const questionnaire = await readFile(join(glossaryDirectory, `${code}.md`), 'utf8').catch(() => '');
    const answers = new Map();
    for (const section of questionnaire.split(/^### /m).slice(1)) {
        const term = section.split('\n')[0].trim();
        const field = (name) => new RegExp(`^- \\*\\*${name}:\\*\\*[ \\t]*(.*)$`, 'm').exec(section)?.[1].trim() ?? '';
        answers.set(term.toLowerCase(), { recommended: field('Recommended'), choice: field('Your choice') });
    }
    // A recommendation's word: its text before an explanation ("relation (connexion would …)", "gabarit? modèle …").
    const wordOf = (text) => text.split(/ \(|; |\? | for |, /)[0].replace(/\?$/, '').trim();
    const terms = [];
    const add = (term, word, status, advice) => {
        if (word && !terms.some((entry) => entry.term.toLowerCase() === term.toLowerCase())) terms.push({ term, word, status, advice });
    };
    // A questionnaire's answer for one heading, given to each term the heading names ("input / output", "run (noun and verb)",
    // "fmu, fmi, model exchange"): a word each where the answer has as many as " / " parts, else the first term alone; "keep",
    // each term as it is.
    const answered = (heading, answer, status) => {
        const names = heading.replace(/\s*\([^)]*\)/g, '').split(/ \/ |, /).map((name) => name.trim()).filter(Boolean);
        if (/^keep\.?$/i.test(answer)) return names.forEach((name) => add(name, name, status, answer));
        const words = wordOf(answer).split(' / ');
        if (words.length === names.length) names.forEach((name, index) => add(name, words[index].trim(), status, answer));
        else add(names[0], wordOf(answer), status, answer);
    };
    for (const entry of glossary.terms ?? []) {
        const decided = glossaryWord(entry, code);
        if (decided) add(entry.term, decided, 'decided', '');
    }
    for (const [heading, answer] of answers) {
        const chosen = answer.choice && !/^ok\.?$/i.test(answer.choice);
        if (chosen) answered(heading, answer.choice, 'chosen');
        else if (answer.recommended) answered(heading, answer.recommended, 'recommended');
    }
    return terms;
}

// ---- Where the code uses a key -------------------------------------------------------------------------------------------------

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

// Where the code names each key: 'file:line', at most three places; a key built at run time (`engine.issue.${code}`) by where its
// beginning is.
export async function keyLocations(keys, sourceDirectory = defaults.sourceDirectory) {
    const quoted = new Map();
    const built = new Map();
    const note = (map, text, where) => {
        if (!map.has(text)) map.set(text, []);
        if (map.get(text).length < 3) map.get(text).push(where);
    };
    for await (const path of codeFiles(sourceDirectory)) {
        const file = relative(rootDirectory, path);
        (await readFile(path, 'utf8')).split('\n').forEach((text, index) => {
            const where = `${file}:${index + 1}`;
            for (const match of text.matchAll(/(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1/g)) note(quoted, match[2], where);
            for (const attributes of text.matchAll(/data-i18n-attr="([^"]*)"/g)) {
                for (const pair of attributes[1].split(';')) note(quoted, pair.slice(pair.indexOf(':') + 1).trim(), where);
            }
            for (const match of text.matchAll(/`([A-Za-z][\w-]*(?:\.[\w-]+)*\.)\$\{/g)) note(built, match[1], where);
        });
    }
    const found = new Map();
    for (const key of keys) {
        let places = quoted.get(key) ?? [];
        // Built at run time: the longest beginning of it the code writes before a ${…}.
        for (let parts = key.split('.'); !places.length && parts.length > 1; parts = parts.slice(0, -1)) {
            const start = `${parts.slice(0, -1).join('.')}.`;
            places = (built.get(start) ?? []).map((where) => `${where} (built from ${start}…)`);
        }
        found.set(key, places);
    }
    return found;
}

// ---- What to translate ----------------------------------------------------------------------------------------------------------

// The room a message has: a limit its note gives ("at most 24 characters"), else, for a short label (no sentence), about half again
// the English's length, as a warning only. { maxLength, hard }.
export function roomFor(englishText, note = '') {
    const said = /at most (\d+) characters/i.exec(note);
    if (said) return { maxLength: Number(said[1]), hard: true };
    if (englishText.length <= 30 && !/[.!?:]\s|[.!?]$/.test(englishText)) return { maxLength: Math.ceil(englishText.length * 1.5) + 4, hard: false };
    return null;
}

const pluralKinds = (parts, found = new Set()) => {
    for (const part of parts) {
        if (typeof part === 'string') continue;
        if (part.kind === 'plural' || part.kind === 'selectordinal') found.add(part.kind);
        for (const option of Object.values(part.options ?? {})) pluralKinds(option, found);
    }
    return found;
};

// The work for `code`: each message missing, or translated (drafted) or reviewed against an English since changed, with what the
// agent needs to translate it in context. Writes a draft per area with work, and README.md, into `drafts`; returns the counts.
export async function prepare(code, { drafts = draftsFor(code), areas: only = null, ...directories } = {}) {
    const { localesDirectory, sourceDirectory, glossaryDirectory } = { ...defaults, ...directories };
    const { areas } = await readJson(join(localesDirectory, 'areas.json'), { areas: [] });
    const { messages: english, files } = await readCatalog(localesDirectory, 'en');
    const { messages: context } = await readCatalog(localesDirectory, 'en', { suffix: '.context' });
    const { messages: own } = await readCatalog(localesDirectory, code);
    const drafted = await readJson(join(localesDirectory, `${code}.drafted.json`), {});
    const sources = await readJson(join(localesDirectory, `${code}.sources.json`), {});
    const terms = await glossaryTerms(code, { localesDirectory, glossaryDirectory });
    const cardinal = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    const ordinal = new Intl.PluralRules(code, { type: 'ordinal' }).resolvedOptions().pluralCategories;

    const work = [];
    for (const [key, text] of Object.entries(english)) {
        const area = files.get(key).split('/')[1].replace(/\.json$/, '');
        if (only && !only.includes(area)) continue;
        const hash = englishHash(text);
        const reason = typeof own[key] !== 'string' ? 'missing'
            : sources[key] && sources[key] !== hash ? 'reviewedAgainstOlderEnglish'
            : drafted[key] && drafted[key] !== hash && !sources[key] ? 'draftedFromOlderEnglish' : null;
        if (reason) work.push({ key, area, reason });
    }
    const locations = await keyLocations(work.map((item) => item.key), sourceDirectory);
    const byArea = new Map();
    for (const { key, area, reason } of work) {
        const text = english[key];
        const kinds = pluralKinds(parseMessage(text));
        const entry = {
            english: text,
            ...(context[key] ? { note: context[key] } : {}),
            why: reason,
            ...(typeof own[key] === 'string' ? { current: own[key] } : {}),
            ...(roomFor(text, context[key]) ? { room: roomFor(text, context[key]) } : {}),
            ...(kinds.size ? { pluralCases: [...(kinds.has('plural') ? cardinal : []), ...(kinds.has('selectordinal') ? ordinal.map((category) => `ordinal ${category}`) : [])] } : {}),
            terms: terms.filter((term) => namesTerm(text, term.term)).map(({ term, word, status }) => ({ term, word, status })),
            usedIn: locations.get(key) ?? [],
            translation: '',
            backTranslation: ''
        };
        if (!entry.terms.length) delete entry.terms;
        if (!byArea.has(area)) byArea.set(area, {});
        byArea.get(area)[key] = entry;
    }
    await mkdir(drafts, { recursive: true });
    for (const [area, messages] of byArea) {
        await writeJson(join(drafts, `${area}.json`), { language: code, area, about: areas.find((entry) => entry.name === area)?.about ?? '', messages });
    }
    await writeFile(join(drafts, 'README.md'), procedure(code, terms, byArea));
    return { code, drafts, areas: Object.fromEntries([...byArea].map(([area, messages]) => [area, Object.keys(messages).length])), messages: work.length };
}

function procedure(code, terms, byArea) {
    const row = (cells) => `| ${cells.map((text) => String(text).replaceAll('|', '\\|')).join(' | ')} |`;
    return `${[
        `# Translating Konjugate into ${code}`,
        '',
        `${[...byArea.values()].reduce((sum, messages) => sum + Object.keys(messages).length, 0)} messages in ${byArea.size} area files here. For each message in each <area>.json, fill \`translation\`, then \`backTranslation\`, then run the check.`,
        '',
        '1. Read `english`, its `note` if it has one, and the code at `usedIn` (what is around it on screen, whether it is a button, a title or a sentence). `why` says whether it is missing or its English changed since it was translated (`current` is the translation then).',
        '2. Translate it as the app would say it there, in the language\'s usual register for software (docs/translating.md, "Writing a message"). Keep every `{value}`, `#`, plural and select as it is, translating only the text inside a case; give a plural every case in `pluralCases`. Units, symbols, equations, code and names stay as they are.',
        '3. Use the glossary\'s word for each term in `terms`: `decided` words are required (the check fails without them), `chosen` and `recommended` ones are the reviewer\'s answer or our recommendation until it is decided.',
        '4. Keep to `room`: a hard limit is the space there is; otherwise it is a label\'s usual room, and a longer one is worth a look on screen.',
        '5. Write `backTranslation`: your translation put back into English without looking at the English. A difference in meaning is drift: fix the translation.',
        `6. \`node scripts/translateLocale.mjs check ${code}\` until it reports no errors, then \`node scripts/translateLocale.mjs apply ${code}\`. Compare the list in backTranslation.md, then look at the screens: \`node scripts/runPseudoInteractionTests.mjs ${code} x-dot\` keeps a screenshot of every scenario and lists text cut off or overlapping (out/interaction-skim-${code}.md).`,
        '',
        '## The glossary',
        '',
        row(['Term', 'Word', 'Status']),
        row(['---', '---', '---']),
        ...terms.map((term) => row([term.term, term.word, term.status])),
        ''
    ].join('\n')}`;
}

// ---- Checking and putting in ------------------------------------------------------------------------------------------------------

async function readDrafts(drafts) {
    const names = (await readdir(drafts).catch(() => [])).filter((name) => name.endsWith('.json')).sort();
    return Promise.all(names.map(async (name) => ({ name, ...(await readJson(join(drafts, name), {})) })));
}

// The drafts' translations checked as checkTranslations checks a catalog's, and against what a draft gives: errors (a value, plural
// or select not kept, a plural case missing, a decided glossary word not used, a hard limit passed, a message that does not
// parse), warnings (a recommended word not used, a label longer than its usual room, no back translation), and what is done and
// left.
export async function check(code, { drafts = draftsFor(code), localesDirectory = defaults.localesDirectory } = {}) {
    const { messages: english } = await readCatalog(localesDirectory, 'en');
    const errors = [];
    const warnings = [];
    const done = [];
    const left = [];
    for (const draft of await readDrafts(drafts)) {
        for (const [key, entry] of Object.entries(draft.messages ?? {})) {
            const where = `${draft.name}`;
            const text = entry.translation ?? '';
            if (!text.trim()) { left.push(key); continue; }
            if (typeof english[key] !== 'string') { errors.push(`${where}: ${key} is not in English any more (prepare again).`); continue; }
            if (english[key] !== entry.english) { errors.push(`${where}: ${key}'s English has changed since it was prepared (prepare again).`); continue; }
            let parts;
            try {
                parts = parseMessage(text);
            } catch (error) {
                errors.push(`${where}: ${key}: ${error.message}`);
                continue;
            }
            errors.push(...messageProblems(code, key, { text, parts, englishText: english[key], source: parseMessage(english[key]), where }));
            for (const term of entry.terms ?? []) {
                if (text.toLocaleLowerCase(code).includes(term.word.toLocaleLowerCase(code))) continue;
                (term.status === 'decided' ? errors : warnings).push(`${where}: ${key} translates "${term.term}" without the glossary's ${term.status} "${term.word}".`);
            }
            const length = [...text].length;
            if (entry.room && length > entry.room.maxLength) {
                (entry.room.hard ? errors : warnings).push(`${where}: ${key} is ${length} characters, ${entry.room.hard ? 'over its limit of' : 'more than a label\'s usual'} ${entry.room.maxLength}.`);
            }
            if (!entry.backTranslation?.trim()) warnings.push(`${where}: ${key} has no back translation.`);
            done.push(key);
        }
    }
    return { errors, warnings, done, left };
}

// The messages most worth comparing with their back translation: every one with a plural or a select, every one naming a glossary
// term, the longest, and an even sample of the rest; at most `limit`.
export function spotCheck(entries, limit = 60) {
    const chosen = new Map();
    const take = (list) => { for (const [key, entry] of list) if (chosen.size < limit && !chosen.has(key)) chosen.set(key, entry); };
    take(entries.filter(([, entry]) => /\{\w+, (plural|select|selectordinal),/.test(entry.english)));
    take(entries.filter(([, entry]) => entry.terms?.length));
    take([...entries].sort((a, b) => b[1].english.length - a[1].english.length).slice(0, 15));
    const rest = entries.filter(([key]) => !chosen.has(key));
    const room = limit - chosen.size;
    if (room > 0) take(Array.from({ length: Math.min(room, rest.length) }, (_, index) => rest[Math.floor(index * rest.length / room)]));
    return [...chosen];
}

// Checked, then each translation put into its area's file (keys in order), the English it was translated from recorded in
// <code>.drafted.json, and backTranslation.md written beside the drafts. Refuses, changing nothing, when the check has errors.
export async function apply(code, { drafts = draftsFor(code), localesDirectory = defaults.localesDirectory } = {}) {
    const checked = await check(code, { drafts, localesDirectory });
    if (checked.errors.length) return { applied: 0, ...checked };
    const { messages: english, files } = await readCatalog(localesDirectory, 'en');
    const done = new Set(checked.done);
    const byFile = new Map();
    const applied = [];
    for (const draft of await readDrafts(drafts)) {
        for (const [key, entry] of Object.entries(draft.messages ?? {})) {
            if (!done.has(key)) continue;
            const file = files.get(key).split('/')[1];
            if (!byFile.has(file)) byFile.set(file, {});
            byFile.get(file)[key] = entry.translation;
            applied.push([key, entry]);
        }
    }
    await mkdir(join(localesDirectory, code), { recursive: true });
    for (const [file, translations] of byFile) {
        const path = join(localesDirectory, code, file);
        await writeJson(path, sortedObject({ ...(await readJson(path, {})), ...translations }));
    }
    const draftedPath = join(localesDirectory, `${code}.drafted.json`);
    const drafted = await readJson(draftedPath, {});
    for (const [key] of applied) drafted[key] = englishHash(english[key]);
    await writeJson(draftedPath, sortedObject(drafted));
    const row = (cells) => `| ${cells.map((text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ')} |`;
    await writeFile(join(drafts, 'backTranslation.md'), `${[
        `# ${code}: translations to compare with their English`,
        '',
        'Each message\'s English, its translation, and the translation put back into English. Where the last says something other than the first, the translation has drifted: fix it in the draft and apply again.',
        '',
        row(['Key', 'English', 'Translation', 'Back translation']),
        row(['---', '---', '---', '---']),
        ...spotCheck(applied).map(([key, entry]) => row([key, entry.english, entry.translation, entry.backTranslation || '(none)']))
    ].join('\n')}\n`);
    return { applied: applied.length, ...checked };
}

// ---- The command line ----------------------------------------------------------------------------------------------------------

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const [command, code] = process.argv.slice(2);
    const option = (name) => { const at = process.argv.indexOf(`--${name}`); return at >= 0 ? process.argv[at + 1] : undefined; };
    const drafts = option('drafts') ?? (code ? draftsFor(code) : undefined);
    if (!['prepare', 'check', 'apply'].includes(command) || !code || code === 'en') {
        console.error('node scripts/translateLocale.mjs prepare|check|apply <language> [--drafts <directory>] [--areas a,b]');
        process.exit(2);
    }
    if (command === 'prepare') {
        const prepared = await prepare(code, { drafts, areas: option('areas')?.split(',') ?? null });
        console.log(prepared.messages
            ? `${prepared.messages} ${code} messages to translate, in ${Object.keys(prepared.areas).length} areas (${Object.entries(prepared.areas).map(([area, count]) => `${area} ${count}`).join(', ')}): ${relative(process.cwd(), drafts)}/README.md says how.`
            : `Nothing to translate for ${code}: every message is there, from today's English.`);
    } else {
        const result = command === 'check' ? await check(code, { drafts }) : await apply(code, { drafts });
        for (const warning of result.warnings) console.log(`warning: ${warning}`);
        for (const error of result.errors) console.error(`error: ${error}`);
        console.log(`${result.done.length} translated, ${result.left.length} left, ${result.errors.length} errors, ${result.warnings.length} warnings.`);
        if (command === 'apply') console.log(result.errors.length ? 'Nothing was applied: fix the errors first.' : `Applied ${result.applied}; compare ${relative(process.cwd(), join(drafts, 'backTranslation.md'))}.`);
        if (result.errors.length) process.exitCode = 1;
    }
}
