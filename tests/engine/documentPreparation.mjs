/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The engine prepares a project as the app prepared it (docs/proposals/engineCommandLine.md, stage 2): `konjugateEngine prepare` writes
// the document it runs, and it is, to the byte, what the app's JavaScript made of it before the engine did it (src/main.mjs and the
// renderer's documentForEngine as they were: withArrayLiveLinked, applyRootPortSignals, executionProjectDocument, engineDocument):
//   - for every project file in the repository (the examples, the benchmarks and the test fixtures);
//   - for subsystems and components: nested, settling with a limit, solving their rings, with exposed parameters and keys to a definition;
//   - for relationship groups, and for relationship arrays unpacked, packed and held, with members changed, detached or deleted, with a
//     live parameter of their own, in components and across them;
//   - for port signals (a constant, a schedule, ones that cannot be used) and for algebraic states not yet marked;
//   - for a model the app hands over in chunks (form 3), and for one already prepared, which is as it was;
//   - and the model the engine runs is the one it is given prepared: its validation report for the project as it is equals, to the byte,
//     the one for the text the app prepared, for every project file and every model made here; one whose plugin is not installed in the
//     (empty) library it is given is refused, by the code the app's resolver refused it with (stage 3).
//
//   node tests/engine/documentPreparation.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveInstalledPlugins } from '../../src/pluginResolver.mjs';
import { applyRootPortSignals, exposeParameter, migrateLegacySubsystems, rootPortRequires, setRootPortSignal } from '../../src/components.mjs';
import { engineDocument } from '../../src/edgeGroups.mjs';
import { decodeProjectBundle, encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';
import { heldRelationshipArrays, packRelationshipArrays, withArrayLiveLinked } from '../../src/relationshipArrays.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { projectFilesIn } from '../fixtures/roundTripSaves.mjs';
import { arrayModels, conductionGroup, diffusionArray } from '../fixtures/relationshipArrayModels.mjs';
import { diodeClamp, fourBar, rlcCircuit, robertsonDae } from './fixtures/algebraicModels.mjs';
import { portsDocument } from './fixtures/fmuPortsFixture.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'konjugateDocumentPreparation-'));
// An empty library of plugins, so nothing of this computer's Konjugate is read.
const library = join(directory, 'library');
await mkdir(library);

// The app's preparation as it was.
const preparedByApp = (text) => JSON.stringify(engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(JSON.parse(text))))));

function engine(args) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        delete env.KONJUGATE_PASSWORD;
        delete env.KONJUGATE_CLI_LAUNCHER;
        const child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stderr }));
    });
}

let made = 0;
async function preparedByEngine(path) {
    const output = join(directory, `prepared${++made}.json`);
    const { code, stderr } = await engine(['prepare', path, '--output', output]);
    assert.equal(code, 0, `${path}: ${stderr}`);
    return readFile(output, 'utf8');
}

function firstDifference(a, b) {
    let at = 0;
    while (at < a.length && a[at] === b[at]) at += 1;
    return `at ${at}: engine …${a.slice(Math.max(0, at - 120), at + 120)}… app …${b.slice(Math.max(0, at - 120), at + 120)}…`;
}

// The engine's validation report (the protobuf the app reads) for a project file, or the plugin refusal it stops with.
async function validationReport(path) {
    const report = join(directory, `report${++made}.bin`);
    const { code, stderr } = await engine(['validate', path, '--report', report, '--library', library]);
    const refusal = /^(PLUGIN_[A-Z_]+): /.exec(stderr);
    // A plugin refusal is the project's (invalid input, 3), as docs/engineCli.md says, on the lower-level command line too.
    if (code === 3 && refusal) return { refused: refusal[1] };
    assert.ok(code === 0 || code === 2, `${path}: ${stderr}`);
    return readFile(report);
}

// The report for the project as it is, prepared in the engine, and for the text the app prepared, which the engine reads as it is. A
// project whose plugins the library does not have is refused as the app's resolver refused it (src/pluginResolver.mjs).
let refusedForPlugins = 0;
async function sameValidation(name, path, appText) {
    const preparedPath = join(directory, `appPrepared${++made}.kjt`);
    await writeFile(preparedPath, await encodeEngineInput(appText));
    const [asItIs, asPrepared] = await Promise.all([validationReport(path), validationReport(preparedPath)]);
    if (asItIs.refused) {
        await assert.rejects(resolveInstalledPlugins(appText, { pluginDirectory: library }), (error) => error.code === asItIs.refused,
            `${name}: the engine refuses its plugin with ${asItIs.refused}, as the app's resolver did.`);
        assert.equal(asPrepared.refused, asItIs.refused, `${name}: the text the app prepared is refused alike.`);
        refusedForPlugins += 1;
        return;
    }
    assert.ok(asItIs.equals(asPrepared), `${name}: the engine validates the project it prepared differently from the text the app prepared.`);
}

async function compare(name, text, encoded) {
    const path = join(directory, `model${++made}.kjt`);
    await writeFile(path, encoded ?? await encodeProjectFile(text));
    const engineText = await preparedByEngine(path);
    const appText = preparedByApp(text);
    if (engineText !== appText) assert.fail(`${name}: the engine's prepared document differs from the app's ${firstDifference(engineText, appText)}`);
    await sameValidation(name, path, appText);
    return engineText !== text;
}

async function pooled(items, work, width = 8) {
    let next = 0;
    await Promise.all(Array.from({ length: width }, async () => {
        while (next < items.length) await work(items[next++]);
    }));
}

// ---- Models made here ------------------------------------------------------------------------------------------------------------------
const state = (id, symbol, initialValue = 0, extra = {}) => ({ id, name: symbol, symbol, initialValue, unit: 'K', ...extra });
const node = (id, name, states, subsystemId, extra = {}) => ({
    id, name, position: [id, 0, 0], states, sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#888888' },
    ...(subsystemId ? { subsystemId } : {}), ...extra
});
const edge = (id, name, [sourceNodeId, sourceStateId], [targetNodeId, targetStateId], parameters = [], equation = 'k') => ({
    id, name, source: { nodeId: sourceNodeId, stateId: sourceStateId }, target: { nodeId: targetNodeId, stateId: targetStateId },
    directionality: 'directed', equation, equationModel: { latex: equation, output: { role: 'target', stateId: targetStateId } }, parameters
});
const base = (rest) => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [{ id: 900, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 900, ...rest });

// Heater (outside) heats Tank, inside Plant; Tank warms Wall, inside Plant too; Wall's loss uses the shared coefficient.
const plant = () => base({
    sharedParameters: [{ id: 30, name: 'Loss', symbol: 'loss', value: 0.1, unit: '1/s' }],
    nodes: [node(1, 'Tank', [state(2, 'temperature', 300)], 20), node(3, 'Wall', [state(4, 'temperature', 290)], 20), node(5, 'Heater', [state(6, 'power', 10)], null)],
    edges: [edge(10, 'Conduct', [1, 2], [3, 4], [{ id: 11, name: 'k', symbol: 'k', value: 0.2, sharedParameterId: 30 }]), edge(12, 'Heat', [5, 6], [1, 2])],
    subsystems: [{ id: 20, name: 'Plant', parentSubsystemId: null, position: [0, 0, 0] }],
    edgeGroups: []
});

// Subsystems in subsystems, settling (with and without a limit, overridden inside), solving their rings, nodes of their own settings.
const nested = ({ updates = 'settle', limit, inner = 'inherit', rings = null, nodeUpdates = null } = {}) => base({
    nodes: [
        node(1, 'Pump', [state(11, 'flow', 0, { kind: 'update' })], 21, nodeUpdates ? { updates: nodeUpdates } : {}),
        node(2, 'Pipe', [state(12, 'head', 0, { kind: 'update' })], 20),
        node(3, 'Tank', [state(13, 'level', 1)], 22),
        node(4, 'Outside', [state(14, 'temperature', 280)], null)
    ],
    edges: [
        { ...edge(31, 'Head to flow', [2, 12], [1, 11], [], '1.5\\mathrm{head}+1'), kind: 'setsValue' },
        { ...edge(32, 'Flow to head', [1, 11], [2, 12], [], '\\mathrm{flow}'), kind: 'setsValue' },
        edge(33, 'Fill', [1, 11], [3, 13], [{ id: 34, name: 'k', symbol: 'k', value: 0.5 }]),
        edge(35, 'Loss', [3, 13], [4, 14], [{ id: 36, name: 'k', symbol: 'k', value: 0.1 }])
    ],
    subsystems: [
        { id: 20, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates, ...(limit ? { updatesLimit: limit } : {}), ...(rings ? { numerics: { settleRings: rings } } : {}) },
        { id: 21, name: 'Pump', parentSubsystemId: 20, position: [1, 0, 0], ...(inner !== 'inherit' ? { updates: inner } : {}) },
        { id: 22, name: 'Store', parentSubsystemId: null, position: [5, 0, 0], updates: 'oncePerStep' }
    ],
    edgeGroups: []
});

// Port signals on the ported controller: usable ones, one on an out port, one reached by a relationship, invalid ones.
function signalled(signals, { requires = true } = {}) {
    let document = structuredClone(portsDocument);
    for (const [key, signal] of signals) document = setRootPortSignal(document, key, signal);
    if (requires) document.requires = rootPortRequires(document.requires, document.component);
    return document;
}

// An algebraic model with its kinds not said, or its states marked but its requirement missing, or a stray initialValueFixed.
const withoutKinds = (document) => {
    const next = structuredClone(document);
    for (const item of next.nodes) for (const entry of item.states) delete entry.kind;
    return next;
};
const unmarked = (document) => {
    const next = structuredClone(document);
    next.requires = (next.requires ?? []).filter((entry) => entry !== 'algebraicStates');
    if (!next.requires.length) delete next.requires;
    next.edges = (next.edges ?? []).filter((entry) => entry.sentinel === undefined);
    return next;
};

// A relationship array with a live parameter of its own.
function liveArray(model) {
    const document = structuredClone(model.arrayed);
    const records = heldRelationshipArrays(packRelationshipArrays(document));
    const record = records.relationshipArrays?.[0];
    const own = record?.definition.parameters.find((parameter) => parameter.sharedParameterId === undefined && record.perMember?.parameters?.[parameter.symbol] === undefined);
    if (!own) return null;
    own.mode = 'live';
    own.control = { minimum: 0, maximum: 2, step: 0.01 };
    return records;
}

try {
    // ---- Every project file in the repository ------------------------------------------------------------------------------------------
    const files = await projectFilesIn(root);
    let compared = 0;
    let changed = 0;
    const skipped = [];
    await pooled(files, async (path) => {
        const name = relative(root, path);
        let bundle;
        try {
            bundle = await decodeProjectBundle(await readFile(path));
        } catch (error) {
            skipped.push(`${name} (${error.code ?? error.message})`);
            return;
        }
        let document;
        try {
            document = JSON.parse(bundle.content);
        } catch {
            skipped.push(`${name} (not a document)`);
            return;
        }
        if (!document || typeof document !== 'object' || Array.isArray(document) || !Array.isArray(document.nodes)) {
            skipped.push(`${name} (not a model)`);
            return;
        }
        const engineText = await preparedByEngine(path);
        let appText;
        try {
            appText = preparedByApp(bundle.content);
        } catch (error) {
            skipped.push(`${name} (the app's preparation throws: ${error.message})`);
            return;
        }
        if (engineText !== appText) assert.fail(`${name}: the engine's prepared document differs from the app's ${firstDifference(engineText, appText)}`);
        if (!bundle.attachments?.length) await sameValidation(name, path, appText);
        compared += 1;
        if (engineText !== bundle.content) changed += 1;
    });
    assert.ok(compared >= 100, `Most project files are compared (${compared}).`);
    console.log(`✓ ${compared} project files prepared by the engine as the app prepared them (${changed} changed by preparing), each validated alike either way (${refusedForPlugins} refused alike for a plugin the empty library does not have).${skipped.length ? ` Not models the engine opens: ${skipped.join(', ')}.` : ''}`);

    // ---- Subsystems, components and groups ---------------------------------------------------------------------------------------------
    const models = [];
    models.push(['legacy subsystems', plant()]);
    models.push(['an instance of a definition', migrateLegacySubsystems(plant())]);
    models.push(['an exposed parameter', exposeParameter(migrateLegacySubsystems(plant()), 20, 30)]);
    models.push(['nested, settling', nested()]);
    models.push(['nested, settling with a limit', nested({ limit: 7 })]);
    models.push(['nested, the inner once per step', nested({ inner: 'oncePerStep' })]);
    models.push(['nested, solving rings', nested({ rings: 'solve' })]);
    models.push(['nested, sweeping rings', nested({ rings: 'sweep', limit: 3 })]);
    models.push(['nested, a node of its own', nested({ updates: 'oncePerStep', nodeUpdates: 'settle' })]);
    models.push(['nested, made instances', migrateLegacySubsystems(nested({ limit: 4, rings: 'solve' }))]);
    models.push(['empty lists', base({ nodes: plant().nodes.map(({ subsystemId, ...rest }) => rest), edges: plant().edges, subsystems: [], edgeGroups: [], subsystemDefinitions: [] })]);
    const group = conductionGroup();
    models.push(['a relationship group', group.flat]);
    models.push(['a relationship group stored as an array', group.arrayed]);

    // ---- Relationship arrays -----------------------------------------------------------------------------------------------------------
    for (const model of arrayModels()) {
        models.push([`${model.name}, unpacked`, model.arrayed]);
        const packed = packRelationshipArrays(model.arrayed);
        models.push([`${model.name}, packed`, packed]);
        models.push([`${model.name}, held`, heldRelationshipArrays(packed)]);
        const live = liveArray(model);
        if (live) models.push([`${model.name}, a live parameter`, live]);
        // One member changed (its pulse or equation written differently), one deleted.
        const edited = structuredClone(model.arrayed);
        const members = edited.edges.filter((entry) => entry.arrayId !== undefined);
        if (members.length > 2) {
            members[1].name = `${members[1].name} (changed)`;
            if (members[1].parameters?.[0]) members[1].parameters[0].value = 0.123;
            edited.edges = edited.edges.filter((entry) => entry !== members[2]);
            models.push([`${model.name}, a member changed and one deleted`, edited]);
        }
        // The array in a subsystem of its own, and across two.
        const inOne = structuredClone(packed);
        inOne.subsystems = [{ id: 9_000_000, name: 'Swarm', parentSubsystemId: null, position: [0, 0, 0] }];
        inOne.nodes.forEach((entry) => { entry.subsystemId = 9_000_000; });
        models.push([`${model.name}, in a subsystem`, inOne]);
        models.push([`${model.name}, in a component`, migrateLegacySubsystems(heldRelationshipArrays(structuredClone(inOne)))]);
        const acrossTwo = structuredClone(heldRelationshipArrays(packed));
        acrossTwo.subsystems = [{ id: 9_000_000, name: 'Few', parentSubsystemId: null, position: [0, 0, 0] }, { id: 9_000_001, name: 'Many', parentSubsystemId: null, position: [0, 0, 0] }];
        acrossTwo.nodes.forEach((entry, index) => { entry.subsystemId = index < 2 ? 9_000_000 : 9_000_001; });
        models.push([`${model.name}, across two components`, migrateLegacySubsystems(acrossTwo)]);
    }
    const diffusion = diffusionArray();
    const liveDiffusion = liveArray(diffusion);
    assert.ok(liveDiffusion, 'The diffusion array has a parameter of its own to make live.');
    models.push(['a diffusion array, live', liveDiffusion]);
    // In a component: the shared parameter made for it is numbered after the definition's copies too, which the engine otherwise leaves unread.
    const liveInOne = structuredClone(liveDiffusion);
    liveInOne.subsystems = [{ id: 9_000_000, name: 'Rod', parentSubsystemId: null, position: [0, 0, 0] }];
    liveInOne.nodes.forEach((entry) => { entry.subsystemId = 9_000_000; });
    models.push(['a diffusion array, live, in a component', migrateLegacySubsystems(liveInOne)]);

    // ---- Port signals ------------------------------------------------------------------------------------------------------------------
    const schedule = { kind: 'schedule', interpolation: 'hold', samples: [[0, 20], [1, 21]] };
    models.push(['a schedule and a constant', signalled([[1, schedule], [2, { kind: 'constant', value: 17 }]])]);
    models.push(['a linear schedule', signalled([[1, { ...schedule, interpolation: 'linear' }]])]);
    models.push(['a constant as text', signalled([[2, { kind: 'constant', value: '17.5' }]])]);
    models.push(['signals without the requirement', signalled([[1, schedule]], { requires: false })]);
    const onOut = signalled([[1, schedule]]);
    onOut.component.ports[2].signal = { kind: 'constant', value: 3 };
    models.push(['a signal on an out port', onOut]);
    const reached = signalled([[2, { kind: 'constant', value: 17 }]]);
    reached.edges.push(edge(203, 'Into the measurement', [3, 13], [2, 12], [{ id: 204, name: 'k', symbol: 'k', value: 1 }]));
    models.push(['a port a relationship reaches', reached]);
    const rate = signalled([[1, schedule]]);
    rate.nodes[0].states[0].kind = 'rate';
    models.push(['a signal on a rate', rate]);
    const invalid = signalled([[1, schedule]]);
    invalid.component.ports[0].signal = { kind: 'schedule', interpolation: 'hold', samples: [[1, 20], [0, 21]] };
    invalid.component.ports[1].signal = { kind: 'constant', value: 'not a number' };
    models.push(['signals that cannot be used', invalid]);
    const inSubsystem = signalled([[2, { kind: 'constant', value: 17 }]]);
    inSubsystem.subsystems = [{ id: 40, name: 'Inputs', parentSubsystemId: null, position: [0, 0, 0] }];
    inSubsystem.nodes[1].subsystemId = 40;
    models.push(['a signal in a subsystem', migrateLegacySubsystems(inSubsystem)]);

    // ---- Algebraic states --------------------------------------------------------------------------------------------------------------
    for (const [name, make] of [['diode clamp', diodeClamp], ['four-bar linkage', fourBar], ['Robertson', robertsonDae], ['RLC circuit', rlcCircuit]]) {
        const made = make();
        const document = made.document ?? made;
        models.push([name, document]);
        models.push([`${name}, unmarked`, unmarked(document)]);
        models.push([`${name}, kinds not said`, unmarked(withoutKinds(document))]);
        const inOne = unmarked(document);
        inOne.subsystems = [{ id: 7_000_000, name: 'Circuit', parentSubsystemId: null, position: [0, 0, 0] }];
        inOne.nodes.forEach((entry) => { entry.subsystemId = 7_000_000; });
        models.push([`${name}, in a component`, migrateLegacySubsystems(inOne)]);
    }
    const stray = plant();
    stray.nodes[0].states[0].initialValueFixed = true;
    stray.requires = ['algebraicStates'];
    models.push(['a stray initialValueFixed and requirement', stray]);

    let changedModels = 0;
    await pooled(models, async ([name, document]) => {
        if (await compare(name, JSON.stringify(document))) changedModels += 1;
    });
    console.log(`✓ ${models.length} models with subsystems, components, groups, arrays, port signals and algebraic states prepared as the app prepared them (${changedModels} changed by preparing), each validated alike either way.`);

    // ---- Prepared once, as it was; in chunks, as the app hands a large model over -----------------------------------------------------
    for (const [name, document] of models.filter((unused, index) => index % 5 === 0)) {
        const once = preparedByApp(JSON.stringify(document));
        assert.equal(await compare(`${name}, prepared already`, once), false, `${name}: a document prepared already is left as it was.`);
    }
    const chunkedModels = models.filter(([name]) => /nested|packed|unpacked|schedule|unmarked/.test(name)).slice(0, 8);
    for (const [name, document] of chunkedModels) {
        const text = JSON.stringify(document);
        const encoded = await encodeEngineInput(text, { formLimits: { indented: 64, compact: 64, chunkSize: 256 } });
        assert.ok(JSON.parse(encoded.subarray(10, 10 + encoded.readUInt32BE(6)).toString('utf8')).modelChunks, `${name}: handed over in chunks.`);
        await compare(`${name}, in chunks`, text, encoded);
    }
    console.log(`✓ A document prepared already is as it was, and ${chunkedModels.length} models handed over in chunks are prepared as the app prepared them.`);

    // ---- Subsystem definitions the engine checks but leaves unread -------------------------------------------------------------------
    // Text JSON.parse refuses inside them is refused as anywhere else; text that is not UTF-8 is read as the app reads it, there and elsewhere.
    const component = JSON.stringify(migrateLegacySubsystems(plant()));
    assert.ok(component.includes('"subsystemDefinitions":[{'), 'The component model has definitions.');
    for (const [name, broken] of [
        ['a value JSON does not know', component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"odd":tru,')],
        ['a bad escape', component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"odd":"\\q",')],
        ['a control character', component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"odd":"\u0001",')],
        ['a number cut short', component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"odd":1.,')],
        ['a missing comma', component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"odd":1 "even":2,')],
        ['an unclosed list', component.replace(/"subsystemDefinitions":\[/, '"subsystemDefinitions":[[')]
    ]) {
        assert.throws(() => JSON.parse(broken), undefined, `${name}: JSON.parse refuses it.`);
        const path = join(directory, `broken${++made}.kjt`);
        await writeFile(path, await encodeEngineInput(broken));
        const { code } = await engine(['prepare', path, '--output', join(directory, `broken${made}.json`)]);
        assert.notEqual(code, 0, `${name} in the subsystem definitions: the engine refuses it too.`);
    }
    const duplicated = component.replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[],"subsystemDefinitions":[{"a":"\\u00e9\\ud800"},{');
    await compare('definitions given twice, with escapes', duplicated);
    // Bytes that are not UTF-8 (a Latin-1 é, in a name and in the definitions): the engine input written with an ASCII stand-in of the
    // same length, then the byte put in its place.
    const standIn = component.replace('"name":"Tank"', '"name":"Tank \x01"').replace('"subsystemDefinitions":[{', '"subsystemDefinitions":[{"b":"\x01",');
    const notUtf8 = Buffer.from(standIn.replaceAll('\x01', 'e'), 'latin1');
    for (let at = standIn.indexOf('\x01'); at >= 0; at = standIn.indexOf('\x01', at + 1)) notUtf8[at] = 0xe9;
    const input = await encodeEngineInput(standIn.replaceAll('\x01', 'e'));
    const payloadAt = input.length - notUtf8.length;
    assert.equal(input.subarray(payloadAt).toString('latin1'), standIn.replaceAll('\x01', 'e'), 'The model is the input\'s last bytes.');
    notUtf8.copy(input, payloadAt);
    const notUtf8Path = join(directory, `notUtf8${++made}.kjt`);
    await writeFile(notUtf8Path, input);
    const engineNotUtf8 = await preparedByEngine(notUtf8Path);
    const appNotUtf8 = preparedByApp(notUtf8.toString('utf8'));
    if (engineNotUtf8 !== appNotUtf8) assert.fail(`text that is not UTF-8: the engine's prepared document differs from the app's ${firstDifference(engineNotUtf8, appNotUtf8)}`);
    assert.ok(appNotUtf8.includes('Tank \ufffd'), 'The byte is read as U+FFFD.');
    console.log('✓ Subsystem definitions left unread are still checked: text JSON.parse refuses there is refused, a key given twice takes its last value, text that is not UTF-8 is read as the app reads it.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
