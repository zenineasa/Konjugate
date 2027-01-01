/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Building an FMU from its sources on import (docs/proposals/sourceFmuImport.md, stage 3), with the FMI Reference FMUs:
//   1. Every Co-Simulation case of FMI 2.0 and 3.0, its FMU with binaries/ removed, installed, built here and run: every output at
//      every communication point equals the same case on the FMU's shipped binary, bit for bit (decision 8: the shipped macOS arm64
//      binaries are clang's, as this build is; elsewhere a difference is reported with its size). Where the release has no binary for
//      this computer (Intel macOS), the builds run and there is nothing shipped to compare them with, which the summary says.
//   2. The cache: a second build builds nothing and asks nothing; another compiler builds again without asking; a corrupted library
//      is built again; two builds of one FMU at once build once.
//   3. Declining builds nothing, and the run says the FMU needs building; the refusals say why (no compiler, a compile error, a flag
//      outside the allow-list, a library, a path leaving sources/, the time limit); an FMU with neither binaries nor build information
//      is refused at inspection.
//   4. The installed FMU and a project keeping it are the same bytes before and after a build.
//   5. Stage 5: an FMU with a binary of its own built on request runs the build in its place, and its own binary again after Use its own
//      binary; Save FMU with this computer's binary gives an FMU that installs and runs here with no build, as the shipped one does; Clear
//      FMU builds leaves none. Skipped, and said so, where the release has no binary of its own for this computer.
//   6. A source-only Model Exchange FMU (docs/proposals/modelExchange.md, stage 3): Dahlquist and VanDerPol of FMI 2.0 (sources listed in
//      <ModelExchange><SourceFiles>) and 3.0 (buildDescription.xml), with <CoSimulation> and binaries/ taken out, install, build by their
//      Model Exchange identifier, and run integrated by Konjugate (Euler at h = 2^-10, every 0.125 s to t = 2): on Apple Silicon equal to the
//      bit to FMPy 0.3.21's committed Euler of the shipped binaries (fixtures/modelExchange/fmpyModelExchange.json) -- with h a power of
//      two every h * dx is exact, and clang builds the derivatives as the shipped binary does; elsewhere compared with the shipped binary's
//      own Model Exchange run where it runs here, the difference said.
//
//   node tests/engine/fmuSourceImport.mjs [path/to/konjugateEngine]
// The engine given builds (its buildFmuSources); runs use the development engine, as the app does.

import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { buildInstalledFmu, buildsKept, currentBuildFor, fmuWithThisComputersBinary, removeBuilds, setBuildPreferred } from '../../src/fmuBuilds.mjs';
import { inspectFmuArchive, installedFmuArchive, installFmuArchive, uninstallFmu } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { referenceCases, referenceFmuArchive, referenceHostDocument } from './fixtures/referenceFmuFidelity.mjs';

const root = join(import.meta.dirname, '..', '..');
const builder = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const sdkPath = join(root, 'engine');
// KONJUGATE_CXX names a C++ compiler to build with instead, its C driver found as the app finds it (Konjugate's own Zig, say).
const compiler = await findCCompiler(process.env.KONJUGATE_CXX ? { cxxOverride: process.env.KONJUGATE_CXX } : {});
if (compiler.message) {
    console.log(`  (skipping building FMUs from their sources on import: no C compiler here -- ${compiler.message})`);
    process.exit(0);
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
// An FMU archive changed by `change(files)`, which edits the map of entries (binaries/ taken out by default).
const edited = (archive, change = () => {}) => {
    const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(archive))).filter(([name]) => !name.startsWith('binaries/')));
    change(files);
    return Buffer.from(zipSync(files));
};

const packages = await mkdtemp(join(tmpdir(), 'konjugateFmuSourceImport-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: packages, disabledFmuKeys: [] };
const lines = [];
let version = 0;
const install = async (archive) => installFmuArchive(archive, { directory: packages, version: `1.0.${version++}` });
const build = (installed, extra = {}) => buildInstalledFmu({ fmuDirectory: packages, guid: installed.guid, version: installed.version, engine: builder, sdkPath, compiler, ...extra });

async function runCase(installed, testCase) {
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    const document = referenceHostDocument({ guid: installed.guid, version: installed.version, ports, values: testCase.values, stepSize: testCase.stepSize });
    // The FMU and its binary named in any failure, the engine stopped by a signal included.
    const outcome = await runWithEngine(JSON.stringify(document),
        { targetTime: testCase.stopTime, globalTimeStep: testCase.stepSize, outputInterval: testCase.stepSize, pacing: { mode: 'fastest' } }, options)
        .catch((error) => { throw new Error(`FMI ${ports.fmiVersion} ${ports.name} (${ports.binary}): ${error.message}`); });
    if (!outcome.result) throw new Error(`FMI ${ports.fmiVersion} ${ports.name} (${ports.binary}): ${outcome.error ?? outcome.diagnostics}`);
    return outcome.result.samples;
}

try {
    // 1. Built on import, bit for bit against the shipped binary.
    let compared = 0;
    let nothingShipped = 0;
    const differences = [];
    const ownBinaryRunsHere = async (installed) => (await describeInstalledFmuPorts(packages, installed.guid, installed.version)).about.hasOwnBinary;
    for (const fmiVersion of ['2.0', '3.0']) {
        for (const testCase of referenceCases.cases) {
            const what = `FMI ${fmiVersion} ${testCase.name}`;
            const archive = await referenceFmuArchive(fmiVersion, testCase.name);
            const shipped = await install(archive);
            const sourcesOnly = await install(edited(archive));
            const asked = [];
            const outcome = await build(sourcesOnly, { confirm: async (summary) => { asked.push(summary); return true; } });
            assert.equal(outcome.status, 'built', `${what}: ${outcome.message ?? outcome.status}\n${outcome.log ?? ''}`);
            assert.equal(asked.length, 1, `${what}: asked once before building.`);
            assert.equal(asked[0].banner, compiler.banner);
            const actual = await runCase(sourcesOnly, testCase);
            if (!await ownBinaryRunsHere(shipped)) {
                assert.equal(actual.length, Math.round(testCase.stopTime / testCase.stepSize) + 1, `${what}: the build ran every step.`);
                nothingShipped += 1;
                continue;
            }
            const expected = await runCase(shipped, testCase);
            assert.equal(actual.length, expected.length);
            expected.forEach((sample, index) => sample.states.forEach((state, at) => {
                const value = actual[index].states[at].value;
                compared += 1;
                if (!Object.is(value, state.value)) differences.push({ what, time: sample.time, gap: Math.abs(value - state.value) });
            }));
        }
    }
    if (process.platform === 'darwin' && process.arch === 'arm64') {
        assert.deepEqual(differences, [], 'Built here with clang, every case equals the shipped clang binary bit for bit.');
        lines.push(`${referenceCases.cases.length * 2} Reference FMUs built on import ran bit for bit as their shipped binaries (${compared} values)`);
    } else if (nothingShipped === referenceCases.cases.length * 2) {
        lines.push(`${nothingShipped} Reference FMUs built on import ran; the release has no binary for this computer to compare them with`);
    } else {
        const largest = differences.reduce((most, item) => Math.max(most, item.gap), 0);
        lines.push(`${referenceCases.cases.length * 2 - nothingShipped} Reference FMUs built on import: ${differences.length} of ${compared} values differ from the shipped binaries, largest ${largest}${nothingShipped ? ` (${nothingShipped} more ran, with no shipped binary for this computer to compare with)` : ''}`);
    }

    // 2. The cache.
    const dahlquist = await referenceFmuArchive('3.0', 'Dahlquist');
    const cached = await install(edited(dahlquist));
    const first = await build(cached);
    assert.equal(first.status, 'built');
    const askedAgain = [];
    const second = await build(cached, { confirm: async () => { askedAgain.push(true); return true; } });
    assert.deepEqual([second.status, second.record.key, askedAgain.length], ['cached', first.record.key, 0], 'A second build builds nothing and asks nothing.');
    // Another compiler (the engine asks the compiler its version itself): the same one, updated, says another banner, here a script
    // that says it and runs the compiler; on Windows, where a script is no program, the compiler named by another spelling of its path.
    let updated;
    if (process.platform === 'win32') {
        updated = { ...compiler, compiler: compiler.compiler.toUpperCase() };
    } else {
        updated = { ...compiler, compiler: join(packages, 'updatedCompiler') };
        await writeFile(updated.compiler, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo '${compiler.banner} (updated)'; exit 0; fi\nexec '${compiler.compiler}' "$@"\n`);
        await chmod(updated.compiler, 0o755);
    }
    const changed = await build(cached, { compiler: updated, confirm: async () => { askedAgain.push(true); return true; } });
    assert.equal(changed.status, 'built', 'Another compiler builds again.');
    assert.notEqual(changed.record.key, first.record.key);
    assert.equal(askedAgain.length, 0, 'An archive once confirmed is built again without asking.');
    await writeFile(changed.libraryPath, 'not a library');
    assert.equal(await currentBuildFor(packages, changed.record.archiveSha256), null, 'A corrupted library is not run.');
    assert.equal((await build(cached, { compiler: updated })).status, 'built', 'A corrupted library is built again.');
    await removeBuilds(packages, first.record.archiveSha256);
    const together = await Promise.all([build(cached), build(cached)]);
    assert.deepEqual(together.map((outcome) => outcome.status).sort(), ['built', 'cached'], 'Two builds of one FMU at once build once.');
    lines.push('a kept build is used, a new compiler or a corrupted library builds again, and two builds at once build once');

    // 3. Declined, and refused.
    const feedthrough = await install(edited(await referenceFmuArchive('3.0', 'Feedthrough')));
    assert.equal((await build(feedthrough, { confirm: async () => false })).status, 'declined');
    await assert.rejects(runCase(feedthrough, referenceCases.cases.find((item) => item.name === 'Feedthrough')), /needs to be built from its sources on this computer/);
    // A compiler that does not run: what to install on this computer.
    assert.match((await build(feedthrough, { compiler: { compiler: join(packages, 'noSuchCompiler') } })).message, /^Building this FMU needs (a C compiler|Apple's command line tools)\./);
    const brokenSource = await install(edited(dahlquist, (files) => { files['sources/model.c'] = strToU8('this is not C;\n'); }));
    const broken = await build(brokenSource);
    assert.equal(broken.status, 'failed');
    assert.match(broken.message, /error/i);
    assert.match(broken.log, /Compiling model\.c failed/);
    const describe = (attributes, inside = '') => (files) => {
        files['sources/buildDescription.xml'] = strToU8(`<fmiBuildDescription fmiVersion="3.0"><BuildConfiguration modelIdentifier="Dahlquist"><SourceFileSet language="C99" ${attributes}><SourceFile name="model.c"/>${inside}</SourceFileSet></BuildConfiguration></fmiBuildDescription>`);
    };
    const refusal = async (change) => (await build(await install(edited(dahlquist, change)))).message;
    assert.match(await refusal(describe('compilerOptions="-O2 -fplugin=/tmp/x.so"')), /asks the compiler for -fplugin=\/tmp\/x\.so/);
    assert.match(await refusal((files) => { describe('')(files); files['sources/buildDescription.xml'] = strToU8(strFromU8(files['sources/buildDescription.xml']).replace('</BuildConfiguration>', '<Library name="sundials" external="true"/></BuildConfiguration>')); }), /needs the library sundials/);
    assert.match(await refusal(describe('', '<SourceFile name="../../escape.c"/>')), /not a path inside its sources/);
    if (process.platform !== 'win32') {
        const hanging = join(packages, 'hangingCompiler');
        await writeFile(hanging, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "a compiler that hangs"; exit 0; fi\nsleep 60\n');
        await chmod(hanging, 0o755);
        const slow = await build(await install(edited(dahlquist, (files) => { files['sources/note.txt'] = strToU8('another archive'); })), { compiler: { compiler: hanging, flavor: 'clang', banner: 'a compiler that hangs' }, timeoutSeconds: 1 });
        assert.equal(slow.status, 'failed');
        assert.match(slow.message, /took longer than 1 s/);
    }
    assert.throws(() => inspectFmuArchive(edited(dahlquist, (files) => { delete files['sources/buildDescription.xml']; for (const name of Object.keys(files)) if (name.startsWith('sources/')) delete files[name]; })), /there is nothing to load/);
    lines.push('declining builds nothing and the run says it needs building; no compiler, a compile error, a disallowed flag, a library, a path out of sources/ and the time limit are refused in words');

    // 4. Nothing the project keeps changes.
    const kept = await install(edited(await referenceFmuArchive('2.0', 'VanDerPol')));
    const folderHash = async () => {
        const folder = join(packages, 'fmus', kept.guid, kept.version);
        const entries = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath ?? entry.path, entry.name)).sort();
        const hash = createHash('sha256');
        for (const path of entries) hash.update(relative(folder, path)).update(await readFile(path));
        return hash.digest('hex');
    };
    const project = async () => {
        const archive = await installedFmuArchive(packages, kept.guid, kept.version);
        return sha256(await encodeProjectFile(JSON.stringify({ format: 'konjugate', version: 1, nodes: [], edges: [] }), { attachments: [{ kind: 'fmu', name: archive.sha256, buffer: archive.buffer }] }));
    };
    const before = [await folderHash(), await project()];
    assert.equal((await build(kept)).status, 'built');
    assert.deepEqual([await folderHash(), await project()], before, 'The installed FMU and the project are the same bytes after a build.');
    await uninstallFmu({ directory: packages, guid: kept.guid, version: kept.version });
    lines.push('the installed FMU and a project keeping it are byte-identical before and after a build');

    // 5. On request, in place of its own binary; saved with this computer's binary; cleared.
    const vanDerPol = referenceCases.cases.find((item) => item.name === 'VanDerPol');
    const ownArchive = await referenceFmuArchive('3.0', 'VanDerPol');
    const own = await install(ownArchive);
    if (!await ownBinaryRunsHere(own)) {
        console.log(`  (skipping building on request in place of an FMU's own binary, and saving an FMU with this computer's binary: the Reference FMUs ${referenceCases.release} have no binary of their own for this computer)`);
    } else {
        const shippedRun = await runCase(own, vanDerPol);
        const same = (one, two) => one.length === two.length && one.every((sample, index) => sample.states.every((state, at) => Object.is(state.value, two[index].states[at].value)));
        const requested = await build(own, { prefer: true, confirm: async (summary) => { assert.equal(summary.hasOwnBinary, true); return true; } });
        assert.equal(requested.status, 'built');
        const preferredPorts = await describeInstalledFmuPorts(packages, own.guid, own.version);
        assert.match(preferredPorts.binary, /Runs the build of its sources made on this computer .*, in place of its own binary\./);
        assert.deepEqual([preferredPorts.about.hasOwnBinary, Boolean(preferredPorts.about.built), preferredPorts.about.buildKept], [true, true, true]);
        const builtRun = await runCase(own, vanDerPol);
        if (process.platform === 'darwin' && process.arch === 'arm64') assert.ok(same(builtRun, shippedRun), 'Its build runs as its own binary, bit for bit.');
        await setBuildPreferred(packages, requested.record.archiveSha256, false);
        const ownAgain = await describeInstalledFmuPorts(packages, own.guid, own.version);
        assert.deepEqual([Boolean(ownAgain.about.built), ownAgain.about.buildKept], [false, true], 'Use its own binary keeps the build.');
        assert.doesNotMatch(ownAgain.binary, /build of its sources/);
        assert.ok(same(await runCase(own, vanDerPol), shippedRun));

        const sourcesFirst = await install(edited(ownArchive));
        assert.equal(await fmuWithThisComputersBinary(packages, sourcesFirst.guid, sourcesFirst.version), null, 'Nothing to save before it is built.');
        assert.equal((await build(sourcesFirst)).status, 'built');
        const saved = await fmuWithThisComputersBinary(packages, sourcesFirst.guid, sourcesFirst.version);
        const savedEntries = Object.keys(unzipSync(new Uint8Array(saved.buffer)));
        assert.ok(savedEntries.some((name) => name.startsWith(`binaries/${saved.directory}/`)), 'The saved FMU carries this computer\'s binary.');
        assert.ok(savedEntries.includes('sources/buildDescription.xml'), 'and its sources, as it came.');
        await removeBuilds(packages);
        assert.deepEqual(await buildsKept(packages), { count: 0, bytes: 0 }, 'Clear FMU builds leaves none.');
        const savedInstalled = await install(saved.buffer);
        const savedPorts = await describeInstalledFmuPorts(packages, savedInstalled.guid, savedInstalled.version);
        assert.deepEqual([savedPorts.about.runsHere, savedPorts.about.hasOwnBinary, Boolean(savedPorts.about.built)], [true, true, false], 'The saved FMU runs here on its own binary.');
        const savedRun = await runCase(savedInstalled, vanDerPol);
        if (process.platform === 'darwin' && process.arch === 'arm64') assert.ok(same(savedRun, shippedRun), 'The saved FMU runs as the shipped one, bit for bit.');
        lines.push('built on request it runs in place of its own binary until Use its own binary; saved with this computer\'s binary it runs with no build; Clear FMU builds leaves none');
    }

    // 6. A source-only Model Exchange FMU.
    lines.push(await sourceOnlyModelExchange());
    lines.push(await twoIdentifiers());

    console.log(`✓ Source FMU import: ${lines.join('; ')}.`);
} finally {
    await rm(packages, { recursive: true, force: true });
}

// Section 6: the FMU offering Model Exchange only, as `edited` makes it with <CoSimulation> taken out too; its run under Euler.
async function sourceOnlyModelExchange() {
    const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
    const fmpy = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures', 'modelExchange', 'fmpyModelExchange.json'), 'utf8'));
    const withoutCoSimulation = (files) => {
        files['modelDescription.xml'] = strToU8(strFromU8(files['modelDescription.xml']).replace(/<CoSimulation[^>]*?\/>|<CoSimulation[\s\S]*?<\/CoSimulation>/, ''));
    };
    const runExchange = async (installed) => {
        const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
        let id = 100;
        const built = fmiNodeFromPorts({ title: ports.name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => id++, fmuInterface: 'modelExchange' });
        const node = { id: 1, name: ports.name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: [], providerApiVersion: 1 } };
        const document = { format: 'konjugate', version: 1, metadata: { projectName: `Model Exchange ${ports.name}` }, requires: ['fmiModelExchange'], nodes: [node], edges: [], runConfigurations: [], activeRunConfigurationId: null };
        const outcome = await runWithEngine(JSON.stringify(document), { targetTime: 2, globalTimeStep: 2 ** -10, outputInterval: 0.125, pacing: { mode: 'fastest' } }, options);
        if (!outcome.result) throw new Error(`FMI ${ports.fmiVersion} ${ports.name} in Model Exchange (${ports.binary}): ${outcome.error ?? outcome.diagnostics}`);
        return { ports, node, samples: outcome.result.samples };
    };
    let compared = 0;
    const differences = [];
    for (const fmiVersion of ['2.0', '3.0']) {
        for (const name of ['Dahlquist', 'VanDerPol']) {
            const what = `FMI ${fmiVersion} ${name} (Model Exchange only, sources only)`;
            const archive = await referenceFmuArchive(fmiVersion, name);
            const sourceOnly = edited(archive, withoutCoSimulation);
            const inspected = inspectFmuArchive(sourceOnly);
            assert.equal(inspected.description.coSimulation, undefined, `${what}: offers Model Exchange only.`);
            assert.deepEqual([inspected.platforms, inspected.build?.fmuInterface, inspected.build?.from, inspected.build?.problems], [[], 'modelExchange', fmiVersion === '2.0' ? 'sourceFiles' : 'buildDescription', []], `${what}: Konjugate can build it.`);
            const installed = await install(sourceOnly);
            const outcome = await build(installed);
            assert.equal(outcome.status, 'built', `${what}: ${outcome.message ?? outcome.status}\n${outcome.log ?? ''}`);
            assert.equal(outcome.record.modelIdentifier, inspected.description.modelExchange.modelIdentifier);
            const { ports, node, samples } = await runExchange(installed);
            assert.deepEqual(ports.interfaces, ['modelExchange'], `${what}: its node runs Model Exchange.`);
            assert.match(ports.binary, /build of its sources/, `${what}: runs the build made here (${ports.binary}).`);
            assert.equal(samples.length, 17, `${what}: 17 samples.`);
            const stateId = (key) => node.implementation.states.find((entry) => entry.key === key).stateId;
            const continuous = ports.modelExchange.continuousStates;
            if (appleSilicon) {
                const expected = fmpy.runs.find((entry) => entry.name === `${name}${fmiVersion[0]}` && entry.solver === 'euler');
                for (const state of continuous) {
                    samples.forEach((sample, index) => {
                        const value = sample.states.find((entry) => entry.stateId === stateId(state.key)).value;
                        compared += 1;
                        assert.ok(Object.is(value, expected.values[state.name][index]), `${what}: ${state.name} at t = ${sample.time} is ${value} built here, ${expected.values[state.name][index]} in FMPy's Euler of the shipped binary.`);
                    });
                }
                continue;
            }
            const shipped = await install(archive);
            if (!(await describeInstalledFmuPorts(packages, shipped.guid, shipped.version)).about.hasOwnBinary) continue;
            const expected = await runExchange(shipped);
            const shippedStateId = (key) => expected.node.implementation.states.find((entry) => entry.key === key).stateId;
            for (const state of continuous) {
                samples.forEach((sample, index) => {
                    const value = sample.states.find((entry) => entry.stateId === stateId(state.key)).value;
                    const other = expected.samples[index].states.find((entry) => entry.stateId === shippedStateId(state.key)).value;
                    compared += 1;
                    if (!Object.is(value, other)) differences.push({ what, gap: Math.abs(value - other) });
                });
            }
        }
    }
    if (appleSilicon) return `4 source-only Model Exchange FMUs (FMI 2.0 and 3.0) built by their Model Exchange identifier ran integrated by Konjugate equal to FMPy's Euler of the shipped binaries to the bit (${compared} values)`;
    const largest = differences.reduce((most, item) => Math.max(most, item.gap), 0);
    return `4 source-only Model Exchange FMUs built and ran integrated by Konjugate; ${differences.length} of ${compared} values differ from the shipped binaries' Model Exchange runs${differences.length ? `, largest ${largest}` : ''}`;
}

// 7. An FMU whose interfaces name different identifiers, with only its sources (Dahlquist, FMI 2.0, its Model Exchange identifier renamed
// DahlquistExchange): built on import for Co-Simulation (named Dahlquist), it runs as a Co-Simulation node; a Model Exchange node does not
// run that build but asks for its own, built named DahlquistExchange and kept beside it; then both run, each its own build: the
// Co-Simulation node as the shipped binary does, the Model Exchange node as FMPy's Euler of the shipped binary (Apple Silicon), to the bit.
async function twoIdentifiers() {
    const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
    const what = 'FMI 2.0 Dahlquist with a Model Exchange identifier of its own, sources only';
    const archive = await referenceFmuArchive('2.0', 'Dahlquist');
    const twin = edited(archive, (files) => {
        files['modelDescription.xml'] = strToU8(strFromU8(files['modelDescription.xml']).replace(/(<ModelExchange[^>]*modelIdentifier=")Dahlquist"/, '$1DahlquistExchange"'));
    });
    assert.match(strFromU8(unzipSync(new Uint8Array(twin))['modelDescription.xml']), /<ModelExchange[^>]*modelIdentifier="DahlquistExchange"/);
    const installed = await install(twin);
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    const nodeFor = (fmuInterface) => {
        let id = 100;
        const built = fmiNodeFromPorts({ title: ports.name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => id++, fmuInterface });
        return { id: 1, name: ports.name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: [], providerApiVersion: 1 } };
    };
    const documentFor = (node) => ({ format: 'konjugate', version: 1, metadata: { projectName: 'Twin' }, requires: node.implementation.interface === 'modelExchange' ? ['fmiModelExchange'] : [], nodes: [node], edges: [], runConfigurations: [], activeRunConfigurationId: null });
    const settings = { targetTime: 2, globalTimeStep: 2 ** -10, outputInterval: 0.125, pacing: { mode: 'fastest' } };
    const runNode = async (node) => {
        const outcome = await runWithEngine(JSON.stringify(documentFor(node)), settings, options).catch((error) => ({ error: error.message }));
        return outcome.result ? outcome.result.samples : { error: String(outcome.error ?? outcome.diagnostics) };
    };
    const xOf = (node, samples) => {
        const stateId = node.implementation.states?.find((entry) => entry.key === 'x')?.stateId ?? node.implementation.outputs.find((entry) => entry.key === 'x').stateId;
        return samples.map((sample) => sample.states.find((entry) => entry.stateId === stateId).value);
    };

    const asCoSimulation = await build(installed);
    assert.equal(asCoSimulation.status, 'built', `${what}: ${asCoSimulation.message ?? ''}\n${asCoSimulation.log ?? ''}`);
    assert.equal(asCoSimulation.record.modelIdentifier, 'Dahlquist');
    const exchange = nodeFor('modelExchange');
    const refused = await runNode(exchange);
    assert.match(refused.error ?? '', /built from its sources|build/i, `${what}: the Model Exchange node does not run the Co-Simulation build (${JSON.stringify(refused).slice(0, 200)}).`);
    assert.deepEqual((await describeInstalledFmuPorts(packages, installed.guid, installed.version)).about.byInterface,
        { coSimulation: { runsHere: true, buildable: true }, modelExchange: { runsHere: false, buildable: true } });
    let asked = 0;
    const asExchange = await build(installed, { fmuInterface: 'modelExchange', confirm: async () => { asked += 1; return true; } });
    assert.equal(asExchange.status, 'built', `${what}: ${asExchange.message ?? ''}\n${asExchange.log ?? ''}`);
    assert.equal(asExchange.record.modelIdentifier, 'DahlquistExchange');
    assert.equal(asked, 0, `${what}: an archive confirmed once is not asked about again.`);
    assert.notEqual(asExchange.record.key, asCoSimulation.record.key);

    const coSimulation = nodeFor('coSimulation');
    const csSamples = await runNode(coSimulation);
    const meSamples = await runNode(exchange);
    for (const [label, samples] of [['Co-Simulation', csSamples], ['Model Exchange', meSamples]]) assert.ok(Array.isArray(samples), `${what} in ${label}: ${samples.error}`);
    const shipped = await install(archive);
    let compared = 0;
    if ((await describeInstalledFmuPorts(packages, shipped.guid, shipped.version)).about.hasOwnBinary) {
        const shippedPorts = await describeInstalledFmuPorts(packages, shipped.guid, shipped.version);
        let id = 100;
        const built = fmiNodeFromPorts({ title: 'Shipped', states: [] }, { guid: shipped.guid, version: shipped.version, ports: shippedPorts, newId: () => id++, fmuInterface: 'coSimulation' });
        const shippedNode = { id: 1, name: 'Shipped', states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: [], providerApiVersion: 1 } };
        const expected = xOf(shippedNode, await runNode(shippedNode));
        xOf(coSimulation, csSamples).forEach((value, index) => {
            compared += 1;
            // Bit for bit where the build and the shipped binary are both clang on Apple Silicon; elsewhere a compiler may round a
            // multiply-add once where the shipped binary rounded twice, as for the Reference FMUs above.
            const same = appleSilicon ? Object.is(value, expected[index]) : Math.abs(value - expected[index]) <= 1e-12 * Math.max(1, Math.abs(expected[index]));
            assert.ok(same, `${what} in Co-Simulation: x at sample ${index} is ${value}, the shipped binary's ${expected[index]}.`);
        });
    }
    if (appleSilicon) {
        const fmpy = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures', 'modelExchange', 'fmpyModelExchange.json'), 'utf8')).runs.find((entry) => entry.name === 'Dahlquist2' && entry.solver === 'euler');
        xOf(exchange, meSamples).forEach((value, index) => {
            compared += 1;
            assert.ok(Object.is(value, fmpy.values.x[index]), `${what} in Model Exchange: x at sample ${index} is ${value}, FMPy's Euler ${fmpy.values.x[index]}.`);
        });
    }
    return `an FMU whose interfaces name different identifiers built for each on demand (one confirmation), each node running its own interface's build${compared ? `, ${appleSilicon ? 'equal to the shipped binary and to FMPy\'s Euler to the bit' : 'within 1e-12 of the shipped binary'} (${compared} values)` : ''}`;
}
