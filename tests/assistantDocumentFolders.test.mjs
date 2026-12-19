/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents the assistant reads, stage 3 (docs/proposals/assistantDocuments.md): a folder pointed to, its documents listed from it as it is
// when asked, each one a document like any other marked with its folder; and every document searched when a request names none, a word
// weighted by how few pages hold it.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mergeFolderScan, nextSourceId, normalizeDocumentFolders } from '../src/assistantDocumentList.mjs';
import { assistantRulesText } from '../src/assistantCoverage.mjs';
import { copyDocumentsInto, describeDocument, folderDocumentLimit, listFolderDocuments, resolveFolder, scanFolder } from '../src/documentLinks.mjs';
import { documentPages, documentsNamed } from '../src/documentSearch.mjs';
import { createDocumentTextCache } from '../src/documentText.mjs';
import { simplePdf } from './fixtures/simplePdf.mjs';

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');

async function withFolder(task) {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-folder-'));
    try { return await task(root); } finally { await rm(root, { recursive: true, force: true }); }
}

// A vendor's package: a datasheet, a manual in a folder of its own, a photo, and what is not a document.
async function vendorPackage(root) {
    const folder = join(root, 'Vendor package');
    await mkdir(join(folder, 'manuals', 'old'), { recursive: true });
    await mkdir(join(folder, '.cache'), { recursive: true });
    await mkdir(join(folder, 'node_modules'), { recursive: true });
    await writeFile(join(folder, 'datasheet.pdf'), simplePdf([['P-200 PUMP DATASHEET', 'Rated flow 4.0 m³/h']]));
    await writeFile(join(folder, 'manuals', 'manual.pdf'), simplePdf([['P-200 OPERATING MANUAL', 'Start the pump with the valve closed.']]));
    await writeFile(join(folder, 'manuals', 'old', 'manual-2019.pdf'), simplePdf([['P-200 OPERATING MANUAL 2019', 'Superseded.']]));
    await writeFile(join(folder, 'nameplate.png'), onePixelPng);
    await writeFile(join(folder, 'notes.txt'), 'not a document');
    await writeFile(join(folder, 'phone.heic'), 'x');
    await writeFile(join(folder, '.cache', 'hidden.pdf'), simplePdf([['HIDDEN']]));
    await writeFile(join(folder, 'node_modules', 'package.pdf'), simplePdf([['PACKAGE']]));
    return folder;
}

test('a folder\'s documents are those of a kind read, in its folders too, not hidden ones or installed packages, at most a limit', () => withFolder(async (root) => {
    const folder = await vendorPackage(root);
    const { paths, more } = await listFolderDocuments(folder);
    assert.deepEqual(paths.map((path) => path.slice(folder.length + 1).split('\\').join('/')), ['datasheet.pdf', 'nameplate.png', 'manuals/manual.pdf', 'manuals/old/manual-2019.pdf']);
    assert.equal(more, 0);
    assert.deepEqual((await listFolderDocuments(folder, { depth: 0 })).paths.length, 2, 'only the folder itself');
    const limited = await listFolderDocuments(folder, { limit: 1 });
    assert.equal(limited.paths.length, 1);
    assert.equal(limited.more, 3);
    assert.equal(folderDocumentLimit, 200);
    assert.equal(await resolveFolder({ path: folder }), folder);
    assert.equal(await resolveFolder({ relativePath: 'Vendor package', path: '/nowhere' }, join(root, 'plant.kjt')), folder, 'beside the project first');
    assert.equal(await resolveFolder({ path: join(folder, 'datasheet.pdf') }), null, 'a file is not a folder');
}));

test('a folder is scanned as it is now, a file unchanged since it was last listed not read again', () => withFolder(async (root) => {
    const folder = await vendorPackage(root);
    const cache = createDocumentTextCache({ directory: join(root, 'cache') });
    let reads = 0;
    const describe = (path, options) => { reads += 1; return describeDocument(path, options); };
    const seen = new Map();
    const first = await scanFolder({ path: folder }, { projectPath: join(root, 'plant.kjt'), cache, seen, describe });
    assert.equal(first.found, true);
    assert.deepEqual(first.documents.map((item) => item.inFolder), ['datasheet.pdf', 'nameplate.png', 'manuals/manual.pdf', 'manuals/old/manual-2019.pdf']);
    assert.equal(first.documents[0].link.relativePath, 'Vendor package/datasheet.pdf');
    assert.equal(first.documents[0].pages, 1);
    assert.equal(reads, 4);
    await scanFolder({ path: folder }, { cache, seen, describe });
    assert.equal(reads, 4, 'nothing changed, nothing read');
    await writeFile(join(folder, 'datasheet.pdf'), simplePdf([['P-200 PUMP DATASHEET', 'Rated flow 4.5 m³/h']]));
    await utimes(join(folder, 'datasheet.pdf'), new Date(), new Date(Date.now() + 5000));
    const again = await scanFolder({ path: folder }, { cache, seen, describe });
    assert.equal(reads, 5, 'only the changed file read again');
    assert.notEqual(again.documents[0].sha256, first.documents[0].sha256);
    // A file that is not what its name says is said, and the rest listed.
    await writeFile(join(folder, 'broken.png'), 'not a picture');
    const broken = await scanFolder({ path: folder }, { cache, seen });
    assert.deepEqual(broken.errors.map((item) => item.name), ['broken.png']);
    assert.equal(broken.documents.length, 4);
    assert.deepEqual(await scanFolder({ path: join(root, 'gone') }, { cache }), { found: false, path: null, documents: [], more: 0, errors: [] });
}));

test('folders are kept with ids of their own beside the documents\', and the next id is past both', () => {
    const documents = [{ id: 1, name: 'a.pdf', link: { path: '/a.pdf' } }];
    const folders = normalizeDocumentFolders([
        { id: 2, name: 'Vendor', link: { path: '/vendor', relativePath: 'vendor' }, sendTo: 'hosted', extra: 'kept' },
        { id: 1, name: 'Clash', link: { path: '/clash' } }, { id: 3, name: 'No link' }, { id: 4, link: { path: '/docs/' } }, null
    ], documents);
    assert.deepEqual(folders, [
        { id: 2, name: 'Vendor', link: { path: '/vendor', relativePath: 'vendor' }, sendTo: 'hosted', extra: 'kept' },
        { id: 4, name: 'docs', link: { path: '/docs/' }, sendTo: 'local' }
    ]);
    assert.equal(nextSourceId(documents, folders), 5);
    assert.deepEqual(normalizeDocumentFolders(undefined), []);
});

const file = (inFolder, sha256, more = {}) => ({ name: inFolder.split('/').pop(), inFolder, link: { path: `/vendor/${inFolder}`, relativePath: `vendor/${inFolder}` }, sha256, size: 10, pages: 2, ...more });

test('a folder listed again: a new document is added where the folder is sent, a changed one brought up to date unless values cite it, a gone one taken out unless they do', () => {
    const folder = { id: 2, name: 'vendor', link: { path: '/vendor' }, sendTo: 'hosted' };
    const alone = { id: 1, name: 'own.pdf', link: { path: '/own.pdf' }, sha256: 'own', size: 1, pages: 1, sendTo: 'local' };
    const first = mergeFolderScan([alone], [folder], folder, [file('a.pdf', 'a1'), file('sub/b.pdf', 'b1'), file('copy-of-own.pdf', 'own')]);
    assert.deepEqual(first.added, ['a.pdf', 'b.pdf']);
    assert.deepEqual(first.documents.map((item) => [item.id, item.name, item.folder ?? null, item.sendTo]), [[1, 'own.pdf', null, 'local'], [3, 'a.pdf', 2, 'hosted'], [4, 'b.pdf', 2, 'hosted']]);
    // Listed again as it was: the same list, the same array.
    const same = mergeFolderScan(first.documents, [folder], folder, [file('a.pdf', 'a1'), file('sub/b.pdf', 'b1'), file('copy-of-own.pdf', 'own')]);
    assert.equal(same.documents, first.documents);
    // a.pdf changed, b.pdf gone: neither cited.
    const changed = mergeFolderScan(first.documents, [folder], folder, [file('a.pdf', 'a2', { pages: 3 })]);
    assert.deepEqual(changed.changed, ['a.pdf']);
    assert.deepEqual(changed.removed, ['b.pdf']);
    assert.deepEqual(changed.documents.map((item) => [item.id, item.sha256, item.pages]), [[1, 'own', 1], [3, 'a2', 3]]);
    // Both cited: a.pdf keeps the fingerprint its values were checked against (Check again is for it), b.pdf stays, not found.
    const cited = mergeFolderScan(first.documents, [folder], folder, [file('a.pdf', 'a2')], { cited: new Set([3, 4]) });
    assert.deepEqual(cited.documents.map((item) => [item.id, item.sha256]), [[1, 'own'], [3, 'a1'], [4, 'b1']]);
    assert.deepEqual(cited.removed, []);
    // A document moved inside the folder is known by its fingerprint and keeps its id.
    const moved = mergeFolderScan(first.documents, [folder], folder, [file('a.pdf', 'a1'), file('archive/b.pdf', 'b1')]);
    assert.deepEqual(moved.documents.find((item) => item.id === 4).inFolder, 'archive/b.pdf');
    assert.deepEqual(moved.added, []);
});

test('Share with documents copies a folder\'s documents into a folder of its name, each where it was in it, and links the folder there', () => withFolder(async (root) => {
    const folder = await vendorPackage(root);
    const cache = createDocumentTextCache({ directory: join(root, 'cache') });
    const scanned = await scanFolder({ path: folder }, { cache });
    const vendor = { id: 1, name: 'Vendor package', link: { path: folder }, sendTo: 'local' };
    const { documents } = mergeFolderScan([], [vendor], vendor, scanned.documents);
    const share = join(root, 'share');
    const copied = await copyDocumentsInto(share, documents, { folders: [vendor] });
    assert.deepEqual(copied.documents.map((item) => item.link.relativePath), ['Vendor package/datasheet.pdf', 'Vendor package/nameplate.png', 'Vendor package/manuals/manual.pdf', 'Vendor package/manuals/old/manual-2019.pdf']);
    assert.deepEqual(copied.folders.map((item) => item.link.relativePath), ['Vendor package']);
    assert.deepEqual(await readFile(join(share, 'Vendor package', 'manuals', 'manual.pdf')), await readFile(join(folder, 'manuals', 'manual.pdf')));
    // The copy, opened beside its project, is found again by the same list.
    const again = await scanFolder(copied.folders[0].link, { projectPath: join(share, 'plant.kjt'), cache });
    assert.deepEqual(again.documents.map((item) => item.sha256), scanned.documents.map((item) => item.sha256));
    assert.equal(mergeFolderScan(copied.documents, copied.folders, copied.folders[0], again.documents).added.length, 0);
}));

test('a folder a project names is read only once the person pointed to it or agreed to read it on this computer, and a file that cannot be read is not tried again until it changes', () => withFolder(async (root) => {
    const folder = await vendorPackage(root);
    const cache = createDocumentTextCache({ directory: join(root, 'cache') });
    const elsewhere = join(root, 'Elsewhere');
    await mkdir(elsewhere);
    await writeFile(join(elsewhere, 'private.pdf'), simplePdf([['PRIVATE']]));
    const named = await scanFolder({ path: elsewhere }, { cache, confirmed: [folder] });
    assert.deepEqual(named, { found: true, unconfirmed: true, path: elsewhere, documents: [], more: 0, errors: [] });
    // A relative path is tried first: a file naming a confirmed folder by its path, and another by its relative path, has the other read not.
    const sly = await scanFolder({ path: folder, relativePath: 'Elsewhere' }, { projectPath: join(root, 'plant.kjt'), cache, confirmed: [folder] });
    assert.equal(sly.unconfirmed, true);
    assert.equal((await scanFolder({ path: folder }, { cache, confirmed: [folder] })).documents.length, 4);
    let reads = 0;
    const seen = new Map();
    await writeFile(join(folder, 'broken.png'), 'not a picture');
    const describe = (path, options) => { reads += 1; return describeDocument(path, options); };
    await scanFolder({ path: folder }, { cache, seen, describe });
    const before = reads;
    const said = [];
    const again = await scanFolder({ path: folder }, { cache, seen, describe, progress: (step) => said.push(step) });
    assert.equal(reads, before, 'the broken file is not read again');
    assert.deepEqual(said, [], 'nothing read, nothing said');
    await writeFile(join(folder, 'added.pdf'), simplePdf([['ADDED']]));
    await scanFolder({ path: folder }, { cache, seen, describe, progress: (step) => said.push(step) });
    assert.deepEqual(said, [{ done: 1, total: 6 }], 'only the file read is said, with how far the list it is');
    assert.deepEqual(again.errors.map((item) => item.name), ['broken.png']);
}));

test('a folder listed again keeps each document on its own path when two have the same content, and its links when they still name it', () => {
    const folder = { id: 2, name: 'vendor', link: { path: '/vendor' }, sendTo: 'local' };
    const own = (id, inFolder) => ({ id, name: inFolder, link: { path: `/vendor/${inFolder}`, relativePath: `vendor/${inFolder}` }, sha256: 'same', size: 10, pages: 2, sendTo: 'local', folder: 2, inFolder });
    const documents = [own(3, 'x.pdf'), own(4, 'y.pdf')];
    // A new copy listed first takes neither's id.
    const merged = mergeFolderScan(documents, [folder], folder, [file('a.pdf', 'same'), file('x.pdf', 'same'), file('y.pdf', 'same')]);
    assert.deepEqual(merged.documents.map((item) => [item.id, item.inFolder]), [[3, 'x.pdf'], [4, 'y.pdf'], [5, 'a.pdf']]);
    // A project not saved yet lists its files with no relative path: the links it had are kept, and the list is the same.
    const unsaved = mergeFolderScan(documents, [folder], folder, documents.map((item) => ({ ...file(item.inFolder, 'same'), link: { path: item.link.path } })));
    assert.equal(unsaved.documents, documents);
    // A document of a folder no longer listed keeps its folder's id from a new folder.
    assert.equal(nextSourceId([{ id: 1, folder: 7 }], []), 8);
});

test('Share with documents copies nothing outside the folder chosen, whatever names a project file gives', () => withFolder(async (root) => {
    const folder = await vendorPackage(root);
    const share = join(root, 'deep', 'share');
    const dots = { id: 1, name: '..', link: { path: folder }, sendTo: 'local' };
    const link = { path: join(folder, 'datasheet.pdf') };
    const documents = [
        { id: 2, name: 'a.pdf', link, folder: 1, inFolder: '../../escaped.pdf' },
        { id: 3, name: 'b.pdf', link, folder: 1, inFolder: '..\\..\\escaped-too.pdf' },
        { id: 4, name: '..', link },
        { id: 5, name: 'c.pdf', link, folder: 1, inFolder: 'C:/escaped.pdf' }
    ];
    const copied = await copyDocumentsInto(share, documents, { folders: [dots] });
    assert.deepEqual(copied.folders.map((item) => item.link.relativePath), ['Documents']);
    assert.deepEqual(copied.documents.map((item) => item.link.relativePath), ['Documents/escaped.pdf', 'Documents/escaped-too.pdf', 'document', 'Documents/escaped.pdf']);
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual((await readdir(join(root, 'deep'))).sort(), ['share']);
    assert.deepEqual((await readdir(root)).sort(), ['Vendor package', 'deep']);
}));

test('a folder named for what it holds ("docs") names none of its documents in a request', () => {
    const documents = [{ id: 1, name: 'pump.pdf', folderName: 'docs' }, { id: 2, name: 'valve.pdf', folderName: 'cell-supplier' }];
    assert.deepEqual(documentsNamed(documents, 'Set the flow from the docs'), []);
    assert.deepEqual(documentsNamed(documents, 'Take it from the cell supplier documents').map((item) => item.id), [2]);
});

test('every document is searched when a request names none, a word every page has choosing none and a part number choosing its page', () => {
    // A package of twelve documents, every page saying the vendor's name; one page gives the seal's part number.
    const documents = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `vendor-doc-${index + 1}.pdf`, folderName: 'Acme package' }));
    const texts = new Map(documents.map((item) => [item.id, { pages: [`ACME PUMPS document ${item.id}, general information about acme pumps`, item.id === 7 ? 'ACME seal kit SK-9 rated pressure 16 bar' : `ACME maintenance schedule for acme pumps part ${item.id}`] }]));
    // Counted plainly, the vendor's two words, twice on every other page, would outweigh the part number once.
    const pages = documentPages({ documents, texts, request: 'acme pumps SK-9', budget: 200 });
    assert.deepEqual([pages[0].document, pages[0].page], [7, 2]);
    // A word every page holds still chooses a page when it is all the request has.
    assert.ok(documentPages({ documents, texts, request: 'acme', budget: 200 }).length > 0);
    // A folder's name names its documents.
    assert.equal(documentsNamed(documents, 'take it from the acme package').length, 12);
    assert.equal(documentsNamed([...documents, { id: 20, name: 'other.pdf' }], 'take it from the acme package').length, 12);
});

test('the model is told a document may say which folder it was found in', () => {
    assert.match(assistantRulesText({ audience: 'panel', local: false }), /folder, the folder it was found in/);
});
