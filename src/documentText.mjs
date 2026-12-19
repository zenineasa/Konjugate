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
import { LocalizedError } from './i18n.mjs';

export const documentTextVersion = 1;
// The kinds of document read today; others are refused with the reason.
export const documentExtensions = Object.freeze(['pdf']);
const maximumDocumentBytes = 200 * 1024 * 1024;

export const fingerprintOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A page's lines: its pieces of text grouped by the height they stand at (within a third of the text's size), each line's pieces in
// order across, a gap wider than a space kept as two spaces, so a table's columns stay apart.
function pageLines(items) {
    const pieces = items.filter((item) => typeof item.str === 'string' && item.str.trim())
        .map((item) => ({ text: item.str, x: item.transform[4], y: item.transform[5], size: Math.abs(item.transform[3]) || 10, width: item.width ?? 0 }));
    pieces.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const piece of pieces) {
        const line = lines.find((candidate) => Math.abs(candidate.y - piece.y) <= Math.max(candidate.size, piece.size) / 3);
        if (line) line.pieces.push(piece);
        else lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
    }
    lines.sort((a, b) => b.y - a.y);
    return lines.map((line) => {
        const ordered = line.pieces.sort((a, b) => a.x - b.x);
        let text = '';
        let end = null;
        for (const piece of ordered) {
            if (end !== null) text += piece.x - end > piece.size * 1.5 ? '  ' : piece.x - end > piece.size * 0.1 ? ' ' : '';
            text += piece.text;
            end = piece.x + piece.width;
        }
        return text.replace(/[ \t]+$/, '');
    }).filter(Boolean);
}

// { pages: [text of page 1, …], title } of a PDF's bytes. A page with no text (a scan, a drawing) is ''.
export async function readPdfText(bytes) {
    // PDF.js is loaded the first time a document is read, never at start (the packaged app keeps it outside main.mjs's bundle,
    // scripts/bundlePackagedApp.mjs). Its worker's code runs in this process (its "fake worker" in Node), given to it here; the character
    // maps and the standard fonts' data are its own, so text in a CJK font or a font not embedded is read as written.
    const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    globalThis.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
    const task = getDocument({
        data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0,
        cMapUrl: `${join(pdfjs, 'cmaps')}/`, cMapPacked: true, standardFontDataUrl: `${join(pdfjs, 'standard_fonts')}/`
    });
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
            pages.push(pageLines(content.items).join('\n'));
            page.cleanup();
        }
        const title = String((await pdf.getMetadata().catch(() => null))?.info?.Title ?? '').trim();
        return { pages, title };
    } finally {
        await task.destroy();
    }
}

// The few lines of its first page that say what a document is (its title, its maker, a part number), for the model context: the first
// lines with letters in them, short ones, at most `count`.
export function firstLines(pages, count = 3) {
    const lines = String(pages?.[0] ?? '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => /\p{L}/u.test(line) && line.length <= 120);
    return lines.slice(0, count);
}

// The text kept from documents, by fingerprint. `directory` defaults to Konjugate's own folder in the system's temporary folder.
export function createDocumentTextCache({ directory = join(tmpdir(), 'konjugate-document-text') } = {}) {
    const memory = new Map();
    const fileOf = (sha256) => join(directory, `${sha256}.json`);
    return {
        directory,
        // The pages of `bytes` (or of the file at `path`), read or kept; `keep: false` keeps them in memory only.
        async read({ bytes, sha256 = fingerprintOf(bytes), keep = true }) {
            if (memory.has(sha256)) return memory.get(sha256);
            if (keep) {
                try {
                    const kept = JSON.parse(await readFile(fileOf(sha256), 'utf8'));
                    if (kept.version === documentTextVersion && Array.isArray(kept.pages)) return kept;
                } catch { /* not kept, or kept by another version: read again */ }
            }
            if (bytes.length > maximumDocumentBytes) throw new LocalizedError('documents.error.tooLarge', { megabytes: Math.round(maximumDocumentBytes / 1024 / 1024) });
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
