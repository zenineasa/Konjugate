/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOpenedPathFromArgv, parseOpenLinkFromArgv } from '../src/fileAssociation.mjs';

test('finds a .kjt path among ordinary argv entries', () => {
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', '/Users/me/model.kjt']), '/Users/me/model.kjt');
});

test('is case-insensitive on the extension', () => {
    assert.equal(parseOpenedPathFromArgv(['/Applications/Konjugate.app/Contents/MacOS/Konjugate', 'C:\\models\\Pump.KJT']), 'C:\\models\\Pump.KJT');
});

test('preserves spaces in the path', () => {
    assert.equal(parseOpenedPathFromArgv(['electron', '/Users/me/My Documents/pump suction.kjt']), '/Users/me/My Documents/pump suction.kjt');
});

test('ignores flags even if they end in .kjt-like text', () => {
    assert.equal(parseOpenedPathFromArgv(['electron', '--interaction-test', '--generate-example-thumbnails']), null);
});

// SSP and FMU files and Konjugate's packages (src/fileTypes.mjs) are opened from outside too; a bare .ssd or a CSV is not.
test('finds an .ssp, .fmu, .kja or .kjp path, and nothing Konjugate is not registered to open', () => {
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', '/home/me/Two FMUs.ssp']), '/home/me/Two FMUs.ssp');
    assert.equal(parseOpenedPathFromArgv(['Konjugate.exe', 'C:\\fmus\\Dahlquist.FMU']), 'C:\\fmus\\Dahlquist.FMU');
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', 'file:///home/me/Feedthrough.fmu']), '/home/me/Feedthrough.fmu');
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', '/home/me/Toolbox.kja']), '/home/me/Toolbox.kja');
    assert.equal(parseOpenedPathFromArgv(['Konjugate.exe', 'C:\\Engine.KJP']), 'C:\\Engine.KJP');
    for (const other of ['system.ssd', 'data.csv']) assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', other]), null);
});

test('returns null when nothing looks like a project file', () => {
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate']), null);
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', 'notes.txt']), null);
    assert.equal(parseOpenedPathFromArgv([]), null);
});

// A desktop entry's %u (so konjugate:// links reach the app too) may hand over a file as a file:// URL.
test('a .kjt given as a file:// URL is turned back into its path', () => {
    assert.equal(parseOpenedPathFromArgv(['/usr/bin/konjugate', 'file:///home/me/My%20Models/pump.kjt']), '/home/me/My Models/pump.kjt');
});

test('a konjugate:// link is found among the arguments, and never taken for a file', () => {
    const argv = ['C:\\Program Files\\Konjugate\\Konjugate.exe', '--allow-file-access-from-files', 'konjugate://open/?example=papers/braessPowerGrid'];
    assert.deepEqual(parseOpenLinkFromArgv(argv), { action: 'open', value: 'papers/braessPowerGrid', fileId: 'papers/braessPowerGrid.kjt' });
    assert.equal(parseOpenedPathFromArgv(['electron', 'konjugate://open?example=x.kjt']), null);
    assert.equal(parseOpenLinkFromArgv(['/usr/bin/konjugate', '/home/me/pump.kjt']), null);
    assert.equal(parseOpenLinkFromArgv([]), null);
});
