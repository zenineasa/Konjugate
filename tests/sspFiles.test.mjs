/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP files read from disk by the main process (src/sspFiles.mjs): a bare .ssd's files only from inside its folder, a link out of it
// not followed, a file over the limit not read; an .ssp over the archive limit refused unread; and the tokens a window names a file
// by taken once, lapsing, and capped.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bareSsdFileReader, createTokenStore, sspPackageAtPath } from '../src/sspFiles.mjs';
import { readPackageText } from '../src/sspPackage.mjs';

let scratch;
test.before(async () => { scratch = await mkdtemp(join(tmpdir(), 'konjugateSspFiles-')); });
test.after(async () => { await rm(scratch, { recursive: true, force: true }); });

const ssd = '<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="S"><ssd:System name="Sys"/></ssd:SystemStructureDescription>';

test('A bare .ssd reads the files beside it, but not through a link out of its folder, not a folder, and not one over the limit', { skip: process.platform === 'win32' && 'making links needs privileges on Windows' }, async () => {
    const folder = join(scratch, 'system');
    await mkdir(join(folder, 'resources'), { recursive: true });
    await writeFile(join(folder, 'System.ssd'), ssd);
    await writeFile(join(folder, 'resources', 'p.ssv'), 'inside');
    await writeFile(join(scratch, 'secret.txt'), 'outside');
    await symlink(join(scratch, 'secret.txt'), join(folder, 'resources', 'link.ssv'));
    await symlink(scratch, join(folder, 'up'));
    await writeFile(join(folder, 'resources', 'big.ssv'), '');
    await truncate(join(folder, 'resources', 'big.ssv'), 2048);
    const pkg = await sspPackageAtPath(join(folder, 'System.ssd'));
    assert.equal(readPackageText(pkg, 'resources/p.ssv'), 'inside');
    assert.throws(() => readPackageText(pkg, 'resources/link.ssv'), (error) => error.code === 'SSP_MISSING_FILE', 'a link to a file outside is not followed');
    assert.throws(() => readPackageText(pkg, 'up/secret.txt'), (error) => error.code === 'SSP_MISSING_FILE', 'a linked folder outside is not followed');
    assert.throws(() => readPackageText(pkg, 'resources'), (error) => error.code === 'SSP_MISSING_FILE', 'a folder is not a file');
    assert.throws(() => readPackageText(pkg, 'missing.ssv'), (error) => error.code === 'SSP_MISSING_FILE');
    const small = bareSsdFileReader(folder, { maximumBytes: 1024 });
    assert.equal(small('resources/big.ssv'), null, 'over the limit');
    assert.equal(new TextDecoder().decode(small('resources/p.ssv')), 'inside');
    // A link inside the folder to a file inside it is followed.
    await symlink(join(folder, 'resources', 'p.ssv'), join(folder, 'alias.ssv'));
    assert.equal(readPackageText(pkg, 'alias.ssv'), 'inside');
});

test('A file that is not a plain file, or an .ssp over the archive limit, is refused before it is read', async () => {
    await mkdir(join(scratch, 'folder.ssp'), { recursive: true });
    await assert.rejects(sspPackageAtPath(join(scratch, 'folder.ssp')), (error) => error.code === 'SSP_LIMIT');
    const huge = join(scratch, 'huge.ssp');
    await writeFile(huge, '');
    await truncate(huge, 1024 * 1024 * 1024 + 1);
    await assert.rejects(sspPackageAtPath(huge), (error) => error.code === 'SSP_LIMIT');
});

test('A token names its file once, lapses after its lifetime, and only the newest are kept', () => {
    let time = 0;
    const store = createTokenStore({ maximum: 3, lifetimeMs: 1000, now: () => time });
    const first = store.put('a.ssp');
    assert.equal(store.peek(first), 'a.ssp', 'peeking leaves the token in place');
    assert.equal(store.take(first), 'a.ssp');
    assert.equal(store.peek(first), null);
    assert.equal(store.take(first), null, 'taken once');
    const lapsing = store.put('b.ssp');
    time = 1000;
    assert.equal(store.take(lapsing), null, 'lapsed');
    const tokens = ['c', 'd', 'e', 'f'].map((name) => store.put(`${name}.ssp`));
    assert.equal(store.size, 3);
    assert.equal(store.take(tokens[0]), null, 'the oldest is dropped past the cap');
    assert.equal(store.take(tokens[3]), 'f.ssp');
    assert.equal(store.take('not a token'), null);
    assert.equal(store.take(undefined), null);
});
