/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/konjugateCommand.mjs: the macOS `konjugate` command's status, worked out on a folder of its own with links made there, and the
// commands an administrator runs to add it and take it away, run here without the password on that folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile, lstat, readlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { administratorScript, cancelledByPerson, commandScript, commandStatus, linkCommand, unlinkCommand } from '../src/konjugateCommand.mjs';

const run = promisify(execFile);

async function fakeApp(root, name = 'Konjugate.app') {
    const contents = join(root, name, 'Contents');
    await mkdir(join(contents, 'MacOS'), { recursive: true });
    await mkdir(join(contents, 'Resources', 'bin'), { recursive: true });
    const executable = join(contents, 'MacOS', 'Konjugate');
    await writeFile(executable, '#!/bin/sh\n');
    await writeFile(commandScript(join(contents, 'Resources')), '#!/bin/sh\n');
    await chmod(executable, 0o755);
    return { executable, resourcesPath: join(contents, 'Resources') };
}

test('the command is offered only for the macOS app, with its script, outside a disk image', async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'konjugate-command-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = await fakeApp(root);
    const link = join(root, 'bin', 'konjugate');
    assert.equal((await commandStatus({ platform: 'win32', ...app, places: [link], link })).state, 'unavailable');
    assert.equal((await commandStatus({ platform: 'darwin', packaged: false, ...app, places: [link], link })).state, 'unavailable');
    assert.equal((await commandStatus({ platform: 'darwin', executable: app.executable, resourcesPath: join(root, 'none'), places: [link], link })).state, 'unavailable');
    assert.equal((await commandStatus({ platform: 'darwin', executable: '/private/var/folders/x/AppTranslocation/1/d/Konjugate.app/Contents/MacOS/Konjugate', resourcesPath: app.resourcesPath, places: [link], link })).state, 'moveFirst');
    assert.equal((await commandStatus({ platform: 'darwin', executable: '/Volumes/Konjugate 3.1.0/Konjugate.app/Contents/MacOS/Konjugate', resourcesPath: app.resourcesPath, places: [link], link })).state, 'moveFirst');
});

test('missing, then added by the administrator command, then ready and removable, then taken away', async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'konjugate-command-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = await fakeApp(root, 'Konjugate Beta (it\'s "mine").app');
    const link = join(root, 'usr local', 'bin', 'konjugate');
    const status = () => commandStatus({ platform: 'darwin', ...app, places: [join(root, 'homebrew', 'konjugate'), link], link });

    assert.deepEqual(await status(), { state: 'missing', script: commandScript(app.resourcesPath) });
    await run('/bin/sh', ['-c', linkCommand(commandScript(app.resourcesPath), link)]);
    assert.equal(await readlink(link), commandScript(app.resourcesPath));
    assert.deepEqual(await status(), { state: 'ready', path: link, script: commandScript(app.resourcesPath), removable: true });

    await run('/bin/sh', ['-c', unlinkCommand(link)]);
    assert.equal(await lstat(link).catch(() => null), null);
    assert.equal((await status()).state, 'missing');
});

test('Homebrew\'s link counts as ready, an older link straight to the executable too, and neither is offered for removal', async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'konjugate-command-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = await fakeApp(root);
    const homebrew = join(root, 'homebrew', 'konjugate');
    const link = join(root, 'bin', 'konjugate');
    await mkdir(join(root, 'homebrew'));
    await symlink(app.executable, homebrew);
    assert.deepEqual(await commandStatus({ platform: 'darwin', ...app, places: [homebrew, link], link }),
        { state: 'ready', path: homebrew, script: commandScript(app.resourcesPath), removable: false });
});

test('a link to another copy is offered to point here; a file that is not a link is left alone', async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'konjugate-command-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = await fakeApp(join(root, 'Applications'));
    const old = await fakeApp(join(root, 'Downloads'));
    const link = join(root, 'bin', 'konjugate');
    await mkdir(join(root, 'bin'));
    await symlink(commandScript(old.resourcesPath), link);
    const status = await commandStatus({ platform: 'darwin', ...app, places: [link], link });
    assert.equal(status.state, 'elsewhere');
    assert.equal(status.target, commandScript(old.resourcesPath));
    await run('/bin/sh', ['-c', linkCommand(commandScript(app.resourcesPath), link)]);
    assert.equal((await commandStatus({ platform: 'darwin', ...app, places: [link], link })).state, 'ready');

    await rm(link);
    await writeFile(link, 'someone else\'s konjugate');
    assert.equal((await commandStatus({ platform: 'darwin', ...app, places: [link], link })).state, 'taken');
    await run('/bin/sh', ['-c', unlinkCommand(link)]);
    assert.equal((await lstat(link)).isFile(), true, 'unlinking leaves a file that is not a link');
});

test('the AppleScript quotes the command and the prompt, and a cancelled prompt is told apart', () => {
    const [flag, script] = administratorScript('/bin/ln -sfn \'/a "b"\\c\' /usr/local/bin/konjugate', 'Konjugate wants to add "konjugate".');
    assert.equal(flag, '-e');
    assert.equal(script, 'do shell script "/bin/ln -sfn \'/a \\"b\\"\\\\c\' /usr/local/bin/konjugate" with prompt "Konjugate wants to add \\"konjugate\\"." with administrator privileges');
    assert.equal(cancelledByPerson({ message: 'Command failed: osascript\n0:180: execution error: User canceled. (-128)' }), true);
    assert.equal(cancelledByPerson({ message: 'execution error: ln: /usr/local/bin/konjugate: Permission denied (1)' }), false);
});
