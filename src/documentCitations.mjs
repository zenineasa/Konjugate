/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Checking a value's source against its document (docs/proposals/assistantDocuments.md, decision 3): the quote must be on the page it
// names, in the document as it is now, and must hold the value and its unit as proposed, or a value and a unit the proposal's unit
// converts from (2.5 m³/h is 6.944e-4 m³/s). The page's text and the quote are compared as words, so a line broken in the PDF, a
// ligature, a hyphen at a line's end, curly quotes or a dash of another length do not count; case does not either. A quote is at most a
// sentence or a table's row.
//
// checkCitation({ source: { page, quote }, value, unit }, text) → { status, ... }, `text` the document's pages (src/documentText.mjs) or
// null when the document cannot be read here. The statuses: 'found' (with `from: { value, unit }`, what the quote says, when it was
// converted), 'wrongPage' (with `foundOnPage`), 'notInDocument', 'valueNotInQuote', 'noPage', 'quoteTooLong', 'noQuote' and
// 'documentUnavailable'. Only 'found' is a source.

import { parseUnit, unitConversion } from './units.mjs';
import { isPicturePageOf } from './documentSearch.mjs';

export const maximumQuoteCharacters = 300;

// Text as words: lower case, ligatures opened, soft hyphens and a hyphen ending a line joined, every run of space one space, quotes and
// dashes one kind each, and the multiplication and middle dots as the units catalogue reads them.
export function citationText(text) {
    return String(text ?? '').normalize('NFKC')
        .replace(/\u00ad/g, '')
        .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
        .replace(/[‘’‚‛′]/g, '\'').replace(/[“”„‟″]/g, '"')
        .replace(/[‐‑‒–—―−]/g, '-')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

// The numbers a quote gives, each with what follows it: "2.5 m³/h" and "2,5 m³/h" (a decimal comma, as many datasheets write), "1.2e-3",
// "1.2 × 10^-3" and "1.2·10⁻³". A comma between digits groups thousands when three digits follow it and others do (1,200.5).
const superscripts = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };
const numberPattern = /(?<![\p{L}\d.,])[-+−]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)(?:\s*(?:[eE][-+]?\d+|[×x·*]\s*10\s*(?:\^\s*[-+−]?\d+|[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)))?/gu;
function numbersIn(quote) {
    const found = [];
    for (const match of quote.matchAll(numberPattern)) {
        let text = match[0].replace('−', '-');
        let exponent = 0;
        const power = /(?:[eE]([-+]?\d+)|[×x·*]\s*10\s*(?:\^\s*([-+−]?\d+)|([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)))$/.exec(text);
        if (power) {
            exponent = Number((power[1] ?? power[2] ?? [...power[3]].map((character) => superscripts[character]).join('')).replace('−', '-'));
            text = text.slice(0, power.index).trim();
        }
        const mantissa = /^\s*[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
        const value = Number(mantissa) * 10 ** exponent;
        if (Number.isFinite(value)) found.push({ value, end: match.index + match[0].length });
    }
    return found;
}

// The units a quote may give a number in: the one or two words after it, and, in a quote holding that one number only, any word of the
// quote the catalogue reads as a unit (a table's unit column, or "Area (m²): 4.2"). In "2.5 m³/h at 3 bar" bar is 3's, never 2.5's.
function unitsAfter(quote, end) {
    const words = quote.slice(end).trim().split(/\s+/).slice(0, 2).map((word) => word.replace(/^[([]|[)\],;:.]+$/g, ''));
    return [words[0], words.slice(0, 2).join(' '), words.slice(0, 2).join('')].filter(Boolean);
}
function unitWords(quote) {
    return quote.split(/[\s:;,]+/).map((word) => word.replace(/^[([]+|[)\]]+$/g, '')).filter((word) => word && !/^\d/.test(word) && parseUnit(word));
}

const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b), 1e-300);

// Whether the quote holds `value` in `unit`: a number of it, in the proposed unit, in a unit converting to it, or without a unit
// when the value has none. Returns { from } (the quote's value and unit, when converted) or null.
export function quoteHolds(quote, value, unit = '') {
    if (!Number.isFinite(value)) return null;
    const unitText = String(unit ?? '').trim();
    const target = parseUnit(unitText);
    const numbers = numbersIn(quote);
    for (const number of numbers) {
        const after = unitsAfter(quote, number.end);
        const candidates = [...new Set([...after, ...(numbers.length === 1 ? unitWords(quote) : [])])];
        for (const written of candidates) {
            if (!target) break;
            const conversion = unitConversion(written, target);
            if (conversion.error) continue;
            const converted = number.value * conversion.scale + conversion.offset;
            // The same unit is held to the number as written; a conversion to the rounding a person would write (a part in a thousand).
            if (close(converted, value, conversion.identity ? 1e-9 : 1e-3)) return conversion.identity ? { from: null } : { from: { value: number.value, unit: written } };
        }
        // A unit the catalogue does not read is held to being written as the value's own, after the number (or, alone, in its row).
        const written = (numbers.length === 1 ? [...after, ...quote.split(/[\s:;,()[\]]+/)] : after).map(citationText);
        if (close(number.value, value, 1e-9) && (!unitText || target?.kind === 'dimensionless' || written.includes(citationText(unitText)))) return { from: null };
    }
    return null;
}

// Whether `text` holds `words` as whole words: a quote that begins or ends inside a number or a word ("5 bar" in "25 bar") does not.
const wordCharacter = /[\p{L}\p{N}]/u;
export const holdsWords = (text, words) => wordsAt(text, words) >= 0;
// Where `text` first holds `words` as whole words, or -1 (the document viewer marks them there, src/documentQuoteMarks.mjs).
export function wordsAt(text, words) {
    if (!words) return -1;
    for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
        const before = text[at - 1];
        const after = text[at + words.length];
        const startsInside = before !== undefined && wordCharacter.test(before) && wordCharacter.test(words[0]);
        const endsInside = after !== undefined && wordCharacter.test(after) && wordCharacter.test(words.at(-1));
        // A decimal point or comma before the quote's first digit, or after its last, is inside a number too ("2.5" in "12.5").
        const inNumber = (/\d/.test(words[0]) && /[.,]/.test(before ?? '') && /\d/.test(text[at - 2] ?? '')) || (/\d/.test(words.at(-1)) && /[.,]/.test(after ?? '') && /\d/.test(text[at + words.length + 1] ?? ''));
        if (!startsInside && !endsInside && !inNumber) return at;
    }
    return -1;
}

export function checkCitation({ source, value, unit }, text) {
    const quote = String(source?.quote ?? '').trim();
    if (!quote) return { status: 'noQuote' };
    if (quote.length > maximumQuoteCharacters) return { status: 'quoteTooLong' };
    if (!text || !Array.isArray(text.pages)) return { status: 'documentUnavailable' };
    const page = Number(source?.page);
    if (!Number.isInteger(page) || page < 1 || page > text.pages.length) return { status: 'noPage', pages: text.pages.length };
    const wanted = citationText(quote);
    if (!holdsWords(citationText(text.pages[page - 1]), wanted)) {
        const elsewhere = text.pages.findIndex((pageText) => holdsWords(citationText(pageText), wanted));
        if (elsewhere >= 0) return { status: 'wrongPage', foundOnPage: elsewhere + 1 };
        // A page without text (a scan, a drawing, a photo) was sent as a picture: its quote cannot be checked here, only that it
        // holds the value. The person checks it on the page (docs/proposals/assistantDocuments.md, stage 2).
        if (isPicturePageOf(text, page)) return quoteHolds(quote, Number(value), unit) ? { status: 'onPicture' } : { status: 'valueNotInQuote' };
        return { status: 'notInDocument' };
    }
    const held = quoteHolds(quote, Number(value), unit) ?? heldWithColumnUnit(text, page, quote, Number(value), unit);
    if (!held) return { status: 'valueNotInQuote' };
    return { status: 'found', ...(held.from ? { from: held.from } : {}) };
}

// The unit a spreadsheet column's header gives (its last part in brackets or parentheses, after a comma, a slash or "in"), or ''.
export function unitInHeader(header) {
    const text = String(header ?? '').trim();
    const match = /\[([^\]]+)\]\s*$/.exec(text) ?? /\(([^()]+)\)\s*$/.exec(text) ?? /,\s*([^,]+)$/.exec(text) ?? /\s\/\s*\(?([^()]+?)\)?$/.exec(text) ?? /\bin\s+(\S+)$/i.exec(text);
    return match ? match[1].trim() : '';
}

// A row of a spreadsheet's page quoted for a value whose unit is in its column's header ("Flow [m³/h]" over "12.5"): held when a cell the
// quote holds, with that unit, holds the value (src/documentFormats.mjs: a sheet's page is its header row, then rows, cells tab-separated).
function heldWithColumnUnit(text, page, quote, value, unit) {
    if (text.kind !== 'sheet' || !text.pageNames?.[page - 1]?.header) return null;
    const [header, ...rows] = String(text.pages[page - 1] ?? '').split('\n');
    const columns = header.split('\t');
    const wanted = citationText(quote);
    for (const row of rows) {
        if (!holdsWords(citationText(row), wanted)) continue;
        const cells = row.split('\t');
        for (let column = 0; column < cells.length; column += 1) {
            const cell = cells[column].trim();
            const columnUnit = unitInHeader(columns[column]);
            if (!cell || !columnUnit || !holdsWords(wanted, citationText(cell))) continue;
            const held = quoteHolds(`${cell} ${columnUnit}`, value, unit);
            if (held) return held;
        }
    }
    return null;
}

// Where a quote is now in a changed document, for Check again: the page it is on (the one it was on first), or, when its words are gone,
// the line on its old page most like it, as the new text to take or not. { status: 'same' | 'moved' | 'changed' | 'vanished', page, text }.
// A quote read from a picture (`onPicture`) whose page still has no text is 'picture': only the person can check it, on the page.
export function findQuoteAgain({ page, quote, onPicture = false }, text) {
    const wanted = citationText(quote);
    const pages = text?.pages ?? [];
    if (page >= 1 && page <= pages.length && holdsWords(citationText(pages[page - 1]), wanted)) return { status: 'same', page };
    const elsewhere = pages.findIndex((pageText) => holdsWords(citationText(pageText), wanted));
    if (elsewhere >= 0) return { status: 'moved', page: elsewhere + 1 };
    if (onPicture && page >= 1 && page <= pages.length && isPicturePageOf(text, page)) return { status: 'picture', page };
    // The line sharing most words with the quote, on its page or, failing that, any page; a line sharing fewer than half is not it.
    const words = new Set(wanted.split(' ').filter((word) => /\p{L}/u.test(word)));
    let best = null;
    const order = page >= 1 && page <= pages.length ? [page - 1, ...pages.keys()] : [...pages.keys()];
    for (const index of order) {
        for (const line of String(pages[index] ?? '').split('\n')) {
            const lineWords = new Set(citationText(line).split(' '));
            const shared = [...words].filter((word) => lineWords.has(word)).length;
            if (shared && (!best || shared > best.shared)) best = { shared, page: index + 1, text: line.replace(/\s+/g, ' ').trim() };
        }
        if (best && best.shared * 2 >= words.size) break;
    }
    return best && best.shared * 2 >= words.size ? { status: 'changed', page: best.page, text: best.text } : { status: 'vanished' };
}
