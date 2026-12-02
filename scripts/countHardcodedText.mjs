#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Counts, per UI file, the English put on screen without src/i18n.mjs (docs/proposals/i18n.md, "Tests"): a string or
// template with words given to textContent, innerText, innerHTML, title, placeholder, ariaLabel, alt or dataset.tooltip, set as one of
// those attributes, shown by alert, confirm or prompt, or a tutorial step's title, text or button; and in HTML, text and
// those attributes on an element without data-i18n or data-i18n-attr. In the modules the windows and the main process share
// (src/*.mjs), a sentence put together for a window to show: pushed onto a list of problems or notes, given as a reason, why or
// error, thrown, or returned. A line saying `i18n-ignore` is not counted (for text that is not for a person to read, with why).
//
// tests/i18nHardcodedText.test.mjs fails when a file's count rises above tests/i18nHardcodedText.baseline.json: new
// text goes into src/locales/en.json and through t(). Moving text out lowers a count; then
//   node scripts/countHardcodedText.mjs --update
// writes the lower counts as the new baseline, so they cannot rise again. Without --update it prints the counts.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import english from '../src/locales/en.json' with { type: 'json' };

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');
export const baselinePath = join(rootDirectory, 'tests', 'i18nHardcodedText.baseline.json');

// The code that draws what a person reads. The engine, the CLIs and modules that only compute are not UI.
const uiDirectories = ['src/renderer', 'src/exampleGuide', 'src/providerEditor', 'src/twinWindow', 'src/tutorials'];
const uiFiles = ['src/main.mjs'];

// Words a person reads: two letters or more, once interpolations and markup are taken out.
const hasWords = (text) => /[A-Za-z]{2,}/.test(String(text).replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' '));

const literal = String.raw`(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|` + '`((?:\\\\.|[^`\\\\])*)`)';
const shownProperties = 'textContent|innerText|innerHTML|title|placeholder|ariaLabel|alt|dataset\\.tooltip';
// Each pattern ends where the shown value starts; what follows is read as one literal, or, when it is an expression
// (cond ? 'A' : 'B', plural(n, 'state')), as the rest of its line, counted once if any literal there has words.
const scriptPatterns = [
    new RegExp(String.raw`\.(?:${shownProperties})\s*\+?=\s*`, 'g'),
    new RegExp(String.raw`\b(?:${shownProperties}|message|detail|checkboxLabel|buttons)\s*:\s*`, 'g'),
    /setAttribute\(\s*['"](?:title|aria-label|placeholder|alt|data-tooltip)['"]\s*,\s*/g,
    /\b(?:alert|confirm|prompt)\(\s*/g
];
const literalAtStart = new RegExp(`^${literal}`);
const literalAnywhere = new RegExp(literal, 'g');
// A key handed to the catalogs is not English on screen.
const translationCall = new RegExp(String.raw`\b(?:t|englishText|LocalizedError)\(\s*` + literal, 'g');
const tutorialPatterns = [/\b(?:text|nextLabel|hint)\s*:\s*/g];

// The modules the windows and the main process share (src/*.mjs) put sentences together for a window to show: a problem or note
// pushed onto a list, a reason, why or error given as a value, an error thrown, a sentence returned. Counted there, with a
// literal taken as English when it reads as a sentence (three words or more, not a comment or a line of the code an export
// writes), so a module's names, ids and code are not.
const sharedPatterns = [
    { pattern: /\b(?:problems|errors|notes|warnings|lines|reasons|parts|steps)\.push\(\s*/g },
    { pattern: /(?<![\w.$])(?:reason|why|problem|error|note|hint|warning|summary|message)\s*(?::(?!:)|=(?![=>]))\s*/g },
    { pattern: /\bthrow new \w*Error\(\s*/g },
    { pattern: /\breturn\s+/g, startOnly: true }
];
// Files that are not text for a person, or are generated from what is: the catalogs' own module, and the generated examples, SDK and
// integrator sources (code whose strings hold code).
const sharedSkipped = new Set(['src/i18n.mjs', 'src/pseudoLanguages.mjs', 'src/md5.mjs', 'src/programExamples.mjs', 'src/programSdkNames.mjs', 'src/programSdkSources.mjs', 'src/integratorSources.mjs']);
const isSentence = (text) => {
    const plain = String(text).replace(/\$\{[^}]*\}/g, ' x ').trim();
    return /[A-Za-z]+\s+[A-Za-z]+\s+[A-Za-z]+/.test(plain) && hasWords(plain) && !/^(?:\/\/|\/\*|\*|#)/.test(plain) && !/[;{}]$/.test(plain);
};

// Whether the value starting at `offset` shows words: a literal there, else (unless `startOnly`) any literal in the rest of the line.
function showsWords(source, offset, { says = hasWords, startOnly = false } = {}) {
    const start = literalAtStart.exec(source.slice(offset, offset + 20000));
    if (start) return says(start[1] ?? start[2] ?? start[3] ?? '');
    if (startOnly) return false;
    const end = source.indexOf('\n', offset);
    const rest = source.slice(offset, end < 0 ? source.length : end).replace(translationCall, '');
    return [...rest.matchAll(literalAnywhere)].some((match) => says(match[1] ?? match[2] ?? match[3] ?? ''));
}

export function countScript(source, { tutorial = false, shared = false } = {}) {
    let count = 0;
    const patterns = shared ? sharedPatterns : (tutorial ? [...scriptPatterns, ...tutorialPatterns] : scriptPatterns).map((pattern) => ({ pattern }));
    const lines = source.split('\n');
    const ignored = new Set(lines.map((line, index) => (line.includes('i18n-ignore') ? index : -1)).filter((index) => index >= 0));
    const lineStarts = [0];
    for (let index = 0; index < source.length; index++) if (source[index] === '\n') lineStarts.push(index + 1);
    const lineOf = (offset) => {
        let low = 0;
        let high = lineStarts.length - 1;
        while (low < high) {
            const middle = (low + high + 1) >> 1;
            if (lineStarts[middle] <= offset) low = middle; else high = middle - 1;
        }
        return low;
    };
    for (const { pattern, startOnly = false } of patterns) {
        for (const match of source.matchAll(pattern)) {
            if (!ignored.has(lineOf(match.index)) && showsWords(source, match.index + match[0].length, { says: shared ? isSentence : hasWords, startOnly })) count++;
        }
    }
    return count;
}

// HTML outside <script> and <style>: each text run and each title, placeholder, aria-label, alt or data-tooltip with words, unless
// its element (for text, the element it is directly in) carries data-i18n, or data-i18n-attr naming that attribute. An element
// whose message places it (<0>…</0>, src/i18n.mjs) is in that message.
export function countHtml(source) {
    const body = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
    let count = 0;
    const stack = [];
    const tagPattern = /<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g;
    const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
    for (const match of body.matchAll(tagPattern)) {
        const [, closing, name, attributes, text] = match;
        if (text !== undefined) {
            if (hasWords(text) && !stack.at(-1)?.translated) count++;
            continue;
        }
        if (closing) {
            const at = stack.map((entry) => entry.name).lastIndexOf(name.toLowerCase());
            if (at >= 0) stack.length = at;
            continue;
        }
        const key = /\bdata-i18n="([^"]*)"/.exec(attributes)?.[1];
        const placed = stack.at(-1)?.places ?? false;
        const translated = Boolean(key) || placed;
        const translatedAttributes = new Set((/\bdata-i18n-attr="([^"]*)"/.exec(attributes)?.[1] ?? '').split(';').map((pair) => pair.split(':')[0].trim()));
        for (const attribute of attributes.matchAll(/(?:^|\s)(title|placeholder|aria-label|alt|data-tooltip)="([^"]*)"/g)) {
            if (hasWords(attribute[2]) && !translatedAttributes.has(attribute[1])) count++;
        }
        if (!voidElements.has(name.toLowerCase()) && !attributes.trim().endsWith('/')) stack.push({ name: name.toLowerCase(), translated, places: placed || /<\d+>/.test(english[key] ?? '') });
    }
    return count;
}

async function* filesIn(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) yield* filesIn(path);
        else if (/\.(mjs|html)$/.test(entry.name)) yield path;
    }
}

export async function countHardcodedText() {
    const counts = {};
    const paths = [...uiFiles.map((file) => join(rootDirectory, file))];
    for (const directory of uiDirectories) for await (const path of filesIn(join(rootDirectory, directory))) paths.push(path);
    const shared = new Set();
    for (const entry of await readdir(join(rootDirectory, 'src'), { withFileTypes: true })) {
        const file = `src/${entry.name}`;
        if (entry.isFile() && entry.name.endsWith('.mjs') && !uiFiles.includes(file) && !sharedSkipped.has(file)) {
            shared.add(file);
            paths.push(join(rootDirectory, file));
        }
    }
    for (const path of paths.sort()) {
        const source = await readFile(path, 'utf8');
        const file = relative(rootDirectory, path).split('\\').join('/');
        const count = path.endsWith('.html') ? countHtml(source) : countScript(source, { tutorial: file.startsWith('src/tutorials/'), shared: shared.has(file) });
        if (count) counts[file] = count;
    }
    return counts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const counts = await countHardcodedText();
    if (process.argv.includes('--update')) {
        await writeFile(baselinePath, `${JSON.stringify(counts, null, 4)}\n`);
        console.log(`Wrote ${relative(rootDirectory, baselinePath)}.`);
    }
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    for (const [file, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(6)}  ${file}`);
    console.log(`${String(total).padStart(6)}  in all`);
}
