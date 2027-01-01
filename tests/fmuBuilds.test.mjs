/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The builds of FMUs from their sources kept on this computer (docs/proposals/sourceFmuImport.md, stage 3), without a compiler. The build
// itself is the engine's (`konjugate buildFmu`): its key, refusals, confirmation and lock are tests/engine/fmuBuildCommand.mjs, building and
// running the Reference FMUs tests/engine/fmuSourceImport.mjs.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { unzipSync, zipSync } from 'fflate';
import { buildsDirectoryOf, cachedBuild, currentBuildFor, removeBuilds } from '../src/fmuBuilds.mjs';
import { renameRetrying } from '../src/renameRetrying.mjs';
import { installFmuArchive, uninstallFmu } from '../src/fmuPackage.mjs';
import { platformTuple } from '../src/fmiBinary.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pidSourcesOnly = async () => Buffer.from(zipSync(Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await readFile(join(import.meta.dirname, '..', 'examples', 'pidController', 'PidController.fmu'))))).filter(([name]) => !name.startsWith('binaries/')))));

test('a kept build is run only when its library is the one recorded, for this computer, and goes with its FMU', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuBuilds-'));
    try {
        const installed = await installFmuArchive(await pidSourcesOnly(), { directory });
        const archiveSha256 = JSON.parse(await readFile(join(installed.installPath, 'fmuMeta.json'), 'utf8')).archiveSha256;
        const builds = buildsDirectoryOf(directory);
        const key = 'c'.repeat(64);
        const library = Buffer.from('a library');
        await mkdir(join(builds, key), { recursive: true });
        await writeFile(join(builds, key, 'PidController.dylib'), library);
        await writeFile(join(builds, key, 'build.json'), JSON.stringify({ key, archiveSha256, tuple: platformTuple(), library: 'PidController.dylib', librarySha256: sha256(library), banner: 'clang' }));
        await mkdir(join(builds, 'byArchive'), { recursive: true });
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key }));
        assert.equal((await currentBuildFor(directory, archiveSha256)).libraryPath, join(builds, key, 'PidController.dylib'));
        assert.equal(await currentBuildFor(directory, archiveSha256, 'some-other-platform'), null, 'Not for another platform.');
        await writeFile(join(builds, key, 'PidController.dylib'), 'changed');
        assert.equal(await cachedBuild(builds, key), null, 'A library that is not the one recorded is not run.');
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key: '../../etc' }));
        assert.equal(await currentBuildFor(directory, archiveSha256), null, 'A pointer that is not a key is not followed.');
        await uninstallFmu({ directory, guid: installed.guid, version: installed.version });
        assert.equal(await readFile(join(builds, key, 'build.json')).catch(() => null), null, 'Its builds go when the FMU is uninstalled.');
        await removeBuilds(directory);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a rename Windows refuses for a moment is tried again, a while; any other failure at once', async () => {
    const failing = (codes) => {
        const calls = [];
        return { calls, rename: async (from, to) => {
            calls.push([from, to]);
            const code = codes.shift();
            if (code) throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
        } };
    };
    const transient = failing(['EPERM', 'EACCES', 'EBUSY']);
    await renameRetrying('a.partial', 'a.json', { rename: transient.rename, delayMs: 1 });
    assert.equal(transient.calls.length, 4, 'EPERM, EACCES and EBUSY are tried again, and the fourth try succeeds.');
    const missing = failing(['ENOENT']);
    await assert.rejects(renameRetrying('a.partial', 'a.json', { rename: missing.rename, delayMs: 1 }), { code: 'ENOENT' });
    assert.equal(missing.calls.length, 1, 'Another failure is not tried again.');
    const held = failing(Array(50).fill('EPERM'));
    await assert.rejects(renameRetrying('a.partial', 'a.json', { rename: held.rename, delayMs: 1 }), { code: 'EPERM' });
    assert.equal(held.calls.length, 10, 'A file held for good is given up on after ten tries.');
});

// An FMU whose interfaces name different identifiers (stage 3 of docs/proposals/modelExchange.md): a build for each, kept side by side,
// and a node runs the build of its own interface, never the other's; a node whose interface has no build yet asks for one.
const twinDescription = `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="Twin" guid="{7a1e5c2e-0000-4000-8000-000000000001}" numberOfEventIndicators="0">
  <CoSimulation modelIdentifier="TwinCs" canHandleVariableCommunicationStepSize="true"><SourceFiles><File name="twin.c"/></SourceFiles></CoSimulation>
  <ModelExchange modelIdentifier="TwinMe"><SourceFiles><File name="twin.c"/></SourceFiles></ModelExchange>
  <ModelVariables>
    <ScalarVariable name="x" valueReference="0" causality="output" variability="continuous" initial="exact"><Real start="1"/></ScalarVariable>
    <ScalarVariable name="der(x)" valueReference="1" causality="local" variability="continuous" initial="calculated"><Real derivative="1"/></ScalarVariable>
  </ModelVariables>
  <ModelStructure><Outputs><Unknown index="1"/></Outputs><Derivatives><Unknown index="2"/></Derivatives><InitialUnknowns><Unknown index="2"/></InitialUnknowns></ModelStructure>
</fmiModelDescription>`;
const twinArchive = () => Buffer.from(zipSync({ 'modelDescription.xml': new TextEncoder().encode(twinDescription), 'sources/twin.c': new TextEncoder().encode('/* twin */\n') }));
// A build record and library as `konjugate buildFmu` leaves them, for `modelIdentifier`.
async function fakeBuild(builds, archiveSha256, modelIdentifier, key) {
    const library = Buffer.from(`library ${modelIdentifier}`);
    const name = `${modelIdentifier}.dylib`;
    await mkdir(join(builds, key), { recursive: true });
    await writeFile(join(builds, key, name), library);
    await writeFile(join(builds, key, 'build.json'), JSON.stringify({ key, archiveSha256, modelIdentifier, tuple: platformTuple(), library: name, librarySha256: sha256(library), banner: 'clang' }));
}

test('an FMU whose interfaces name different identifiers keeps a build for each, and a node runs its own interface\'s', async () => {
    const { installedBuildInformation } = await import('./engine/fixtures/fmuBuildsReference.mjs');
    const { describeInstalledFmuPorts } = await import('../src/fmuDescription.mjs');
    const { resolveInstalledFmus } = await import('./fmuEngineResolver.mjs');
    const { fmiNodeFromPorts } = await import('../src/nodeProgram.mjs');
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuTwin-'));
    try {
        const installed = await installFmuArchive(twinArchive(), { directory });
        const { parseModelDescription } = await import('../src/fmiModelDescription.mjs');
        const description = parseModelDescription(twinDescription);
        // The interface asked for is the build's: its sources and its identifier.
        for (const [fmuInterface, expected] of [[null, ['coSimulation', 'TwinCs']], ['coSimulation', ['coSimulation', 'TwinCs']], ['modelExchange', ['modelExchange', 'TwinMe']]]) {
            const build = await installedBuildInformation(installed.installPath, description, fmuInterface);
            assert.deepEqual([build.fmuInterface, build.modelIdentifier], expected, `Asked for ${fmuInterface}.`);
        }
        const archiveSha256 = JSON.parse(await readFile(join(installed.installPath, 'fmuMeta.json'), 'utf8')).archiveSha256;
        const builds = buildsDirectoryOf(directory);
        await mkdir(join(builds, 'byArchive'), { recursive: true });
        const [csKey, meKey] = ['a'.repeat(64), 'b'.repeat(64)];
        await fakeBuild(builds, archiveSha256, 'TwinCs', csKey);
        await fakeBuild(builds, archiveSha256, 'TwinMe', meKey);
        const ports = await describeInstalledFmuPorts(directory, installed.guid, installed.version);
        const node = (fmuInterface) => {
            let id = 100;
            const built = fmiNodeFromPorts({ title: 'Twin', states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => id++, fmuInterface });
            return { id: 1, name: 'Twin', states: built.states, sourceTerms: [], implementation: { ...built.implementation, bindings: [] } };
        };
        const resolve = async (fmuInterface) => JSON.stringify(JSON.parse(await resolveInstalledFmus({ format: 'konjugate', version: 1, requires: fmuInterface === 'modelExchange' ? ['fmiModelExchange'] : [], nodes: [node(fmuInterface)], edges: [] }, { fmuDirectory: directory })));

        // Only the Co-Simulation build, kept by a Konjugate before builds were per identifier (a pointer with `key` alone).
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key: csKey }));
        assert.match(await resolve('coSimulation'), new RegExp(`fmuBuilds/${csKey}/TwinCs`));
        await assert.rejects(resolve('modelExchange'), (error) => error.code === 'FMU_NEEDS_BUILD', 'The Model Exchange node does not run the Co-Simulation build.');
        assert.deepEqual((await describeInstalledFmuPorts(directory, installed.guid, installed.version)).about.byInterface,
            { coSimulation: { runsHere: true, buildable: true }, modelExchange: { runsHere: false, buildable: true } });
        assert.equal(await currentBuildFor(directory, archiveSha256, undefined, { modelIdentifier: 'TwinMe' }), null);

        // Both, side by side.
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key: meKey, byIdentifier: { TwinCs: csKey, TwinMe: meKey } }));
        assert.match(await resolve('coSimulation'), new RegExp(`fmuBuilds/${csKey}/TwinCs`));
        assert.match(await resolve('modelExchange'), new RegExp(`fmuBuilds/${meKey}/TwinMe`));
        assert.equal((await currentBuildFor(directory, archiveSha256, undefined, { modelIdentifier: 'TwinCs' })).record.key, csKey);
        assert.equal((await currentBuildFor(directory, archiveSha256)).record.key, meKey, 'Without an identifier, the latest build.');
        // An entry that is not a key is not followed.
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key: csKey, byIdentifier: { TwinMe: '../../etc' } }));
        assert.equal(await currentBuildFor(directory, archiveSha256, undefined, { modelIdentifier: 'TwinMe' }), null);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
