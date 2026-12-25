/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Files read with their size taken from the opened file (src/readFileAtMost.mjs), the document text cache's private folder
// (src/documentText.mjs) and a `__proto__` key in a project file, which is dropped rather than made the copy's prototype.

import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDocumentTextCache, privateDirectory } from '../src/documentText.mjs';
import { readFileAtMost, readFileAtMostSync } from '../src/readFileAtMost.mjs';
import { packRelationshipArrays, withRelationshipArrays } from '../src/relationshipArrays.mjs';

const posix = process.platform !== 'win32';

test('a file is read only when it is a regular file no larger than the limit', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-read-at-most-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const path = join(folder, 'small.bin');
    await writeFile(path, Buffer.from('twelve bytes'));
    const read = await readFileAtMost(path, 12, () => assert.fail('refused'));
    assert.equal(read.bytes.toString(), 'twelve bytes');
    assert.equal(read.info.size, 12);
    assert.equal(await readFileAtMost(path, 11, (info) => `refused at ${info.size}`), 'refused at 12');
    await assert.rejects(readFileAtMost(path, 11, () => { throw new Error('too large'); }), /too large/);
    assert.equal(await readFileAtMost(folder, 1e6, (info) => (info.isFile() ? 'file' : 'not a file')).catch(() => 'not a file'), 'not a file');
    await assert.rejects(readFileAtMost(join(folder, 'missing.bin'), 10, () => null), { code: 'ENOENT' });
});

test('the synchronous reader refuses and reads as the other does', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-read-at-most-sync-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const path = join(folder, 'small.bin');
    await writeFile(path, Buffer.from('twelve bytes'));
    assert.equal(readFileAtMostSync(path, 12, () => assert.fail('refused')).bytes.toString(), 'twelve bytes');
    assert.equal(readFileAtMostSync(path, 11, (info) => `refused at ${info.size}`), 'refused at 12');
    assert.equal(readFileAtMostSync(folder, 1e6, (info) => (info.isFile() ? 'file' : 'not a file')), 'not a file');
    assert.throws(() => readFileAtMostSync(join(folder, 'missing.bin'), 10, () => null), { code: 'ENOENT' });
});

test('the document text cache keeps its text in a folder only its user can open, with files only its user can read', { skip: !posix }, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-private-cache-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const directory = join(folder, 'cache');
    await mkdir(directory, { mode: 0o777 });
    await chmod(directory, 0o777);
    const cache = createDocumentTextCache({ directory });
    await cache.read({ bytes: Buffer.from('a,b\n1,2\n'), name: 'table.csv' });
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    const usage = await cache.usage();
    assert.equal(usage.documents, 1);
});

test('a link in place of the cache folder is refused, and the text is kept in memory instead', { skip: !posix }, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-private-link-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const elsewhere = join(folder, 'elsewhere');
    await mkdir(elsewhere);
    const directory = join(folder, 'cache');
    await symlink(elsewhere, directory);
    await assert.rejects(privateDirectory(directory), /not a folder of this user's own/);
    const cache = createDocumentTextCache({ directory });
    const text = await cache.read({ bytes: Buffer.from('a,b\n1,2\n'), name: 'table.csv' });
    assert.ok(text.pages.length > 0);
    assert.equal((await cache.usage()).documents, 0, 'nothing written through the link');
});

test('a __proto__ key in a project file is dropped, never made the copy\'s prototype', () => {
    const document = JSON.parse('{"format":"konjugate","nodes":[],"edges":[],"__proto__":{"polluted":true}}');
    const copy = withRelationshipArrays(document, []);
    assert.equal(Object.getPrototypeOf(copy), Object.prototype);
    assert.equal(copy.polluted, undefined);
    assert.equal(Object.hasOwn(copy, '__proto__'), false);
    assert.equal(Object.getPrototypeOf(packRelationshipArrays(document)), Object.prototype);
});
