// Copyright © 2026-2027 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cloneRepository, configureEngine, runDownload, vcpkgCommit, vcpkgDownloadFailed } from '../scripts/developmentEnvironment.mjs';
import { downloadRetryPauses } from '../scripts/downloadRetry.mjs';
import { configuredCxxCompiler, engineZigTargets, forgetOtherCompiler, pathWithSystemFirst } from '../scripts/engineZig.mjs';
import { zigPin } from '../src/toolchainPins.mjs';

const rootDirectory = join(import.meta.dirname, '..');

test('development dependencies and bootstrap use the same pinned vcpkg baseline', async () => {
    const manifest = JSON.parse(await readFile(join(rootDirectory, 'vcpkg.json'), 'utf8'));
    assert.equal(manifest['builtin-baseline'], vcpkgCommit);
    const names = manifest.dependencies.map((dependency) => (typeof dependency === 'string' ? dependency : dependency.name));
    assert.deepEqual(names.toSorted(), ['boost-property-tree', 'eigen3', 'metis', 'nlopt', 'openssl', 'protobuf', 'zlib', 'zstd']);
    // zstd unpacks the toolchain archives (engine/src/toolchains.cpp); the web edition installs no toolchains.
    assert.deepEqual(manifest.dependencies.find((dependency) => dependency.name === 'zstd'), { name: 'zstd', platform: '!emscripten' });
});

// A configure preset's cache variables with those it inherits.
function resolvedPreset(presets, name) {
    const preset = presets.configurePresets.find((candidate) => candidate.name === name);
    const inherited = [preset.inherits ?? []].flat().map((parent) => resolvedPreset(presets, parent).cacheVariables);
    return { ...preset, cacheVariables: Object.assign({}, ...inherited, preset.cacheVariables) };
}

test('normal development requires METIS while the fallback preset disables it explicitly', async () => {
    const presets = JSON.parse(await readFile(join(rootDirectory, 'engine', 'CMakePresets.json'), 'utf8'));
    const development = resolvedPreset(presets, 'development');
    const fallback = resolvedPreset(presets, 'development-no-metis');
    assert.equal(development.cacheVariables.KONJUGATE_REQUIRE_METIS, 'ON');
    assert.equal(fallback.cacheVariables.KONJUGATE_ENABLE_METIS, 'OFF');
    assert.equal(fallback.cacheVariables.KONJUGATE_REQUIRE_METIS, 'OFF');
    assert.equal(resolvedPreset(presets, 'system').cacheVariables.KONJUGATE_REQUIRE_METIS, 'ON');
});

test('development builds with Zig into out/engine; the computer\'s own compiler builds system, sanitize, coverage and the web', async () => {
    const presets = JSON.parse(await readFile(join(rootDirectory, 'engine', 'CMakePresets.json'), 'utf8'));
    const zigToolchain = '${sourceDir}/cmake/zig/zigToolchain.cmake';
    for (const name of ['development', 'development-no-metis']) {
        const { cacheVariables } = resolvedPreset(presets, name);
        assert.equal(cacheVariables.VCPKG_CHAINLOAD_TOOLCHAIN_FILE, zigToolchain, name);
        assert.equal(cacheVariables.VCPKG_TARGET_TRIPLET, '$env{KONJUGATE_ZIG_TRIPLET}', name);
        assert.equal(cacheVariables.VCPKG_HOST_TRIPLET, '$env{KONJUGATE_ZIG_TRIPLET}', name);
        assert.equal(cacheVariables.KONJUGATE_VCPKG_METIS, 'ON', name);
    }
    assert.equal(presets.configurePresets.find(({ name }) => name === 'development').binaryDir, '${sourceDir}/../out/engine');
    for (const name of ['system', 'system-no-metis', 'sanitize', 'coverage', 'web', 'web-threads']) {
        assert.notEqual(resolvedPreset(presets, name).cacheVariables.VCPKG_CHAINLOAD_TOOLCHAIN_FILE, zigToolchain, name);
    }
    // macOS 15, the oldest Konjugate supports, for every desktop build.
    for (const name of ['development', 'system', 'sanitize', 'coverage']) {
        assert.equal(resolvedPreset(presets, name).cacheVariables.CMAKE_OSX_DEPLOYMENT_TARGET, '15.0', name);
    }
});

test('every computer the engine is built on with Zig has a pinned Zig, a triplet and a target for the same macOS and glibc', async () => {
    for (const [platform, { target, triplet }] of Object.entries(engineZigTargets)) {
        assert.ok(zigPin.sources[platform], `${platform} has a pinned Zig`);
        await access(join(rootDirectory, 'vcpkgOverlays', 'triplets', `${triplet}.cmake`));
        if (platform.startsWith('darwin')) assert.match(target, /-macos\.15\.0$/);
        if (platform.startsWith('linux')) assert.match(target, /-linux-gnu\.2\.28$/);
    }
});

test('a build folder another compiler or generator configured loses its CMake cache; one Zig configured keeps it', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-cache-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const configured = async (compiler, generator) => {
        await mkdir(join(folder, 'CMakeFiles'), { recursive: true });
        await writeFile(join(folder, 'CMakeCache.txt'), `CMAKE_CXX_COMPILER:FILEPATH=${compiler}\nCMAKE_GENERATOR:INTERNAL=${generator}\n`);
    };
    const kept = async () => access(join(folder, 'CMakeCache.txt')).then(() => true, () => false);
    await configured('/Library/Developer/CommandLineTools/usr/bin/c++', 'Unix Makefiles');
    assert.equal(await forgetOtherCompiler(folder, { generator: null }), true);
    assert.equal(await kept(), false);
    await configured('/repo/engine/cmake/zig/zig-c++', 'Unix Makefiles');
    assert.equal(await forgetOtherCompiler(folder, { generator: null }), false);
    assert.equal(await kept(), true);
    await configured('C:\\repo\\engine\\cmake\\zig\\zig-c++.cmd', 'Visual Studio 17 2022');
    assert.equal(await forgetOtherCompiler(folder, { generator: 'Ninja' }), true);
    await configured('C:\\repo\\engine\\cmake\\zig\\zig-c++.cmd', 'Ninja');
    assert.equal(await forgetOtherCompiler(folder, { generator: 'Ninja' }), false);
    assert.equal(await forgetOtherCompiler(join(folder, 'none')), false);
    // As a Zig build folder really is: the toolchain file sets the compiler, so the cache has no entry for it and CMake records it in
    // CMakeFiles/<version>/CMakeCXXCompiler.cmake. Kept (configuring it again once wiped it and recompiled the whole engine).
    await mkdir(join(folder, 'CMakeFiles', '4.4.4'), { recursive: true });
    await writeFile(join(folder, 'CMakeCache.txt'), 'CMAKE_CXX_COMPILER_AR:FILEPATH=CMAKE_CXX_COMPILER_AR-NOTFOUND\nCMAKE_GENERATOR:INTERNAL=Unix Makefiles\n');
    await writeFile(join(folder, 'CMakeFiles', '4.4.4', 'CMakeCXXCompiler.cmake'), 'set(CMAKE_CXX_COMPILER "/repo/engine/cmake/zig/zig-c++")\nset(CMAKE_CXX_COMPILER_ARG1 "")\n');
    assert.equal(configuredCxxCompiler(folder), '/repo/engine/cmake/zig/zig-c++');
    assert.equal(await forgetOtherCompiler(folder, { generator: null }), false);
    assert.equal(await kept(), true);
    await writeFile(join(folder, 'CMakeFiles', '4.4.4', 'CMakeCXXCompiler.cmake'), 'set(CMAKE_CXX_COMPILER "/usr/bin/c++")\n');
    assert.equal(await forgetOtherCompiler(folder, { generator: null }), true);
    assert.equal(configuredCxxCompiler(join(folder, 'none')), '');
});

// A command that counts its runs in a file and fails until the given one.
async function countingCommand(t, succeedsOn) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-download-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const counter = join(directory, 'runs');
    const script = `
        const fs = require('node:fs');
        fs.appendFileSync(process.argv[1], 'x');
        process.exit(fs.readFileSync(process.argv[1], 'utf8').length >= Number(process.argv[2]) ? 0 : 6);`;
    return { args: ['-e', script, counter, String(succeedsOn)], runs: async () => (await readFile(counter, 'utf8')).length };
}

test('a download that fails for a moment is tried again after a pause', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { args, runs } = await countingCommand(t, 3);
    const events = [];
    await runDownload(process.execPath, args, {}, {
        pause: async (milliseconds) => events.push(milliseconds),
        beforeRetry: async () => events.push('cleared')
    });
    assert.equal(await runs(), 3);
    assert.deepEqual(events, [downloadRetryPauses[0], 'cleared', downloadRetryPauses[1], 'cleared']);
});

test('a download that keeps failing ends with its own error', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { args, runs } = await countingCommand(t, Infinity);
    const pauses = [];
    await assert.rejects(
        runDownload(process.execPath, args, {}, { pause: async (milliseconds) => pauses.push(milliseconds) }),
        /exited with code 6\./
    );
    assert.equal(await runs(), downloadRetryPauses.length + 1);
    assert.deepEqual(pauses, downloadRetryPauses);
});

test('a command that cannot be started is not tried again', async () => {
    const pause = async () => assert.fail('It was tried again.');
    await assert.rejects(runDownload('konjugate-no-such-command', [], {}, { pause }), /Could not run/);
});

test('a command stopped by a signal is not tried again', { skip: process.platform === 'win32' && 'Windows has no signals to end a process by.' }, async () => {
    const pause = async () => assert.fail('It was tried again.');
    await assert.rejects(runDownload(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")'], {}, { pause }), /exited with code null/);
});

// The end of the log of 2.0.4's macOS Intel build.
const unresolvedHostLog = `Downloading https://github.com/abseil/abseil-cpp/archive/20260107.1.tar.gz -> abseil-abseil-cpp-20260107.1.tar.gz
error: curl operation failed with error code 6 (Couldn't resolve host name).
error: Not a transient network error, won't retry download from https://github.com/abseil/abseil-cpp/archive/20260107.1.tar.gz
error: building abseil:x64-osx failed with: BUILD_FAILED`;

test('only a download vcpkg gave up on counts as a failed download', () => {
    assert.equal(vcpkgDownloadFailed(unresolvedHostLog), true);
    assert.equal(vcpkgDownloadFailed(`error: curl operation failed with response code 503.\nerror: Reached maximum number of attempts, won't retry download from https://example.org/a.`), true);
    assert.equal(vcpkgDownloadFailed(`error: curl operation failed with response code 404.\nerror: Not a transient network error, won't retry download from https://example.org/a.`), false);
    assert.equal(vcpkgDownloadFailed('warning: curl operation failed with response code 503.\nAttempt 1 of 3, retrying download.\nerror: building zlib:x64-osx failed with: BUILD_FAILED'), false);
    assert.equal(vcpkgDownloadFailed('error: building zlib:x64-osx failed with: BUILD_FAILED'), false);
    assert.equal(vcpkgDownloadFailed(''), false);
});

async function temporaryDirectory(t) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-configure-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

test('configuring is tried again when a download failed, and not when a package did not compile or an old log says so', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const logPath = join(await temporaryDirectory(t), 'vcpkg-manifest-install.log');
    const failing = (logs) => {
        const result = { runs: 0 };
        result.configure = async () => {
            const log = logs[result.runs++];
            if (log === undefined) return;
            if (log) await writeFile(logPath, log);
            throw Object.assign(new Error('cmake exited with code 1.'), { exitCode: 1 });
        };
        return result;
    };
    const pause = async () => {};
    const recovering = failing([unresolvedHostLog, unresolvedHostLog]);
    await configureEngine('development', { configure: recovering.configure, logPath, pause });
    assert.equal(recovering.runs, 3);
    const broken = failing(['error: building zlib:x64-osx failed with: BUILD_FAILED']);
    await assert.rejects(configureEngine('development', { configure: broken.configure, logPath, pause }), /exited with code 1/);
    assert.equal(broken.runs, 1);
    await writeFile(logPath, unresolvedHostLog);
    const stale = failing(['']);
    await assert.rejects(configureEngine('development', { configure: stale.configure, logPath, pause }), /exited with code 1/);
    assert.equal(stale.runs, 1);
});

test('a directory that was there before a clone is kept when the clone fails', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const directory = join(await temporaryDirectory(t), 'kept');
    await mkdir(directory);
    await writeFile(join(directory, 'mine'), 'x');
    await assert.rejects(cloneRepository(['--quiet', join(directory, 'noSuchRepository')], directory, { pause: async () => {} }), /git exited with code/);
    assert.equal(await readFile(join(directory, 'mine'), 'utf8'), 'x');
});

test('the Zig build on Windows puts System32 first on PATH, ahead of other Unix tools, so that vcpkg\'s MSYS2 comes first', () => {
    // GitHub's Windows runner: Git for Windows and a MinGW before System32 (OpenSSL's configure took Git's bash and MinGW's ranlib).
    const runner = 'C:\\Program Files\\Git\\bin;C:\\mingw64\\bin;C:\\Windows\\system32;C:\\Windows;C:\\Tools\\cmake';
    assert.equal(pathWithSystemFirst(runner, 'C:\\Windows'), 'C:\\Windows\\System32;C:\\Program Files\\Git\\bin;C:\\mingw64\\bin;C:\\Windows;C:\\Tools\\cmake');
    // Already first, written another way, or missing: one System32, first; empty entries dropped.
    assert.equal(pathWithSystemFirst('C:/Windows/System32/;;C:\\Tools', 'C:\\Windows'), 'C:\\Windows\\System32;C:\\Tools');
    assert.equal(pathWithSystemFirst('', 'D:\\WINNT'), 'D:\\WINNT\\System32');
});
