/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a document is and how its text is read (docs/proposals/assistantDocuments.md, "Reading documents"), with nothing of Node or the
// DOM in it: the main process reads documents with it (src/documentText.mjs), and so does the web edition, in the page
// (src/renderer/webShims/documents.mjs, stage 5).

import { pageLayout } from './documentPageText.mjs';
import { LocalizedError } from './i18n.mjs';

export const documentTextVersion = 1;
// The kinds of document read today; others are refused with the reason. A picture (a photo of a nameplate, a scan of a drawing) is a
// document of one page with no text, sent as a picture to a model that reads them (docs/proposals/assistantDocuments.md, stage 2):
// the formats Chromium draws, which is where it is made ready to send.
const pictureMediaTypes = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' });
export const pictureExtensions = Object.freeze(Object.keys(pictureMediaTypes));
export const documentExtensions = Object.freeze(['pdf', ...pictureExtensions]);
const extensionOf = (name) => /\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
// 'pdf' or 'picture', by a file's name; null for a kind not read.
export function documentKind(name) {
    const extension = extensionOf(name);
    return extension === 'pdf' ? 'pdf' : pictureMediaTypes[extension] ? 'picture' : null;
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

// What is read of a picture document: one page with no text, its bytes checked to be a picture.
export function pictureText(bytes, sha256) {
    if (bytes.length > maximumDocumentBytes) throw tooLargeError();
    if (!looksLikePicture(bytes)) throw new LocalizedError('documents.error.notPicture');
    return { version: documentTextVersion, sha256, pages: [''], title: '', picture: true };
}
