/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The builds of FMUs from their sources kept on this computer (docs/proposals/sourceFmuImport.md, stage 3), without a compiler; building
// and running the Reference FMUs is tests/engine/fmuSourceImport.mjs.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { unzipSync, zipSync } from 'fflate';
import { buildInstalledFmu, confirmedArchives, rememberConfirmedArchive, buildKey, buildsDirectoryOf, cachedBuild, currentBuildFor, firstError, portableSteps, removeBuilds } from '../src/fmuBuilds.mjs';
import { renameRetrying } from '../src/renameRetrying.mjs';
import { installFmuArchive, uninstallFmu } from '../src/fmuPackage.mjs';
import { platformTuple } from '../src/fmiBinary.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pidSourcesOnly = async () => Buffer.from(zipSync(Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await readFile(join(import.meta.dirname, '..', 'examples', 'pidController', 'PidController.fmu'))))).filter(([name]) => !name.startsWith('binaries/')))));

test('a failed build says the compiler\'s first error', () => {
    assert.equal(firstError('Compiling model.c failed:\n/tmp/b/sources/model.c:3:1: error: expected \';\'\n  3 | }\n1 error generated.'), '/tmp/b/sources/model.c:3:1: error: expected \';\'');
    assert.equal(firstError('Linking Model.dylib failed:\nld: library not found for -lsundials'), 'ld: library not found for -lsundials');
    assert.equal(firstError(''), 'The compiler stopped without saying why.');
});

test('the key is the same for the same build in another folder, and changes with anything that changes the library', () => {
    const steps = (folder, headers) => [{ what: 'Compiling model.c', compiler: '/usr/bin/clang', arguments: ['-c', `-I${headers}/fmi3`, `-I${folder}/sources`, `${folder}/sources/model.c`, '-o', `${folder}/objects/0_model.o`] }];
    const one = portableSteps(steps('/tmp/building-a', '/app/engine/include/fmiStandard'), { buildFolder: '/tmp/building-a', headersDirectory: '/app/engine/include/fmiStandard' });
    const two = portableSteps(steps('/tmp/building-b', '/other/engine/include/fmiStandard'), { buildFolder: '/tmp/building-b', headersDirectory: '/other/engine/include/fmiStandard' });
    assert.deepEqual(one, two);
    assert.deepEqual(one[0].arguments, ['-c', '-I<headers>/fmi3', '-I<build>/sources', '<build>/sources/model.c', '-o', '<build>/objects/0_model.o']);
    const base = { archiveSha256: 'a'.repeat(64), compiler: '/usr/bin/clang', banner: 'clang 18', tuple: 'x86_64-linux', steps: one, recipe: null, headers: 'h' };
    const key = buildKey(base);
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(buildKey({ ...base }), key);
    for (const change of [{ archiveSha256: 'b'.repeat(64) }, { banner: 'clang 19' }, { tuple: 'aarch64-linux' }, { steps: [{ ...one[0], arguments: [...one[0].arguments, '-O2'] }] }, { recipe: { name: 'OpenModelica', version: 1 } }, { headers: 'other' }]) {
        assert.notEqual(buildKey({ ...base, ...change }), key, JSON.stringify(change));
    }
});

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

test('what cannot be built is refused before anything runs: no build information, a problem, no compiler', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuBuilds-'));
    try {
        const installed = await installFmuArchive(await pidSourcesOnly(), { directory });
        const never = async () => { throw new Error('nothing may run'); };
        const outcome = await buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine: '/no/engine', sdkPath: '/no/sdk', compiler: { message: 'Building this FMU needs a C compiler.' }, confirm: never });
        assert.deepEqual(outcome, { status: 'refused', name: 'PidController', message: 'Building this FMU needs a C compiler.' });
        const library = Buffer.from(zipSync({ ...unzipSync(new Uint8Array(await pidSourcesOnly())), 'sources/buildDescription.xml': new TextEncoder().encode('<fmiBuildDescription fmiVersion="3.0"><BuildConfiguration modelIdentifier="PidController"><SourceFileSet><SourceFile name="PidController.c"/></SourceFileSet><Library name="sundials"/></BuildConfiguration></fmiBuildDescription>') }));
        const withLibrary = await installFmuArchive(library, { directory, version: '2.0.0' });
        const refused = await buildInstalledFmu({ fmuDirectory: directory, guid: withLibrary.guid, version: withLibrary.version, engine: '/no/engine', sdkPath: '/no/sdk', compiler: { compiler: 'cc', flavor: 'gcc', banner: 'cc' }, confirm: never });
        assert.equal(refused.status, 'refused');
        assert.match(refused.message, /^Konjugate cannot build PidController: it needs the library sundials/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('OpenModelica\'s sources are built with GCC or clang: MSVC given, one of them is found, or the build is refused saying why', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuBuilds-'));
    try {
        const installed = await installFmuArchive(await pidSourcesOnly(), { directory });
        const msvc = { compiler: 'C:\\VS\\cl.exe', flavor: 'msvc', banner: 'Microsoft (R) C/C++ Optimizing Compiler Version 19.52.37029 for x64' };
        const asked = [];
        const none = async (options) => { asked.push(options.flavors); return { message: 'Building this FMU needs GCC or clang, which this computer does not have.' }; };
        const refused = await buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine: '/no/engine', sdkPath: '/no/sdk', compiler: msvc, findCompiler: none, confirm: async () => { throw new Error('nothing may run'); } });
        assert.deepEqual(asked, [['gcc', 'clang']]);
        assert.equal(refused.status, 'refused');
        assert.equal(refused.message, 'Konjugate cannot build PidController with Microsoft (R) C/C++ Optimizing Compiler Version 19.52.37029 for x64: OpenModelica\'s generated C uses GNU C extensions (an empty initializer for an array of unknown size) that MSVC does not compile. Building this FMU needs GCC or clang, which this computer does not have.');
        // With GCC found, it is the compiler the build runs (the engine here does not exist, so the build stops at it, having chosen GCC).
        const gcc = { compiler: 'gcc', flavor: 'gcc', banner: 'gcc.exe (x86_64-posix-seh-rev0, Built by MinGW-Builds project) 14.2.0' };
        const switched = await buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine: '/no/engine', sdkPath: '/no/sdk', compiler: msvc, findCompiler: async () => gcc, confirm: async () => { throw new Error('nothing may run'); } });
        assert.equal(switched.status, 'failed', 'The missing engine stops it.');
        let lookedFor = false;
        await buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine: '/no/engine', sdkPath: '/no/sdk', compiler: gcc, findCompiler: async () => { lookedFor = true; return gcc; }, confirm: async () => { throw new Error('nothing may run'); } });
        assert.equal(lookedFor, false, 'GCC given is used as it is.');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

// 2.1.3's release checks on Windows: two builds at once each read confirmed.json, added their archive and renamed their copy over it.
// Windows refused the second rename (EPERM), and on every system one of the two archives could be lost.
test('many archives confirmed at once are all kept', async () => {
    const builds = await mkdtemp(join(tmpdir(), 'konjugateFmuBuildsConcurrent-'));
    try {
        const archives = Array.from({ length: 40 }, (_, index) => index.toString(16).padStart(64, '0'));
        await Promise.all(archives.map((archive) => rememberConfirmedArchive(builds, archive)));
        assert.deepEqual([...await confirmedArchives(builds)].sort(), archives);
    } finally {
        await rm(builds, { recursive: true, force: true });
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

// The one fmuSourceImport failure (FMI review group 2): two builds at once, one rewriting confirmed.json while the other read it, read it
// empty. Whatever is read while files are being written is a whole file.
test('the archives confirmed, read while another build writes them, are always a whole list', async () => {
    const builds = await mkdtemp(join(tmpdir(), 'konjugateFmuBuildsRace-'));
    try {
        // A long list, as a computer that has built many FMUs keeps: the longer the file, the longer a write that is not whole takes.
        await writeFile(join(builds, 'confirmed.json'), JSON.stringify(Array.from({ length: 20000 }, (_, index) => `f${index.toString(16).padStart(63, '0')}`)));
        await rememberConfirmedArchive(builds, 'a'.repeat(64));
        // Writers one after another, as builds that confirm in turn; readers reading the whole time, as a build starting meanwhile.
        let writing = true;
        const writers = (async () => {
            try {
                for (let index = 0; index < 30; index += 1) await rememberConfirmedArchive(builds, index.toString(16).padStart(64, '0'));
            } finally {
                writing = false;
            }
        })();
        const readers = Array.from({ length: 2 }, async () => {
            try {
                while (writing) await confirmedArchives(builds);
            } catch (error) {
                writing = false;
                throw error;
            }
        });
        await Promise.all([writers, ...readers]);
        assert.ok((await confirmedArchives(builds)).has('a'.repeat(64)));
    } finally {
        await rm(builds, { recursive: true, force: true });
    }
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
// A build record and library as buildInstalledFmu leaves them, for `modelIdentifier`.
async function fakeBuild(builds, archiveSha256, modelIdentifier, key) {
    const library = Buffer.from(`library ${modelIdentifier}`);
    const name = `${modelIdentifier}.dylib`;
    await mkdir(join(builds, key), { recursive: true });
    await writeFile(join(builds, key, name), library);
    await writeFile(join(builds, key, 'build.json'), JSON.stringify({ key, archiveSha256, modelIdentifier, tuple: platformTuple(), library: name, librarySha256: sha256(library), banner: 'clang' }));
}

test('an FMU whose interfaces name different identifiers keeps a build for each, and a node runs its own interface\'s', async () => {
    const { installedBuildInformation } = await import('../src/fmuBuilds.mjs');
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
