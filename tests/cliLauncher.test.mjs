/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's --cli as a launcher passes the engine the app's folders (docs/proposals/engineCommandLine.md, stage 3; src/cliLauncher.mjs):
// the library plugins are installed in, the toolchains folder, the cache, and the Settings › Providers file, unless the person named one.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { appFolders, cliExitCode, engineArguments } from '../src/cliLauncher.mjs';

test('the app\'s folders, from its data folder', () => {
    const data = join('/home', 'ada', '.config', 'konjugate');
    assert.deepEqual(appFolders(data, {}), {
        library: join(data, 'packages'), toolchains: join(data, 'toolchains'), cache: join(data, 'engineCache'),
        settings: join(data, 'providers', 'toolchains.json')
    });
    // In the strict snap, programs are built in $SNAP_USER_COMMON, kept across refreshes (src/snapEnvironment.mjs).
    const snap = { SNAP_NAME: 'konjugate', SNAP: '/snap/konjugate/12', SNAP_USER_DATA: '/home/ada/snap/konjugate/12', SNAP_USER_COMMON: '/home/ada/snap/konjugate/common' };
    assert.equal(appFolders(data, snap).cache, '/home/ada/snap/konjugate/common');
});

test('the folders follow the person\'s arguments, and one the person names is theirs', () => {
    const folders = { library: '/d/packages', toolchains: '/d/toolchains', cache: '/d/engineCache', settings: '/d/providers/toolchains.json' };
    assert.deepEqual(engineArguments(['run', 'a.kjt', '--target-time', '1'], folders),
        ['run', 'a.kjt', '--target-time', '1', '--library', '/d/packages', '--toolchains', '/d/toolchains', '--cache', '/d/engineCache']);
    assert.deepEqual(engineArguments(['validate', 'a.kjt', '--library', '/mine'], folders),
        ['validate', 'a.kjt', '--library', '/mine', '--toolchains', '/d/toolchains', '--cache', '/d/engineCache']);
});

test('the engine\'s exit statuses as --cli says them', () => {
    assert.deepEqual([0, 2, 3, 4, 5, 64].map((status) => cliExitCode('run', status)), [0, 1, 1, 1, 1, 2]);
    assert.equal(cliExitCode('validate', 2), 2);
});
