/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents in the web edition, stage 5 (docs/proposals/assistantDocuments.md): a document pointed to by the handle the browser gives
// (kept for the site) or by a file chosen for the session; a project's document matched to it by fingerprint, then by name; the
// browser asking again for permission before a kept handle is read; a changed file found changed, a gone one missing.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readPdfText } from '../src/documentText.mjs';
import { createWebDocumentLinks } from '../src/webDocumentLinks.mjs';
import { simplePdf } from './fixtures/simplePdf.mjs';

const pdf = (rows) => simplePdf([['PUMP P-101', 'Datasheet'], ['RATINGS', ...rows]]);

// A file as the browser gives it, and a handle that can be asked for permission and for its file (which may change or go).
function fakeHandle(name, bytes, { permission = 'granted', afterAsk = 'granted' } = {}) {
    const handle = {
        kind: 'file', name, permission, asked: 0, gone: false, bytes, lastModified: 1000,
        queryPermission: async () => handle.permission,
        requestPermission: async () => { handle.asked += 1; handle.permission = afterAsk; return afterAsk; },
        getFile: async () => {
            if (handle.gone) throw Object.assign(new Error('gone'), { name: 'NotFoundError' });
            return new File([handle.bytes], name, { lastModified: handle.lastModified });
        }
    };
    return handle;
}

function memoryStore() {
    const records = new Map();
    let count = 0;
    return {
        records,
        all: async () => [...records.values()].map((record) => ({ ...record })),
        put: async (record) => { const key = ++count; records.set(key, { ...record, key }); return key; },
        update: async (key, patch) => { if (records.has(key)) Object.assign(records.get(key), patch); }
    };
}

let clock = 0;
const links = (store = memoryStore()) => ({
    store,
    links: createWebDocumentLinks({ store, digest: async (bytes) => createHash('sha256').update(bytes).digest('hex'), readPdf: readPdfText, now: () => ++clock })
});

test('a document pointed to by its handle is read and linked by its name, its handle kept', async () => {
    const { store, links: web } = links();
    const handle = fakeHandle('pump.pdf', pdf([['Rated flow', '2.5 m³/h']]));
    const linked = await web.link({ handle, name: 'pump.pdf' });
    assert.equal(linked.error, undefined);
    assert.deepEqual(linked.link, { relativePath: 'pump.pdf' });
    assert.equal(linked.pages, 2);
    assert.deepEqual(linked.firstLines, ['PUMP P-101', 'Datasheet']);
    assert.match(linked.path, /^browser:\d+$/);
    assert.equal(store.records.size, 1);
    assert.equal([...store.records.values()][0].handle, handle);
    // Not a kind read, or a picture format refused, is said, and nothing kept.
    assert.match((await web.link({ file: new File(['x'], 'notes.docx'), name: 'notes.docx' })).error, /notes\.docx/);
    assert.ok((await web.link({ file: new File(['x'], 'scan.heic'), name: 'scan.heic' })).error);
    assert.equal((await web.link({ file: new File(['not a png'], 'plate.png'), name: 'plate.png' })).error.length > 0, true);
    assert.equal(store.records.size, 1);
});

test('a project\'s document is found by its fingerprint, then by its name; changed, missing and needing permission are told apart', async () => {
    const { links: web } = links();
    const bytes = pdf([['Rated flow', '2.5 m³/h']]);
    const handle = fakeHandle('pump.pdf', bytes);
    const linked = await web.link({ handle, name: 'pump.pdf' });
    // By fingerprint, whatever the project calls it (a project from the desktop links it by its path there).
    const document = { id: 1, name: 'pump-datasheet.pdf', sha256: linked.sha256, link: { path: '/Users/someone/docs/pump-datasheet.pdf' } };
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['found']);
    // By name, for a document this browser was never given with that fingerprint.
    assert.deepEqual((await web.status([{ id: 2, name: 'pump.pdf', sha256: 'f'.repeat(64) }])).map((status) => status.state), ['changed']);
    assert.deepEqual((await web.status([{ id: 3, name: 'other.pdf', sha256: 'e'.repeat(64) }])).map((status) => status.state), ['missing']);
    // The file changed where it is: changed, read again only because its size or time changed.
    handle.bytes = pdf([['Rated flow', '2.7 m³/h']]);
    handle.lastModified = 2000;
    const [changed] = await web.status([document]);
    assert.equal(changed.state, 'changed');
    assert.notEqual(changed.sha256, linked.sha256);
    // A new visit, the browser wanting to be asked again: told, not read; a click asks, and it is read.
    handle.permission = 'prompt';
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['permission']);
    const waiting = await web.text(document);
    assert.equal(waiting.permission, true);
    assert.match(waiting.error, /pump-datasheet\.pdf/, 'Asked for its text, the browser wanting to be asked is said, not taken for a change.');
    assert.equal(handle.asked, 0, 'Nothing asks the browser but a click.');
    assert.equal(await web.allow(document), true);
    assert.equal(handle.asked, 1);
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['changed']);
    // Gone from where it was.
    handle.gone = true;
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['missing']);
    assert.equal(await web.text(document), null);
});

test('a refusal is kept a refusal, and the text and bytes of a found document are read as the desktop reads them', async () => {
    const { links: web } = links();
    const bytes = pdf([['Suction pressure', '1.2 bar']]);
    const handle = fakeHandle('pump.pdf', bytes);
    const linked = await web.link({ handle, name: 'pump.pdf' });
    const document = { id: 1, name: 'pump.pdf', sha256: linked.sha256 };
    const text = await web.text(document);
    assert.deepEqual(text.pages, (await readPdfText(bytes)).pages);
    assert.equal(text.sha256, linked.sha256);
    const found = await web.bytes(document);
    assert.equal(found.kind, 'pdf');
    assert.equal(found.bytes.length, bytes.length);
    assert.ok(web.usage().documents >= 1);
    web.clear();
    assert.equal(web.usage().documents, 0);
    handle.permission = 'prompt';
    const refusing = fakeHandle('pump.pdf', bytes, { permission: 'prompt', afterAsk: 'denied' });
    const { links: other } = links();
    assert.ok((await other.link({ handle: refusing, name: 'pump.pdf' })).error, 'A handle the browser may not read is not linked.');
    assert.equal((await web.bytes(document, { ask: false })).permission, true);
});

test('a record whose file is gone does not hide another that still points to the document', async () => {
    const { links: web } = links();
    const bytes = pdf([['Rated flow', '2.5 m³/h']]);
    const older = fakeHandle('pump.pdf', bytes);
    const linked = await web.link({ handle: older, name: 'pump.pdf' });
    // Located again later from somewhere else, then that copy deleted: the older handle still finds the file.
    const newer = fakeHandle('pump.pdf', bytes);
    await web.link({ handle: newer, name: 'pump.pdf' });
    newer.gone = true;
    const document = { id: 1, name: 'pump.pdf', sha256: linked.sha256 };
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['found']);
    assert.equal((await web.bytes(document)).bytes.length, bytes.length);
    older.gone = true;
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['missing']);
});

test('a file chosen in a browser without handles is read for the session, and a picture is a document of one page', async () => {
    const { links: web } = links();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
    const linked = await web.link({ file: new File([png], 'nameplate.png'), name: 'nameplate.png' });
    assert.equal(linked.picture, true);
    assert.equal(linked.pages, 1);
    const document = { id: 1, name: 'nameplate.png', sha256: linked.sha256 };
    assert.deepEqual((await web.status([document])).map((status) => status.state), ['found']);
    assert.equal((await web.bytes(document)).kind, 'picture');
});
