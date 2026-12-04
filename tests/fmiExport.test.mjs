/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Unit tests for the pure-JS parts of src/fmiExport.mjs -- mergeFmuPackages needs no engine binary
// and no compiled shared library, so it can be exercised directly with hand-built zip archives.
// generateFmuPackage itself (which does need the engine) stays covered by
// tests/engine/fmiExportFidelity.mjs and tests/engine/fmiRoundTrip.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, unzipSync } from 'fflate';
import { mergeFmuPackages } from '../src/fmiExport.mjs';

function fmuBytes({ guid = 'guid-1', binaries = {} }) {
    const entries = {
        'modelDescription.xml': new TextEncoder().encode(`<fmiModelDescription guid="${guid}"></fmiModelDescription>`)
    };
    for (const [path, text] of Object.entries(binaries)) entries[path] = new TextEncoder().encode(text);
    return zipSync(entries, { level: 0 });
}

test('mergeFmuPackages combines binaries from matching-guid exports into one archive', () => {
    const macFmu = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'mac-bytes' } });
    const winFmu = fmuBytes({ binaries: { 'binaries/win64/model.dll': 'win-bytes' } });
    const merged = mergeFmuPackages([{ name: 'mac.fmu', data: macFmu }, { name: 'win.fmu', data: winFmu }]);

    const entries = unzipSync(merged);
    assert.equal(new TextDecoder().decode(entries['binaries/darwin64/model.dylib']), 'mac-bytes');
    assert.equal(new TextDecoder().decode(entries['binaries/win64/model.dll']), 'win-bytes');
    assert.ok(entries['modelDescription.xml']);
});

test('mergeFmuPackages rejects files whose guids differ', () => {
    const first = fmuBytes({ guid: 'guid-1', binaries: { 'binaries/darwin64/model.dylib': 'a' } });
    const second = fmuBytes({ guid: 'guid-2', binaries: { 'binaries/win64/model.dll': 'b' } });
    assert.throws(() => mergeFmuPackages([{ name: 'a.fmu', data: first }, { name: 'b.fmu', data: second }]), /same model/);
});

test('mergeFmuPackages rejects a lone file', () => {
    const only = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'a' } });
    assert.throws(() => mergeFmuPackages([{ name: 'a.fmu', data: only }]), /at least two/);
});

test('mergeFmuPackages rejects the same platform directory with conflicting bytes', () => {
    const first = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'a' } });
    const second = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'different' } });
    assert.throws(() => mergeFmuPackages([{ name: 'a.fmu', data: first }, { name: 'b.fmu', data: second }]), /different contents/);
});

test('mergeFmuPackages accepts identical bytes for the same platform directory', () => {
    const first = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'same' } });
    const second = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'same' } });
    const merged = mergeFmuPackages([{ name: 'a.fmu', data: first }, { name: 'b.fmu', data: second }]);
    assert.equal(new TextDecoder().decode(unzipSync(merged)['binaries/darwin64/model.dylib']), 'same');
});

test('mergeFmuPackages rejects a non-FMU file', () => {
    const notAnFmu = zipSync({ 'readme.txt': new TextEncoder().encode('hello') }, { level: 0 });
    const valid = fmuBytes({ binaries: { 'binaries/darwin64/model.dylib': 'a' } });
    assert.throws(() => mergeFmuPackages([{ name: 'a.fmu', data: valid }, { name: 'oops.txt', data: notAnFmu }]), /doesn't look like an FMU/);
});

test('Every platform: six targets, each binary under its folder with its own extension, and macOS left out when Zig lacks the macOS headers', async () => {
    const { everyPlatformPlan, everyPlatformTargets, libraryExtension: extension, platformDirectory: folder } = await import('../src/fmiExport.mjs');
    assert.deepEqual(everyPlatformTargets.map(({ platform, arch }) => `${platform}-${arch}`), ['win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64']);
    assert.deepEqual(everyPlatformTargets.map(({ platform, arch }) => `${folder('2.0', { platform, arch })}/M${extension(platform)}`),
        ['win64/M.dll', 'aarch64-windows/M.dll', 'linux64/M.so', 'aarch64-linux/M.so', 'darwin64/M.dylib', 'darwin64/M.dylib']);
    assert.deepEqual(everyPlatformTargets.map(({ platform, arch }) => folder('3.0', { platform, arch })),
        ['x86_64-windows', 'aarch64-windows', 'x86_64-linux', 'aarch64-linux', 'x86_64-darwin', 'aarch64-darwin']);
    assert.equal(everyPlatformPlan().targets.length, 6);
    const onLinux = everyPlatformPlan({ darwinHeaders: false, platform: 'linux', arch: 'x64' });
    assert.deepEqual(onLinux.leftOut.map(({ platform, arch, reason }) => `${platform}-${arch} ${reason}`), ['darwin-x64 noMacHeaders', 'darwin-arm64 noMacHeaders']);
    const onMac = everyPlatformPlan({ darwinHeaders: false, nativeCompiler: true, platform: 'darwin', arch: 'arm64' });
    assert.deepEqual(onMac.leftOut.map(({ arch }) => arch), ['x64'], 'A Mac\'s own compiler still builds its own processor\'s binary.');
});

test('the licence notices of a Zig-built binary read the same for every platform, so a merge never meets two READMEs', async () => {
    const { zigLicenceEntries } = await import('../src/fmiExport.mjs');
    const { join } = await import('node:path');
    const licences = join(import.meta.dirname, '..', 'thirdPartyLicenses');
    const windows = await zigLicenceEntries(licences, 'win32');
    const linux = await zigLicenceEntries(licences, 'linux');
    assert.deepEqual(windows['documentation/licenses/README.txt'], linux['documentation/licenses/README.txt']);
    assert.ok(windows['documentation/licenses/mingwW64.txt'] && !linux['documentation/licenses/mingwW64.txt']);
});
