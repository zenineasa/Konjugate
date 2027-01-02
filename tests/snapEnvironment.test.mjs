/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Konjugate inside its strict snap (docs/proposals/oneCompilerEveryPlatform.md, Part E): the layout it finds, the toolchains it carries
// unpacked used in place, its Python environment and program builds where snapd's AppArmor profile lets it build and run, and what it
// says while waiting for a gamepad or a MIDI controller whose plug is not connected.

import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { snapLayout } from '../src/snapEnvironment.mjs';
import { createPackedToolchain } from '../src/appToolchains.mjs';
import { manifestName } from '../src/packedToolchains.mjs';
import { createKonjugatePython, shippedPython } from '../src/pythonToolchain.mjs';
import { buildProvidersConfiguration } from '../src/engineAdapter.mjs';
import { snapPlugHint } from '../src/renderer/inputSteering.mjs';
import { t } from '../src/i18n.mjs';
import { zigPin } from '../src/toolchainPins.mjs';

const snapEnv = { SNAP: '/snap/konjugate/42', SNAP_NAME: 'konjugate', SNAP_INSTANCE_NAME: 'konjugate', SNAP_USER_DATA: '/home/ada/snap/konjugate/42', SNAP_USER_COMMON: '/home/ada/snap/konjugate/common' };

test('the strict snap\'s layout: toolchains in the snap, Zig\'s cache and program builds in SNAP_USER_COMMON, Python\'s environment in SNAP_USER_DATA', () => {
    assert.deepEqual(snapLayout(snapEnv), {
        instance: 'konjugate',
        toolchains: '/snap/konjugate/42/usr/lib/konjugate/resources/toolchains',
        zig: '/snap/konjugate/42/usr/lib/konjugate/resources/toolchains/zig',
        python: '/snap/konjugate/42/usr/lib/konjugate/resources/toolchains/python',
        zigCache: '/home/ada/snap/konjugate/common/zig-cache',
        programBuilds: '/home/ada/snap/konjugate/common/programs',
        pythonEnvironment: '/home/ada/snap/konjugate/42/python-env'
    });
    assert.equal(snapLayout({}), null, 'Not a snap.');
    assert.equal(snapLayout({ ...snapEnv, SNAP_NAME: 'another' }), null, 'Another snap is not Konjugate\'s.');
    assert.equal(snapLayout({ ...snapEnv, SNAP_USER_COMMON: '' }), null);
    assert.equal(snapLayout({ ...snapEnv, SNAP_INSTANCE_NAME: 'konjugate_beta' }).instance, 'konjugate_beta');
});

test('a toolchain the snap carries unpacked is used in place, its identity read from the manifest packed with it, nothing unpacked', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateSnapToolchain-'));
    try {
        const zig = join(directory, 'zig');
        await mkdir(zig);
        await writeFile(join(zig, manifestName), JSON.stringify({ name: 'zig', version: zigPin.version, platform: 'linux-x64', parts: { darwinHeaders: false }, format: 1, files: { zig: { size: 1 } }, links: {} }));
        const toolchain = createPackedToolchain({ pin: zigPin, resourcesDirectory: '/nowhere', dataDirectory: '/nowhere', unpackedDirectory: zig });
        assert.deepEqual(await toolchain.descriptor(), { name: 'zig', version: zigPin.version, platform: 'linux-x64', parts: { darwinHeaders: false }, format: 1, unpacked: true });
        assert.deepEqual(await toolchain.prepare(), { directory: zig, descriptor: await toolchain.descriptor(), prepared: false });
        assert.equal(toolchain.executable(zig), join(zig, process.platform === 'win32' ? 'zig.exe' : 'zig'));
        // Not there, or another toolchain's folder: not carried, and preparing it says so.
        const missing = createPackedToolchain({ pin: zigPin, resourcesDirectory: '/nowhere', dataDirectory: '/nowhere', unpackedDirectory: join(directory, 'python') });
        assert.equal(await missing.descriptor(), null);
        await assert.rejects(missing.prepare(), (error) => error.code === 'noDescriptor');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('the snap\'s Python is used in place, and Konjugate\'s environment is made in SNAP_USER_DATA, not in the data folder', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateSnapPython-'));
    try {
        const python = join(directory, 'snap', 'python');
        await mkdir(join(python, 'bin'), { recursive: true });
        await writeFile(join(python, 'bin', 'python3'), '');
        const shipped = shippedPython({ resourcesDirectory: '/nowhere', dataDirectory: '/nowhere', env: {}, unpackedDirectory: python });
        assert.equal(shipped.available(), true);
        assert.equal(await shipped.ensure(), python);
        const environment = join(directory, 'userData', 'python-env');
        const made = [];
        const konjugate = createKonjugatePython({
            directory: join(directory, 'appData', 'python'), environmentDirectory: environment, shipped, platform: 'linux',
            run: async (command, args) => {
                made.push([command, args.at(-1)]);
                await mkdir(join(args.at(-1), 'bin'), { recursive: true });
                await writeFile(join(args.at(-1), 'bin', 'python3'), '');
                return { code: 0, stdout: '', stderr: '' };
            }
        });
        assert.equal(await konjugate.prepare(), join(environment, 'bin', 'python3'));
        // The environment is made beside its place and renamed into it, so another process never sees half of one.
        assert.equal(made.length, 1);
        assert.equal(made[0][0], join(python, 'bin', 'python3'));
        assert.ok(made[0][1].startsWith(`${environment}.partial-`) && /^[0-9a-f]+$/.test(made[0][1].slice(`${environment}.partial-`.length)), made[0][1]);
        assert.equal(existsSync(join(environment, 'bin', 'python3')), true);
        assert.equal(existsSync(made[0][1]), false);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('under the snap the engine builds programs in SNAP_USER_COMMON, unless a run says where', () => {
    const before = { ...process.env };
    Object.assign(process.env, snapEnv);
    try {
        const options = { applicationPath: '/app', resourcesPath: '', packaged: false };
        assert.equal(buildProvidersConfiguration({}, options, { nodes: [] }).buildDirectory, '/home/ada/snap/konjugate/common/programs');
        assert.equal(buildProvidersConfiguration({ providers: { buildDirectory: '/tmp/mine' } }, options, { nodes: [] }).buildDirectory, '/tmp/mine');
    } finally {
        for (const key of Object.keys(snapEnv)) if (!(key in before)) delete process.env[key];
        Object.assign(process.env, before);
    }
    assert.equal(buildProvidersConfiguration({}, { applicationPath: '/app', resourcesPath: '', packaged: false }, { nodes: [] }).buildDirectory, undefined, 'Elsewhere, the engine\'s own temporary folder.');
});

test('while waiting for a control, the snap says which plug to connect, and nothing elsewhere or when it cannot tell', () => {
    assert.equal(snapPlugHint(null), '');
    assert.equal(snapPlugHint({ inSnap: false }), '');
    assert.equal(snapPlugHint({ inSnap: true, joystick: true, alsa: true }), '');
    assert.equal(snapPlugHint({ inSnap: true, joystick: false, alsa: true }), t('steering.snapJoystick'));
    assert.equal(snapPlugHint({ inSnap: true, joystick: null, alsa: false }), t('steering.snapAlsa'));
    assert.equal(snapPlugHint({ inSnap: true, joystick: false, alsa: false }), `${t('steering.snapJoystick')} ${t('steering.snapAlsa')}`);
    assert.match(t('steering.snapJoystick'), /snap connect konjugate:joystick/);
});
