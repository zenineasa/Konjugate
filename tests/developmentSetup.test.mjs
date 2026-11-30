// Copyright © 2026 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cloneRepository, configureEngine, runDownload, vcpkgCommit, vcpkgDownloadFailed } from '../scripts/developmentEnvironment.mjs';
import { downloadRetryPauses } from '../scripts/downloadRetry.mjs';

const rootDirectory = join(import.meta.dirname, '..');

test('development dependencies and bootstrap use the same pinned vcpkg baseline', async () => {
    const manifest = JSON.parse(await readFile(join(rootDirectory, 'vcpkg.json'), 'utf8'));
    assert.equal(manifest['builtin-baseline'], vcpkgCommit);
    assert.deepEqual(manifest.dependencies.toSorted(), ['boost-property-tree', 'eigen3', 'metis', 'nlopt', 'openssl', 'protobuf', 'zlib']);
});

test('normal development requires METIS while the fallback preset disables it explicitly', async () => {
    const presets = JSON.parse(await readFile(join(rootDirectory, 'engine', 'CMakePresets.json'), 'utf8'));
    const development = presets.configurePresets.find((preset) => preset.name === 'development');
    const fallback = presets.configurePresets.find((preset) => preset.name === 'development-no-metis');
    assert.equal(development.cacheVariables.KONJUGATE_REQUIRE_METIS, 'ON');
    assert.equal(fallback.cacheVariables.KONJUGATE_ENABLE_METIS, 'OFF');
    assert.equal(fallback.cacheVariables.KONJUGATE_REQUIRE_METIS, 'OFF');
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
