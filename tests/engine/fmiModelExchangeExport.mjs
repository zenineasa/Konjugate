/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// FMI Model Exchange export, stages 5 and 6 (docs/proposals/modelExchange.md, Export): Konjugate models exported as Model Exchange FMUs,
// FMI 2.0 and 3.0, checked against the engine, against themselves added back, and against two other tools. Three models: the Spring–mass
// damper example (smooth, every Jacobian column exact), the Bouncing Ball example (switching conditions and a reset at each bounce, a live
// parameter as an input) and the FMI examples' Heated room (an Update set by a C++ node program with a clock and memory, every global step
// a time event).
//
//   1. Validators: FMPy's validate_fmu for every FMU, and each FMI 3.0 modelDescription.xml against the FMI 3.0 XSD FMPy ships, with
//      xmllint; the description's states, derivatives, indicators and directional derivatives as the model has them.
//   2. The right-hand side to the bit: each FMU's derivatives and event indicators at chosen (t, x), read through FMPy's FMU2Model /
//      FMU3Model, equal the engine's stage evaluation at the same points (the run configuration's rateProbe dumps it), every one; each
//      indicator is its switching function, its sign set so its condition holds on one of FMI's domains (z > 0 or z <= 0).
//   3. The round trip: each FMU added back, imported for Model Exchange, run under Runge–Kutta 4, Tsit5 and Rodas4 (absolute tolerance
//      the relative one, which the importer gives an FMU state of nominal 1): equal to the engine's run of the original model, every state at
//      every sample, to the bit.
//   4. FMPy: the Bouncing Ball under CVODE (FMPy 0.3.32, KONJUGATE_FMPY_PYTHON, which has CVODE on Apple Silicon; skipped, and said, without
//      it) bounces where the exact solution does; under Euler at h = 2^-10 (FMPy of PYTHON, else python3) every output equals Konjugate's
//      Euler of the FMU added back, to the bit; the spring–mass damper under CVODE within 1e-6 of the engine's Tsit5 run of the original,
//      and of the Co-Simulation FMU of the same model (the CS and ME exports compared); the Heated room's Updates under Euler on the global
//      steps.
//   5. Directional derivatives: each column FMPy reads equals central differences of the FMU's derivatives within 1e-6 (the equations are
//      linear in the spring–mass damper: within 1e-8), and the importer's `jacobian: "check"` finds none of them wrong.
//   6. The FMU state: run to a point past an event, take the state, run on, set it back, run on again: the same states to the bit (FMPy).
//   7. SSP: the Bouncing Ball FMU added back, exported as SSP, written implementation="ModelExchange"; with KONJUGATE_OPENMODELICA_HOME,
//      OMSimulator (KONJUGATE_OMSIMULATOR_PYTHON: a Python 3.10 or later with lxml) runs the exported FMU directly and in that package:
//      explicit Euler at h = 2^-10 equal to Konjugate's Euler of it to the bit on Apple Silicon (within 1e-12 elsewhere), CVODE bouncing
//      within 1e-6 of the exact bounces.
//   8. Refused by name: a program whose memory advances after every step, a program in the older format, a term written as a version 1
//      program; an FMU carrying its sources lists the Model Exchange glue and header, and Konjugate builds it from them to the same numbers.
//
//   node tests/engine/fmiModelExchangeExport.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { describeFmu, generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { parseSsd } from '../../src/sspModel.mjs';
import { buildInstalledFmu } from '../../src/fmuBuilds.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { document as programDocument, example } from './fixtures/programModels.mjs';
import { addScheduledNode } from './fixtures/scheduledNodeFixture.mjs';

const root = join(import.meta.dirname, '..', '..');
const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const EULER = 2 ** -10;
// The least normal double, which an indicator at exactly zero is put at, on its latch's side.
const DBL_MIN = 2.2250738585072014e-308;
const lines = [];
const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchangeExport-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: packages, disabledFmuKeys: [] };
const python = process.env.PYTHON || 'python3';
const fmpyInstalled = spawnSync(python, ['-E', '-c', 'import fmpy'], { encoding: 'utf8' }).status === 0;
const cvodePython = process.env.KONJUGATE_FMPY_PYTHON ?? null;

const withRun = (document, globalTimeStep) => ({
    ...document, runConfigurations: [{ id: 900, name: 'Export', globalTimeStep, outputInterval: globalTimeStep, method: 'rungeKutta4' }], activeRunConfigurationId: 900
});
const fromProject = async (file, globalTimeStep) => withRun(stripEdgeGroups(executionProjectDocument(JSON.parse(await decodeProjectFile(await readFile(join(root, file)))))), globalTimeStep);

const models = {
    springMassDamper: { document: await fromProject('examples/springMassDamper.kjt', 0.01), step: 0.01, stop: 3 },
    bouncingBall: { document: await fromProject('examples/bouncingBall.kjt', 0.01), step: 0.01, stop: 3 },
    heatedRoom: { document: withRun(await exportDocument(fmiExamples.find((example) => example.name === 'HeatedRoom')), 0.005), step: 0.005, stop: 2 },
    // Conduction written as a C++ program in the current format, evaluated at every stage.
    conduction: { document: withRun(programDocument('cpp', await example('conduction.cpp'), 'K', 290), 0.01), step: 0.01, stop: 2 },
    // Parameters following stored schedules, their corners (0.5 s, 1.25 s) between the global steps of 0.03 s: time events. Runge–Kutta 4
    // steps across a corner in the original, and a host stops at it, so the round trip is under Tsit5 and Rodas4, which land on it.
    scheduled: {
        document: withRun(addScheduledNode({ format: 'konjugate', version: 1, metadata: { projectName: 'Scheduled' }, nodes: [], edges: [] },
            { nodeId: 1, stateIds: { inflow: 11, level: 12, drift: 13 }, termIds: { inflow: 101, level: 102, drift: 103 }, parameterIds: { rate: 201, ramp: 202, rampAgain: 203 } }), 0.03),
        step: 0.03, stop: 2.1, methods: ['tsit5', 'rodas4']
    }
};

// FMPy's side (fixtures/modelExchange/fmpyModelExchangeExport.py): one job, its tasks' results.
async function fmpy(fmuBytes, tasks, interpreter = python) {
    const work = await mkdtemp(join(tmpdir(), 'konjugateFmpyExport-'));
    try {
        const fmu = join(work, 'model.fmu');
        await writeFile(fmu, fmuBytes);
        await writeFile(join(work, 'job.json'), JSON.stringify({ fmu, tasks }));
        const done = spawnSync(interpreter, [...(interpreter === python ? ['-E'] : ['-I']), join(fixtures, 'fmpyModelExchangeExport.py'), join(work, 'job.json'), join(work, 'out.json')],
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        if (done.status !== 0) throw new Error(`FMPy failed: ${done.error?.message ?? done.stderr}`);
        return JSON.parse(await readFile(join(work, 'out.json'), 'utf8'));
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}

async function run(document, configuration) {
    const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
    if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
    return outcome.result;
}

// The FMU added back: installed, and a node running it for Model Exchange, each FMU variable's state found by its name.
let nextId = 50000;
async function addedBack(fmuBytes, name = 'M') {
    const installed = await installFmuArchive(Buffer.from(fmuBytes), { directory: packages, version: '1.0.0', overwrite: true });
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface: 'modelExchange' });
    const node = { id: nextId++, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: [], providerApiVersion: 1 } };
    const byKey = new Map([...(node.implementation.states ?? []), ...node.implementation.outputs].map((entry) => [entry.key, entry.stateId]));
    const stateOf = new Map([...(ports.outputs ?? []), ...(ports.modelExchange?.continuousStates ?? [])].map((port) => [port.name, byKey.get(port.key)]));
    const document = { format: 'konjugate', version: 1, metadata: { projectName: 'Added back' }, requires: ['fmiModelExchange'], nodes: [node], edges: [],
        // The run an SSP export writes as its default experiment (OMSimulator needs its stop time).
        runConfigurations: [{ id: 900, name: 'Added back', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 2 }], activeRunConfigurationId: 900 };
    return { document, stateOf, node, installed };
}

const variableNames = (document) => new Map(document.nodes.flatMap((node) => node.states.map((state) => [state.id, `${node.name}.${state.name}`])));
const exportOf = (model, fmiVersion, extra = {}) => generateFmuPackage(model.document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options, ...extra });

// A fixed stream of numbers (an LCG), for points that are the same every run.
function numbers(seed) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 32;
    };
}

try {
    const fmus = {};
    for (const [name, model] of Object.entries(models)) {
        fmus[name] = { '2.0': await exportOf(model, '2.0'), '3.0': await exportOf(model, '3.0') };
    }

    // ---- 1. Validators and descriptions -----------------------------------------------------------------------------------------------
    const ball2 = describeFmu(models.bouncingBall.document, 'M', { fmiVersion: '2.0', modelExchange: true });
    assert.match(ball2.xml, /<ModelExchange modelIdentifier="M" completedIntegratorStepNotNeeded="true"/, 'An FMI 2.0 Model Exchange description.');
    assert.match(ball2.xml, /numberOfEventIndicators="3"/, 'The ball\'s three switching functions are its event indicators (h > 0, v > 0 in its rate; h < 0 in its reset).');
    assert.doesNotMatch(ball2.xml, /<CoSimulation/, 'A Model Exchange export offers only Model Exchange.');
    assert.match(ball2.xml, /name="der\(Ball.Height\)" valueReference="6" causality="local" variability="continuous">\s*<Real derivative="1"\/>/, 'Each derivative after the parameters.');
    const ball3 = describeFmu(models.bouncingBall.document, 'M', { fmiVersion: '3.0', modelExchange: true });
    assert.equal((ball3.xml.match(/<EventIndicator /g) ?? []).length, 3, 'FMI 3.0 declares each event indicator.');
    assert.match(ball3.xml, /<ContinuousStateDerivative valueReference="7" dependencies="0 1"\/>/, 'der(v) depends on h and v (its conditions read them), from the Jacobian\'s structure.');
    const damper2 = describeFmu(models.springMassDamper.document, 'M', { fmiVersion: '2.0', modelExchange: true });
    assert.match(damper2.xml, /providesDirectionalDerivative="true"/, 'Every column exact: directional derivatives provided.');
    const room2 = describeFmu(models.heatedRoom.document, 'M', { fmiVersion: '2.0', modelExchange: true });
    assert.match(room2.xml, /name="Room.Power" valueReference="1" causality="output" variability="discrete"/, 'An Update is a discrete state.');
    assert.match(room2.xml, /providesDirectionalDerivative="true"/, 'The controller sets an Update, held through the stages: the temperature\'s column is still exact.');
    assert.match(room2.xml, /<Unknown index="9" dependencies="1"\/>/, 'der(T) depends on T alone: the power, an Update, is no continuous state.');
    const csSource = describeFmu(models.springMassDamper.document, 'M', { fmiVersion: '2.0' });
    assert.match(csSource.xml, /<CoSimulation/, 'Without the option the export is Co-Simulation, as before.');
    let validated = 0;
    if (fmpyInstalled) {
        for (const [name, byVersion] of Object.entries(fmus)) {
            for (const [fmiVersion, bytes] of Object.entries(byVersion)) {
                const [validation] = (await fmpy(bytes, [{ kind: 'validate' }])).tasks;
                assert.deepEqual(validation.problems, [], `${name} (FMI ${fmiVersion}): FMPy finds no problem.`);
                validated += 1;
                if (name === Object.keys(fmus)[0]) {
                    // Started under no identity (a NULL GUID or instantiationToken), or another model's, it gives no instance; under its own, one.
                    const [identity] = (await fmpy(bytes, [{ kind: 'identity' }])).tasks;
                    assert.deepEqual(Object.fromEntries(Object.entries(identity.given).map(([key, value]) => [key, value.instance])), { none: false, other: false, own: true },
                        `${name} (FMI ${fmiVersion}): an instance only under its own identity (${JSON.stringify(identity.given)}).`);
                    if (fmiVersion === '3.0') assert.ok(identity.given.none.messages.length === 1, `FMI 3.0: the missing token is logged (${identity.given.none.messages}).`);
                }
            }
        }
    }
    const xsd = fmpyInstalled ? spawnSync(python, ['-E', '-c', 'import fmpy, os; print(os.path.join(os.path.dirname(fmpy.__file__), "schema", "fmi3", "fmi3ModelDescription.xsd"))'], { encoding: 'utf8' }).stdout.trim() : '';
    let schemaChecked = 0;
    if (xsd && existsSync(xsd) && spawnSync('xmllint', ['--version']).status === 0) {
        const work = await mkdtemp(join(tmpdir(), 'konjugateXsd-'));
        try {
            for (const [name, byVersion] of Object.entries(fmus)) {
                const path = join(work, `${name}.xml`);
                await writeFile(path, unzipSync(new Uint8Array(byVersion['3.0']))['modelDescription.xml']);
                const done = spawnSync('xmllint', ['--noout', '--schema', xsd, path], { encoding: 'utf8' });
                assert.equal(done.status, 0, `${name}: the FMI 3.0 description validates against the XSD: ${done.stderr}`);
                schemaChecked += 1;
            }
        } finally {
            await rm(work, { recursive: true, force: true });
        }
    }
    lines.push(`validators: ${fmpyInstalled ? `FMPy's validate_fmu on ${validated} FMUs, no problem` : 'FMPy not installed, validate skipped'}; ${schemaChecked ? `${schemaChecked} FMI 3.0 descriptions valid against FMPy's XSD (xmllint)` : 'xmllint or the XSD not found, skipped'}`);

    // ---- 2. The right-hand side to the bit --------------------------------------------------------------------------------------------
    if (fmpyInstalled) {
        let compared = 0;
        const work = await mkdtemp(join(tmpdir(), 'konjugateRateProbe-'));
        try {
            for (const [name, model] of Object.entries(models)) {
                for (const fmiVersion of ['2.0', '3.0']) {
                    const description = describeFmu(model.document, 'M', { fmiVersion, modelExchange: true });
                    const continuous = [...description.xml.matchAll(/derivative="(\d+)"/g)].length;
                    const random = numbers(17 + continuous);
                    // The FMU's start: every state's value, so the engine's points carry the same Updates the FMU holds.
                    const startProbe = (await fmpy(fmus[name][fmiVersion], [{ kind: 'probe', points: [] }])).tasks[0];
                    const stateCount = model.document.nodes.reduce((sum, node) => sum + node.states.length, 0);
                    const start = startProbe.start.slice(0, stateCount);
                    const integrated = integratedIndexes(description);
                    const points = Array.from({ length: 8 }, () => {
                        const states = integrated.map((index) => start[index] + (random() - 0.5) * 2 * Math.max(1, Math.abs(start[index])));
                        return { time: random() * model.step, states };
                    });
                    const fromFmu = (await fmpy(fmus[name][fmiVersion], [{ kind: 'probe', points }])).tasks[0];
                    const output = join(work, `${name}${fmiVersion}.json`);
                    const enginePoints = points.map((point) => {
                        const states = [...start];
                        integrated.forEach((index, position) => { states[index] = point.states[position]; });
                        return { time: point.time, states };
                    });
                    await run(model.document, { targetTime: model.step, globalTimeStep: model.step, outputInterval: model.step, method: 'rungeKutta4', rateProbe: { output, points: enginePoints } });
                    const fromEngine = JSON.parse(await readFile(output, 'utf8'));
                    const comparisons = comparisonsOf(model.document, description);
                    points.forEach((point, at) => {
                        integrated.forEach((index, position) => {
                            assert.ok(Object.is(fromFmu.points[at].derivatives[position], fromEngine.points[at].derivatives[index]),
                                `${name} (FMI ${fmiVersion}): der of state ${index} at point ${at} is ${fromFmu.points[at].derivatives[position]} from the FMU, ${fromEngine.points[at].derivatives[index]} from the engine.`);
                            compared += 1;
                        });
                        fromEngine.points[at].functions.forEach((g, index) => {
                            const negated = comparisons[index] === 0 || comparisons[index] === 3;
                            const expected = g === 0 ? null : negated ? -g : g;
                            const z = fromFmu.points[at].indicators[index];
                            assert.ok(expected === null ? Math.abs(z) === DBL_MIN : Object.is(z, expected),
                                `${name} (FMI ${fmiVersion}): indicator ${index} at point ${at} is ${z} from the FMU, the engine's function ${g}.`);
                            compared += 1;
                        });
                    });
                }
            }
        } finally {
            await rm(work, { recursive: true, force: true });
        }
        lines.push(`right-hand side: ${compared} derivatives and indicators at 8 points a model and version, from FMPy's FMU2Model/FMU3Model, equal to the engine's stage evaluation to the bit`);
    } else {
        lines.push('right-hand side: FMPy not installed, skipped');
    }

    // ---- 3. The round trip ------------------------------------------------------------------------------------------------------------
    {
        let compared = 0;
        for (const [name, model] of Object.entries(models)) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const back = await addedBack(fmus[name][fmiVersion], `${name}${fmiVersion}`);
                const names = variableNames(model.document);
                for (const method of model.methods ?? ['rungeKutta4', 'tsit5', 'rodas4']) {
                    const configuration = { targetTime: model.stop, globalTimeStep: model.step, outputInterval: model.step, method, tolerance: { relative: 1e-8, absolute: 1e-8 } };
                    const original = await run(model.document, configuration);
                    const again = await run(back.document, configuration);
                    assert.equal(again.samples.length, original.samples.length, `${name} ${method}: as many samples.`);
                    original.samples.forEach((sample, index) => {
                        for (const state of sample.states) {
                            const stateId = back.stateOf.get(names.get(state.stateId));
                            if (stateId === undefined) continue;
                            const value = again.samples[index].states.find((entry) => entry.stateId === stateId).value;
                            assert.ok(Object.is(value, state.value), `${name} (FMI ${fmiVersion}) ${method}: ${names.get(state.stateId)} at t = ${sample.time} is ${state.value} in the original, ${value} added back.`);
                            compared += 1;
                        }
                    });
                }
            }
        }
        lines.push(`round trip: the ${Object.keys(models).length} models added back, FMI 2.0 and 3.0, under Runge–Kutta 4 (but the scheduled one), Tsit5 and Rodas4 equal to the original to the bit (${compared} values)`);
    }

    // ---- 4. FMPy runs -----------------------------------------------------------------------------------------------------------------
    const restitution = 0.8;
    const gravity = 9.81;
    // The exact bounces: from rest at 1 m, the first at sqrt(2/g), each next 2 e^k v1 / g later, until a bounce slower than 0.1 m/s.
    const bounces = [];
    {
        let time = Math.sqrt(2 / gravity);
        let speed = Math.sqrt(2 * gravity);
        while (time < 3) {
            bounces.push(time);
            speed *= restitution;
            if (speed <= 0.1) break;
            time += 2 * speed / gravity;
        }
    }
    if (fmpyInstalled) {
        const interval = 0.125;
        for (const fmiVersion of ['2.0', '3.0']) {
            const [euler] = (await fmpy(fmus.bouncingBall[fmiVersion], [{ kind: 'simulate', solver: 'Euler', step: EULER, stop: 3, interval }])).tasks;
            const back = await addedBack(fmus.bouncingBall[fmiVersion], `ball${fmiVersion}`);
            const konjugate = await run(back.document, { targetTime: 3, globalTimeStep: EULER, outputInterval: interval });
            for (const variable of ['Ball.Height', 'Ball.Velocity']) {
                konjugate.samples.forEach((sample, index) => {
                    const value = sample.states.find((state) => state.stateId === back.stateOf.get(variable)).value;
                    assert.ok(Object.is(value, euler.values[variable][index]), `Ball (FMI ${fmiVersion}) Euler: ${variable} at t = ${sample.time} is ${euler.values[variable][index]} in FMPy, ${value} in Konjugate.`);
                });
            }
        }
        const [room] = (await fmpy(fmus.heatedRoom['2.0'], [{ kind: 'simulate', solver: 'Euler', step: 0.005, stop: 2, interval: 0.005 }])).tasks;
        const roomOriginal = await run(models.heatedRoom.document, { targetTime: 2, globalTimeStep: 0.005, outputInterval: 0.005, method: 'rungeKutta4' });
        const roomNames = variableNames(models.heatedRoom.document);
        const powerId = [...roomNames].find(([, name]) => name === 'Room.Power')[0];
        // FMPy's Euler and Runge–Kutta 4 differ in the temperature (by their methods' errors), so the controller's commands differ a little.
        let roomGap = 0;
        roomOriginal.samples.forEach((sample, index) => {
            const power = sample.states.find((state) => state.stateId === powerId).value;
            roomGap = Math.max(roomGap, Math.abs(power - room.values['Room.Power'][index]));
        });
        assert.ok(roomGap < 0.5, `Heated room: FMPy's Euler gives the controller's power within 0.5 W of the engine's run at every global step (${roomGap}).`);
        lines.push(`FMPy ${python}: the ball under Euler at h = 2^-10 equal to Konjugate's Euler of it added back, to the bit, FMI 2.0 and 3.0; the Heated room's Updates on the global steps (power within ${roomGap.toExponential(1)} W of the engine's)`);
    }
    if (cvodePython) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const [cvode] = (await fmpy(fmus.bouncingBall[fmiVersion], [{ kind: 'simulate', solver: 'CVode', step: 0.001, stop: 3, interval: 0.125, tolerance: 1e-10 }], cvodePython)).tasks;
            const located = cvode.events.filter((time, index, all) => index === 0 || time - all[index - 1] > 1e-6);
            for (const bounce of bounces) {
                const near = located.reduce((best, time) => (Math.abs(time - bounce) < Math.abs(best - bounce) ? time : best), Infinity);
                assert.ok(Math.abs(near - bounce) < 1e-6, `Ball (FMI ${fmiVersion}) CVODE: a bounce at ${bounce} s (exactly), FMPy's nearest event at ${near} s.`);
            }
        }
        // Every 0.1 s, a whole number of the model's global step, as the Co-Simulation FMU's communication step must be.
        const damper = (await fmpy(fmus.springMassDamper['2.0'], [{ kind: 'simulate', solver: 'CVode', step: 0.001, stop: 3, interval: 0.1, tolerance: 1e-10 }], cvodePython)).tasks[0];
        // The same model's Co-Simulation export (its own Runge–Kutta 4 over each global step of 0.01 s) beside the Model Exchange one under CVODE.
        const csFmu = await generateFmuPackage(models.springMassDamper.document, { modelName: 'M', fmiVersion: '2.0', engineOptions: options });
        const [cs] = (await fmpy(csFmu, [{ kind: 'simulate', fmiType: 'CoSimulation', solver: 'CVode', step: 0.01, stop: 3, interval: 0.1 }], cvodePython)).tasks;
        let csGap = 0;
        for (const [variable, values] of Object.entries(damper.values)) values.forEach((value, index) => { csGap = Math.max(csGap, Math.abs(value - cs.values[variable][index])); });
        assert.ok(csGap < 1e-6, `The spring–mass damper's Model Exchange FMU under CVODE is within 1e-6 of its Co-Simulation FMU (${csGap}).`);
        const tsit5 = await run(models.springMassDamper.document, { targetTime: 3, globalTimeStep: 0.1, outputInterval: 0.1, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 } });
        const damperNames = variableNames(models.springMassDamper.document);
        let damperGap = 0;
        tsit5.samples.forEach((sample, index) => {
            for (const state of sample.states) damperGap = Math.max(damperGap, Math.abs(state.value - damper.values[damperNames.get(state.stateId)][index]));
        });
        assert.ok(damperGap < 1e-6, `The spring–mass damper under FMPy's CVODE is within 1e-6 of the engine's Tsit5 (${damperGap}).`);
        lines.push(`FMPy ${cvodePython}: the ball under CVODE at 1e-10 bounces within 1e-6 of each of the ${bounces.length} exact bounces, FMI 2.0 and 3.0; the spring–mass damper within ${damperGap.toExponential(1)} of the engine's Tsit5 and ${csGap.toExponential(1)} of its Co-Simulation FMU`);
    } else {
        lines.push('FMPy with CVODE: KONJUGATE_FMPY_PYTHON not set, skipped');
    }

    // ---- 5. Directional derivatives ---------------------------------------------------------------------------------------------------
    if (fmpyInstalled) {
        let columns = 0;
        for (const [name, bound] of [['springMassDamper', 1e-8], ['bouncingBall', 1e-6]]) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const random = numbers(5);
                const points = Array.from({ length: 4 }, () => ({ time: 0, states: [0.5 + random(), random() - 0.5] }));
                const [directional] = (await fmpy(fmus[name][fmiVersion], [{ kind: 'directional', points }])).tasks;
                for (const point of directional.points) {
                    point.columns.forEach((column, index) => column.forEach((value, row) => {
                        const difference = point.differences[index][row];
                        assert.ok(Math.abs(value - difference) <= bound * Math.max(1, Math.abs(difference)), `${name} (FMI ${fmiVersion}): d der(x${row}) / d x${index} is ${value}, by differences ${difference}.`);
                        columns += 1;
                    }));
                }
                const back = await addedBack(fmus[name][fmiVersion], `${name}${fmiVersion}check`);
                const checked = await run(back.document, { targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.01, method: 'rodas4', jacobian: 'check', tolerance: { relative: 1e-8, absolute: 1e-8 } });
                const [own] = checked.modelExchangeDerivatives ?? [];
                assert.ok(own && own.differenced === false && own.failed === false, `${name} (FMI ${fmiVersion}): the importer takes the FMU's directional derivatives, agreeing with its differences: ${JSON.stringify(own)}`);
                assert.equal(checked.integration.exactColumns, 2, `${name} (FMI ${fmiVersion}): both Jacobian columns exact, from the FMU.`);
                assert.ok(checked.integration.jacobianCheck.largestDifference <= 1e-5, `${name} (FMI ${fmiVersion}): the check agrees: ${JSON.stringify(checked.integration.jacobianCheck)}`);
            }
        }
        lines.push(`directional derivatives: ${columns} entries equal to central differences (1e-8 linear, 1e-6 otherwise), and jacobian "check" on the FMUs added back finds none wrong`);
    }

    // ---- 6. The FMU state -------------------------------------------------------------------------------------------------------------
    if (fmpyInstalled) {
        for (const [name, at, stop, step] of [['bouncingBall', 0.6, 1.5, EULER], ['heatedRoom', 0.3, 0.6, 0.005 / 8]]) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const [restore] = (await fmpy(fmus[name][fmiVersion], [{ kind: 'restore', step, stop, at }])).tasks;
                restore.first.forEach((value, index) => assert.ok(Object.is(value, restore.second[index]), `${name} (FMI ${fmiVersion}): state ${index} continued from the FMU state is ${restore.second[index]}, first ${value}.`));
            }
        }
        lines.push('the FMU state: the ball across a bounce and the Heated room across its controller\'s ticks continued to the bit after setting it back, FMI 2.0 and 3.0');
    }

    // ---- 7. SSP and OMSimulator ---------------------------------------------------------------------------------------------------------
    {
        const packaged = {};
        for (const name of ['springMassDamper', 'bouncingBall']) {
            const back = await addedBack(fmus[name]['2.0'], name);
            const { plan, bytes } = await buildSspExport(structuredClone(back.document), { fmuDirectory: packages, engineOptions: options, name });
            const ssd = parseSsd(plan.files['SystemStructure.ssd']);
            const component = ssd.system.elements.find((element) => element.kind === 'component' && element.name === name);
            assert.equal(component?.implementation, 'ModelExchange', `${name}: the exported FMU added back is written implementation="ModelExchange" in an SSP export.`);
            packaged[name] = { back, ssp: bytes };
        }
        const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
        if (openModelica) {
            lines.push(await checkOmsimulator(openModelica, { fmus, packaged }));
        } else {
            lines.push('SSP: the exported FMUs added back are written implementation="ModelExchange"; OMSimulator skipped (KONJUGATE_OPENMODELICA_HOME not set)');
        }
    }

    // ---- 8. Refusals and sources ------------------------------------------------------------------------------------------------------
    {
        const room = models.heatedRoom.document;
        const unclocked = structuredClone(room);
        unclocked.nodes[0].implementation.source = unclocked.nodes[0].implementation.source.replace('k::Clock clock{this, 0.01};', '');
        assert.throws(() => describeFmu(unclocked, 'M', { modelExchange: true }), (error) => error.key === 'fmiExport.modelExchange.advancesEachStep' && /Room/.test(JSON.stringify(error.values ?? error.parameters ?? error.message)),
            'A program whose memory advances after every step is refused by name.');
        const sourced = await exportOf(models.bouncingBall, '2.0', { includeSources: true });
        const entries = unzipSync(new Uint8Array(sourced));
        for (const file of ['sources/model.cpp', 'sources/fmi2ModelExchangeGlue.cpp', 'sources/konjugate/modelExchangeModel.hpp', 'sources/buildDescription.xml']) assert.ok(entries[file], `An FMU with its sources carries ${file}.`);
        assert.match(strFromU8(entries['modelDescription.xml']), /<ModelExchange [^>]*>\s*<SourceFiles>\s*<File name="model.cpp"\/>\s*<File name="fmi2ModelExchangeGlue.cpp"\/>/, 'The description lists the Model Exchange sources.');
        const sourcesOnly = zipSync(Object.fromEntries(Object.entries(entries).filter(([path]) => !path.startsWith('binaries/'))));
        const installed = await installFmuArchive(Buffer.from(sourcesOnly), { directory: packages, version: '2.0.0', overwrite: true });
        const compiler = await findCCompiler(process.env.KONJUGATE_CXX ? { cxxOverride: process.env.KONJUGATE_CXX } : {});
        const built = await buildInstalledFmu({ fmuDirectory: packages, guid: installed.guid, version: installed.version, compiler, sdkPath: join(root, 'engine'),
            engine: join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine') });
        assert.ok(['built', 'cached'].includes(built.status), `The sources-only FMU builds by Konjugate's recipe: ${built.status} ${built.message ?? ''}`);
        lines.push('refused by name: a program whose memory advances after every step; sources: the Model Exchange glue and header carried and listed, the sources-only FMU built by Konjugate\'s recipe');
    }
    console.log(`✓ Model Exchange export: ${lines.join('; ')}.`);
} finally {
    await rm(packages, { recursive: true, force: true });
}

// The places of the integrated states among all the states, from a description: the states each derivative names, in order.
function integratedIndexes(description) {
    if (description.fmiVersion === '3.0') return [...description.xml.matchAll(/derivative="(\d+)"/g)].map((match) => Number(match[1]));
    // FMI 2.0 names a variable by its place in ModelVariables, from 1: the states first, in value reference order.
    return [...description.xml.matchAll(/derivative="(\d+)"/g)].map((match) => Number(match[1]) - 1);
}

// Each switching function's comparison, as the generated model has them (events.hpp: 0 <, 1 <=, 2 >, 3 >=).
function comparisonsOf(document, description) {
    const match = /switching\(evaluateSwitching, \{ ([\d, ]+) \}\)/.exec(description.modelSource);
    return match ? match[1].split(',').map(Number) : [];
}

// The ball's exact height at `time`: from rest at 1 m, bouncing with restitution 0.8 (g = 9.81), until a bounce slower than 0.1 m/s.
function exactHeight(time) {
    let start = 0;
    let height = 1;
    let speed = 0;
    let next = Math.sqrt(2 / 9.81);
    let impact = Math.sqrt(2 * 9.81);
    while (time > next) {
        start = next;
        impact *= 0.8;
        height = 0;
        speed = impact;
        next = start + 2 * impact / 9.81;
    }
    const elapsed = time - start;
    return height + speed * elapsed - 0.5 * 9.81 * elapsed * elapsed;
}

// OMSimulator's runs of the exported FMUs, directly and in their SSP packages (section 7 above). The spring–mass damper has no event, so
// OMSimulator's explicit Euler takes the steps Konjugate's Euler takes: to the bit. The ball's bounces are located by OMSimulator its own
// way, so its runs are compared with the exact bounces.
async function checkOmsimulator(home, { fmus, packaged }) {
    const library = readdirSync(join(home, 'lib')).map((entry) => join(home, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator', 'ssp.py')));
    assert.ok(library, `No OMSimulator Python package in ${home}/lib/*/omc.`);
    const work = await mkdtemp(join(tmpdir(), 'konjugateOmsExport-'));
    try {
        const omsPython = process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3';
        const env = { ...process.env, PYTHONPATH: library };
        const damperVariables = ['Suspended mass.Displacement', 'Suspended mass.Velocity'];
        const ballVariables = ['Ball.Height', 'Ball.Velocity'];
        // The FMUs directly (fixtures/modelExchange/omsimulatorModelExchange.py: Euler at 2^-10 and CVODE at 1e-10, every 0.125 s to t = 2),
        // each Apple Silicon binary also under darwin64, where OMSimulator looks for an FMI 2.0 FMU's.
        const arguments_ = [];
        for (const [name, variables] of [['springMassDamper', damperVariables], ['bouncingBall', ballVariables]]) {
            const files = unzipSync(new Uint8Array(fmus[name]['2.0']));
            for (const [path, bytes] of Object.entries(files)) if (path.startsWith('binaries/aarch64-darwin/')) files[path.replace('aarch64-darwin', 'darwin64')] = bytes;
            await writeFile(join(work, `${name}.fmu`), zipSync(files));
            arguments_.push(`${name}=${join(work, `${name}.fmu`)}:${variables.join(',')}`);
        }
        const out = join(work, 'oms.json');
        const done = spawnSync(omsPython, [join(fixtures, 'omsimulatorModelExchange.py'), out, ...arguments_], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
        if (done.status !== 0 || !existsSync(out)) throw new Error(`OMSimulator could not run the exported FMUs: ${done.stderr}`);
        const runs = JSON.parse(await readFile(out, 'utf8')).runs;
        const damperBack = packaged.springMassDamper.back;
        const damperEuler = await run(damperBack.document, { targetTime: 2, globalTimeStep: EULER, outputInterval: 0.125 });
        const sameAsKonjugate = (values, label) => {
            for (const variable of damperVariables) {
                damperEuler.samples.forEach((sample, index) => {
                    const value = sample.states.find((state) => state.stateId === damperBack.stateOf.get(variable)).value;
                    const other = values(variable)[index];
                    assert.ok(appleSilicon ? Object.is(value, other) : Math.abs(value - other) <= 1e-12 * Math.max(1, Math.abs(other)), `${label}: ${variable} at t = ${sample.time} is ${other}, Konjugate's Euler ${value}.`);
                });
            }
        };
        sameAsKonjugate((variable) => runs.find((entry) => entry.name === 'springMassDamper' && entry.solver === 'euler').values[variable], 'OMSimulator Euler');
        const gapFromExact = (entry, height) => Math.max(...entry.time.map((time, index) => Math.abs(entry.values[height][index] - exactHeight(time))));
        const ballCvode = gapFromExact(runs.find((entry) => entry.name === 'bouncingBall' && entry.solver === 'cvode'), 'Ball.Height');
        const ballEuler = gapFromExact(runs.find((entry) => entry.name === 'bouncingBall' && entry.solver === 'euler'), 'Ball.Height');
        assert.ok(ballCvode < 1e-6, `OMSimulator's CVODE follows the ball's exact bounces within 1e-6 (${ballCvode}).`);
        assert.ok(ballEuler < 5e-2, `OMSimulator's Euler follows the ball's exact bounces within its error, 5e-2 (${ballEuler}).`);
        // The SSP packages (fixtures/modelExchange/omsimulatorSsp.py): the damper under Euler, the ball under CVODE at 1e-5 (its tightest there).
        const sspRun = async (name, solver, variables) => {
            const sspPath = join(work, `${name}.ssp`);
            await writeFile(sspPath, packaged[name].ssp);
            const job = join(work, `${name}-ssp.json`);
            const sspOut = join(work, `${name}-ssp-out.json`);
            await writeFile(job, JSON.stringify({ out: sspOut, work, cases: [{ name, ssp: sspPath, solver, step: EULER, interval: 0.125, stop: 2, exchange: [name], variables: variables.map((variable) => [name, variable]) }] }));
            const sspDone = spawnSync(omsPython, [join(fixtures, 'omsimulatorSsp.py'), job], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
            if (sspDone.status !== 0 || !existsSync(sspOut)) throw new Error(`OMSimulator could not run the ${name} SSP: ${sspDone.stderr}`);
            const result = JSON.parse(await readFile(sspOut, 'utf8')).runs[0];
            assert.ok(result.ok, `OMSimulator could not run the ${name} SSP: ${result.error}\n${result.trace ?? ''}`);
            return result;
        };
        const damperSsp = await sspRun('springMassDamper', 'euler', damperVariables);
        sameAsKonjugate((variable) => damperSsp.values[`springMassDamper.${variable}`], 'OMSimulator SSP Euler');
        const ballSsp = await sspRun('bouncingBall', 'cvode', ballVariables);
        const ballSspGap = Math.max(...ballSsp.time.map((time, index) => Math.abs(ballSsp.values['bouncingBall.Ball.Height'][index] - exactHeight(time))));
        assert.ok(ballSspGap < 5e-2, `OMSimulator's CVODE at 1e-5 runs the ball's SSP within 5e-2 of the exact bounces (${ballSspGap}).`);
        return `OMSimulator: the spring–mass damper under explicit Euler at h = 2^-10 ${appleSilicon ? 'equal to Konjugate\'s to the bit' : 'within 1e-12 of Konjugate\'s'}, directly and in its SSP package; the ball within ${ballCvode.toExponential(1)} m of the exact bounces under CVODE at 1e-10 (${ballEuler.toExponential(1)} under Euler), and ${ballSspGap.toExponential(1)} in its SSP package under CVODE at 1e-5`;
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}
