/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's --cli as a launcher passes the engine the app's folders (docs/proposals/engineCommandLine.md, stage 3; src/cliLauncher.mjs):
// the library plugins are installed in, the toolchains folder, the cache, and the Settings › Providers file, unless the person named one.
// `cat` is the engine's too (stage 4), given the project alone, `describeFmu` (stage 5) and `batch` (stage 7), given the folders, and
// `batch-merge`, given its folders alone; `fit`, `infer` and the rest of the proposal's list too, `toolchains` given the toolchains folder
// alone; none is left to the app. A signal that stops the launcher is passed on to the engine.

import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appFolders, cliExitCode, engineArguments, engineCommands, launchEngineCommand } from '../src/cliLauncher.mjs';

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

// A stand-in engine that writes down its arguments and KONJUGATE_PROVIDER_SETTINGS, and exits with the status it is told.
test('cat and batch-merge are handed to the engine alone, run, describeFmu and batch with the app\'s folders, and none is left to the app', { skip: process.platform === 'win32' && 'a shell script stands in for the engine' }, async () => {
    assert.deepEqual(engineCommands, ['run', 'validate', 'cat', 'batch', 'batch-merge', 'fit', 'fitTable', 'infer', 'inspect', 'convert', 'capabilities',
        'session', 'describeProgram', 'checkProgram', 'toolchains', 'describeFmu', 'buildFmu', 'resultCsv']);
    // src/mainEntry.mjs, which starts the launcher before the app is loaded, lists the same commands.
    const entry = await readFile(new URL('../src/mainEntry.mjs', import.meta.url), 'utf8');
    const listed = /const engineCommands = \[([^\]]*)\]/.exec(entry)[1].match(/'[^']+'/g).map((name) => name.slice(1, -1));
    assert.deepEqual(listed, [...engineCommands]);
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLauncher-'));
    const saved = { engine: process.env.KONJUGATE_ENGINE_PATH, settings: process.env.KONJUGATE_PROVIDER_SETTINGS };
    try {
        const record = join(directory, 'record.txt');
        const engine = join(directory, 'engine.sh');
        await writeFile(engine, `#!/bin/sh\necho "$* | $KONJUGATE_PROVIDER_SETTINGS" > '${record}'\nexit "\${STAND_IN_STATUS:-0}"\n`);
        await chmod(engine, 0o755);
        process.env.KONJUGATE_ENGINE_PATH = engine;
        delete process.env.KONJUGATE_PROVIDER_SETTINGS;
        const folders = { library: '/d/packages', toolchains: '/d/toolchains', cache: '/d/engineCache', settings: '/d/providers/toolchains.json' };
        const locations = { applicationPath: directory, resourcesPath: '', packaged: false };
        assert.equal(await launchEngineCommand(['cat', 'a.kjt'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'cat a.kjt |');
        assert.equal(await launchEngineCommand(['run', 'a.kjt'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'run a.kjt --library /d/packages --toolchains /d/toolchains --cache /d/engineCache | /d/providers/toolchains.json');
        assert.equal(await launchEngineCommand(['describeFmu', 'Some.fmu'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'describeFmu Some.fmu --library /d/packages --toolchains /d/toolchains --cache /d/engineCache | /d/providers/toolchains.json');
        // Batch runs (stage 7): a batch reads the project as run does; merging reads only the batch folders.
        assert.equal(await launchEngineCommand(['batch', 'a.kjt', '--parameters', 't.csv', '--output-dir', 'out'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'batch a.kjt --parameters t.csv --output-dir out --library /d/packages --toolchains /d/toolchains --cache /d/engineCache | /d/providers/toolchains.json');
        assert.equal(await launchEngineCommand(['batch-merge', 'one', 'two', '--output-dir', 'all'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'batch-merge one two --output-dir all |');
        // A batch with a failed row (1) is a failure.
        process.env.STAND_IN_STATUS = '1';
        assert.equal(await launchEngineCommand(['batch', 'a.kjt'], locations, folders), 1);
        delete process.env.STAND_IN_STATUS;
        // The rest of the proposal's commands: a fit reads the model's programs and FMUs as a run does; toolchains install takes only the
        // toolchains folder; infer reads its table alone.
        assert.equal(await launchEngineCommand(['fit', 'a.kjt', 'm.csv', '--report', 'r.bin'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'fit a.kjt m.csv --report r.bin --library /d/packages --toolchains /d/toolchains --cache /d/engineCache | /d/providers/toolchains.json');
        assert.equal(await launchEngineCommand(['toolchains', 'install', '--zig'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'toolchains install --zig --toolchains /d/toolchains |');
        assert.equal(await launchEngineCommand(['infer', 'm.csv', '--report', 'r.json'], locations, folders), 0);
        assert.equal((await readFile(record, 'utf8')).trim(), 'infer m.csv --report r.json |');
        // A command that is not the engine's is not launched.
        assert.equal(await launchEngineCommand(['export', 'a.kjt'], locations, folders), null);
        // An FMU refused (exit 3) is a failure, said as 1.
        process.env.STAND_IN_STATUS = '3';
        assert.equal(await launchEngineCommand(['run', 'a.kjt', '--no-fmus'], locations, folders), 1);
        // The engine's usage refusal and a file it cannot read, as --cli says them.
        process.env.STAND_IN_STATUS = '64';
        assert.equal(await launchEngineCommand(['cat'], locations, folders), 2);
        process.env.STAND_IN_STATUS = '3';
        assert.equal(await launchEngineCommand(['cat', 'missing.kjt'], locations, folders), 1);
    } finally {
        delete process.env.STAND_IN_STATUS;
        for (const [name, value] of [['KONJUGATE_ENGINE_PATH', saved.engine], ['KONJUGATE_PROVIDER_SETTINGS', saved.settings]]) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        await rm(directory, { recursive: true, force: true });
    }
});

// Ctrl-C, or a scheduler's SIGTERM, reaching the launcher reaches the engine, which stops (the launcher's handlers are let go when it has).
test('a signal that stops the launcher is passed on to the engine', { skip: process.platform === 'win32' && 'a shell script stands in for the engine' }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLauncher-'));
    const saved = process.env.KONJUGATE_ENGINE_PATH;
    try {
        const record = join(directory, 'record.txt');
        const engine = join(directory, 'engine.sh');
        await writeFile(engine, `#!/bin/sh\ntrap 'echo stopped > "${record}"; exit 7' TERM\necho started > '${record}'\nwhile :; do sleep 0.05; done\n`);
        await chmod(engine, 0o755);
        process.env.KONJUGATE_ENGINE_PATH = engine;
        const before = process.listenerCount('SIGTERM');
        const launched = launchEngineCommand(['inspect', 'a.kjt'], { applicationPath: directory, resourcesPath: '', packaged: false }, null);
        while ((await readFile(record, 'utf8').catch(() => '')).trim() !== 'started') await new Promise((done) => setTimeout(done, 20));
        process.emit('SIGTERM', 'SIGTERM');
        assert.equal(await launched, 1);
        assert.equal((await readFile(record, 'utf8')).trim(), 'stopped');
        assert.equal(process.listenerCount('SIGTERM'), before);
    } finally {
        if (saved === undefined) delete process.env.KONJUGATE_ENGINE_PATH;
        else process.env.KONJUGATE_ENGINE_PATH = saved;
        await rm(directory, { recursive: true, force: true });
    }
});
