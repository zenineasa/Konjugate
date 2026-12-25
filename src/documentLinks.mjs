/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The documents a project points to (docs/proposals/assistantDocuments.md, decision 1), in the main process: linked where they are,
// as a linked component is, by the path relative to the project's folder first and then the absolute path, with the file's sha256 and
// size to know it again. The project never holds the file, its text or its pages; the one copy is Share with documents, a folder the
// person asks for with the project and a copy of each document side by side, the links written relative to it.

import { copyFile, mkdir, open, readdir, readFile, stat } from 'node:fs/promises';
import { readFileAtMost } from './readFileAtMost.mjs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { documentExtensions, documentKind, fingerprintOf, firstLines, maximumDocumentBytes, notReadError } from './documentText.mjs';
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
            if ((await stat(candidate)).isFile()) return resolve(candidate);
        } catch { /* not there: the next place */ }
    }
    return null;
}

// A document pointed to, read: what the project keeps of it (name, link, sha256, size, pages) and what the panel shows (its first lines, its
// title). `keep` is the text cache's: false for a confidential or encrypted project.
export async function describeDocument(path, { projectPath = null, cache, keep = true }) {
    if (!isDocument(path)) throw notReadError(path);
    const bytes = await readFile(path);
    const sha256 = fingerprintOf(bytes);
    const text = await cache.read({ bytes, sha256, keep, name: path });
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
        // Looked at and read through one open file, so the size and time kept are those of the bytes read.
        const handle = await open(path, 'r');
        let details;
        let sha256;
        try {
            details = await handle.stat();
            const known = seen.get(path);
            sha256 = known && known.size === details.size && known.mtimeMs === details.mtimeMs ? known.sha256 : null;
            if (!sha256) {
                sha256 = fingerprintOf(await handle.readFile());
                seen.set(path, { size: details.size, mtimeMs: details.mtimeMs, sha256 });
            }
        } finally {
            await handle.close();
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
    return { path, ...(await cache.read({ bytes, keep, name: path })) };
}

// The bytes of a linked document as it is now, for its pages to be drawn as pictures: { bytes, kind, sha256 }, or null when it cannot be
// found or is not a document read.
export async function documentBytesOf(document, { projectPath = null } = {}) {
    const path = await resolveDocument(document?.link, projectPath);
    return path ? documentBytesAt(path) : null;
}

// The same, for a document already found at `path` (the document viewer's, which holds the path it opened).
export async function documentBytesAt(path) {
    const kind = documentKind(path);
    if (!kind) return null;
    const { bytes } = await readFileAtMost(path, maximumDocumentBytes, (info) => {
        if (!info.isFile()) throw Object.assign(new Error(`${path} is not a file`), { code: 'EISDIR' }); // i18n-ignore: the system's own error for a folder read as a file, as before
        throw new LocalizedError('documents.error.tooLarge', { megabytes: Math.round(maximumDocumentBytes / 1024 / 1024) });
    });
    return { bytes, kind, sha256: fingerprintOf(bytes) };
}

// ---- Folders as sources (stage 3) -------------------------------------------------------------------------------------------------

// Where a linked folder is now: beside the project as linked, then where it was, or null.
export async function resolveFolder(link, projectPath = null) {
    const candidates = [];
    if (link?.relativePath && projectPath && !isAbsolute(link.relativePath)) candidates.push(resolve(dirname(resolve(projectPath)), ...link.relativePath.split('/')));
    if (link?.path) candidates.push(link.path);
    for (const candidate of candidates) {
        try {
            if ((await stat(candidate)).isDirectory()) return resolve(candidate);
        } catch { /* not there: the next place */ }
    }
    return null;
}

// The documents in a folder and the folders in it, to `depth` folders down, in name order: those of a kind read, at most `limit` of them
// ({ paths, more }, `more` how many more there were). Hidden files and folders, and folders of installed packages, are passed over.
export const folderDocumentLimit = 200;
export async function listFolderDocuments(folder, { depth = 4, limit = folderDocumentLimit } = {}) {
    const paths = [];
    let more = 0;
    const visit = async (directory, level) => {
        let entries;
        try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue;
            const path = join(directory, entry.name);
            if (entry.isFile() && isDocument(path) && !/\.(heic|heif|tiff?)$/i.test(path)) {
                if (paths.length < limit) paths.push(path);
                else more += 1;
            }
        }
        if (level >= depth) return;
        for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules' && entry.name !== '__pycache__') await visit(join(directory, entry.name), level + 1);
    };
    await visit(folder, 0);
    return { paths, more };
}

// A folder's documents as they are now, each described as a pointed-to document is, with `inFolder`, its path inside the folder
// (forward slashes). `seen` (a Map kept by the caller) keeps each described file by its path, size and modification time, so a folder
// listed again reads only what changed. Returns { found, path, documents, more, errors: [{ name, error }] }.
// `confirmed`, when given: the folders (absolute paths) the person pointed to or agreed to read on this computer; another is found but
// not read (`unconfirmed`), so a project file cannot have any folder read by naming it.
// `progress({ done, total })` after each file a scan had to read (one unchanged since it was last listed is not read).
export async function scanFolder(folderLink, { projectPath = null, cache, keep = true, seen = new Map(), describe = describeDocument, confirmed = null, progress = null } = {}) {
    const path = await resolveFolder(folderLink, projectPath);
    if (!path) return { found: false, path: null, documents: [], more: 0, errors: [] };
    if (confirmed && !confirmed.some((item) => typeof item === 'string' && resolve(item) === path)) return { found: true, unconfirmed: true, path, documents: [], more: 0, errors: [] };
    const { paths, more } = await listFolderDocuments(path);
    const documents = [];
    const errors = [];
    let done = 0;
    for (const file of paths) {
        done += 1;
        try {
            const details = await stat(file);
            const known = seen.get(file);
            const same = known && known.size === details.size && known.mtimeMs === details.mtimeMs && known.keep === keep;
            // A file that could not be read is not tried again until it changes.
            if (same && known.error) throw known.error;
            let described = same ? known.described : null;
            if (!described) {
                try {
                    described = await describe(file, { projectPath, cache, keep });
                } catch (error) {
                    seen.set(file, { size: details.size, mtimeMs: details.mtimeMs, keep, error });
                    throw error;
                } finally {
                    progress?.({ done, total: paths.length });
                }
                seen.set(file, { size: details.size, mtimeMs: details.mtimeMs, keep, described });
            } else described = { ...described, link: documentLink(file, projectPath) };
            documents.push({ ...described, inFolder: relative(path, file).split(sep).join('/') });
        } catch (error) {
            errors.push({ name: relative(path, file).split(sep).join('/'), error });
        }
    }
    return { found: true, path, documents, more, errors };
}

// Share with documents: a copy of each document found into `folder`, each under its own name (a second of the same name numbered), and
// the links the project is to carry there, relative to a project written into the same folder. A linked folder's documents (stage 3) go
// into a folder of its name there, each where it was in it, so the folder is linked again beside the project. Returns
// { documents, folders, missing }.
// A name a project file gives, as a file's or folder's name: no separator, drive or character a system refuses, not only dots, not ending
// in a dot or a space; `fallback` when nothing is left.
function safeFileName(text, fallback) {
    const name = String(text ?? '').replace(/[\\/:*?"<>|\0-\x1f]+/g, ' ').trim().replace(/[. ]+$/, '');
    return name && !/^\.*$/.test(name) ? name : fallback;
}
// Whether `target` is inside `folder`: one that would not be is not copied (said as not found), whatever the project file says.
function isWithin(folder, target) {
    const path = relative(folder, target);
    return Boolean(path) && !path.startsWith('..') && !isAbsolute(path);
}

export async function copyDocumentsInto(folder, documents, { projectPath = null, folders = [] } = {}) {
    await mkdir(folder, { recursive: true });
    const used = new Set();
    const copied = [];
    const missing = [];
    // Each linked folder's own name there, unused by a document or another folder.
    const folderNames = new Map();
    for (const source of folders ?? []) {
        const stem = safeFileName(source.name, 'Documents');
        let name = stem;
        for (let number = 2; used.has(name.toLowerCase()); number += 1) name = `${stem} (${number})`;
        used.add(name.toLowerCase());
        folderNames.set(source.id, name);
    }
    const insideFolder = (document) => {
        const name = folderNames.get(document.folder);
        // Each part a plain name, so no `..`, drive or separator (either kind) can lead out of the folder.
        const parts = String(document.inFolder ?? '').split(/[\\/]/).map((part) => part.trim()).filter((part) => part && !/^\.+$/.test(part) && !/[:*?"<>|\0]/.test(part));
        return name && parts.length ? [name, ...parts] : null;
    };
    for (const document of documents ?? []) {
        const path = await resolveDocument(document.link, projectPath);
        const inside = insideFolder(document);
        // Not found: kept in the list, linked by its name beside the project (or in its folder there), where whoever receives the folder may put it.
        if (!path || (inside && !isWithin(folder, join(folder, ...inside)))) {
            missing.push(document.name);
            copied.push({ ...document, link: { relativePath: inside ? inside.join('/') : safeFileName(basename(document.name || ''), 'document.pdf') } });
            continue;
        }
        if (inside) {
            const target = join(folder, ...inside);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(path, target);
            copied.push({ ...document, link: { path: target, relativePath: inside.join('/') } });
            continue;
        }
        const extension = /^\.[A-Za-z0-9]{1,10}$/.test(extname(document.name || path)) ? extname(document.name || path) : '';
        const stem = safeFileName(basename(document.name || path, extname(document.name || path)), 'document');
        let name = `${stem}${extension}`;
        for (let number = 2; used.has(name.toLowerCase()); number += 1) name = `${stem} (${number})${extension}`;
        used.add(name.toLowerCase());
        const target = join(folder, name);
        if (!isWithin(folder, target)) { missing.push(document.name); copied.push({ ...document, link: { relativePath: 'document' } }); continue; }
        await copyFile(path, target);
        copied.push({ ...document, link: { path: target, relativePath: name } });
    }
    const linkedFolders = (folders ?? []).map((source) => ({ ...source, link: { path: join(folder, folderNames.get(source.id)), relativePath: folderNames.get(source.id) } }));
    for (const source of linkedFolders) await mkdir(source.link.path, { recursive: true });
    return { documents: copied, folders: linkedFolders, missing };
}
