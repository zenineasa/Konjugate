/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents in the web edition (docs/proposals/assistantDocuments.md, stage 5). A browser cannot follow a path, so a document is pointed
// to by what the browser gives for it: in Chrome and Edge a file handle (the file system access API), which the browser keeps for the
// site and which still points to the file, not a copy of it; in other browsers a file chosen, read for the session only. The project
// keeps the same list and citations as on the desktop; its link names the file (`relativePath`, so the desktop finds it beside the
// project). Here a project's document is matched to what this browser holds by its fingerprint, then by its name, the newest first.
//
// Nothing here touches the DOM or the browser's storage: the shim (src/renderer/webShims/documents.mjs) gives the store, the
// fingerprint and the reader, so this is tested in Node with stand-ins.

import { documentKind, firstLines, maximumDocumentBytes, notReadError, readDocumentWith, textKinds, tooLargeError } from './documentKinds.mjs';
import { LocalizedError, localizedMessage } from './i18n.mjs';

// Texts read in a session, by fingerprint: at most this many documents.
const textsKept = 24;

// `store`: { all(), put(record) → key, update(key, patch) }, records { key, name, handle | file, sha256, seen: { size, lastModified,
// sha256 }, addedAt }. `digest(bytes)` → the hex SHA-256. `readPdf(bytes)` → { pages, title }. `now()` for addedAt.
export function createWebDocumentLinks({ store, digest, readPdf, now = () => Date.now() }) {
    const texts = new Map();

    // The file a record points to now, or why not: { file } | { permission: 'prompt' | 'denied' } | null (gone). `ask` asks the browser
    // for permission when it wants to (only from a person's click).
    async function fileOf(record, { ask = false } = {}) {
        if (record.file) return { file: record.file };
        const handle = record.handle;
        if (!handle) return null;
        let permission = (await handle.queryPermission?.({ mode: 'read' }).catch(() => 'denied')) ?? 'granted';
        if (permission === 'prompt' && ask) permission = await handle.requestPermission({ mode: 'read' }).catch(() => 'denied');
        if (permission !== 'granted') return { permission };
        try {
            return { file: await handle.getFile() };
        } catch {
            return null;
        }
    }

    // A file's fingerprint, read again only when its size or modification time is not what it was when last seen.
    async function fingerprintOf(record, file) {
        const seen = record.seen;
        if (seen && seen.size === file.size && seen.lastModified === file.lastModified && seen.sha256) return { sha256: seen.sha256 };
        if (file.size > maximumDocumentBytes) throw tooLargeError();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = await digest(bytes);
        record.seen = { size: file.size, lastModified: file.lastModified, sha256 };
        await store.update(record.key, { seen: record.seen });
        return { sha256, bytes };
    }

    // The records that may stand for a project's document, in the order they are tried: those seen with its fingerprint, then those of
    // its name, the newest first of each.
    async function candidatesFor(document) {
        const records = (await store.all()).slice().sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
        const bySha = records.filter((record) => document.sha256 && (record.seen?.sha256 === document.sha256 || record.sha256 === document.sha256));
        return [...bySha, ...records.filter((record) => record.name === document.name && !bySha.includes(record))];
    }
    // The first of them whose file can be had now ({ record, found }), else the first that needs permission, else null: a record whose
    // file is gone does not hide another that still points to it.
    async function recordFor(document, { ask = false } = {}) {
        let waiting = null;
        for (const record of await candidatesFor(document)) {
            const found = await fileOf(record, { ask: false }).catch(() => null);
            if (found?.file) return { record, found };
            if (found?.permission && !waiting) waiting = { record, found };
        }
        if (waiting && ask) {
            const found = await fileOf(waiting.record, { ask: true }).catch(() => null);
            return { record: waiting.record, found: found ?? { permission: 'denied' } };
        }
        return waiting;
    }
    const notAllowed = (name) => ({ permission: true, error: localizedMessage(new LocalizedError('documents.web.notAllowed', { name })) });

    async function readText(bytes, sha256, name) {
        if (texts.has(sha256)) return texts.get(sha256);
        const text = await readDocumentWith({ bytes, sha256, name, readPdf });
        texts.set(sha256, text);
        while (texts.size > textsKept) texts.delete(texts.keys().next().value);
        return text;
    }

    // A record's document read: { file, bytes, sha256, text }, or null / { permission }.
    async function read(record, found, { withText = true } = {}) {
        if (!found?.file) return found;
        const known = await fingerprintOf(record, found.file);
        // Unchanged since it was last seen (its size and time the same), the fingerprint seen is its own.
        const bytes = known.bytes ?? new Uint8Array(await found.file.arrayBuffer());
        const sha256 = known.sha256;
        return { file: found.file, bytes, sha256, text: withText ? await readText(bytes, sha256, record.name) : null };
    }

    const pathOf = (record) => `browser:${record.key}`;

    return {
        // A file chosen or dropped ({ handle } or { file }, and its name), read and kept: what the project links, as the desktop's
        // describeDocument gives it, or { name, error }.
        async link({ handle = null, file = null, name }) {
            try {
                if (!documentKind(name)) throw notReadError(name);
                const record = { name, ...(handle ? { handle } : { file }), sha256: null, seen: null, addedAt: now() };
                const read_ = await read(record, await fileOf(record, { ask: true }));
                if (!read_?.file) throw new LocalizedError('documents.web.notAllowed', { name });
                record.sha256 = read_.sha256;
                record.key = await store.put(record);
                return {
                    name, link: { relativePath: name }, sha256: read_.sha256, size: read_.file.size, pages: read_.text.pages.length,
                    firstLines: firstLines(read_.text.pages), title: read_.text.title ?? '', path: pathOf(record), ...(read_.text.picture ? { picture: true } : {})
                };
            } catch (error) {
                return { name, error: localizedMessage(error) };
            }
        },
        // Each project document as this browser has it now: found, changed, missing, or `permission` (the browser wants to be asked again,
        // which only a click can do).
        async status(documents) {
            const statuses = [];
            for (const document of documents ?? []) {
                const { record = null, found = null } = (await recordFor(document)) ?? {};
                if (found?.permission) { statuses.push({ id: document.id, state: 'permission', path: pathOf(record) }); continue; }
                if (!found?.file) { statuses.push({ id: document.id, state: 'missing' }); continue; }
                try {
                    const { sha256 } = await fingerprintOf(record, found.file);
                    statuses.push({ id: document.id, state: sha256 === document.sha256 ? 'found' : 'changed', path: pathOf(record), sha256, size: found.file.size });
                } catch {
                    statuses.push({ id: document.id, state: 'missing' });
                }
            }
            return statuses;
        },
        // The browser asked again for permission to read the document (from a click).
        async allow(document) {
            return Boolean((await recordFor(document, { ask: true }))?.found?.file);
        },
        // { sha256, pages, title, firstLines, path, picture? }, null when not here, or { error, permission: true } when the browser
        // wants to be asked first.
        async text(document, { ask = false } = {}) {
            const held = await recordFor(document, { ask });
            if (!held) return null;
            const { record } = held;
            const found = await read(record, held.found);
            if (!found?.file) return found?.permission ? notAllowed(document.name) : null;
            return {
                sha256: found.sha256, pages: found.text.pages, title: found.text.title ?? '', firstLines: firstLines(found.text.pages), path: pathOf(record), ...(found.text.picture ? { picture: true } : {}),
                ...(found.text.kind ? { kind: found.text.kind } : {}), ...(found.text.pageNames ? { pageNames: found.text.pageNames } : {})
            };
        },
        // { bytes, kind, sha256, name }, and for a document read as text its `text` (the viewer draws its pages from it), null when not
        // here, or { error, permission: true }.
        async bytes(document, { ask = false } = {}) {
            const held = await recordFor(document, { ask });
            if (!held) return null;
            const { record } = held;
            const found = await read(record, held.found, { withText: false });
            if (!found?.file) return found?.permission ? notAllowed(document.name) : null;
            const kind = documentKind(record.name);
            const text = textKinds.includes(kind) ? await readText(found.bytes, found.sha256, record.name) : null;
            return { bytes: found.bytes, kind, sha256: found.sha256, name: record.name, ...(text ? { text } : {}) };
        },
        // What is held of documents' text in this session: { documents, bytes }, and Clear.
        usage() {
            let bytes = 0;
            for (const text of texts.values()) bytes += (text.pages ?? []).reduce((sum, page) => sum + page.length * 2, 0);
            return { documents: texts.size, bytes };
        },
        clear() { texts.clear(); }
    };
}
