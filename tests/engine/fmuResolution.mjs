/* Copyright © 2027 Zenin Easa Panthakkalakath */

// FMU resolution in the engine (docs/proposals/engineCommandLine.md, stage 5; engine/src/fmuResolution.cpp):
//   - the engine resolves an FMU node to the very text the app's JavaScript resolver gave (tests/engine/fixtures/fmiResolverReference.mjs,
//     src/fmiResolver.mjs as it was), for the kept PID controller, with its bindings transformed, for every FMI 2.0 and 3.0 Reference FMU in
//     Co-Simulation and in Model Exchange, and for the hand-written Model Exchange Lag; where the app refused, the engine refuses with the
//     same code and the same sentence;
//   - a node in use as its fitted version is left as it is, its FMU not looked for (the one difference from the app's resolver, on purpose);
//   - describeFmu gives what the app's describeInstalledFmuPorts gave, for an installed FMU and for its archive alike;
//   - --no-fmus refuses any project with an FMU node; --build-fmus builds an FMU that has only its sources into the cache, once, and runs it; a project's
//     kept FMU that is not the one its node names is refused;
//   - the library is read and never written: every file in it is the same, byte for byte, after all of that.
//
//   node tests/engine/fmuResolution.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
process.env.KONJUGATE_ENGINE_PATH = executable;

const root = join(import.meta.dirname, '..', '..');
const { installFmuArchive } = await import('../../src/fmuPackage.mjs');
const { describeInstalledFmuPorts } = await import('../../src/fmuDescription.mjs');
const { fmiNodeFromPorts } = await import('../../src/nodeProgram.mjs');
const { decodeProjectBundle, encodeProjectFile } = await import('../../src/projectFile.mjs');
const reference = await import('./fixtures/fmiResolverReference.mjs');
const { resolveInstalledFmus } = await import('../fmuEngineResolver.mjs');
const { referenceCases, referenceFmuArchive, referenceHostDocument } = await import('./fixtures/referenceFmuFidelity.mjs');
const { installLagFmu } = await import('./fixtures/modelExchange/lagFixture.mjs');

const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuResolution-'));
const library = join(directory, 'library');
const cache = join(directory, 'cache');

function engine(args, environment = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { env: { ...process.env, ...environment }, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
}

// Every file under a folder with its SHA-256.
async function fingerprint(folder) {
    const files = {};
    for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        files[path] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
    return files;
}

// What a resolver makes of a model: its text, or its refusal's code and sentence.
const outcome = async (resolving) => {
    try {
        return { text: JSON.stringify(JSON.parse(await resolving())) };
    } catch (error) {
        assert.ok(error.code, `A refusal has a code: ${error.stack}`);
        return { code: error.code, message: error.message };
    }
};

let compared = 0;
let refusedAlike = 0;
async function sameAsApp(name, document) {
    const text = JSON.stringify(document);
    const app = await outcome(() => reference.resolveInstalledFmus(text, { fmuDirectory: library }));
    const ours = await outcome(() => resolveInstalledFmus(text, { fmuDirectory: library, cache }));
    assert.deepEqual(ours, app, `${name}: the engine resolves it otherwise than the app did.`);
    compared += 1;
    if (app.code) refusedAlike += 1;
    return app;
}

const requiresFor = (fmuInterface) => (fmuInterface === 'modelExchange' ? ['fmiModelExchange'] : []);
function nodeFor(ports, installed, fmuInterface, id = 1) {
    let next = 100 * id;
    const built = fmiNodeFromPorts({ title: ports.name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => next++, fmuInterface });
    return { id, name: `${ports.name} ${id}`, states: built.states, sourceTerms: [], implementation: built.implementation };
}
const documentOf = (nodes, fmuInterface) => ({ format: 'konjugate', version: 1, requires: requiresFor(fmuInterface), nodes, edges: [] });

try {
    // ---- The PID controller, linked from the library -----------------------------------------------------------------------------------
    const pidArchive = await readFile(join(root, 'examples', 'pidController', 'PidController.fmu'));
    const pid = await installFmuArchive(pidArchive, { directory: library });
    const pidPorts = await describeInstalledFmuPorts(library, pid.guid, pid.version, { cache });
    assert.deepEqual(pidPorts, await reference.describeInstalledFmuPorts(library, pid.guid, pid.version), 'describeFmu gives what the app described.');
    const heatedRoomPid = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
    const linked = JSON.parse(heatedRoomPid.content);
    linked.requires = (linked.requires ?? []).filter((entry) => entry !== 'fmuAttachments');
    for (const node of linked.nodes) {
        if (node.implementation?.kind === 'fmi') delete node.implementation.fmuSha256;
    }
    await sameAsApp('HeatedRoomPid', linked);
    // Its bindings transformed, linearly and by a map, and one set to a value.
    const pidNode = linked.nodes.find((node) => node.implementation?.kind === 'fmi');
    for (const transform of [{ factor: 2, offset: -1, from: 'linear' }, { map: [[0, 0], [1, 10]], from: 'map' }]) {
        const transformed = structuredClone(linked);
        const node = transformed.nodes.find((each) => each.id === pidNode.id);
        node.implementation.bindings = node.implementation.bindings.map((binding, index) => (index === 0 ? { ...binding, transform } : binding));
        await sameAsApp(`HeatedRoomPid, its first binding transformed (${transform.from})`, transformed);
    }
    const valued = structuredClone(linked);
    const valuedNode = valued.nodes.find((each) => each.id === pidNode.id);
    valuedNode.implementation.bindings = valuedNode.implementation.bindings.map((binding, index) => (index === 0 ? { key: binding.key, kind: 'value', value: 20 } : binding));
    await sameAsApp('HeatedRoomPid, its first input a value', valued);

    // ---- The Reference FMUs, in each interface they offer ----------------------------------------------------------------------------
    for (const fmiVersion of ['2.0', '3.0']) {
        for (const testCase of referenceCases.cases) {
            const archive = await referenceFmuArchive(fmiVersion, testCase.name).catch(() => null);
            if (!archive) continue;
            const installed = await installFmuArchive(Buffer.from(archive), { directory: library, version: `${referenceCases.release}-${fmiVersion}`, overwrite: true });
            const ports = await describeInstalledFmuPorts(library, installed.guid, installed.version, { cache });
            assert.deepEqual(ports, await reference.describeInstalledFmuPorts(library, installed.guid, installed.version), `${fmiVersion}/${testCase.name}: described otherwise.`);
            await sameAsApp(`${fmiVersion}/${testCase.name}`, referenceHostDocument({ guid: installed.guid, version: installed.version, ports, values: testCase.values, stepSize: testCase.stepSize }));
            for (const fmuInterface of ports.interfaces ?? []) {
                await sameAsApp(`${fmiVersion}/${testCase.name} (${fmuInterface})`, documentOf([nodeFor(ports, installed, fmuInterface)], fmuInterface));
            }
        }
    }

    // ---- Model Exchange: the Lag FMU, plain, with directional derivatives, and with an event indicator --------------------------------
    for (const variant of [{}, { directional: true }, { chatter: true }, { second: true }]) {
        const { installed, ports } = await installLagFmu(library, directory, variant);
        await sameAsApp(`Lag ${JSON.stringify(variant)}`, documentOf([nodeFor(ports, installed, 'modelExchange')], 'modelExchange'));
    }

    // ---- Refusals, the same as the app's ------------------------------------------------------------------------------------------------
    const pidOnly = (change) => {
        const document = structuredClone(linked);
        change(document.nodes.find((each) => each.id === pidNode.id).implementation, document);
        return document;
    };
    const refusals = [
        ['not installed', pidOnly((implementation) => { implementation.fmuVersion = '0.0.1'; }), 'FMU_NOT_INSTALLED'],
        ['a malformed reference', pidOnly((implementation) => { implementation.fmuId = ''; }), 'FMU_REFERENCE_INVALID'],
        ['an unknown binding', pidOnly((implementation) => { implementation.bindings.push({ key: 'noSuchInput', kind: 'value', value: 1 }); }), 'FMU_BINDING_UNKNOWN'],
        ['a binding given twice', pidOnly((implementation) => { implementation.bindings.push({ ...implementation.bindings[0] }); }), 'FMU_BINDING_DUPLICATE'],
        ['an output left out', pidOnly((implementation) => { implementation.outputs = []; }), 'FMU_OUTPUT_MISSING'],
        ['an unknown output', pidOnly((implementation) => { implementation.outputs.push({ key: 'noSuchOutput', stateId: 1 }); }), 'FMU_OUTPUT_UNKNOWN'],
        ['a malformed transform', pidOnly((implementation) => { implementation.bindings[0].transform = { from: 'linear', factor: 'two' }; }), 'FMU_TRANSFORM_INVALID'],
        ['a value that is not a number', pidOnly((implementation) => { implementation.bindings[0] = { key: implementation.bindings[0].key, kind: 'value', value: 'warm' }; }), 'FMU_VALUE_INVALID']
    ];
    for (const [name, document, code] of refusals) {
        const app = await sameAsApp(name, document);
        assert.equal(app.code, code, `${name}: the app refused it with ${app.code}.`);
    }
    // An FMU that may be loaded once per process, twice in a model.
    const onceFiles = unzipSync(new Uint8Array(pidArchive));
    onceFiles['modelDescription.xml'] = new TextEncoder().encode(new TextDecoder().decode(onceFiles['modelDescription.xml']).replace('canBeInstantiatedOnlyOncePerProcess="false"', 'canBeInstantiatedOnlyOncePerProcess="true"'));
    const once = await installFmuArchive(Buffer.from(zipSync(onceFiles)), { directory: library, version: '7.0.0' });
    const twice = structuredClone(linked);
    const first = twice.nodes.find((each) => each.id === pidNode.id);
    first.implementation.fmuVersion = once.version;
    twice.nodes.push({ ...structuredClone(first), id: 9001, name: 'A second controller' });
    assert.equal((await sameAsApp('once per process, twice', twice)).code, 'FMU_ONCE_PER_PROCESS');
    // Only its sources: to be built here.
    const sourcesOnly = Buffer.from(zipSync(Object.fromEntries(Object.entries(unzipSync(new Uint8Array(pidArchive))).filter(([name]) => !name.startsWith('binaries/')))));
    const fromSources = await installFmuArchive(sourcesOnly, { directory: library, version: '8.0.0' });
    const toBuild = pidOnly((implementation) => { implementation.fmuVersion = fromSources.version; });
    assert.equal((await sameAsApp('only its sources', toBuild)).code, 'FMU_NEEDS_BUILD');
    // A switched-off FMU node is not looked for, in the app as in the engine.
    const switchedOff = pidOnly((implementation, document) => { implementation.fmuVersion = '0.0.1'; document.nodes.find((each) => each.id === pidNode.id).enabled = false; });
    assert.equal((await sameAsApp('switched off, not installed', switchedOff)).code, undefined);

    // In use as its fitted version, a node runs its fitted equations, not its FMU: the engine leaves it as it is, its FMU not looked for (the
    // app's resolver resolved it all the same, and refused it when the FMU was missing; the engine on its own, the plugins and the web
    // edition never did).
    const fitted = { use: 'fitted', inputs: [{ key: pidNode.implementation.bindings[0].key, unit: '' }], outputs: pidNode.implementation.outputs.map(({ key }) => ({ key, unit: '', equation: { latex: '0', mathJson: 0 } })) };
    for (const version of [pid.version, '0.0.1']) {
        const inUse = pidOnly((implementation) => { implementation.fmuVersion = version; implementation.fitted = fitted; });
        const left = JSON.parse(await resolveInstalledFmus(JSON.stringify(inUse), { fmuDirectory: library, cache }));
        assert.deepEqual(left.nodes.find((each) => each.id === pidNode.id).implementation, inUse.nodes.find((each) => each.id === pidNode.id).implementation,
            `A node in use as its fitted version is left as it is (FMU version ${version}).`);
    }

    const untouched = await fingerprint(library);

    // ---- --no-fmus ------------------------------------------------------------------------------------------------------------------------
    await assert.rejects(resolveInstalledFmus(JSON.stringify(linked), { fmuDirectory: library, cache, noFmus: true }),
        (error) => error.code === 'FMU_NOT_ALLOWED' && error.key === 'fmiResolver.notAllowed');
    await assert.rejects(resolveInstalledFmus(JSON.stringify(switchedOff), { fmuDirectory: library, cache, noFmus: true }),
        (error) => error.code === 'FMU_NOT_ALLOWED', '--no-fmus refuses any project with an FMU, one switched off too.');
    assert.ok(JSON.parse(await resolveInstalledFmus(JSON.stringify(documentOf([{ id: 1, name: 'Plain', states: [], sourceTerms: [] }])), { fmuDirectory: library, cache, noFmus: true })),
        '--no-fmus leaves a project without FMUs alone.');

    // ---- --build-fmus: built into the cache once, then found there -----------------------------------------------------------------------
    const built = JSON.parse(await resolveInstalledFmus(JSON.stringify(toBuild), { fmuDirectory: library, cache, buildFmus: true }));
    const builtSource = JSON.stringify(built.nodes.find((each) => each.id === pidNode.id).implementation);
    assert.ok(builtSource.includes(join(cache, 'fmuBuilds')), 'The build is the cache\'s.');
    const records = (await readdir(join(cache, 'fmuBuilds'), { withFileTypes: true })).filter((entry) => entry.isDirectory() && /^[0-9a-f]{64}$/.test(entry.name));
    assert.equal(records.length, 1, 'One build.');
    const record = join(cache, 'fmuBuilds', records[0].name, 'build.json');
    const builtAt = (await stat(record)).mtimeMs;
    // Found there without --build-fmus, and not built again.
    const again = JSON.parse(await resolveInstalledFmus(JSON.stringify(toBuild), { fmuDirectory: library, cache }));
    assert.equal(JSON.stringify(again.nodes.find((each) => each.id === pidNode.id).implementation), builtSource);
    assert.equal((await stat(record)).mtimeMs, builtAt, 'A build is made once.');
    // And run: the room the controller it built heats ends near its setpoint.
    const projectPath = join(directory, 'fromSources.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify(toBuild)));
    const csvPath = join(directory, 'fromSources.csv');
    const run = await engine(['run', projectPath, '--target-time', '14400', '--output-csv', csvPath, '--library', library, '--cache', cache]);
    assert.equal(run.code, 0, run.stderr);
    const [header, ...rows] = (await readFile(csvPath, 'utf8')).trim().split('\n').map((line) => line.split(','));
    const room = header.indexOf('Room — Temperature (degC)');
    assert.ok(room > 0 && Math.abs(Number(rows.at(-1)[room]) - 21) < 0.1, `The room ends at ${rows.at(-1)[room]} °C.`);

    // ---- A kept FMU that is not the one its node names ---------------------------------------------------------------------------------
    const mismatched = JSON.parse(heatedRoomPid.content);
    mismatched.nodes.find((each) => each.implementation?.kind === 'fmi').implementation.fmuId = 'someone-else';
    const mismatchedPath = join(directory, 'mismatched.kjt');
    await writeFile(mismatchedPath, await encodeProjectFile(JSON.stringify(mismatched), { attachments: heatedRoomPid.attachments }));
    const mismatch = await engine(['validate', mismatchedPath, '--library', library, '--cache', cache]);
    assert.equal(mismatch.code, 3, mismatch.stderr);
    assert.match(mismatch.stderr, /^FMU_ATTACHMENT_MISMATCH: /);

    // ---- describeFmu: an archive, and the folder it is installed in, alike -------------------------------------------------------------
    const fromArchive = await engine(['describeFmu', join(root, 'examples', 'pidController', 'PidController.fmu'), '--library', library, '--cache', cache]);
    const fromFolder = await engine(['describeFmu', pid.installPath, '--library', library, '--cache', cache]);
    assert.equal(fromArchive.code, 0, fromArchive.stderr);
    assert.equal(fromFolder.code, 0, fromFolder.stderr);
    assert.deepEqual(JSON.parse(fromArchive.stdout), JSON.parse(fromFolder.stdout), 'An archive is described as its installed folder.');
    const nothing = await engine(['describeFmu', join(directory, 'nothing here')]);
    assert.equal(nothing.code, 3);
    assert.match(nothing.stderr, /^FMU_NOT_INSTALLED: /);
    const notAnArchive = join(directory, 'notAnArchive.fmu');
    await writeFile(notAnArchive, 'not a zip');
    assert.match((await engine(['describeFmu', notAnArchive])).stderr, /^FMU_ARCHIVE_INVALID: /);
    assert.equal((await engine(['describeFmu'])).code, 64);

    // ---- The library, as it was ----------------------------------------------------------------------------------------------------------
    assert.deepEqual(await fingerprint(library), untouched, 'The engine wrote nothing in the library.');

    console.log(`✓ FMU resolution in the engine: ${compared} models resolved as the app resolved them (${refusedAlike} refused with the app's code and sentence); describeFmu as the app described; --no-fmus, --build-fmus (built once, in the cache) and a mismatched kept FMU; the library left as it was.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
