/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The text of a document the person points the assistant at (docs/proposals/assistantDocuments.md, "Reading documents"), read in the
// main process: a PDF's pages through PDF.js, each page its lines top to bottom, a table's row one line with its cells in order, so a
// value inside a table is quoted as its row. Read once and kept, to save reading a 300-page manual again, in a folder of Konjugate's
// own in the system's temporary folder, a file for each document named by its fingerprint: a cache, which the system may clear and
// Settings › Model assistant › Text kept from documents empties. Nothing of a confidential or encrypted project's documents is kept
// there; its text stays in memory while the project is open (`keep: false`).

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { chmod, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { documentKind, documentTextVersion, readDocumentWith, readPdfWith } from './documentKinds.mjs';

export { documentExtensions, documentKind, documentTextVersion, firstLines, isRefusedPicture, maximumDocumentBytes, notReadError, pictureExtensions, pictureMediaType, textKinds } from './documentKinds.mjs';
// A page with almost no text is a picture page (a scan, a drawing, a photo with a caption), sent as a picture: src/documentSearch.mjs.
export { isPicturePage } from './documentSearch.mjs';

export const fingerprintOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

// { pages: [text of page 1, …], title } of a PDF's bytes. A page with no text (a scan, a drawing) is ''.
export async function readPdfText(bytes) {
    // PDF.js is loaded the first time a document is read, never at start (the packaged app keeps it outside main.mjs's bundle,
    // scripts/bundlePackagedApp.mjs). Its worker's code runs in this process (its "fake worker" in Node), given to it here; the character
    // maps and the standard fonts' data are its own, so text in a CJK font or a font not embedded is read as written.
    const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    globalThis.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
    return readPdfWith(getDocument, {
        data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false,
        cMapUrl: `${join(pdfjs, 'cmaps')}/`, cMapPacked: true, standardFontDataUrl: `${join(pdfjs, 'standard_fonts')}/`
    });
}

// Konjugate's own folder in the system's temporary folder, one for each user: on Linux that folder is shared by everyone on the computer.
export const defaultDocumentTextDirectory = () => join(tmpdir(), typeof process.getuid === 'function' ? `konjugate-document-text-${process.getuid()}` : 'konjugate-document-text');

// Make `directory` and refuse it unless it is a real folder (not a link) of this user's that nobody else can read or write into, so
// nobody else on a shared computer can read the kept text or plant text of their own. On Windows the temporary folder is the user's own.
export async function privateDirectory(directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'win32') return;
    const found = await lstat(directory);
    if (!found.isDirectory() || found.isSymbolicLink() || (typeof process.getuid === 'function' && found.uid !== process.getuid())) {
        throw new Error(`${directory} is not a folder of this user's own`); // i18n-ignore: caught by the cache, which keeps the text in memory instead
    }
    if ((found.mode & 0o077) !== 0) await chmod(directory, 0o700);
}

// The text kept from documents, by fingerprint. `directory` defaults to Konjugate's own folder in the system's temporary folder.
export function createDocumentTextCache({ directory = defaultDocumentTextDirectory() } = {}) {
    const memory = new Map();
    const fileOf = (sha256) => join(directory, `${sha256}.json`);
    return {
        directory,
        // The pages of `bytes`, a file named `name` (its name says its kind), read or kept; `keep: false` keeps them in memory only. A
        // picture is one page with no text, nothing read and nothing kept.
        async read({ bytes, sha256 = fingerprintOf(bytes), keep = true, name = 'document.pdf' }) {
            if (documentKind(name) === 'picture') return readDocumentWith({ bytes, sha256, name });
            if (memory.has(sha256)) return memory.get(sha256);
            if (keep) {
                try {
                    await privateDirectory(directory);
                    const kept = JSON.parse(await readFile(fileOf(sha256), 'utf8'));
                    if (kept.version === documentTextVersion && Array.isArray(kept.pages)) return kept;
                } catch { /* not kept, or kept by another version: read again */ }
            }
            const text = await readDocumentWith({ bytes, sha256, name, readPdf: readPdfText });
            // Kept in memory instead when the folder is refused (another user's, or a link) or cannot be written.
            const kept = keep && await privateDirectory(directory)
                .then(() => writeFile(fileOf(sha256), JSON.stringify(text), { mode: 0o600 })).then(() => true, () => false);
            if (!kept) memory.set(sha256, text);
            return text;
        },
        // What is kept: { documents, bytes }.
        async usage() {
            let documents = 0;
            let bytes = 0;
            for (const name of await readdir(directory).catch(() => [])) {
                if (!name.endsWith('.json')) continue;
                documents += 1;
                bytes += (await stat(join(directory, name)).catch(() => ({ size: 0 }))).size;
            }
            return { documents, bytes };
        },
        async clear() {
            memory.clear();
            for (const name of await readdir(directory).catch(() => [])) {
                if (name.endsWith('.json')) await rm(join(directory, name), { force: true });
            }
        },
        // Forget what is held in memory (a confidential project's window closed).
        forget(sha256) { memory.delete(sha256); }
    };
}
