#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Counts, per UI file, the English put on screen without src/i18n.mjs (docs/proposals/i18n.md, "Tests"): a string or
// template with words given to textContent, innerText, innerHTML, title, placeholder, ariaLabel, alt, dataset.tooltip or an option group's
// label, set as one of those attributes, shown by alert, confirm or prompt, put in a variable named for what is drawn (const summary = …),
// given to a small helper that puts it in an element (text('p', '…'), a status setter, an undoable change and what the status bar says of
// it; found in each file by what it does with its parameter, see textHelpers), or a tutorial step's title, text or button; and in HTML, text and
// those attributes on an element without data-i18n or data-i18n-attr, or inside one marked translate="no" (the name Konjugate, a key
// cap, code). In the modules the windows and the main process share
// (src/*.mjs), a sentence put together for a window to show: pushed onto a list of problems or notes, given as a reason, why or
// error, thrown, or returned; and, in both, English given to a headline, label, title, description, sentence or list of reasons, or
// as a parameter's default value (shown when a caller leaves the value out). A
// line saying `i18n-ignore` is not counted (for text that is not for a person to read, with why), nor the lines from one saying
// `i18n-ignore-start` to one saying `i18n-ignore-end`.
//
// tests/i18nHardcodedText.test.mjs fails when a file's count rises above tests/i18nHardcodedText.baseline.json: new
// text goes into src/locales/en/<area>.json and through t(). Moving text out lowers a count; then
//   node scripts/countHardcodedText.mjs --update
// writes the lower counts as the new baseline, so they cannot rise again. Without --update it prints the counts; with --where, the
// line of each text counted too.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { english } from '../src/i18n.mjs';

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');
export const baselinePath = join(rootDirectory, 'tests', 'i18nHardcodedText.baseline.json');

// The code that draws what a person reads. The engine, the CLIs and modules that only compute are not UI.
const uiDirectories = ['src/renderer', 'src/exampleGuide', 'src/providerEditor', 'src/twinWindow', 'src/tutorials', 'src/documentViewer'];
const uiFiles = ['src/main.mjs'];

// Words a person reads: two letters or more, once interpolations and markup are taken out.
const hasWords = (text) => /[A-Za-z]{2,}/.test(String(text).replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' '));

const shownProperties = 'textContent|innerText|innerHTML|title|placeholder|ariaLabel|alt|dataset\\.tooltip';
// Each pattern ends where the shown value starts; what follows is read as one literal, or, when it is an expression
// (cond ? 'A' : 'B', plural(n, 'state')), as that expression (to its comma, semicolon or closing bracket, and on across lines a ? : is
// split over), counted once if any literal there has words.
const scriptPatterns = [
    new RegExp(String.raw`\.(?:${shownProperties}|label)\s*\+?=(?!=)\s*`, 'g'),
    new RegExp(String.raw`\b(?:${shownProperties}|message|detail|checkboxLabel|buttons)\s*:\s*`, 'g'),
    // A field of what a window draws: an option's label, a step's headline, a choice's description; or a variable of that name
    // given its words before they are drawn (const summary = … 'No equation').
    /(?<![\w.$'"])(?:headline|label|description|caption|tooltip|heading|subtitle|hint|note|reason|summary|explanation)\s*:(?!:)\s*/g,
    /setAttribute\(\s*['"](?:title|aria-label|placeholder|alt|data-tooltip)['"]\s*,\s*/g,
    /\b(?:alert|confirm|prompt)\(\s*/g,
    // A plot's words (Plotly): a trace's name, which its legend and hover show, and an annotation's text, each known by its line.
    /(?<=\b(?:type\s*:\s*'(?:scatter|scattergl|scatter3d|bar|histogram|heatmap|contour|surface|box|pie)'|mode\s*:\s*'[a-z+]+')[^\n]*)\bname\s*:\s*/g,
    /(?<=\b(?:xref|yref|showarrow)\b[^\n]*)\btext\s*:\s*|\btext\s*:\s*(?=[^\n]*\b(?:xref|yref|showarrow)\b)/g,
    // A line of a log a panel shows.
    /\bthis\.#(?:log|note)\(\s*/g
];
// A tutorial step's words, and its status: what the step says it sees, however it is put together (a ternary, a function's returns).
const tutorialPatterns = [/\b(?:text|nextLabel|hint|status)\s*:\s*/g];
// A variable of such a name given its words before they are drawn (const summary = equation ? 'Equation' : 'No equation'): only a
// literal at the value's own level counts, not one handed to a call there (document.createElement('label')).
const declarationPattern = /\b(?:const|let|var)\s+(?:headline|label|description|caption|tooltip|heading|subtitle|hint|note|reason|summary|explanation|message|text|status)\s*=(?![=>])\s*/g;

// A parameter's default value in English (({ rootName = 'Model' }), (message = 'Only a project window can do this.')): shown
// whenever a caller leaves it out, so a caller that forgets the translated word shows the English one. Counted in every file, as
// a capitalised word or a phrase, not a file name or an identifier ('Component.kjt', 'RuntimeError').
const defaultPattern = /(?<=[({,]\s*)[A-Za-z_$][\w$]*\s*=(?![=>])\s*(?=['"`])/g;
const readsAsDefaultText = (text) => /^[A-Z][a-z]+(?:[\s'’-]+[A-Za-z][a-z]*)*[.…]?$/.test(String(text).trim());

// The modules the windows and the main process share (src/*.mjs) put sentences together for a window to show: a problem or note
// pushed onto a list, a reason, why or error given as a value, an error thrown, a sentence returned. Counted there, with a
// literal taken as English when it reads as a sentence (three words or more, not a comment or a line of the code an export
// writes), so a module's names, ids and code are not.
const sharedPatterns = [
    // A line, reason or problem added to a list a person reads: a sentence, or a phrase that names something (Added node “${name}”).
    { pattern: /\b(?:problems|errors|notes|warnings|lines|reasons|parts|steps)\.push\(\s*/g, says: isPhrase },
    { pattern: /(?<![\w.$])(?:reason|why|problem|error|note|hint|warning|summary|message)\s*(?::(?!:)|=(?![=>]))\s*/g },
    { pattern: /\bthrow new \w*Error\(\s*/g, wholeCall: true },
    // An error made and handed on rather than thrown: rejected, passed to onError, returned or kept for later.
    { pattern: /(?<!\bthrow )\bnew \w*Error\(\s*/g, wholeCall: true },
    // Words handed straight to a rejection or a failure callback.
    { pattern: /(?:\breject|\bonError|\.#fail)\(\s*/g, startOnly: true },
    // A line of a log a panel shows, however short.
    { pattern: /\bthis\.#(?:log|note)\(\s*/g, says: hasWords },
    // A sentence returned (right after the return), or a list of them joined into one line.
    { pattern: /\breturn\s+/g, startOnly: true },
    { pattern: /\breturn\s+(?=\[)/g, joined: true },
    // English given another name a window shows: a headline, a label, a title or a description, a sentence, a list of reasons.
    { pattern: /(?<![\w.$'"])(?:headline|label|title|detail|details|description|caption|tooltip|heading|subtitle|explanation|advice|sentence|reasons|notes|problems|hints)\s*(?::(?!:)|=(?![=>]))\s*/g },
    // ... or a name that ends in one of those: a tool's toolDescription, an installNotice, a removalNote, a keyPageLabel.
    { pattern: /(?<![\w.$'"])[a-z]\w*(?:Description|Notice|Note|Label)\s*(?::(?!:)|=(?![=>]))\s*/g }
];
// Files that are not text for a person, or are generated from what is: the catalogs' own module, and the generated examples, SDK and
// integrator sources (code whose strings hold code).
const sharedSkipped = new Set(['src/i18n.mjs', 'src/pseudoLanguages.mjs', 'src/md5.mjs', 'src/programExamples.mjs', 'src/programSdkNames.mjs', 'src/programSdkSources.mjs', 'src/integratorSources.mjs']);
const isSentence = (text) => {
    const plain = String(text).replace(/\$\{[^}]*\}/g, ' x ').trim();
    return /[A-Za-z]+\s+[A-Za-z]+\s+[A-Za-z]+/.test(plain) && hasWords(plain) && !/^(?:\/\/|\/\*|\*|#)/.test(plain) && !/[;{}]$/.test(plain);
};
// A sentence, or a short phrase that starts with a word and names something in quotes: Added node “${name}”.
function isPhrase(text) {
    return isSentence(text) || /^[A-Z][a-z]+\b[^“\n]*“/.test(String(text));
}

// Whether the value starting at `offset` shows words: a literal there, else (unless `startOnly`) any literal in the value, but not a key
// handed to t() or a literal it is compared with.
function showsWords(source, offset, { says = hasWords, startOnly = false, wholeCall = false, top = false, joined = false } = {}) {
    const value = source.slice(offset, valueEnd(source, offset, { commas: !wholeCall, lines: joined }));
    // A list joined into one line of text (return [`Inputs: …`, `Steps: …`].join(' · ')): only such a list, not any returned array,
    // nor lines joined into a file (.join('\n'), the code or document an export writes).
    if (joined) return /^\[[\s\S]*\]\s*\.join\((?!\s*['"`]\\n)/.test(value) && literalsIn(value.slice(0, value.lastIndexOf(']') + 1), { top }).some(says);
    if ("'\"`".includes(value[0])) {
        const { text, inside } = readLiteral(value, 0);
        return says(text) || inside.some((code) => literalsIn(code, { top: true }).some(says));
    }
    if (startOnly) return false;
    return literalsIn(value, { top }).some(says);
}

// Whether a "/" at `index` opens a regular expression (after an operator, a bracket or `return`), whose quotes are not strings.
const regexAt = (text, index) => text[index] === '/' && text[index + 1] !== '/' && text[index + 1] !== '*'
    && /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof|\bcase)\s*$/.test(text.slice(Math.max(0, index - 12), index));
function regexEnd(text, index) {
    let inClass = false;
    index++;
    while (index < text.length && text[index] !== '\n' && (inClass || text[index] !== '/')) {
        if (text[index] === '\\') index++;
        else if (text[index] === '[') inClass = true;
        else if (text[index] === ']') inClass = false;
        index++;
    }
    return index + 1;
}

// The literal opening at `start` in `text`: where it ends, what it says, each ${…} (however deeply nested) read as " x ", and the code of
// each ${…} (`inside`), whose own literals (not those in a call or an object there) are shown too.
function readLiteral(text, start) {
    const quote = text[start];
    let said = '';
    const inside = [];
    let index = start + 1;
    while (index < text.length && text[index] !== quote) {
        if (text[index] === '\\') {
            said += text.slice(index, index + 2);
            index += 2;
        } else if (quote === '`' && text.startsWith('${', index)) {
            let depth = 1;
            index += 2;
            const opened = index;
            while (index < text.length && depth) {
                if ("'\"`".includes(text[index])) index = readLiteral(text, index).end;
                else if (regexAt(text, index)) index = regexEnd(text, index);
                else {
                    if (text[index] === '{') depth++;
                    else if (text[index] === '}') depth--;
                    index++;
                }
            }
            inside.push(text.slice(opened, index - 1));
            said += ' x ';
        } else if (quote !== '`' && text[index] === '\n') break;
        else said += text[index++];
    }
    return { end: index + 1, text: said, inside };
}

// The end of the call whose "(" is at `open`.
function callEnd(text, open) {
    let depth = 0;
    for (let index = open; index < text.length;) {
        if ("'\"`".includes(text[index])) {
            index = readLiteral(text, index).end;
            continue;
        }
        if ('([{'.includes(text[index])) depth++;
        else if (')]}'.includes(text[index]) && --depth === 0) return index + 1;
        index++;
    }
    return text.length;
}

// What the literals in `text` say, leaving out a key handed to t() (the whole call, with its values), a literal compared with === or !==,
// and, with `top`, any literal inside a call, an object or a list (a nested element, a class name).
function literalsIn(text, { top = false } = {}) {
    const said = [];
    let depth = 0;
    for (let index = 0; index < text.length;) {
        const translation = /^(?:t|englishText|messageIn|LocalizedError|messagePart)\(/.exec(text.slice(index, index + 20));
        if (translation && !/[\w$.]/.test(text[index - 1] ?? '')) {
            index = callEnd(text, index + translation[0].length - 1);
            continue;
        }
        if ("'\"`".includes(text[index])) {
            const { end, text: words, inside } = readLiteral(text, index);
            const compared = /[=!]==?\s*$/.test(text.slice(0, index)) || /^\s*[=!]==?/.test(text.slice(end));
            if (!compared && (!top || depth === 0)) said.push(words, ...inside.flatMap((code) => literalsIn(code, { top: true })));
            index = end;
            continue;
        }
        if ('([{'.includes(text[index])) depth++;
        else if (')]}'.includes(text[index])) depth--;
        index++;
    }
    return said;
}

// Where the value starting at `offset` ends: at a comma, a semicolon or a closing bracket of its own level, or at the end of its line, so the
// next property or statement is not read as part of it. With `commas` false, the value is a call's whole list of arguments (an error
// given its line before its sentence).
function valueEnd(source, offset, { commas = true, lines = false } = {}) {
    let depth = 0;
    for (let index = offset; index < source.length; index++) {
        const character = source[index];
        // A value goes on to the next line when this one ends in an operator or the next begins with one (a ? : split over lines), and,
        // for a list (`lines`), inside the bracket it opened.
        if (character === '\n') {
            if (lines && depth > 0) continue;
            const next = source.slice(index + 1, source.indexOf('\n', index + 1) >>> 0).trimStart();
            const before = source.slice(Math.max(offset, source.lastIndexOf('\n', index - 1) + 1), index).trimEnd();
            if (!/(?:[?:+(=]|\|\||&&|\?\?)$/.test(before) && !/^(?:[?:+]|\|\||&&|\?\?)/.test(next)) return index;
            continue;
        }
        if ("'\"`".includes(character)) {
            index = readLiteral(source, index).end - 1;
            continue;
        }
        if ('([{'.includes(character)) depth++;
        else if (')]}'.includes(character)) {
            if (depth === 0) return index;
            depth--;
        } else if (((commas && character === ',') || character === ';') && depth === 0) return index;
    }
    return source.length;
}

// The arguments of a call starting at `offset` (just after its "("), split at its own commas, each as source text.
function callArguments(source, offset) {
    const parts = [];
    let depth = 0;
    let start = offset;
    for (let index = offset; index < source.length && index < offset + 20000; index++) {
        const character = source[index];
        if ("'\"`".includes(character)) {
            index = readLiteral(source, index).end - 1;
            continue;
        }
        if ('([{'.includes(character)) depth++;
        else if (')]}'.includes(character)) {
            if (depth === 0) {
                parts.push(source.slice(start, index));
                return parts.map((part) => part.trim());
            }
            depth--;
        } else if (character === ',' && depth === 0) {
            parts.push(source.slice(start, index));
            start = index + 1;
        }
    }
    return parts.map((part) => part.trim());
}

// Small helpers that make an element and give it its text, such as text('p', 'Install package') or element('div', 'row', 'None yet'):
// a function whose parameter is set as an element's textContent, innerText or title, or whose rest parameter is appended to it, or that
// hands a parameter on to such a helper in its text's place. Found in each file by itself, so a helper of any name is seen. Each is
// { name: { index, rest } }, `index` being the argument that holds the text.
const helperDeclaration = /(?:function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\(([^)]*)\)\s*=>)/g;
export function textHelpers(source, known = {}) {
    const found = { ...known };
    const declarations = [...source.matchAll(helperDeclaration)].map((match) => {
        const parameters = callArguments(`${match[2] ?? match[4]})`, 0).map((parameter) => {
            const rest = parameter.startsWith('...');
            const name = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(parameter)?.[1] ?? null;
            return { name, rest };
        });
        const bodyStart = match.index + match[0].length;
        const bodyEnd = functionEnd(source, bodyStart);
        return { name: match[1] ?? match[3], parameters, body: source.slice(bodyStart, bodyEnd) };
    });
    // A helper that hands its text on to another is found once that other one is, so look again until nothing new turns up.
    for (let pass = 0; pass < 3; pass++) {
        for (const { name, parameters, body } of declarations) {
            if (found[name]) continue;
            parameters.forEach(({ name: parameter, rest }, index) => {
                if (!parameter || found[name]) return;
                const shown = new RegExp(String.raw`(?:\.(?:textContent|innerText|title)\s*=\s*|\b(?:textContent|innerText)\s*:\s*)${parameter}\s*[;,}\n]`).test(body)
                    || shownValues(body).some((value) => new RegExp(String.raw`(?<![\w$.'"]|[=!]==?\s*)${parameter}(?![\w$(.]|\s*(?:[=!]==?|\?(?![?.])))`).test(value))
                    || (rest && new RegExp(String.raw`\.(?:append|replaceChildren)\(\s*\.\.\.${parameter}\b`).test(body));
                const handedOn = Object.entries(found).some(([helper, { index: at, rest: many }]) => [...body.matchAll(new RegExp(String.raw`(?<![\w$.])${helper}\(`, 'g'))]
                    .some((call) => callArguments(body, call.index + call[0].length).some((argument, position) => (many ? position >= at : position === at) && argument === parameter)));
                if (shown || handedOn) found[name] = { index, rest };
            });
        }
    }
    return found;
}

// Where the function whose declaration ends at `offset` ends: at the brace closing its body, or, for an arrow function without one,
// at the end of its line.
function functionEnd(source, offset) {
    const open = /^\s*\{/.exec(source.slice(offset, offset + 40));
    if (!open) return nthLineEnd(source, offset, 1);
    return callEnd(source, offset + open[0].length - 1);
}

// The values a body gives to textContent, innerText or title, each without the t() calls in it (a key and its values are not the
// words shown).
function shownValues(body) {
    return [...body.matchAll(/\.(?:textContent|innerText|title)\s*=\s*/g)].map((match) => {
        const start = match.index + match[0].length;
        let value = body.slice(start, valueEnd(body, start));
        for (let call; (call = /(?<![\w$.])(?:t|localizedMessage)\(/.exec(value));) value = value.slice(0, call.index) + value.slice(callEnd(value, call.index + call[0].length - 1));
        return value;
    });
}

function nthLineEnd(source, offset, lines) {
    let end = offset;
    for (let line = 0; line < lines && end >= 0; line++) end = source.indexOf('\n', end + 1);
    return end < 0 ? source.length : end;
}

// The literals an argument shows: those at its own level (a literal, or one side of a ? :, or part of a sum), not one inside a call, an
// object or a list (a nested element, a t() key, a class name) nor one compared.
export const shownLiterals = (argument) => literalsIn(argument, { top: true });

// The calls of those helpers whose text is English: a literal with words in the text's place, or in an expression there.
function countHelperCalls(source, helpers, ignored, lineOf, where) {
    let count = 0;
    for (const [name, { index, rest }] of Object.entries(helpers)) {
        for (const call of source.matchAll(new RegExp(String.raw`(?<![\w$.])(?<!function\s)${name.replace(/\$/g, '\\$')}\(`, 'g'))) {
            if (ignored.has(lineOf(call.index))) continue;
            const texts = callArguments(source, call.index + call[0].length).filter((argument, position) => (rest ? position >= index : position === index));
            if (texts.some((argument) => shownLiterals(argument).some(hasWords))) {
                count++;
                where?.push(lineOf(call.index) + 1);
            }
        }
    }
    return count;
}

// Whether an offset in `source` is inside a string or a comment, found once by reading it from the start.
function textSpans(source) {
    const spans = [];
    for (let index = 0; index < source.length;) {
        const character = source[index];
        if (character === '/' && source[index + 1] === '/') {
            const end = source.indexOf('\n', index);
            spans.push([index, end < 0 ? source.length : end]);
            index = end < 0 ? source.length : end;
        } else if (character === '/' && source[index + 1] === '*') {
            const end = source.indexOf('*/', index + 2);
            spans.push([index, end < 0 ? source.length : end + 2]);
            index = end < 0 ? source.length : end + 2;
        } else if ("'\"`".includes(character)) {
            const { end } = readLiteral(source, index);
            spans.push([index, end]);
            index = end;
        } else if (regexAt(source, index)) index = regexEnd(source, index);
        else index++;
    }
    return (offset) => {
        let low = 0;
        let high = spans.length - 1;
        while (low <= high) {
            const middle = (low + high) >> 1;
            if (spans[middle][1] <= offset) low = middle + 1;
            else if (spans[middle][0] > offset) high = middle - 1;
            else return true;
        }
        return false;
    };
}

// `shared` counts a shared module's sentences; `both` counts a file as a window's and as a shared module (the web edition's stand-ins for
// the desktop's main process, src/renderer/webShims, draw on the page and answer as main.mjs would), each value once.
// The lines not counted: each saying `i18n-ignore`, and each from a line saying `i18n-ignore-start` to the next saying `i18n-ignore-end`
// (a table of data whose English is the catalog's source, shown by its id through t()).
function ignoredLines(lines) {
    const ignored = new Set();
    let inBlock = false;
    lines.forEach((line, index) => {
        if (line.includes('i18n-ignore-start')) inBlock = true;
        if (inBlock || line.includes('i18n-ignore')) ignored.add(index);
        if (line.includes('i18n-ignore-end')) inBlock = false;
    });
    return ignored;
}

export function countScript(source, { tutorial = false, shared = false, both = false, helpers = {}, where = null } = {}) {
    let count = 0;
    // A sentence a window's function returns for it to show (a tutorial action's note, "Saved to …"), anywhere in what it returns.
    const windowPatterns = [...(tutorial ? [...scriptPatterns, ...tutorialPatterns] : scriptPatterns).map((pattern) => ({ pattern, says: hasWords })), { pattern: declarationPattern, says: hasWords, top: true }, { pattern: /\breturn\s+/g, says: isSentence }];
    const sharedOnes = sharedPatterns.map((entry) => ({ says: isSentence, ...entry }));
    const defaults = { pattern: defaultPattern, says: readsAsDefaultText, startOnly: true };
    const patterns = [...(both ? [...windowPatterns, ...sharedOnes] : (shared ? sharedOnes : windowPatterns)), defaults];
    const lines = source.split('\n');
    const ignored = ignoredLines(lines);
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
    const counted = new Set();
    const notCode = textSpans(source);
    for (const { pattern, startOnly = false, wholeCall = false, says, top = false, joined = false } of patterns) {
        for (const match of source.matchAll(pattern)) {
            const at = match.index + match[0].length;
            // Words in a string ("reported an error: …") or a comment ("message: the engine's text") are not code naming a field.
            if (counted.has(at) || ignored.has(lineOf(match.index)) || notCode(match.index)) continue;
            if (showsWords(source, at, { says, startOnly, wholeCall, top, joined })) {
                counted.add(at);
                count++;
                where?.push(lineOf(match.index) + 1);
            }
        }
    }
    if (!shared || both) {
        count += countHelperCalls(source, textHelpers(source, helpers), ignored, lineOf, where);
        // A list joined with an English comma for a person to read: joinList (src/i18n.mjs) puts the language's own separator ("、" in
        // Japanese). A list that is not read (a CSS value, text a person edits and that is read back) says i18n-ignore.
        // Inside a template's ${…} too, so not judged by notCode, which takes a whole template for text.
        for (const match of source.matchAll(/\.join\(\s*(['"`]), \1\s*\)/g)) {
            if (ignored.has(lineOf(match.index))) continue;
            count++;
            where?.push(lineOf(match.index) + 1);
        }
    }
    return count;
}

// HTML outside <script> and <style>: each text run and each title, placeholder, aria-label, alt or data-tooltip with words, unless
// its element (for text, the element it is directly in) carries data-i18n, or data-i18n-attr naming that attribute. An element
// whose message places it (<0>…</0>, src/i18n.mjs) is in that message.
export function countHtml(source) {
    const body = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<!doctype[^>]*>/gi, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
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
        const translated = Boolean(key) || placed || /\btranslate="no"/.test(attributes) || Boolean(stack.at(-1)?.untranslatable);
        const translatedAttributes = new Set((/\bdata-i18n-attr="([^"]*)"/.exec(attributes)?.[1] ?? '').split(';').map((pair) => pair.split(':')[0].trim()));
        for (const attribute of attributes.matchAll(/(?:^|\s)(title|placeholder|aria-label|alt|data-tooltip)="([^"]*)"/g)) {
            if (hasWords(attribute[2]) && !translatedAttributes.has(attribute[1])) count++;
        }
        if (!voidElements.has(name.toLowerCase()) && !attributes.trim().endsWith('/')) stack.push({ name: name.toLowerCase(), translated, untranslatable: /\btranslate="no"/.test(attributes) || Boolean(stack.at(-1)?.untranslatable), places: placed || /<\d+>/.test(english[key] ?? '') });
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

export async function countHardcodedText({ where = null } = {}) {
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
    const sources = new Map();
    for (const path of paths) sources.set(path, await readFile(path, 'utf8'));
    // A helper another file exports (src/twinWindow/common.mjs's element) is counted where it is imported.
    const exported = new Map([...sources].filter(([path]) => path.endsWith('.mjs')).map(([path, source]) => [path, textHelpers(source)]));
    const importedHelpers = (path, source) => Object.assign({}, ...[...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g)].map((match) => {
        const from = exported.get(join(dirname(path), match[2])) ?? {};
        const names = match[1].split(',').map((name) => name.trim().split(/\s+as\s+/));
        return Object.fromEntries(names.filter(([name]) => from[name]).map(([name, local]) => [local ?? name, from[name]]));
    }));
    for (const path of paths.sort()) {
        const source = sources.get(path);
        const file = relative(rootDirectory, path).split('\\').join('/');
        const lines = where ? [] : null;
        const count = path.endsWith('.html') ? countHtml(source) : countScript(source, { tutorial: file.startsWith('src/tutorials/'), shared: shared.has(file), both: file.startsWith('src/renderer/webShims/'), helpers: importedHelpers(path, source), where: lines });
        if (lines?.length) where.push(...lines.sort((a, b) => a - b).map((line) => `${file}:${line}`));
        if (count) counts[file] = count;
    }
    return counts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const where = process.argv.includes('--where') ? [] : null;
    const counts = await countHardcodedText({ where });
    if (where) for (const place of where) console.log(place);
    if (process.argv.includes('--update')) {
        await writeFile(baselinePath, `${JSON.stringify(counts, null, 4)}\n`);
        console.log(`Wrote ${relative(rootDirectory, baselinePath)}.`);
    }
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    for (const [file, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(6)}  ${file}`);
    console.log(`${String(total).padStart(6)}  in all`);
}
