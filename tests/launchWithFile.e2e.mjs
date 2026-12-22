/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate started by a double-click when it is not running: the app itself, launched with an .ssp, an .fmu or a .kjp on its command line
// (as Windows and Linux give one; macOS's open-file before the app is ready takes the same path, src/main.mjs's initial window). The .kjt
// is tests/firstLaunch.e2e.mjs's. Each launch is a driven one (--interaction-test, its native dialogs answered rather than shown) with a
// profile of its own, and runs tests/explore/launchedWithFile.mjs against the window the file opened: it exits 0 when the file opened as
// it should. `npm run test:launchWithFile`, and `npm run test:all`. Like every driven run, only one may use the desktop at a time.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import electronPath from 'electron';
import { createPackageArchive } from '../src/packageArchive.mjs';
import { createWelcomeStateStore, withTourCompleted } from '../src/welcomeStateStore.mjs';
import { ensureMacSoftwareWebgl } from '../scripts/macSoftwareWebgl.mjs';
import { omSimulatorPackage } from './sspFixtures.mjs';

const root = join(import.meta.dirname, '..');
let folder;

before(async () => { folder = await mkdtemp(join(tmpdir(), 'konjugate-launch-with-file-')); });
after(async () => { await rm(folder, { recursive: true, force: true }); });

// The app started with `file`, the explore script told which case it is; resolves to its exit code and output.
async function launchWith(which, file) {
    const profile = await mkdtemp(join(folder, `${which}-profile-`));
    // Someone who has taken the first-model tour: it would otherwise start in place of what the file opens.
    await createWelcomeStateStore({ directory: profile }).update(withTourCompleted);
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    Object.assign(environment, {
        KONJUGATE_INTERACTION_USER_DATA: profile,
        KONJUGATE_EXPLORE_SCRIPT: join(root, 'tests', 'explore', 'launchedWithFile.mjs'),
        KONJUGATE_EXPLORE_OUTPUT: join(profile, 'output'),
        KONJUGATE_LAUNCH_CASE: which
    });
    ensureMacSoftwareWebgl(electronPath);
    const child = spawn(electronPath, ['.', '--interaction-test', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-mock-keychain', file], { cwd: root, env: environment });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    const code = await new Promise((resolve) => child.on('exit', (exitCode) => resolve(exitCode)));
    clearTimeout(timer);
    return { code, output };
}

const checked = async (which, file) => {
    const { code, output } = await launchWith(which, file);
    assert.equal(code, 0, `The app launched with ${file} did not open it as it should:\n${output.split('\n').filter((line) => !/GL Driver Message|gl_utils/.test(line)).slice(-40).join('\n')}`);
    assert.match(output, new RegExp(`✓ launched with the ${which} file`));
};

test('launched with an .ssp, Konjugate opens it in its first window as File › Open opens one', async () => {
    const file = join(folder, 'Two FMUs.ssp');
    await writeFile(file, (await omSimulatorPackage('TwoFmus')).bytes);
    await checked('ssp', file);
});

test('launched with an .fmu, Konjugate places it alone on its first window\'s canvas', async () => {
    const file = join(folder, 'Dahlquist.fmu');
    await writeFile(file, await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu')));
    await checked('fmu', file);
});

test('launched with a .kjp, Konjugate opens Extensions in its first window and reviews it, installing nothing unasked', async () => {
    const packageId = 'launch.launchedNode';
    const file = join(folder, 'Launched Node.kjp');
    await writeFile(file, createPackageArchive({
        packageManifest: { format: 'konjugate-package', formatVersion: 1, packageType: 'plugin', packageId, name: 'Launched Node', version: '1.0.0', contents: { manifest: 'plugin.json' } },
        contributionManifest: { pluginId: packageId, name: 'Launched Node', version: '1.0.0', apiVersion: 1, permissions: [], contributes: [{ kind: 'component', componentId: 'launchedNode', apiVersion: 1, entry: 'launchedNode.json' }] },
        files: { 'launchedNode.json': JSON.stringify({ id: 'launchedNode', kind: 'node', name: 'Launched node', domains: ['showcase'], description: 'A test node.', states: [{ symbol: 'level', label: 'Level', initialValue: 1 }] }) }
    }));
    await checked('package', file);
});
