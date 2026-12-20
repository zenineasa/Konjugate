/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a document is and how its text is read (docs/proposals/assistantDocuments.md, "Reading documents"), with nothing of Node or the
// DOM in it: the main process reads documents with it (src/documentText.mjs), and so does the web edition, in the page
// (src/renderer/webShims/documents.mjs, stage 5).

import { pageLayout } from './documentPageText.mjs';
import { kindOfTextFormat, olderFormat, readTextDocument, textFormat, textFormatExtensions } from './documentFormats.mjs';
import { LocalizedError } from './i18n.mjs';

export { olderFormat } from './documentFormats.mjs';

export const documentTextVersion = 1;
// The kinds of document read today; others are refused with the reason. A picture (a photo of a nameplate, a scan of a drawing) is a
// document of one page with no text, sent as a picture to a model that reads them (docs/proposals/assistantDocuments.md, stage 2):
// the formats Chromium draws, which is where it is made ready to send.
const pictureMediaTypes = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' });
export const pictureExtensions = Object.freeze(Object.keys(pictureMediaTypes));
// Spreadsheets (CSV, TSV, .xlsx), plain text and Markdown, and Word's .docx are read as text, without PDF.js (stage 6,
// src/documentFormats.mjs).
export const documentExtensions = Object.freeze(['pdf', ...pictureExtensions, ...textFormatExtensions]);
const extensionOf = (name) => /\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
// 'pdf', 'picture', 'sheet', 'text' or 'word', by a file's name; null for a kind not read.
export function documentKind(name) {
    const extension = extensionOf(name);
    if (extension === 'pdf') return 'pdf';
    if (pictureMediaTypes[extension]) return 'picture';
    return kindOfTextFormat(textFormat(name));
}
// The kinds read as text, whose pages always have text to search: never sent as pictures.
export const textKinds = Object.freeze(['sheet', 'text', 'word']);
// What a document's file is, for a browser asked to open it in a tab of its own.
const mediaTypes = Object.freeze({
    pdf: 'application/pdf', csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docm: 'application/vnd.ms-word.document.macroEnabled.12'
});
export const documentMediaType = (name) => mediaTypes[extensionOf(name)] ?? pictureMediaTypes[extensionOf(name)] ?? 'application/octet-stream';
// Why a file is not read, as an error: a picture format not sent, an older Office format, or a kind not read at all.
export function notReadError(name) {
    if (isRefusedPicture(name)) return new LocalizedError('documents.error.pictureFormat');
    const older = olderFormat(name);
    if (older) return new LocalizedError('documents.error.olderFormat', older);
    return new LocalizedError('documents.error.notDocument', { name: String(name ?? '').split(/[\\/]/).at(-1), kinds: documentExtensions.map((kind) => kind.toUpperCase()).join(', ') });
}
export const pictureMediaType = (name) => pictureMediaTypes[extensionOf(name)] ?? null;
// A picture format Konjugate refuses with its own reason (one Chromium does not draw).
export const isRefusedPicture = (name) => /\.(heic|heif|tiff?)$/i.test(String(name ?? ''));

// Whether `bytes` begin as a picture of the formats read do, so a file named .png that is not one is refused when it is pointed to.
export function looksLikePicture(bytes) {
    const at = (offset, ...values) => values.every((value, index) => bytes[offset + index] === value);
    return at(0, 0xff, 0xd8, 0xff) || at(0, 0x89, 0x50, 0x4e, 0x47) || at(0, 0x47, 0x49, 0x46, 0x38) || at(0, 0x42, 0x4d) || (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50));
}
export const maximumDocumentBytes = 200 * 1024 * 1024;
export const tooLargeError = () => new LocalizedError('documents.error.tooLarge', { megabytes: Math.round(maximumDocumentBytes / 1024 / 1024) });

// The few lines of its first page that say what a document is (its title, its maker, a part number), for the model context: the first
// lines with letters in them, short ones, at most `count`.
export function firstLines(pages, count = 3) {
    const lines = String(pages?.[0] ?? '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => /\p{L}/u.test(line) && line.length <= 120);
    return lines.slice(0, count);
}

// { pages: [text of page 1, …], title } of a PDF, opened with PDF.js's `getDocument` and `options` (its data and where its own files
// are, which differ between the main process and a page). A page with no text (a scan, a drawing) is ''.
export async function readPdfWith(getDocument, options) {
    const task = getDocument({ isEvalSupported: false, verbosity: 0, ...options });
    let pdf;
    try {
        pdf = await task.promise;
    } catch (error) {
        if (error?.name === 'PasswordException') throw new LocalizedError('documents.error.passwordProtected');
        throw new LocalizedError('documents.error.notReadable', { reason: String(error?.message ?? error).slice(0, 200) });
    }
    try {
        const pages = [];
        for (let number = 1; number <= pdf.numPages; number += 1) {
            const page = await pdf.getPage(number);
            const content = await page.getTextContent();
            pages.push(pageLayout(content.items).text);
            page.cleanup();
        }
        const title = String((await pdf.getMetadata().catch(() => null))?.info?.Title ?? '').trim();
        return { pages, title };
    } finally {
        await task.destroy();
    }
}

// What is read of a document, of any kind: { version, sha256, pages, title } and, by kind, `picture` (a picture: one page without text)
// or `kind` and `pageNames` (a document read as text). `readPdf(bytes)` reads a PDF where this runs; `name` is the file's, which says
// its format.
export async function readDocumentWith({ bytes, sha256, name, readPdf }) {
    const kind = documentKind(name);
    if (!kind) throw notReadError(name);
    if (kind === 'picture') return pictureText(bytes, sha256);
    if (bytes.length > maximumDocumentBytes) throw tooLargeError();
    if (kind === 'pdf') return { version: documentTextVersion, sha256, ...(await readPdf(bytes)) };
    return { version: documentTextVersion, sha256, ...readTextDocument(textFormat(name), bytes) };
}

// What is read of a picture document: one page with no text, its bytes checked to be a picture.
export function pictureText(bytes, sha256) {
    if (bytes.length > maximumDocumentBytes) throw tooLargeError();
    if (!looksLikePicture(bytes)) throw new LocalizedError('documents.error.notPicture');
    return { version: documentTextVersion, sha256, pages: [''], title: '', picture: true };
}
