/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The documents a project points to (docs/proposals/assistantDocuments.md, decision 1), in the main process: linked where they are,
// as a linked component is, by the path relative to the project's folder first and then the absolute path, with the file's sha256 and
// size to know it again. The project never holds the file, its text or its pages; the one copy is Share with documents, a folder the
// person asks for with the project and a copy of each document side by side, the links written relative to it.

import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { documentExtensions, documentKind, fingerprintOf, firstLines, maximumDocumentBytes } from './documentText.mjs';
import { LocalizedError } from './i18n.mjs';

// A link to `path` from a project at `projectPath` (none for a project not saved yet): its absolute path, and the path from the project's
// folder, with forward slashes so a project moved between systems keeps it.
export function documentLink(path, projectPath = null) {
    const absolute = resolve(path);
    const relativePath = projectPath ? relative(dirname(resolve(projectPath)), absolute).split(sep).join('/') : null;
    return { path: absolute, ...(relativePath ? { relativePath } : {}) };
}

const isDocument = (path) => documentExtensions.includes(extname(path).slice(1).toLowerCase());

// Where a linked document is now: beside the project as linked, then where it was, or null. Only a document of a kind read (a PDF): a
// project file, which anyone can write, cannot have the app open, read or copy another kind of file by naming it.
export async function resolveDocument(link, projectPath = null) {
    const candidates = [];
    if (link?.relativePath && projectPath && !isAbsolute(link.relativePath)) candidates.push(resolve(dirname(resolve(projectPath)), ...link.relativePath.split('/')));
    if (link?.path) candidates.push(link.path);
    for (const candidate of candidates.filter(isDocument)) {
        try {
            if ((await stat(candidate)).isFile()) return candidate;
        } catch { /* not there: the next place */ }
    }
    return null;
}

// A document pointed to, read: what the project keeps of it (name, link, sha256, size, pages) and what the panel shows (its first lines, its
// title). `keep` is the text cache's: false for a confidential or encrypted project.
export async function describeDocument(path, { projectPath = null, cache, keep = true }) {
    if (/\.(heic|heif|tiff?)$/i.test(path)) throw new LocalizedError('documents.error.pictureFormat');
    if (!isDocument(path)) throw new LocalizedError('documents.error.notDocument', { name: basename(path), kinds: documentExtensions.map((kind) => kind.toUpperCase()).join(', ') });
    const bytes = await readFile(path);
    const sha256 = fingerprintOf(bytes);
    const text = await cache.read({ bytes, sha256, keep, kind: documentKind(path) });
    return {
        name: basename(path), link: documentLink(path, projectPath), sha256, size: bytes.length, pages: text.pages.length,
        firstLines: firstLines(text.pages), title: text.title ?? '', ...(text.picture ? { picture: true } : {})
    };
}

// Each linked document as it is now: 'found' (the same file), 'changed' (there, but its fingerprint differs) or 'missing', with the path
// it was found at. A file whose size and modification time are those it had when last looked at is taken to be the same without reading
// it again (`seen`, kept by the caller across calls).
export async function documentStatus(documents, { projectPath = null, seen = new Map() } = {}) {
    const statuses = [];
    for (const document of documents ?? []) {
        const path = await resolveDocument(document.link, projectPath);
        if (!path) { statuses.push({ id: document.id, state: 'missing' }); continue; }
        const details = await stat(path);
        const known = seen.get(path);
        let sha256 = known && known.size === details.size && known.mtimeMs === details.mtimeMs ? known.sha256 : null;
        if (!sha256) {
            sha256 = fingerprintOf(await readFile(path));
            seen.set(path, { size: details.size, mtimeMs: details.mtimeMs, sha256 });
        }
        statuses.push({ id: document.id, state: sha256 === document.sha256 ? 'found' : 'changed', path, sha256, size: details.size });
    }
    return statuses;
}

// The text of a linked document as it is now ({ pages, title, sha256 }), or null when it cannot be found.
export async function documentTextOf(document, { projectPath = null, cache, keep = true }) {
    const path = await resolveDocument(document.link, projectPath);
    if (!path) return null;
    const bytes = await readFile(path);
    return { path, ...(await cache.read({ bytes, keep, kind: documentKind(path) })) };
}

// The bytes of a linked document as it is now, for its pages to be drawn as pictures: { bytes, kind, sha256 }, or null when it cannot be
// found or is not a document read.
export async function documentBytesOf(document, { projectPath = null } = {}) {
    const path = await resolveDocument(document?.link, projectPath);
    if (!path) return null;
    const kind = documentKind(path);
    if (!kind) return null;
    if ((await stat(path)).size > maximumDocumentBytes) throw new LocalizedError('documents.error.tooLarge', { megabytes: Math.round(maximumDocumentBytes / 1024 / 1024) });
    const bytes = await readFile(path);
    return { bytes, kind, sha256: fingerprintOf(bytes) };
}

// Share with documents: a copy of each document found into `folder`, each under its own name (a second of the same name numbered), and
// the links the project is to carry there, relative to a project written into the same folder. Returns { documents, missing }.
export async function copyDocumentsInto(folder, documents, { projectPath = null } = {}) {
    await mkdir(folder, { recursive: true });
    const used = new Set();
    const copied = [];
    const missing = [];
    for (const document of documents ?? []) {
        const path = await resolveDocument(document.link, projectPath);
        // Not found: kept in the list, linked by its name beside the project, where whoever receives the folder may put it.
        if (!path) { missing.push(document.name); copied.push({ ...document, link: { relativePath: basename(document.name || 'document.pdf') } }); continue; }
        const extension = extname(document.name || path);
        const stem = basename(document.name || path, extension);
        let name = `${stem}${extension}`;
        for (let number = 2; used.has(name.toLowerCase()); number += 1) name = `${stem} (${number})${extension}`;
        used.add(name.toLowerCase());
        const target = join(folder, name);
        await copyFile(path, target);
        copied.push({ ...document, link: { path: target, relativePath: name } });
    }
    return { documents: copied, missing };
}
