/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The text of a document the person points the assistant at (docs/proposals/assistantDocuments.md, "Reading documents"), read in the
// main process: a PDF's pages through PDF.js, each page its lines top to bottom, a table's row one line with its cells in order, so a
// value inside a table is quoted as its row. Read once and kept, to save reading a 300-page manual again, in a folder of Konjugate's
// own in the system's temporary folder, a file for each document named by its fingerprint: a cache, which the system may clear and
// Settings › Model assistant › Text kept from documents empties. Nothing of a confidential or encrypted project's documents is kept
// there; its text stays in memory while the project is open (`keep: false`).

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { documentTextVersion, maximumDocumentBytes, pictureText, readPdfWith, tooLargeError } from './documentKinds.mjs';

export { documentExtensions, documentKind, documentTextVersion, firstLines, isRefusedPicture, maximumDocumentBytes, pictureExtensions, pictureMediaType } from './documentKinds.mjs';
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

// The text kept from documents, by fingerprint. `directory` defaults to Konjugate's own folder in the system's temporary folder.
export function createDocumentTextCache({ directory = join(tmpdir(), 'konjugate-document-text') } = {}) {
    const memory = new Map();
    const fileOf = (sha256) => join(directory, `${sha256}.json`);
    return {
        directory,
        // The pages of `bytes` (or of the file at `path`), read or kept; `keep: false` keeps them in memory only. A picture (`kind`) is
        // one page with no text, nothing read and nothing kept.
        async read({ bytes, sha256 = fingerprintOf(bytes), keep = true, kind = 'pdf' }) {
            if (kind === 'picture') return pictureText(bytes, sha256);
            if (memory.has(sha256)) return memory.get(sha256);
            if (keep) {
                try {
                    const kept = JSON.parse(await readFile(fileOf(sha256), 'utf8'));
                    if (kept.version === documentTextVersion && Array.isArray(kept.pages)) return kept;
                } catch { /* not kept, or kept by another version: read again */ }
            }
            if (bytes.length > maximumDocumentBytes) throw tooLargeError();
            const text = { version: documentTextVersion, sha256, ...(await readPdfText(bytes)) };
            if (keep) {
                await mkdir(directory, { recursive: true });
                await writeFile(fileOf(sha256), JSON.stringify(text));
            } else memory.set(sha256, text);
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
