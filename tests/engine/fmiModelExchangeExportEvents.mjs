/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The Model Exchange export's events, start time and FMU state, driven call by call through FMPy (fixtures/modelExchange/
// fmpyModelExchangeExport.py, its "script" task) as a host drives them, FMI 2.0 and 3.0, beside tests/engine/fmiModelExchangeExport.mjs
// (docs/proposals/modelExchange.md, stages 5 and 6). The model (fixtures/modelExchange/eventsExportModel.mjs) has crossing resets, Updates,
// inputs and a strict level:
//   1. A state event on a global step's end, taken in the same event update as the step: the crossing reset fires, and the Update reading
//      what it set sees it (the engine applies an event's resets before the step's Updates).
//   2. A host asking for the event update twice at one instant: a crossing fires once.
//   3. A host's jump of an input in Event Mode is no crossing (as the engine's jumps); a level does fire. An input set again to the value it
//      holds is no jump: a crossing at that instant still fires.
//   4. An indicator exactly on zero says whether its condition holds there: a non-strict condition reached exactly (q set to 1) and a strict
//      one left exactly (x set back to 0.9) change the indicator's sign.
//   5. In Initialization Mode the derivatives read the conditions as they hold (the ball's der(v) = -g, a declared InitialUnknown).
//   6. A start time other than 0: an Update reading the time holds it at the start, and a program's clock ticks counted from the start
//      (the Heated room started off the clock's grid), in Model Exchange and Co-Simulation alike.
//   7. The FMU state serialized and deserialized continues to the bit; another model's state, or one not as this FMU wrote it, is refused
//      and leaves the FMU as it was.
//   8. The engine's run of the model, the FMU added back under Runge–Kutta 4 to the bit, and FMPy's Euler with the same counts.
//   9. A continuous-time state set by fmi3SetFloat64 (FMI 3.0.2 §3.2.1, §2.3.5) takes effect as fmi3SetContinuousStates; FMI 2.0 refuses it.
//
//   node tests/engine/fmiModelExchangeExportEvents.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { eventsDocument, eventsStateIds } from './fixtures/modelExchange/eventsExportModel.mjs';

const root = join(import.meta.dirname, '..', '..');
const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const python = process.env.PYTHON || 'python3';
if (spawnSync(python, ['-E', '-c', 'import fmpy'], { encoding: 'utf8' }).status !== 0) {
    console.log('- skipped: FMPy not installed (python3 -m pip install fmpy).');
    process.exit(0);
}
const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchangeExportEvents-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: packages, disabledFmuKeys: [] };
const lines = [];

async function fmpy(fmuBytes, tasks) {
    const work = await mkdtemp(join(tmpdir(), 'konjugateFmpyEvents-'));
    try {
        const fmu = join(work, 'model.fmu');
        await writeFile(fmu, fmuBytes);
        await writeFile(join(work, 'job.json'), JSON.stringify({ fmu, tasks }));
        const done = spawnSync(python, ['-E', join(fixtures, 'fmpyModelExchangeExport.py'), join(work, 'job.json'), join(work, 'out.json')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        if (done.status !== 0) throw new Error(`FMPy failed: ${done.error?.message ?? done.stderr}`);
        return JSON.parse(await readFile(join(work, 'out.json'), 'utf8')).tasks;
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}
const script = async (fmuBytes, ops) => (await fmpy(fmuBytes, [{ kind: 'script', ops }]))[0].records;

async function run(document, configuration) {
    const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
    if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
    return outcome.result;
}

let nextId = 70000;
async function addedBack(fmuBytes, name) {
    const installed = await installFmuArchive(Buffer.from(fmuBytes), { directory: packages, version: '1.0.0', overwrite: true });
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface: 'modelExchange' });
    const node = { id: nextId++, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: [], providerApiVersion: 1 } };
    const byKey = new Map([...(node.implementation.states ?? []), ...node.implementation.outputs].map((entry) => [entry.key, entry.stateId]));
    const stateOf = new Map([...(ports.outputs ?? []), ...(ports.modelExchange?.continuousStates ?? [])].map((port) => [port.name, byKey.get(port.key)]));
    return { document: { format: 'konjugate', version: 1, metadata: { projectName: 'Added back' }, requires: ['fmiModelExchange'], nodes: [node], edges: [] }, stateOf };
}

const names = ['Events.At step', 'Events.Off step', 'Events.Gate', 'Events.Gate crossed', 'Events.Gate levelled', 'Events.Input crossed', 'Events.Input level', 'Events.Seen', 'Events.Above'];
const positive = (indicators) => indicators.filter((value) => value > 0).length;
const fromProject = async (file, globalTimeStep) => ({
    ...stripEdgeGroups(executionProjectDocument(JSON.parse(await decodeProjectFile(await readFile(join(root, file)))))),
    runConfigurations: [{ id: 900, name: 'Export', globalTimeStep, outputInterval: globalTimeStep, method: 'rungeKutta4' }], activeRunConfigurationId: 900
});

try {
    const document = eventsDocument();
    const exportOf = (model, fmiVersion, extra = {}) => generateFmuPackage(model, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options, ...extra });
    const ball = await fromProject('examples/bouncingBall.kjt', 0.01);
    const room = { ...await exportDocument(fmiExamples.find((example) => example.name === 'HeatedRoom')) };
    room.runConfigurations = [{ id: 900, name: 'Export', globalTimeStep: 0.005, outputInterval: 0.005, method: 'rungeKutta4' }];
    room.activeRunConfigurationId = 900;

    for (const fmiVersion of ['2.0', '3.0']) {
        const fmu = await exportOf(document, fmiVersion);
        const label = `FMI ${fmiVersion}`;

        // ---- 1-4. Events as a host drives them ---------------------------------------------------------------------------------------
        const records = await script(fmu, [
            { op: 'start' },
            // 1. At t = 0.5, x past 0.5: the host's state event and the time events of the steps ending at 0.25 and 0.5, one update.
            { op: 'time', value: 0.5 }, { op: 'states', values: [0.5000000001] }, { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'continuous' },
            { op: 'get', names },
            // 2. At t = 0.6, x past 0.6: two updates at the instant.
            { op: 'time', value: 0.6 }, { op: 'states', values: [0.6000000001] }, { op: 'enterEvent' }, { op: 'update' }, { op: 'update' }, { op: 'continuous' },
            { op: 'get', names },
            // 3. p jumped from 0 to 2 in Event Mode.
            { op: 'enterEvent' }, { op: 'set', name: 'p', value: 2 }, { op: 'eventLoop' }, { op: 'continuous' },
            { op: 'get', names },
            // 4. q set to exactly 1 (q >= 1 then holds), and x taken past 0.9 then set back to exactly 0.9 (x > 0.9 then does not hold).
            { op: 'indicators' }, { op: 'set', name: 'q', value: 1 }, { op: 'indicators' },
            { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names },
            { op: 'time', value: 0.7 }, { op: 'states', values: [1.0] }, { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'continuous' }, { op: 'indicators' },
            { op: 'states', values: [0.9] }, { op: 'indicators' }
        ]);
        const errors = records.filter((record) => record?.error);
        assert.deepEqual(errors, [], `${label}: no call refused.`);
        const [after1, after2, after3, before4, after4, levelled4, above, onEdge] = [6, 13, 18, 19, 21, 25, 31, 33].map((index) => records[index]);
        const value = (got, name) => got[names.indexOf(name)];
        assert.equal(value(after1, 'Events.At step'), 1, `${label}: the crossing x ↗ 0.5 taken with the step's time event fires (${after1}).`);
        assert.equal(value(after1, 'Events.Seen'), 1, `${label}: the step's Update reads the reset's value, applied first, as the engine applies it (${after1}).`);
        assert.equal(value(after1, 'Events.Gate'), 2, `${label}: the step's Update sets the gate.`);
        assert.equal(value(after1, 'Events.Gate levelled'), 1, `${label}: the gate's level fires at the step's instant.`);
        assert.equal(value(after1, 'Events.Gate crossed'), 0, `${label}: the gate's jump by an Update is no crossing.`);
        assert.equal(value(after2, 'Events.Off step'), 1, `${label}: a crossing fires once, however many updates a host asks for at its instant (${after2}).`);
        assert.equal(value(after3, 'Events.Input crossed'), 0, `${label}: a host's jump of an input is no crossing (${after3}).`);
        assert.equal(positive(after4) - positive(before4), -1, `${label}: q reaching 1 exactly puts q >= 1's indicator where it holds (${before4} -> ${after4}).`);
        assert.equal(value(levelled4, 'Events.Input level'), 1, `${label}: q >= 1 fires at q = 1 exactly.`);
        assert.equal(positive(onEdge) - positive(above), -1, `${label}: x back to exactly 0.9 puts x > 0.9's indicator where it does not hold (${above} -> ${onEdge}).`);

        // ---- 3b. A host re-sending an input's value in Event Mode is no jump: a crossing at that instant still fires ------------------
        const crossing = (resend) => script(fmu, [
            { op: 'start' }, { op: 'time', value: 0.6 }, { op: 'states', values: [0.6000000001] }, { op: 'enterEvent' },
            ...(resend ? [{ op: 'set', name: 'p', value: 0 }, { op: 'set', name: 'q', value: 0 }] : []), { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names }
        ]);
        const [plain, resent] = [(await crossing(false)).at(-1), (await crossing(true)).at(-1)];
        assert.equal(value(plain, 'Events.Off step'), 1, `${label}: the crossing x ↗ 0.6 fires (${plain}).`);
        assert.deepEqual(resent, plain, `${label}: inputs set to the values they hold in Event Mode leave the crossing as it is (${resent} vs ${plain}).`);

        // ---- 5. Initialization Mode ----------------------------------------------------------------------------------------------------
        const [, initial] = await script(await exportOf(ball, fmiVersion), [{ op: 'start', init: true }, { op: 'derivatives' }]);
        assert.deepEqual(initial, [0, -9.81], `${label}: in Initialization Mode the ball falls, its conditions read as they hold (${initial}).`);

        // ---- 6. A start time other than 0 ----------------------------------------------------------------------------------------------
        const [, stamp] = await script(fmu, [{ op: 'start', startTime: 10 }, { op: 'get', names: ['Events.Stamp'] }]);
        assert.deepEqual(stamp, [10], `${label}: started at 10 s, the Update stamp = t holds 10 (${stamp}).`);
        for (const fmiType of ['ModelExchange', 'CoSimulation']) {
            const roomFmu = fmiType === 'ModelExchange' ? await exportOf(room, fmiVersion) : await generateFmuPackage(room, { modelName: 'M', fmiVersion, engineOptions: options });
            const [ticked] = await fmpy(roomFmu, [{ kind: 'simulate', fmiType, solver: 'Euler', step: 0.005, start: 0.0025, stop: 0.5025, interval: 0.005 }]);
            const powers = new Set(ticked.values['Room.Power']);
            assert.ok(powers.size > 10, `${label} ${fmiType}: started at 2.5 ms, off its clock's grid, the controller ticks every 10 ms from the start (${powers.size} powers).`);
        }
        const csStamp = await generateFmuPackage(stampDocument(), { modelName: 'M', fmiVersion, engineOptions: options });
        const [csRun] = await fmpy(csStamp, [{ kind: 'simulate', fmiType: 'CoSimulation', solver: 'Euler', step: 0.25, start: 10, stop: 11, interval: 0.25 }]);
        assert.deepEqual(csRun.values['Clock.Stamp'], [10, 10.25, 10.5, 10.75, 11], `${label} Co-Simulation: started at 10 s, stamp = t from the start (${csRun.values['Clock.Stamp']}).`);

        // ---- 7. The FMU state ----------------------------------------------------------------------------------------------------------
        for (const [name, model, at, stop, step] of [['ball', ball, 0.6, 1.5, 2 ** -10], ['room', room, 0.3, 0.6, 0.005 / 8]]) {
            const [restore] = await fmpy(await exportOf(model, fmiVersion), [{ kind: 'restore', step, stop, at, serialize: true }]);
            restore.first.forEach((first, index) => assert.ok(Object.is(first, restore.second[index]), `${label} ${name}: serialized and deserialized, state ${index} continues to ${restore.second[index]}, first ${first}.`));
        }
        const [, saved] = await script(fmu, [{ op: 'start' }, { op: 'save' }]);
        const other = await exportOf(eventsDocument({ xStart: 0.125 }), fmiVersion);
        const refused = await script(other, [
            { op: 'start' }, { op: 'get', names: ['Events.X'] }, { op: 'load', hex: saved }, { op: 'get', names: ['Events.X'] },
            { op: 'load', hex: `${saved}0000000000000000` }, { op: 'get', names: ['Events.X'] }
        ]);
        assert.ok(refused[2]?.error, `${label}: another model's FMU state, as many numbers, is refused (${JSON.stringify(refused[2])}).`);
        assert.deepEqual(refused[3], [0.125], `${label}: the refused state leaves the FMU as it was.`);
        const longer = await script(fmu, [{ op: 'start' }, { op: 'time', value: 0.125 }, { op: 'states', values: [0.125] }, { op: 'load', hex: `${saved}0000000000000000` }, { op: 'get', names: ['Events.X'] }]);
        assert.ok(longer[3]?.error, `${label}: this FMU's state with a number more is refused (${JSON.stringify(longer[3])}).`);
        assert.deepEqual(longer[4], [0.125], `${label}: and leaves the FMU as it was (${longer[4]}).`);

        // ---- 9. A continuous-time state set by fmi3SetFloat64 -------------------------------------------------------------------------
        // FMI 3.0.2 allows it in Continuous-Time Mode (§3.2.1) and, for states with reinit = false (the export declares no reinit), in Event
        // Mode (§2.3.5): fmusim sets the states so when it builds CVODE's Jacobian and checks for events. It takes effect as
        // fmi3SetContinuousStates does. FMI 2.0.4 allows fmi2SetReal only on inputs and tunable parameters there (§3.2.3), so 2.0 refuses it.
        // A discrete state (an Update) is still refused in both.
        const settingStates = (setX) => [
            { op: 'start' }, { op: 'time', value: 0.3 }, setX(0.95), { op: 'get', names: ['Events.X'] }, { op: 'derivatives' }, { op: 'indicators' },
            { op: 'enterEvent' }, setX(0.4), { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names }, { op: 'indicators' },
            { op: 'set', name: 'Events.Gate', value: 5 }
        ];
        const bySet = await script(fmu, settingStates((value) => ({ op: 'set', name: 'Events.X', value })));
        const byStates = await script(fmu, settingStates((value) => ({ op: 'states', values: [value] })));
        assert.ok(byStates.at(-1)?.error && bySet.at(-1)?.error, `${label}: a discrete state is not set by the host (${JSON.stringify(bySet.at(-1))}).`);
        if (fmiVersion === '3.0') {
            assert.deepEqual(bySet.slice(0, -1), byStates.slice(0, -1), `${label}: x set by fmi3SetFloat64 takes effect as by fmi3SetContinuousStates, in Continuous-Time and Event Mode.`);
            assert.deepEqual(bySet[3], [0.95], `${label}: x reads back as set.`);
        } else {
            assert.ok(bySet[2]?.error, `${label}: fmi2SetReal refuses a continuous state, as FMI 2.0.4 asks (${JSON.stringify(bySet[2])}).`);
        }

        // ---- 8. The engine, the FMU added back, FMPy's Euler -----------------------------------------------------------------------------
        const configuration = { targetTime: 1, globalTimeStep: 0.25, outputInterval: 0.25, method: 'rungeKutta4' };
        const original = await run(document, configuration);
        const back = await addedBack(fmu, `events${fmiVersion}`);
        const again = await run(back.document, configuration);
        const stateNames = new Map(document.nodes[0].states.map((state) => [state.id, `Events.${state.name}`]));
        original.samples.forEach((sample, index) => {
            for (const state of sample.states) {
                const stateId = back.stateOf.get(stateNames.get(state.stateId));
                const got = again.samples[index].states.find((entry) => entry.stateId === stateId)?.value;
                // The one difference, of when a sample is taken: a reset an Update made true fires at the step's own instant in both, but
                // the engine's sample at that instant is taken between the Updates and that reset, while a host samples after the whole
                // event update (the FMU takes both in it). The next sample agrees.
                // Accepted as it is, the engine unchanged: docs/codeExport.md, Exporting as an FMU, Model Exchange ("one accepted difference in
                // when a sample is taken").
                if (stateNames.get(state.stateId) === 'Events.Gate levelled' && sample.time === 0.5) {
                    assert.deepEqual([state.value, got], [0, 1], `${label} added back: the gate's level at its instant, 0.5 s, sampled before it in the engine, after it from the FMU.`);
                    continue;
                }
                assert.ok(Object.is(got, state.value), `${label} added back: ${stateNames.get(state.stateId)} at t = ${sample.time} is ${state.value} in the original, ${got} added back.`);
            }
        });
        const final = Object.fromEntries(Object.entries(eventsStateIds).map(([key, id]) => [key, original.samples.at(-1).states.find((state) => state.stateId === id).value]));
        assert.deepEqual([final.atStep, final.offStep, final.gateCrossed, final.gateLevelled, final.above], [1, 1, 0, 1, 1], `The engine's counts: ${JSON.stringify(final)}.`);
        const [euler] = await fmpy(fmu, [{ kind: 'simulate', solver: 'Euler', step: 2 ** -10, stop: 1, interval: 0.25 }]);
        assert.deepEqual(['Events.At step', 'Events.Off step', 'Events.Gate crossed', 'Events.Gate levelled', 'Events.Above'].map((name) => euler.values[name].at(-1)), [1, 1, 0, 1, 1],
            `${label}: FMPy's Euler counts as the engine does.`);
    }
    lines.push('events: a crossing on a step\'s end fires with the step, before its Updates; once for repeated updates; not for an input\'s jump; indicators on zero say whether their conditions hold; Initialization Mode reads the conditions; FMI 2.0 and 3.0 through FMPy');
    lines.push('start time: an Update reading t and a clocked program counted from a start other than 0, Model Exchange and Co-Simulation');
    lines.push('continuous-time states: set by fmi3SetFloat64 as by fmi3SetContinuousStates in Continuous-Time and Event Mode, refused by fmi2SetReal; a discrete state refused in both');
    lines.push('FMU state: serialized and deserialized to the bit; another model\'s state and a longer one refused, the FMU unchanged; the model added back to the bit and FMPy\'s Euler counting as the engine');
    console.log(`✓ Model Exchange export events: ${lines.join('; ')}.`);
} finally {
    await rm(packages, { recursive: true, force: true });
}

// A clock x' = 1 and an Update stamp = t, under Euler node by node, for a Co-Simulation export's start time.
function stampDocument() {
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Stamp', units: 'SI' },
        nodes: [{
            id: 1, name: 'Clock', updates: 'settle', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' },
            states: [{ id: 2, name: 'X', symbol: 'x', initialValue: 0, unit: '', kind: 'rate' }, { id: 3, name: 'Stamp', symbol: 'stamp', initialValue: 0, unit: '', kind: 'update' }],
            sourceTerms: [
                { id: 20, state: 'x', expression: 'x', expressionModel: { latex: 'x', bindings: [], output: { stateId: 2 }, mathJson: 1 }, parameters: [] },
                { id: 21, state: 'stamp', expression: 'x', expressionModel: { latex: 'x', bindings: [{ kind: 'time', symbol: 't' }], output: { stateId: 3 }, mathJson: 't' }, parameters: [] }
            ]
        }],
        edges: [],
        runConfigurations: [{ id: 900, name: 'Stamp', globalTimeStep: 0.25, outputInterval: 0.25, targetTime: 1 }], activeRunConfigurationId: 900
    };
}
