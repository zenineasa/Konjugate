/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The README in Konjugate's other languages. ReadMe.md, at the root, is the English and the one GitHub shows; each other language
// of the app (src/locales/languages.json) has readme/ReadMe.<code>.md, made by this script from two things:
//
// - readme/translations/<code>.md: the translation, section by section, each section opened by <!-- section: <id> --> with the id
//   of the English section it translates (intro for everything above the first "## " heading, else the heading's words in lower
//   case joined by hyphens: how-it-works, papers-rebuilt). It is written as ReadMe.md is, its links relative to the root, so a
//   section can be compared with the English line for line; this script rewrites them for the readme/ folder.
// - readme/translations/<code>.json: "behind", the one-line notice a translation behind the English shows, its link written as
//   the root's (ReadMe.md); "tour", the tour animation's captions (scripts/readmeTour/compose.mjs); and "drafted", for each section and
//   for the tour, the fingerprint of the English it was translated from.
//
// A section whose English has changed since (its fingerprint no longer matches), or one the translation lacks, makes the file
// show the "behind" notice; a section it lacks is shown in English. Above every version, the root's included, is a line naming
// each language in itself, linking to its version. A language not yet signed off (reviewed false in languages.json) is marked
// with the app's own label for that, as its language picker marks it.
//
//     node scripts/readmeTranslations.mjs                   writes every readme/ReadMe.<code>.md and the root's language line
//     node scripts/readmeTranslations.mjs --check           says what is out of date, writing nothing (tests/readmeTranslations.test.mjs)
//     node scripts/readmeTranslations.mjs --drafted de      records de's translation as drafted from today's English: every
//                                                           section, or those named after it (--drafted de intro how-it-works),
//                                                           and "tour" for the captions; then writes the files
//
// docs/translating.md, "The README", says how a section is translated or brought up to date.

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { englishHash } from '../src/i18n.mjs';
import { copyrightNotice, noticeYears } from './copyrightNotice.mjs';

export const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The copyright line, of whatever years (docs/codingStyle.md): left out of a section, and a page made from a translation carries the
// translation's own, so a page changes only when its translation or the English does.
const isNotice = (line) => /^<!-- Copyright © [\d-]+ Zenin Easa Panthakkalakath -->$/.test(line) && noticeYears(line) !== null;

// Each language as the line at the top names it: in itself, as a reader looks for it.
export const languageNames = {
    en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', ja: '日本語', ko: '한국어', 'pt-BR': 'Português (Brasil)', 'zh-Hans': '简体中文'
};
const ORDER = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'zh-Hans'];

export const readmePath = (code) => (code === 'en' ? 'ReadMe.md' : `readme/ReadMe.${code}.md`);
export const tourPaths = (code) => (code === 'en' ? ['assets/ForReadme/konjugateTour.webp', 'assets/ForReadme/konjugateTour.png'] : [`assets/ForReadme/konjugateTour.${code}.webp`, `assets/ForReadme/konjugateTour.${code}.png`]);

// The line of languages at the top of `code`'s version, its own name in bold.
export function languageLine(code, codes = ORDER) {
    const fromFolder = code === 'en' ? '' : '../';
    return codes.map((other) => {
        if (other === code) return `**${languageNames[other]}**`;
        const target = other === 'en' ? `${fromFolder}ReadMe.md` : code === 'en' ? `readme/ReadMe.${other}.md` : `ReadMe.${other}.md`;
        return `[${languageNames[other]}](${target})`;
    }).join(' · ');
}

export const sectionId = (heading) => heading.replace(/^##\s+/, '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// The English README's sections, in order: [{ id, text }], without the copyright line or the line of languages.
export function englishSections(markdown) {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const body = lines.filter((line, index) => !(index < 4 && (isNotice(line) || line.startsWith('**English** · '))));
    return splitSections(body, (line) => (/^## /.test(line) ? sectionId(line) : null), 'intro');
}

// A translation's sections, by the <!-- section: id --> lines that open them.
export function translatedSections(markdown) {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n').filter((line) => !isNotice(line));
    const marker = (line) => line.match(/^<!-- section: ([a-z0-9-]+) -->$/)?.[1] ?? null;
    const sections = splitSections(lines, marker, null, true);
    return sections;
}

function splitSections(lines, opens, firstId, dropMarker = false) {
    const sections = [];
    let current = firstId === null ? null : { id: firstId, lines: [] };
    for (const line of lines) {
        const id = opens(line);
        if (id) {
            if (current) sections.push(current);
            current = { id, lines: dropMarker ? [] : [line] };
        } else if (current) {
            current.lines.push(line);
        }
    }
    if (current) sections.push(current);
    return sections.map(({ id, lines: sectionLines }) => ({ id, text: sectionLines.join('\n').trim() }));
}

export const fingerprint = (text) => englishHash(text.trim());

// Relative links (markdown links, src, srcset and href) moved from the root into readme/, outside code blocks and inline code;
// the tour animation and its still become the language's own.
export function rewriteLinks(text, code) {
    const relative = (target) => !/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(target);
    const move = (target) => {
        if (!relative(target)) return target;
        const own = target.replace(/^assets\/ForReadme\/konjugateTour\.(webp|png)$/, `assets/ForReadme/konjugateTour.${code}.$1`);
        return `../${own}`;
    };
    let inFence = false;
    return text.split('\n').map((line) => {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            return line;
        }
        if (inFence) return line;
        return line.split(/(`[^`]*`)/).map((part, index) => (index % 2 ? part : part
            .replace(/(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (_, open, target, close) => `${open}${move(target)}${close}`)
            .replace(/\b(src|srcset|href)="([^"]+)"/g, (_, name, target) => `${name}="${move(target)}"`))).join('');
    }).join('\n');
}

async function readJson(path, fallback) {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        if (fallback !== undefined && error.code === 'ENOENT') return fallback;
        throw error;
    }
}

// Everything needed to write and check the README's translations.
export async function readmeState(root = rootDirectory) {
    const { languages } = await readJson(join(root, 'src/locales/languages.json'));
    const codes = ORDER.filter((code) => languages.some((language) => language.code === code));
    const english = await readFile(join(root, 'ReadMe.md'), 'utf8');
    const sections = englishSections(english);
    const { englishTour } = await import('./readmeTour/compose.mjs');
    const tourFingerprint = englishHash(JSON.stringify(englishTour()));
    const translations = [];
    for (const language of languages.filter((entry) => entry.code !== 'en')) {
        const { code } = language;
        const sourcePath = join(root, 'readme/translations', `${code}.md`);
        const dataPath = join(root, 'readme/translations', `${code}.json`);
        const problems = [];
        if (!existsSync(sourcePath)) problems.push(`readme/translations/${code}.md is missing: ${language.englishName} has no README translation.`);
        if (!existsSync(dataPath)) problems.push(`readme/translations/${code}.json is missing.`);
        const source = existsSync(sourcePath) ? await readFile(sourcePath, 'utf8') : '';
        const translated = translatedSections(source);
        const notice = source.split('\n').slice(0, 4).find(isNotice) ?? `<!-- ${copyrightNotice()} -->`;
        const data = await readJson(dataPath, {});
        const drafted = data.drafted ?? {};
        const byId = new Map(translated.map((section) => [section.id, section]));
        for (const section of translated) {
            if (!sections.some((englishSection) => englishSection.id === section.id)) problems.push(`readme/translations/${code}.md has a section ${section.id}, which the English README does not.`);
        }
        const behind = sections.filter((section) => !byId.has(section.id) || drafted[section.id] !== fingerprint(section.text)).map((section) => section.id);
        const catalog = JSON.parse(await readFile(join(root, 'src/locales', code, 'app.json'), 'utf8'));
        translations.push({
            code, language, data, drafted, byId, behind, problems, notice,
            tourBehind: drafted.tour !== tourFingerprint,
            unreviewedLabel: catalog['language.unreviewed'], unreviewedHint: catalog['language.unreviewedHint']
        });
    }
    return { codes, english, sections, tourFingerprint, translations };
}

// readme/ReadMe.<code>.md as it should be.
export function translatedReadme(state, translation) {
    const { code, language, data, byId, behind, notice } = translation;
    const head = [notice, `<!-- Made by scripts/readmeTranslations.mjs from readme/translations/${code}.md: change that, not this. -->`, '', languageLine(code, state.codes), ''];
    if (!language.reviewed) head.push(`<sub>${translation.unreviewedLabel}</sub> ${translation.unreviewedHint}`, '');
    if (behind.length) head.push(`> ${rewriteLinks(data.behind ?? 'This translation may be behind the [English version](ReadMe.md).', code)}`, '');
    const body = state.sections.map((section) => rewriteLinks((byId.get(section.id) ?? section).text, code));
    return `${head.join('\n')}\n${body.join('\n\n')}\n`;
}

// The root ReadMe.md with the line of languages under its copyright line.
export function rootReadme(state) {
    const lines = state.english.replace(/\r\n/g, '\n').split('\n');
    const line = languageLine('en', state.codes);
    const at = lines.findIndex((text, index) => index < 4 && text.startsWith('**English** · '));
    if (at >= 0) lines[at] = line;
    else lines.splice(isNotice(lines[0]) ? 1 : 0, 0, ...(isNotice(lines[0]) ? ['', line] : [line, '']));
    return lines.join('\n');
}

// What is out of date or wrong, as messages; and the files as they should be.
export async function checkReadmes(root = rootDirectory) {
    const state = await readmeState(root);
    const problems = [];
    const files = new Map([['ReadMe.md', rootReadme(state)]]);
    for (const translation of state.translations) {
        problems.push(...translation.problems);
        files.set(readmePath(translation.code), translatedReadme(state, translation));
    }
    for (const [path, text] of files) {
        const current = await readFile(join(root, path), 'utf8').catch(() => null);
        if (current !== text) problems.push(`${path} is ${current === null ? 'missing' : 'not as ReadMe.md and readme/translations/ make it'}: run node scripts/readmeTranslations.mjs.`);
    }
    return { state, problems, files };
}

// The section with the speed table, and the version its footnote names ("Konjugate 3.1.4", in every language) on its <sub> line.
export const speedSection = 'accuracy-and-speed';
const footnoteVersion = /(?<=^<sub>.*\bKonjugate )\d+\.\d+\.\d+\b/m;

// The footnote's version made `version` in ReadMe.md and every translation, then the files written (scripts/bumpVersion.mjs, when the
// timings stand for the new version). A translation whose section was up to date stays so (only the number changed); one already
// behind stays behind. Returns the files changed, or null when the English footnote names no version.
export async function stampReadmeVersion(version, root = rootDirectory) {
    const before = await readmeState(root);
    const englishSection = before.sections.find((section) => section.id === speedSection);
    if (!englishSection || !footnoteVersion.test(englishSection.text)) return null;
    const changed = [];
    const restamp = async (path, sectionText) => {
        const text = await readFile(join(root, path), 'utf8');
        const stamped = sectionText.replace(footnoteVersion, version);
        if (stamped === sectionText || !text.includes(sectionText)) return;
        await writeFile(join(root, path), text.replace(sectionText, stamped));
        changed.push(path);
    };
    await restamp('ReadMe.md', englishSection.text);
    const current = new Set(before.translations.filter((translation) => !translation.behind.includes(speedSection)).map((translation) => translation.code));
    for (const translation of before.translations) {
        const section = translation.byId.get(speedSection);
        if (section) await restamp(`readme/translations/${translation.code}.md`, section.text);
    }
    const after = await readmeState(root);
    const englishNow = after.sections.find((section) => section.id === speedSection).text;
    for (const translation of after.translations.filter((entry) => current.has(entry.code))) {
        const dataPath = join(root, 'readme/translations', `${translation.code}.json`);
        const drafted = { ...translation.drafted, [speedSection]: fingerprint(englishNow) };
        if (drafted[speedSection] === translation.drafted[speedSection]) continue;
        await writeFile(dataPath, `${JSON.stringify({ ...translation.data, drafted }, null, 4)}\n`);
        changed.push(`readme/translations/${translation.code}.json`);
    }
    const { files } = await checkReadmes(root);
    for (const [path, text] of files) {
        const existing = await readFile(join(root, path), 'utf8').catch(() => null);
        if (existing === text) continue;
        await writeFile(join(root, path), text);
        if (!changed.includes(path)) changed.push(path);
    }
    return changed;
}

async function main() {
    const argv = process.argv.slice(2);
    const draftedAt = argv.indexOf('--drafted');
    if (draftedAt >= 0) {
        const code = argv[draftedAt + 1];
        const state = await readmeState();
        const translation = state.translations.find((entry) => entry.code === code);
        if (!translation) {
            console.error(`--drafted takes a language the README is translated into: ${state.translations.map((entry) => entry.code).join(', ')}.`);
            process.exit(2);
        }
        const named = argv.slice(draftedAt + 2).filter((argument) => !argument.startsWith('--'));
        const known = new Set([...state.sections.map((section) => section.id), 'tour']);
        for (const id of named) {
            if (!known.has(id)) {
                console.error(`${id} is no section of the English README (${[...known].join(', ')}).`);
                process.exit(2);
            }
        }
        const ids = named.length ? named : [...known];
        const drafted = { ...translation.drafted };
        for (const id of ids) {
            if (id === 'tour') drafted.tour = state.tourFingerprint;
            else if (translation.byId.has(id)) drafted[id] = fingerprint(state.sections.find((section) => section.id === id).text);
        }
        const dataPath = join(rootDirectory, 'readme/translations', `${code}.json`);
        await writeFile(dataPath, `${JSON.stringify({ ...translation.data, drafted }, null, 4)}\n`);
        console.log(`Recorded ${ids.join(', ')} of ${code} as drafted from today's English.`);
    }
    const { state, problems, files } = await checkReadmes();
    if (argv.includes('--check')) {
        for (const problem of problems) console.error(problem);
    } else {
        for (const [path, text] of files) {
            const current = await readFile(join(rootDirectory, path), 'utf8').catch(() => null);
            if (current !== text) {
                await writeFile(join(rootDirectory, path), text);
                console.log(`Wrote ${path}.`);
            }
        }
        for (const problem of problems.filter((problem) => !problem.endsWith('run node scripts/readmeTranslations.mjs.'))) console.error(problem);
    }
    for (const translation of state.translations) {
        const notes = [];
        if (translation.behind.length) notes.push(`behind the English in ${translation.behind.join(', ')}`);
        if (translation.tourBehind) notes.push('tour captions behind the English');
        if (notes.length) console.log(`${translation.code}: ${notes.join('; ')}.`);
    }
    if (argv.includes('--check') && problems.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
