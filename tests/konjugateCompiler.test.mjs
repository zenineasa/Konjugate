/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Which C++ compiler builds programs and FMUs (src/konjugateCompiler.mjs): Settings first, then Konjugate's, then this computer's.

import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { chooseCppCompiler, cppCheckCommand, isZig, konjugateZigUsable, objectiveBuildArguments, zigLintFlags, zigTarget } from '../src/konjugateCompiler.mjs';

const computer = { compiler: '/usr/bin/clang++', flavor: 'clang' };
const konjugate = (usable = true) => {
    const calls = { prepared: 0 };
    return { calls, usable: async () => usable, prepare: async () => { calls.prepared += 1; return '/data/toolchains/zig-0.17.1/zig'; } };
};

test('automatic: Konjugate\'s compiler, the engine\'s own, even when this computer has one, without asking for it', async () => {
    const zig = konjugate();
    let asked = 0;
    assert.deepEqual(await chooseCppCompiler({ detectComputer: async () => { asked += 1; return computer; }, konjugate: zig }),
        { compiler: '/data/toolchains/zig-0.17.1/zig', flavor: 'zig', source: 'konjugate', reason: 'automaticKonjugate' });
    assert.equal(zig.calls.prepared, 1);
    assert.equal(asked, 0);
});

test('automatic: this computer\'s compiler when this installation does not carry Konjugate\'s, without unpacking anything', async () => {
    const zig = konjugate(false);
    assert.deepEqual(await chooseCppCompiler({ detectComputer: async () => computer, konjugate: zig }), { ...computer, source: 'computer', reason: 'automaticComputer' });
    assert.equal(zig.calls.prepared, 0);
});

test('automatic with neither: today\'s bare compiler name, so the build says what is missing', async () => {
    assert.deepEqual(await chooseCppCompiler({ detectComputer: async () => null, konjugate: konjugate(false) }), { compiler: 'c++', flavor: 'clang', source: 'missing', reason: 'noneFound' });
});

test('chosen in Settings: another compiler, this computer\'s, or Konjugate\'s (falling back when this installation lacks it)', async () => {
    assert.deepEqual(await chooseCppCompiler({ choice: 'other', compilerPath: 'C:\\VS\\cl.exe', detectComputer: async () => computer, konjugate: konjugate() }),
        { compiler: 'C:\\VS\\cl.exe', flavor: 'msvc', source: 'settings', reason: 'chosenOther' });
    assert.equal((await chooseCppCompiler({ choice: 'computer', detectComputer: async () => computer, konjugate: konjugate() })).reason, 'chosenComputer');
    assert.equal((await chooseCppCompiler({ choice: 'konjugate', detectComputer: async () => computer, konjugate: konjugate() })).source, 'konjugate');
    assert.deepEqual(await chooseCppCompiler({ choice: 'konjugate', detectComputer: async () => computer, konjugate: konjugate(false) }), { ...computer, source: 'computer', reason: 'konjugateMissing' });
});

test('Zig\'s target and minimum systems, its name, and a Zig packed without the macOS headers', () => {
    assert.equal(zigTarget('darwin', 'arm64'), 'aarch64-macos.11.0');
    assert.equal(zigTarget('darwin', 'x64'), 'x86_64-macos.11.0');
    assert.equal(zigTarget('linux', 'arm64'), 'aarch64-linux-gnu.2.28');
    assert.equal(zigTarget('win32', 'x64'), 'x86_64-windows-gnu');
    assert.ok(isZig('/a/b/zig') && isZig('C:\\k\\zig.exe') && !isZig('/usr/bin/zig-cc') && !isZig('/usr/bin/clang++'));
    assert.equal(konjugateZigUsable({ parts: { darwinHeaders: false } }, 'darwin'), false);
    assert.equal(konjugateZigUsable({ parts: { darwinHeaders: false } }, 'linux'), true);
    assert.equal(konjugateZigUsable(null, 'linux'), false);
    assert.deepEqual(zigLintFlags('/sdk/include', 'linux', 'x64'), ['c++', '-target', 'x86_64-linux-gnu.2.28', '-std=c++20', '-c', '-I/sdk/include']);
});

test('the C++ check runs in its own folder: Zig compiles to an object there, with its local cache there, never -fsyntax-only', () => {
    const flags = zigLintFlags('/sdk/include', 'darwin', 'arm64');
    assert.ok(!flags.includes('-fsyntax-only'), 'Zig 0.17.1 fails valid code with -fsyntax-only and leaves a.out where it runs.');
    const zig = cppCheckCommand({ compiler: '/k/zig', flavor: 'zig', flags, filePath: '/tmp/check/relationship.cpp', directory: '/tmp/check' });
    assert.deepEqual(zig, {
        command: '/k/zig',
        args: [...flags, '/tmp/check/relationship.cpp', '-o', join('/tmp/check', 'check.o')],
        cwd: '/tmp/check',
        env: { ZIG_LOCAL_CACHE_DIR: join('/tmp/check', 'zigCache') }
    });
    const clang = cppCheckCommand({ compiler: 'clang++', flavor: 'clang', flags: ['-std=c++20', '-fsyntax-only'], filePath: '/tmp/check/relationship.cpp', directory: '/tmp/check' });
    assert.deepEqual(clang, { command: 'clang++', args: ['-std=c++20', '-fsyntax-only', '/tmp/check/relationship.cpp'], cwd: '/tmp/check', env: {} });
});

test('the objective program builds from the check\'s flags, linked and optimised, Zig\'s subcommand first', () => {
    assert.deepEqual(objectiveBuildArguments('zig', zigLintFlags('/sdk/include', 'linux', 'x64'), ['a.cpp', 'main.cpp', '-o', 'objective']),
        ['c++', '-std=c++20', '-O1', '-target', 'x86_64-linux-gnu.2.28', '-I/sdk/include', 'a.cpp', 'main.cpp', '-o', 'objective']);
    assert.deepEqual(objectiveBuildArguments('clang', ['-std=c++20', '-fsyntax-only', '-I/sdk/include', '-isysroot', '/sdk'], ['a.cpp', '-o', 'objective']),
        ['-std=c++20', '-O1', '-I/sdk/include', '-isysroot', '/sdk', 'a.cpp', '-o', 'objective']);
});

test('every notice a carried toolchain lists names a licence text Konjugate ships', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { toolchainPins } = await import('../src/toolchainPins.mjs');
    const listed = Object.values(toolchainPins).flatMap((pin) => (pin.notices ?? []).map((entry) => ({ pin: pin.name, ...entry })));
    assert.ok(listed.some((entry) => entry.pin === 'zig'), 'Zig lists what it carries.');
    for (const { pin, component, licence, file } of listed) {
        assert.ok(component && licence, `${pin}: a notice names its component and licence.`);
        assert.ok(existsSync(join(import.meta.dirname, '..', 'thirdPartyLicenses', ...file.split('/'))), `${pin}: thirdPartyLicenses/${file} ships.`);
    }
});
