/* Copyright © 2026 Zenin Easa Panthakkalakath */

// window.assistantDocuments for the web edition (docs/proposals/assistantDocuments.md, stage 5): the same interface the desktop's preload
// gives (src/preload.mjs), over what a browser can do. In Chrome and Edge a document chosen gives a file handle, kept in the browser's
// own storage (IndexedDB) for this site, which still points to the file: the project opened again in this browser finds it, and the
// browser asks the person again for permission to read it when it decides to. In other browsers a document chosen is read for this
// session only and nothing of it is kept; the strip says so. The matching is src/webDocumentLinks.mjs; the text is read here, in the
// page, with PDF.js; a value's source opens the document viewer (src/documentViewer/) in a frame over the page.
//
// What the desktop does with folders, the text kept in the temporary folder and Share with documents is not offered here
// (`capabilities`), and the panel leaves those out.

import { documentExtensions, documentKind, documentMediaType, readPdfWith } from '../../documentKinds.mjs';
import { t } from '../../i18n.mjs';
import { loadPdfjs, pdfDocumentOptions } from '../documentPictures.mjs';
import { createWebDocumentLinks } from '../../webDocumentLinks.mjs';

const handlesKept = typeof window.showOpenFilePicker === 'function';

// ---- Where what is pointed to is kept ---------------------------------------------------------------------------------------------

// Handles in IndexedDB, for this site; files chosen in a browser without handles, in memory, for this session.
const database = 'konjugate-documents';
const linksStore = 'links';
let opened = null;
function openDatabase() {
    opened ??= new Promise((resolve, reject) => {
        const request = indexedDB.open(database, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(linksStore, { keyPath: 'key', autoIncrement: true });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    // Storage refused (a profile that blocks it, say) is tried again next time, not remembered.
    opened.catch(() => { opened = null; });
    return opened;
}
async function transact(mode, work) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(linksStore, mode);
        const result = work(transaction.objectStore(linksStore));
        transaction.oncomplete = () => resolve(result.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
}
const sessionRecords = new Map();
let sessionCount = 0;
const store = {
    async all() {
        const kept = handlesKept ? await transact('readonly', (links) => links.getAll()).catch(() => []) : [];
        return [...kept, ...sessionRecords.values()];
    },
    async put(record) {
        const inSession = () => {
            const key = `session-${++sessionCount}`;
            sessionRecords.set(key, { ...record, key });
            return key;
        };
        if (!record.handle) return inSession();
        try {
            // The same file pointed to again (Locate…, a second drop) takes the place of what was kept of it, so records do not pile up.
            const kept = await transact('readonly', (links) => links.getAll());
            for (const earlier of kept) {
                if (earlier.handle && await earlier.handle.isSameEntry?.(record.handle).catch(() => false)) {
                    const { key: _key, ...fresh } = record;
                    await transact('readwrite', (links) => links.put({ ...fresh, key: earlier.key }));
                    return earlier.key;
                }
            }
            const { key: _key, ...fresh } = record;
            return await transact('readwrite', (links) => links.add(fresh));
        } catch {
            // The browser's storage refused: the handle is held for this session only.
            return inSession();
        }
    },
    async update(key, patch) {
        if (key === undefined || key === null) return;
        if (sessionRecords.has(key)) { Object.assign(sessionRecords.get(key), patch); return; }
        const record = await transact('readonly', (links) => links.get(key)).catch(() => null);
        if (record) await transact('readwrite', (links) => links.put({ ...record, ...patch })).catch(() => {});
    }
};

async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readPdf(bytes) {
    const { getDocument } = await loadPdfjs();
    return readPdfWith(getDocument, pdfDocumentOptions(bytes));
}

const links = createWebDocumentLinks({ store, digest, readPdf });

// ---- Choosing ---------------------------------------------------------------------------------------------------------------------

// What was chosen or dropped, by a token the panel passes back to link() as the desktop passes paths.
const chosen = new Map();
let tokenCount = 0;
function register(entry) {
    const token = `chosen:${++tokenCount}`;
    chosen.set(token, entry);
    // A choice never linked (a drop the panel refused, say) is not held for ever.
    while (chosen.size > 64) chosen.delete(chosen.keys().next().value);
    return token;
}
// Every kind read (PDFs, pictures, spreadsheets, text and Word), each extension under its media type.
function pickerTypes() {
    const accept = {};
    for (const extension of documentExtensions) (accept[documentMediaType(`file.${extension}`)] ??= []).push(`.${extension}`);
    return [{ description: t('documents.filterDocuments'), accept }];
}

// A browser without handles: a file input, its choice read for this session. `multiple` for Point to a document…, one for Locate….
function chooseWithInput(multiple) {
    return new Promise((resolve) => {
        const input = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: documentExtensions.map((extension) => `.${extension}`).join(',') });
        input.addEventListener('change', () => resolve([...input.files].map((file) => register({ file, name: file.name }))), { once: true });
        input.addEventListener('cancel', () => resolve([]), { once: true });
        input.click();
    });
}
async function choose(multiple = true) {
    if (!handlesKept) return chooseWithInput(multiple);
    try {
        const handles = await window.showOpenFilePicker({ multiple, types: pickerTypes(), excludeAcceptAllOption: false, id: 'konjugate-documents' });
        return handles.map((handle) => register({ handle, name: handle.name }));
    } catch (error) {
        if (error?.name === 'AbortError') return [];
        throw error;
    }
}

// Files dropped on the panel: their handles where the browser gives them (asked for at once, while the drop's data can still be read),
// otherwise the files, for this session. A folder dropped is said to be the desktop's.
function dropped(dataTransfer) {
    const items = [...(dataTransfer?.items ?? [])].filter((item) => item.kind === 'file');
    const files = items.map((item) => item.getAsFile());
    const handles = items.map((item) => (handlesKept && typeof item.getAsFileSystemHandle === 'function' ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null)));
    return Promise.all(handles).then((found) => found.map((handle, index) => {
        if (handle?.kind === 'directory') return register({ folder: true, name: handle.name });
        if (handle) return register({ handle, name: handle.name });
        return files[index] ? register({ file: files[index], name: files[index].name }) : null;
    }).filter(Boolean));
}

// ---- The viewer, in a frame over the page ------------------------------------------------------------------------------------------

let viewerDialog = null;
const openedOutside = [];
window.addEventListener('pagehide', () => { for (const url of openedOutside.splice(0)) URL.revokeObjectURL(url); });
let viewerContent = null;
function viewerHost() {
    return {
        viewer: Object.freeze({
            content: async () => viewerContent,
            fingerprint: async () => viewerContent?.sha256 ?? null,
            onShow: () => {},
            // A browser has no other app to hand the file to: it opens in a new tab, in the browser's own viewer.
            outside: 'tab',
            openOutside: async () => {
                if (!viewerContent?.bytes) return false;
                const type = documentMediaType(viewerContent.name);
                const url = URL.createObjectURL(new Blob([viewerContent.bytes], { type }));
                window.open(url, '_blank', 'noopener');
                // Kept while this page is open, so the new tab can be reloaded; let go of when it closes.
                openedOutside.push(url);
                while (openedOutside.length > 4) URL.revokeObjectURL(openedOutside.shift());
                return true;
            }
        }),
        windowControls: Object.freeze({ minimize: () => {}, toggleMaximize: () => {}, close: () => viewerDialog?.close(), onMaximizedChange: () => {} }),
        i18n: window.i18n
    };
}
function showViewer(content) {
    viewerContent = content;
    window.konjugateDocumentViewerHost = viewerHost();
    if (!viewerDialog) {
        viewerDialog = Object.assign(document.createElement('dialog'), { className: 'documentViewerDialog', id: 'documentViewerDialog' });
        // Closed, the frame goes with what it read.
        viewerDialog.addEventListener('close', () => { viewerDialog.replaceChildren(); viewerContent = null; });
        document.body.append(viewerDialog);
    }
    const frame = Object.assign(document.createElement('iframe'), { title: content.name, src: new URL('../../documentViewer/index.html', import.meta.url).href });
    viewerDialog.replaceChildren(frame);
    if (!viewerDialog.open) viewerDialog.showModal();
    frame.focus();
    return true;
}

// ---- window.assistantDocuments ---------------------------------------------------------------------------------------------------

const desktopOnly = () => ({ found: false, unavailable: true });

export const assistantDocuments = Object.freeze({
    // What the browser can do: handles kept ('handles') or a session's files ('session'); no folders, no text kept on disk, no Share
    // with documents.
    capabilities: Object.freeze({ kept: handlesKept ? 'handles' : 'session', folders: false, textKept: false, share: false }),
    choose: () => choose(true),
    link: async (tokens) => {
        const linked = [];
        for (const token of tokens ?? []) {
            const entry = chosen.get(token);
            chosen.delete(token);
            if (!entry) continue;
            if (entry.folder) { linked.push({ name: entry.name, error: t('documents.web.folderDesktop') }); continue; }
            if (/\.fmu$/i.test(entry.name)) { linked.push({ name: entry.name, error: t('documents.web.fmuDesktop') }); continue; }
            linked.push(await links.link(entry));
        }
        return linked;
    },
    status: (documents) => links.status(documents),
    allow: (document) => links.allow(document),
    text: (document) => links.text(document),
    bytes: (document) => links.bytes(document),
    // From a click on a source, so the browser may be asked for permission to read the file.
    open: async (document, _projectPath, page = 1, quote = '', onPicture = false) => {
        const found = await links.bytes(document, { ask: true });
        // Declined: said as such, not as a document gone (openDocumentAt says the error).
        if (found?.permission) throw new Error(found.error);
        if (!found?.bytes) return false;
        return showViewer({ name: document.name ?? found.name, kind: found.kind ?? documentKind(document.name), bytes: found.bytes, sha256: found.sha256, ...(found.text ? { text: { pages: found.text.pages, pageNames: found.text.pageNames ?? null } } : {}), page, quote, onPicture });
    },
    // Locate…: the same document chosen where it is now, read as it is.
    locate: async () => {
        const [token] = await choose(false);
        if (!token) return null;
        const [described] = await assistantDocuments.link([token]);
        return described ?? null;
    },
    dropped,
    // A file, or a file handle (one from the site's own storage, say), as a token for link().
    pathOf: (item) => (item?.kind === 'file' && typeof item.getFile === 'function' ? register({ handle: item, name: item.name }) : item ? register({ file: item, name: item.name }) : null),
    // Folders are read in the desktop app.
    chooseFolder: async () => null,
    scanFolder: async () => desktopOnly(),
    locateFolder: async () => null,
    onFolderProgress: () => {},
    cacheUsage: async () => links.usage(),
    clearCache: async () => { links.clear(); return links.usage(); },
    shareFolder: async () => null,
    copyInto: async () => ({ documents: [], folders: [], missing: [] })
});
