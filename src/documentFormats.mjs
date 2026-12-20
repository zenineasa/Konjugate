/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents read as text without PDF.js (docs/proposals/assistantDocuments.md, stage 6): spreadsheets (CSV, TSV, Excel's .xlsx), plain
// text and Markdown, and Word's .docx. Each is read into pages, as a PDF is, so a value is cited by its page and the words on it:
//
// - A spreadsheet is pages of rows: at most `rowsPerPage` rows (fewer when they are long), each row one line, its cells separated by a tab,
//   a sheet's header row repeated at the top of each of its pages so a page's columns are named on it. `pageNames` says each page's sheet
//   and the rows it holds, and whether its first line is the header (the citation check reads a column's unit there,
//   src/documentCitations.mjs).
// - Plain text is split at its form feeds, or, with none, into pages of about `textPageCharacters` characters at line ends.
// - A Word document is split where Word last laid its pages out (the page breaks it keeps in the file) and at page breaks typed in; one
//   with neither is split as plain text is. A table's row is one line, its cells separated by a tab.
//
// No Node and no DOM: the main process reads with it (src/documentText.mjs) and so does the web edition, in the page. The .xlsx and .docx
// files are zip archives of XML, opened with fflate and read with a small reader of the few elements these files use.

import { unzipSync } from 'fflate';
import { LocalizedError } from './i18n.mjs';

export const rowsPerPage = 50;
const sheetPageCharacters = 4000;
export const textPageCharacters = 3000;
// What one document may hold, read: more is refused, not cut, so a citation never points into a part that was not read.
export const maximumDocumentCharacters = 50_000_000;
// What an archive may unpack to (a small file that unpacks to gigabytes is refused).
const maximumUnpackedBytes = 512 * 1024 * 1024;

const extensionOf = (name) => /\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase() ?? '';
// The format of a document read here, by its name: 'csv', 'tsv', 'xlsx', 'text' or 'docx'; null for another.
export function textFormat(name) {
    const extension = extensionOf(name);
    if (extension === 'csv' || extension === 'tsv') return extension;
    if (extension === 'xlsx' || extension === 'xlsm') return 'xlsx';
    if (extension === 'txt' || extension === 'md' || extension === 'markdown') return 'text';
    if (extension === 'docx' || extension === 'docm') return 'docx';
    return null;
}
export const textFormatExtensions = Object.freeze(['csv', 'tsv', 'xlsx', 'xlsm', 'txt', 'md', 'markdown', 'docx', 'docm']);
// The kind of document each format is: what the viewer draws and what the model is told.
export const kindOfTextFormat = (format) => (format === 'csv' || format === 'tsv' || format === 'xlsx' ? 'sheet' : format === 'docx' ? 'word' : format === 'text' ? 'text' : null);
// Formats refused with what to do instead: the older binary Office formats.
export function olderFormat(name) {
    const extension = extensionOf(name);
    if (extension === 'xls') return { format: 'XLS', newer: 'XLSX' };
    if (extension === 'doc') return { format: 'DOC', newer: 'DOCX' };
    return null;
}

// { kind, pages, title, pageNames? } of a document of `format` in `bytes`.
export function readTextDocument(format, bytes) {
    let read;
    if (format === 'csv' || format === 'tsv') read = { kind: 'sheet', ...sheetPages([{ name: '', rows: delimitedRows(decodeText(bytes), format === 'tsv' ? '\t' : null) }]), title: '' };
    else if (format === 'xlsx') read = { kind: 'sheet', ...readXlsx(bytes) };
    else if (format === 'docx') read = { kind: 'word', ...readDocx(bytes) };
    else if (format === 'text') read = { kind: 'text', pages: textPages(decodeText(bytes)), title: '' };
    else throw new LocalizedError('documents.error.notReadable', { reason: format });
    let characters = 0;
    for (const page of read.pages) characters += page.length;
    if (characters > maximumDocumentCharacters) throw new LocalizedError('documents.error.tooMuchText', { millions: maximumDocumentCharacters / 1_000_000 });
    return read;
}

// ---- Text -------------------------------------------------------------------------------------------------------------------------

// The text of a file: UTF-8 (with or without its mark), UTF-16 by its mark, or, failing UTF-8, Windows-1252 (an older Western file).
export function decodeText(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return new TextDecoder('utf-8').decode(data.subarray(3));
    if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2));
    if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data.subarray(2));
    // A file with nul bytes in it, without a mark saying it is UTF-16, is not text.
    const start = data.subarray(0, 8192);
    let nuls = 0;
    for (const byte of start) if (byte === 0) nuls += 1;
    if (nuls > start.length / 100) throw new LocalizedError('documents.error.notText');
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
        return new TextDecoder('windows-1252').decode(data);
    }
}

// Text in pages: at its form feeds when it has them, otherwise about `size` characters a page, cut at a blank line once a page is two
// thirds full, at a line's end once it is full, and a line longer than a page at a space near its end.
export function textPages(text, size = textPageCharacters) {
    const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
    const tidy = (page) => page.split('\n').map((line) => line.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '');
    if (normalized.includes('\f')) return normalized.split('\f').map(tidy);
    const pages = [];
    let page = [];
    let length = 0;
    const cut = () => {
        const tidied = tidy(page.join('\n'));
        if (tidied) pages.push(tidied);
        page = [];
        length = 0;
    };
    for (let line of normalized.split('\n')) {
        while (line.length > size) {
            const space = line.lastIndexOf(' ', size);
            const at = space > size - 200 ? space + 1 : size;
            if (length) cut();
            page.push(line.slice(0, at));
            cut();
            line = line.slice(at);
        }
        if (!line.trim() && length >= (size * 2) / 3) { cut(); continue; }
        if (length && length + line.length + 1 > size) cut();
        page.push(line);
        length += line.length + 1;
    }
    cut();
    return pages.length ? pages : [''];
}

// ---- Spreadsheets -----------------------------------------------------------------------------------------------------------------

// The rows of a CSV or TSV ([{ number, cells }]), by RFC 4180: a quoted field may hold the separator, quotes doubled and line breaks.
// With no `delimiter` given it is the one of , ; tab and | that splits the first lines most evenly (a European CSV uses ;).
export function delimitedRows(text, delimiter = null) {
    const source = String(text ?? '');
    const separator = delimiter ?? sniffDelimiter(source);
    const rows = [];
    let cells = [];
    let field = '';
    let quoted = false;
    let number = 1;
    let rowStart = 1;
    const endRow = () => {
        cells.push(field);
        rows.push({ number: rowStart, cells });
        cells = [];
        field = '';
    };
    for (let i = 0; i < source.length; i += 1) {
        const c = source[i];
        if (quoted) {
            if (c === '"') {
                if (source[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
            } else {
                if (c === '\n') number += 1;
                field += c;
            }
        } else if (c === '"' && field === '') quoted = true;
        else if (c === separator) { cells.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && source[i + 1] === '\n') i += 1;
            endRow();
            number += 1;
            rowStart = number;
        } else field += c;
    }
    if (field !== '' || cells.length) endRow();
    return rows;
}

function sniffDelimiter(text) {
    const lines = [];
    let quoted = false;
    let line = '';
    for (let i = 0; i < text.length && lines.length < 20; i += 1) {
        const c = text[i];
        if (c === '"') quoted = !quoted;
        if (!quoted && (c === '\n' || c === '\r')) { if (line) lines.push(line); line = ''; continue; }
        if (!quoted) line += c;
    }
    if (line && lines.length < 20) lines.push(line);
    let best = { delimiter: ',', score: 0 };
    for (const delimiter of [',', ';', '\t', '|']) {
        const counts = lines.map((each) => each.split(delimiter).length - 1);
        const tally = new Map();
        for (const count of counts) if (count > 0) tally.set(count, (tally.get(count) ?? 0) + 1);
        // The most lines splitting into the same number of fields, more fields breaking a tie.
        for (const [count, lineCount] of tally) {
            const score = lineCount * 1000 + count;
            if (score > best.score) best = { delimiter, score };
        }
    }
    return best.delimiter;
}

const numberLike = (cell) => /^[-+]?(?:\d[\d,. '\u00a0]*)?(?:[.,]\d+)?(?:[eE][-+]?\d+)?\s*%?$/.test(cell) && /\d/.test(cell);
// A row is a header when most of its cells are words, not numbers.
function looksLikeHeader(cells) {
    const filled = cells.filter(Boolean);
    return filled.length > 0 && filled.filter((cell) => !numberLike(cell)).length * 2 >= filled.length;
}
// A cell as it goes in a page's text: on one line, its spaces single, no tab (the tab separates cells).
const tidyCell = (cell) => String(cell ?? '').replace(/\s+/g, ' ').trim();

// Sheets ([{ name, rows: [{ number, cells }] }]) in pages: { pages, pageNames: [{ sheet, from, to, header }] }.
export function sheetPages(sheets) {
    const pages = [];
    const pageNames = [];
    for (const sheet of sheets) {
        const rows = [];
        for (const row of sheet.rows) {
            const cells = row.cells.map(tidyCell);
            while (cells.length && !cells.at(-1)) cells.pop();
            if (cells.length) rows.push({ number: row.number, line: cells.join('\t'), cells });
        }
        if (!rows.length) continue;
        const header = rows.length > 1 && looksLikeHeader(rows[0].cells) ? rows[0] : null;
        const body = header ? rows.slice(1) : rows;
        let firstOfSheet = true;
        for (let at = 0; at < body.length;) {
            const lines = header ? [header.line] : [];
            let length = header ? header.line.length + 1 : 0;
            const first = body[at];
            let last = first;
            // At most rowsPerPage rows, and while they fit in the characters a page holds; always one.
            for (let count = 0; at < body.length && count < rowsPerPage; count += 1) {
                const next = body[at];
                if (count > 0 && length + next.line.length > sheetPageCharacters) break;
                lines.push(next.line);
                length += next.line.length + 1;
                last = next;
                at += 1;
            }
            // The rows a page holds: on a sheet's first page from its header row, on the others from their first row under it.
            pageNames.push({ sheet: sheet.name, from: firstOfSheet && header ? header.number : first.number, to: last.number, header: Boolean(header) });
            pages.push(lines.join('\n'));
            firstOfSheet = false;
        }
        // A sheet of a header alone is a page of its own.
        if (header && !body.length) {
            pageNames.push({ sheet: sheet.name, from: header.number, to: header.number, header: false });
            pages.push(header.line);
        }
    }
    if (!pages.length) return { pages: [''], pageNames: [{ sheet: sheets[0]?.name ?? '', from: 1, to: 1, header: false }] };
    return { pages, pageNames };
}

// ---- Zip archives of XML (.xlsx, .docx) -------------------------------------------------------------------------------------------

function unpack(bytes, wanted) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    // An Office file with a password is not a zip at all but an encrypted compound file.
    if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) throw new LocalizedError('documents.error.passwordProtected');
    let unpacked = 0;
    try {
        const files = unzipSync(data, {
            filter: (file) => {
                if (!wanted(file.name)) return false;
                unpacked += file.originalSize;
                if (unpacked > maximumUnpackedBytes) throw new LocalizedError('documents.error.tooMuchText', { millions: maximumDocumentCharacters / 1_000_000 });
                return true;
            }
        });
        const decoder = new TextDecoder('utf-8');
        return new Map(Object.entries(files).map(([name, content]) => [name, decoder.decode(content)]));
    } catch (error) {
        if (error instanceof LocalizedError) throw error;
        throw new LocalizedError('documents.error.notReadable', { reason: String(error?.message ?? error).slice(0, 200) });
    }
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const decodeEntities = (text) => (text.includes('&') ? text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
        const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return entities[name] ?? whole;
}) : text);
const tokenPattern = /<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>/g;
// The XML's elements and text in order: { name (without its prefix), open, close, attributes } for a tag (a tag that closes itself is
// both), { text } for text.
function* xmlTokens(xml) {
    let last = 0;
    for (const match of xml.matchAll(tokenPattern)) {
        if (match.index > last) yield { text: decodeEntities(xml.slice(last, match.index)) };
        last = match.index + match[0].length;
        if (match[5] !== undefined) yield { text: match[5] };
        else if (match[2]) {
            const name = match[2].slice(match[2].indexOf(':') + 1);
            const closing = match[1] === '/';
            yield { name, open: !closing, close: closing || match[4] === '/', attributes: match[3] };
        }
    }
    if (last < xml.length) yield { text: decodeEntities(xml.slice(last)) };
}
function attribute(token, name) {
    const match = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(token.attributes ?? '');
    return match ? decodeEntities(match[1] ?? match[2]) : null;
}

// The title an Office file's properties give, or ''.
function coreTitle(files) {
    const xml = files.get('docProps/core.xml');
    if (!xml) return '';
    let inTitle = false;
    let title = '';
    for (const token of xmlTokens(xml)) {
        if (token.name === 'title') { inTitle = token.open && !token.close; continue; }
        if (inTitle && token.text !== undefined) title += token.text;
    }
    return title.replace(/\s+/g, ' ').trim();
}

// The targets of a relationships file, by id, resolved from the folder of the part they belong to.
function relationships(xml, folder) {
    const targets = new Map();
    for (const token of xmlTokens(xml ?? '')) {
        if (token.name !== 'Relationship' || !token.open) continue;
        const target = attribute(token, 'Target');
        if (!target || attribute(token, 'TargetMode') === 'External') continue;
        const parts = (target.startsWith('/') ? target.slice(1) : `${folder}${target}`).split('/');
        const resolved = [];
        for (const part of parts) {
            if (part === '..') resolved.pop();
            else if (part && part !== '.') resolved.push(part);
        }
        targets.set(attribute(token, 'Id'), resolved.join('/'));
    }
    return targets;
}
const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
const relationshipsPathOf = (path) => `${folderOf(path)}_rels/${path.slice(path.lastIndexOf('/') + 1)}.rels`;
// The main part of an Office file (xl/workbook.xml, word/document.xml), as its package's relationships name it.
function mainPart(files, fallback) {
    for (const target of relationships(files.get('_rels/.rels'), '').values()) if (files.has(target) && /(workbook|document)\.xml$/.test(target)) return target;
    return fallback;
}

// ---- .xlsx ------------------------------------------------------------------------------------------------------------------------

// Number formats Excel has built in, by id: percentages, and dates and times.
const builtInPercent = new Set([9, 10]);
const builtInDates = new Map([[14, 'd'], [15, 'd'], [16, 'd'], [17, 'd'], [18, 't'], [19, 't'], [20, 't'], [21, 'ts'], [22, 'dt'], [27, 'd'], [28, 'd'], [29, 'd'], [30, 'd'], [31, 'd'], [32, 't'], [33, 'ts'], [34, 't'], [35, 'ts'], [36, 'd'], [45, 'ts'], [46, 'ets'], [47, 'ts'], [50, 'd'], [51, 'd'], [52, 'd'], [53, 'd'], [54, 'd'], [55, 'd'], [56, 'd'], [57, 'd'], [58, 'd']]);
// What a format code shows a number as: { percent } or { date, time, seconds, elapsed } or {} for a plain number.
function formatOfCode(code) {
    const bare = String(code ?? '').replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/_./g, '').replace(/\*./g, '');
    const elapsed = /\[(h+|m+|s+)\]/i.test(bare);
    const plain = bare.replace(/\[[^\]]*\]/g, '').split(';')[0];
    if (plain.includes('%')) return { percent: true };
    if (/general/i.test(plain) || plain === '@') return {};
    const hasHours = /h/i.test(plain) || elapsed;
    const seconds = /s/i.test(plain);
    const date = /[yd]/i.test(plain) || (/m/i.test(plain) && !hasHours && !seconds);
    const time = hasHours || seconds;
    return date || time ? { date, time, seconds, elapsed } : {};
}
function formatOfBuiltIn(id) {
    if (builtInPercent.has(id)) return { percent: true };
    const kind = builtInDates.get(id);
    if (!kind) return {};
    return { date: kind.includes('d'), time: kind.includes('t'), seconds: kind.includes('s'), elapsed: kind.includes('e') };
}

const plainNumber = (value) => String(Number(value.toPrecision(15)));
const two = (value) => String(value).padStart(2, '0');
// A date serial as Excel shows it: a day count from 1900 (with the 29 February 1900 it counts that never was) or from 1904.
function excelDate(serial, format, date1904) {
    if (format.elapsed && !format.date) {
        const total = Math.round(serial * 86400);
        const hours = Math.floor(total / 3600);
        return `${hours}:${two(Math.floor((total % 3600) / 60))}${format.seconds ? `:${two(total % 60)}` : ''}`;
    }
    if (!date1904 && Math.floor(serial) === 60) return '1900-02-29';
    const base = date1904 ? Date.UTC(1904, 0, 1) : serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
    const moment = new Date(base + Math.round(serial * 86400) * 1000);
    const day = `${moment.getUTCFullYear()}-${two(moment.getUTCMonth() + 1)}-${two(moment.getUTCDate())}`;
    const time = `${two(moment.getUTCHours())}:${two(moment.getUTCMinutes())}${format.seconds ? `:${two(moment.getUTCSeconds())}` : ''}`;
    if (format.date && format.time) return `${day} ${time}`;
    return format.date ? day : time;
}

const columnOf = (reference) => {
    const letters = /^[A-Z]+/i.exec(reference ?? '')?.[0]?.toUpperCase();
    if (!letters) return null;
    let column = 0;
    for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
    return column - 1;
};

export function readXlsx(bytes) {
    const files = unpack(bytes, (name) => /\.(xml|rels)$/i.test(name) && !/^xl\/(media|drawings|charts|pivot|externalLinks|customXml|printerSettings)/i.test(name));
    const workbookPath = mainPart(files, 'xl/workbook.xml');
    const workbook = files.get(workbookPath);
    if (!workbook) throw new LocalizedError('documents.error.notReadable', { reason: 'no workbook' });
    const targets = relationships(files.get(relationshipsPathOf(workbookPath)), folderOf(workbookPath));
    const sheets = [];
    let date1904 = false;
    for (const token of xmlTokens(workbook)) {
        if (token.name === 'workbookPr' && token.open) date1904 = ['1', 'true'].includes(attribute(token, 'date1904'));
        if (token.name === 'sheet' && token.open) sheets.push({ name: attribute(token, 'name') ?? '', path: targets.get(attribute(token, 'id')) });
    }
    // The strings the cells share.
    const shared = [];
    const sharedPath = [...targets.values()].find((path) => /sharedStrings\.xml$/i.test(path)) ?? `${folderOf(workbookPath)}sharedStrings.xml`;
    let current = null;
    let inText = false;
    let phonetic = 0;
    for (const token of xmlTokens(files.get(sharedPath) ?? '')) {
        if (token.text !== undefined) { if (inText && current !== null && !phonetic) current += token.text; continue; }
        if (token.name === 'si') { if (token.open) current = ''; if (token.close && current !== null) { shared.push(current); current = null; } }
        else if (token.name === 't') inText = token.open && !token.close;
        else if (token.name === 'rPh') phonetic += token.open && !token.close ? 1 : token.close && !token.open ? -1 : 0;
    }
    // How each cell style shows a number.
    const codes = new Map();
    const styleFormats = [];
    const stylesPath = [...targets.values()].find((path) => /styles\.xml$/i.test(path)) ?? `${folderOf(workbookPath)}styles.xml`;
    let inCellFormats = false;
    for (const token of xmlTokens(files.get(stylesPath) ?? '')) {
        if (token.text !== undefined) continue;
        if (token.name === 'numFmt' && token.open) codes.set(Number(attribute(token, 'numFmtId')), attribute(token, 'formatCode'));
        else if (token.name === 'cellXfs') inCellFormats = token.open && !token.close;
        else if (token.name === 'xf' && token.open && inCellFormats) {
            const id = Number(attribute(token, 'numFmtId') ?? 0);
            styleFormats.push(codes.has(id) ? formatOfCode(codes.get(id)) : formatOfBuiltIn(id));
        }
    }
    const cellText = (raw, type, style) => {
        if (type === 's') return shared[Number(raw)] ?? '';
        if (type === 'inlineStr' || type === 'str' || type === 'e' || type === 'd') return raw;
        if (type === 'b') return raw.trim() === '1' ? 'TRUE' : 'FALSE';
        const value = Number(raw);
        if (raw.trim() === '' || !Number.isFinite(value)) return raw;
        const format = styleFormats[style] ?? {};
        if (format.percent) return `${plainNumber(value * 100)}%`;
        if (format.date || format.time) return excelDate(value, format, date1904);
        return plainNumber(value);
    };
    const read = [];
    for (const sheet of sheets) {
        const xml = sheet.path ? files.get(sheet.path) : null;
        if (!xml) continue;
        const rows = [];
        let row = null;
        let cell = null;
        let inValue = false;
        let rowNumber = 0;
        for (const token of xmlTokens(xml)) {
            if (token.text !== undefined) { if (inValue && cell) cell.raw += token.text; continue; }
            if (token.name === 'row') {
                if (token.open) {
                    rowNumber = Number(attribute(token, 'r')) || rowNumber + 1;
                    row = { number: rowNumber, cells: [] };
                }
                if (token.close && row) { rows.push(row); row = null; }
            } else if (token.name === 'c' && row) {
                if (token.open) cell = { column: columnOf(attribute(token, 'r')) ?? row.cells.length, type: attribute(token, 't') ?? 'n', style: Number(attribute(token, 's') ?? 0), raw: '' };
                if (token.close && cell) {
                    const text = cellText(cell.raw, cell.type, cell.style);
                    while (row.cells.length < cell.column) row.cells.push('');
                    row.cells[cell.column] = text;
                    cell = null;
                }
            } else if ((token.name === 'v' || token.name === 't') && cell) inValue = token.open && !token.close;
        }
        read.push({ name: sheet.name, rows });
    }
    return { ...sheetPages(read), title: coreTitle(files) };
}

// ---- .docx ------------------------------------------------------------------------------------------------------------------------

export function readDocx(bytes) {
    const files = unpack(bytes, (name) => /\.(xml|rels)$/i.test(name) && !/^word\/(media|embeddings)\//i.test(name));
    const documentPath = mainPart(files, 'word/document.xml');
    const xml = files.get(documentPath);
    if (!xml) throw new LocalizedError('documents.error.notReadable', { reason: 'no document' });
    const pages = [[]];
    const paragraphs = [];
    let line = '';
    let inText = false;
    // Inside elements whose text is not the document's as it reads (the older copy of a moved passage, the drawing a newer one replaces).
    let skipping = 0;
    const tables = [];
    let pendingBreak = false;
    // Inside a paragraph's tab stops (w:tabs), whose w:tab elements are not tabs typed in.
    let inTabStops = false;
    const addLine = (text) => {
        const kept = text.replace(/[ \t]+$/, '').replace(/^[ ]+/, '');
        if (kept) pages.at(-1).push(kept);
    };
    const pageBreak = () => {
        if (tables.length) { pendingBreak = true; return; }
        addLine(line);
        line = '';
        if (pages.at(-1).length) pages.push([]);
    };
    for (const token of xmlTokens(xml)) {
        if (token.text !== undefined) { if (inText && !skipping) line += token.text; continue; }
        const { name } = token;
        if (name === 'moveFrom' || name === 'Fallback' || name === 'del') {
            if (token.open && !token.close) skipping += 1;
            else if (token.close && !token.open) skipping = Math.max(0, skipping - 1);
            continue;
        }
        if (skipping) continue;
        if (name === 't') { inText = token.open && !token.close; continue; }
        if (name === 'tabs') { inTabStops = token.open && !token.close; continue; }
        if (name === 'p') {
            if (token.open) { paragraphs.push(line); line = ''; }
            if (token.close) {
                const cell = tables.at(-1)?.cell;
                if (cell !== undefined && cell !== null) tables.at(-1).cell = cell ? `${cell} ${line.trim()}`.trim() : line.trim();
                else addLine(line);
                line = paragraphs.pop() ?? '';
            }
        } else if (name === 'tab' && token.open && !inTabStops) line += '\t';
        else if ((name === 'br' || name === 'cr') && token.open) {
            if (attribute(token, 'type') === 'page') pageBreak();
            else if (tables.length) line += ' ';
            else { addLine(line); line = ''; }
        } else if (name === 'lastRenderedPageBreak' && token.open) pageBreak();
        else if (name === 'noBreakHyphen' && token.open) line += '-';
        else if (name === 'tbl') {
            if (token.open) tables.push({ cells: [], cell: null });
            if (token.close) {
                tables.pop();
                if (!tables.length && pendingBreak) { pendingBreak = false; pageBreak(); }
            }
        } else if (name === 'tr' && tables.length) {
            if (token.open) tables.at(-1).cells = [];
            if (token.close) {
                const cells = tables.at(-1).cells;
                while (cells.length && !cells.at(-1)) cells.pop();
                const row = cells.join('\t');
                // A table inside a table's cell is written into that cell.
                if (tables.length > 1) {
                    const outer = tables.at(-2);
                    outer.cell = outer.cell ? `${outer.cell} ${row.replace(/\t/g, ' ')}` : row.replace(/\t/g, ' ');
                } else addLine(row);
            }
        } else if (name === 'tc' && tables.length) {
            if (token.open) tables.at(-1).cell = '';
            if (token.close) {
                const table = tables.at(-1);
                table.cells.push(String(table.cell ?? '').replace(/\s+/g, ' ').trim());
                table.cell = null;
            }
        }
    }
    addLine(line);
    let texts = pages.map((page) => page.join('\n')).filter((page, index, all) => page || all.length === 1);
    // Without a page break anywhere (a file another program wrote), the text is split as plain text is.
    if (texts.length === 1) texts = textPages(texts[0]);
    return { pages: texts.length ? texts : [''], title: coreTitle(files) };
}
