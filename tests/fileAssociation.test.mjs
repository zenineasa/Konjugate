/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseKjtPathFromArgv, parseOpenLinkFromArgv } from '../src/fileAssociation.mjs';

test('finds a .kjt path among ordinary argv entries', () => {
    assert.equal(parseKjtPathFromArgv(['/usr/bin/konjugate', '/Users/me/model.kjt']), '/Users/me/model.kjt');
});

test('is case-insensitive on the extension', () => {
    assert.equal(parseKjtPathFromArgv(['/Applications/Konjugate.app/Contents/MacOS/Konjugate', 'C:\\models\\Pump.KJT']), 'C:\\models\\Pump.KJT');
});

test('preserves spaces in the path', () => {
    assert.equal(parseKjtPathFromArgv(['electron', '/Users/me/My Documents/pump suction.kjt']), '/Users/me/My Documents/pump suction.kjt');
});

test('ignores flags even if they end in .kjt-like text', () => {
    assert.equal(parseKjtPathFromArgv(['electron', '--interaction-test', '--generate-example-thumbnails']), null);
});

test('returns null when nothing looks like a project file', () => {
    assert.equal(parseKjtPathFromArgv(['/usr/bin/konjugate']), null);
    assert.equal(parseKjtPathFromArgv(['/usr/bin/konjugate', 'notes.txt']), null);
    assert.equal(parseKjtPathFromArgv([]), null);
});

// A desktop entry's %u (so konjugate:// links reach the app too) may hand over a file as a file:// URL.
test('a .kjt given as a file:// URL is turned back into its path', () => {
    assert.equal(parseKjtPathFromArgv(['/usr/bin/konjugate', 'file:///home/me/My%20Models/pump.kjt']), '/home/me/My Models/pump.kjt');
});

test('a konjugate:// link is found among the arguments, and never taken for a file', () => {
    const argv = ['C:\\Program Files\\Konjugate\\Konjugate.exe', '--allow-file-access-from-files', 'konjugate://open/?example=papers/braessPowerGrid'];
    assert.deepEqual(parseOpenLinkFromArgv(argv), { action: 'open', value: 'papers/braessPowerGrid', fileId: 'papers/braessPowerGrid.kjt' });
    assert.equal(parseKjtPathFromArgv(['electron', 'konjugate://open?example=x.kjt']), null);
    assert.equal(parseOpenLinkFromArgv(['/usr/bin/konjugate', '/home/me/pump.kjt']), null);
    assert.equal(parseOpenLinkFromArgv([]), null);
});
