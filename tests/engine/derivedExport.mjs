/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The model as written, in every export (docs/proposals/algebraicConstraints.md, stage 7, the derived conditions decision): a parameter read
// only by a derived condition (the pendulum's rod length L, read by the position level x² + y² = L² that the run keeps by correction) is
// settable in the Co-Simulation and Model Exchange FMUs (FMI 2.0 and 3.0) and in SSP, and a host's change reaches the projection and the
// start's re-settle; the exported C++ and Python write each derived equation beside its condition; and the plain C++ and Python exports take
// the step-end time as (n + 1)·h, as the engine does. Each case returns its line and throws when it fails. KONJUGATE_REVIEW_ONLY=1,2 runs
// only the cases named.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { fitWithEngine, startEngineRun } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { parameterScheduleCommand } from '../../src/parameterSchedule.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { exposeBakedParameters } from '../../src/fmuInterface.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { root } from './fixtures/multiplyAddRounding.mjs';
import { createModel, state, time } from '../../benchmarks/lib/project.mjs';

const main = import.meta.url === pathToFileURL(process.argv[1]).href;
if (main && process.argv[2]) process.env.KONJUGATE_ENGINE_PATH = process.argv[2];
const { compareRows, fmpyScript, programRows, pythonJob, removeReviewWork } = await import('./constraintFourthReview.mjs');
const work = await mkdtemp(join(tmpdir(), 'konjugateDerivedExport-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: work, disabledFmuKeys: [] };
const only = (process.env.KONJUGATE_REVIEW_ONLY ?? '').split(',').filter(Boolean);
const exp = (value) => value.toExponential(1);
const fmpyInterpreter = process.env.KONJUGATE_FMPY_PYTHON || process.env.PYTHON || 'python3';
const coSimulation = join(import.meta.dirname, 'fixtures', 'constraintExport', 'fmpyCoSimulation.py');
let built = 0;

async function exampleDocument(name) {
    return JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', name)))).content);
}
async function fmuPath(bytes) {
    built += 1;
    const path = join(work, `model${built}.fmu`);
    await writeFile(path, bytes);
    return path;
}
const variablesOf = (bytes) => [...Buffer.from(unzipSync(new Uint8Array(bytes))['modelDescription.xml']).toString('utf8').matchAll(/name="([^"]+)"/g)].map((match) => match[1]);

// ---- 1. The pendulum's rod length, read only by the derived position level ----------------------------------------------------------------
// The Cartesian pendulum (examples/cartesianPendulum.kjt) keeps x² + y² = L² by correction after every step and finds the rod force from its
// second derivative: L is read by the position level alone. Its value 1 m changed to 1.3 m by a host before the start (the run re-settled onto
// the new rod, as the engine's start with 1.3 m in the file) and at t = 0.5 (the projection onto the new rod, as the engine's settle when a
// live value changes there).
const rodLength = 1.3;
async function pendulumRod() {
    const document = await exampleDocument('cartesianPendulum.kjt');
    document.runConfigurations[0] = { ...document.runConfigurations[0], method: 'rungeKutta4', targetTime: 1 };
    const rod = document.nodes[0].conditions[0].parameters.find((item) => item.symbol === 'length');
    assert.ok(rod, 'The Cartesian pendulum\'s rod condition has its length.');
    // Named after its node and its condition, as src/fmiCodeGen.mjs names a condition's parameter.
    const rodName = `${document.nodes[0].name}.${document.nodes[0].conditions[0].name}.length`;
    const names = ['Bob.X position', 'Bob.Y position', 'Bob.X velocity', 'Bob.Y velocity'];
    const ids = [2, 3, 4, 5];
    const lines = [];
    // The engine with 1.3 m in the file.
    const longer = structuredClone(document);
    longer.nodes[0].conditions[0].parameters.find((item) => item.id === rod.id).value = rodLength;
    const reference = await (await startEngineRun(JSON.stringify(longer), { pacing: { mode: 'fastest' }, ...longer.runConfigurations[0] }, options, { onUpdate: () => {} })).completion;
    const sampleValues = (sample) => ids.map((id) => sample.states.find((entry) => entry.stateId === id).value);
    const startExpected = sampleValues(reference.samples[0]);
    assert.ok(Math.abs(Math.hypot(startExpected[0], startExpected[1]) - rodLength) < 1e-12, `The engine's start with ${rodLength} m in the file is on the rod: ${startExpected}.`);
    // The engine with L live, stepped to 1.3 m at t = 0.5 (a scheduled step, so the sample at 0.5 is the settled one).
    const live = structuredClone(document);
    Object.assign(live.nodes[0].conditions[0].parameters.find((item) => item.id === rod.id), { mode: 'live', control: { minimum: 0, maximum: 10, step: 0.1 } });
    const configuration = { globalTimeStep: 0.01, outputInterval: 0.01, method: 'rungeKutta4' };
    const plain = await EngineSession.start(JSON.stringify(live), configuration, options);
    let beforeEvent;
    let stateTable;
    let liveSamples;
    try {
        const first = (await plain.advanceTo(0.5)).samples;
        beforeEvent = first.at(-1).values;
        stateTable = plain.stateIds;
        // The value set as a person moves its control there: settled before the step from 0.5.
        await plain.run([{ type: 'setParameterValue', parameterId: rod.id, value: rodLength }]);
        liveSamples = [...first, ...(await plain.advanceTo(1)).samples];
    } finally {
        await plain.close();
    }
    const stepped = await EngineSession.start(JSON.stringify(live), configuration, options);
    let steppedSamples;
    try {
        await stepped.run([parameterScheduleCommand(rod.id, { mode: 'step', startTime: 0.5, baseValue: rod.value, targetValue: rodLength })]);
        steppedSamples = (await stepped.advanceTo(1)).samples;
    } finally {
        await stepped.close();
    }
    const pick = (values) => ids.map((id) => values[stateTable.indexOf(id)]);
    const atEvent = pick(steppedSamples.find((sample) => Math.abs(sample.time - 0.5) < 1e-9).values);
    assert.ok(Math.abs(Math.hypot(atEvent[0], atEvent[1]) - rodLength) < 1e-12, `The engine's settle at t = 0.5 is on the ${rodLength} m rod: ${atEvent}.`);
    for (const modelExchange of [false, true]) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const kind = `${modelExchange ? 'Model Exchange' : 'Co-Simulation'} FMU (FMI ${fmiVersion})`;
            const bytes = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange, engineOptions: options });
            const variables = variablesOf(bytes);
            assert.ok(variables.includes(rodName), `The pendulum's ${kind} offers the rod's length: ${variables.join(', ')}.`);
            let startGap;
            let eventGap;
            if (modelExchange) {
                const started = await fmpyScript(bytes, [{ op: 'start', init: true }, { op: 'set', name: rodName, value: rodLength }, { op: 'exitInit' }, { op: 'eventLoop' }, { op: 'get', names }]);
                const failed = started.find((record) => record?.error);
                assert.ok(!failed, `The pendulum's ${kind} with the rod set before the start: ${failed?.error}.`);
                startGap = Math.max(...started.at(-1).map((value, index) => Math.abs(value - startExpected[index])));
                // At t = 0.5 on the engine's states there (every continuous state, in the session's order: the FMU's), the rod set in Event Mode.
                const records = await fmpyScript(bytes, [{ op: 'start' }, { op: 'time', value: 0.5 }, { op: 'states', values: beforeEvent.slice(0, 4).concat(beforeEvent.slice(5)) }, { op: 'completed' },
                    { op: 'enterEvent' }, { op: 'set', name: rodName, value: rodLength }, { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names }]);
                const failedEvent = records.find((record) => record?.error);
                assert.ok(!failedEvent, `The pendulum's ${kind} with the rod set in Event Mode: ${failedEvent?.error} (${JSON.stringify(records)}).`);
                // On the new rod and at rest along it, to rounding; and where the engine's settle at a scheduled step there put them (its route
                // from a value changed by a schedule differs from a person's change by rounding, 5e-10: the Co-Simulation FMU above, whose
                // projection is this code's, matches the engine's run after a person's change to the bit).
                const [x, y, vx, vy] = records.at(-1);
                assert.ok(Math.abs(Math.hypot(x, y) - rodLength) <= 1e-12 && Math.abs(x * vx + y * vy) <= 1e-11, `The pendulum's ${kind} after the rod set in Event Mode is off the new rod: ${records.at(-1)}.`);
                eventGap = Math.max(...records.at(-1).map((value, index) => Math.abs(value - atEvent[index])));
                assert.ok(eventGap <= 1e-9, `The pendulum's ${kind} after the rod set in Event Mode at t = 0.5 reads ${JSON.stringify(records.at(-1))}, the engine settled at ${JSON.stringify(atEvent)}.`);
            } else {
                const started = await pythonJob(coSimulation, { fmu: await fmuPath(bytes), step: 0.01, stop: 0.01, script: [['write', rodName, rodLength], ['read']] }, fmpyInterpreter);
                startGap = Math.max(...names.map((name, index) => Math.abs(started.reads[0][started.names.indexOf(name)] - startExpected[index])));
                // The whole run with the rod changed before the step from t = 0.5, against the engine's with the value set there.
                const run = await pythonJob(coSimulation, { fmu: await fmuPath(bytes), step: 0.01, stop: 1, changes: [{ time: 0.5, name: rodName, value: rodLength }] }, fmpyInterpreter);
                eventGap = 0;
                let first = null;
                for (const sample of liveSamples) {
                    const row = run.time.findIndex((time) => Math.abs(time - sample.time) < 1e-9);
                    assert.ok(row >= 0, `The pendulum's ${kind} has no output at t = ${sample.time}.`);
                    const expected = pick(sample.values);
                    const gapHere = Math.max(...names.map((name, index) => Math.abs(run.values[name][row] - expected[index])));
                    if (gapHere > 1e-12 && !first) first = { time: sample.time, fmu: names.map((name) => run.values[name][row]), engine: expected };
                    eventGap = Math.max(eventGap, gapHere);
                }
                assert.ok(eventGap <= 1e-12, `The pendulum's ${kind} with the rod changed at t = 0.5 is ${exp(eventGap)} from the engine's run (first apart: ${JSON.stringify(first)}).`);
            }
            assert.ok(startGap <= 1e-12, `The pendulum's ${kind} with the rod set before the start is ${exp(startGap)} from the engine's start with ${rodLength} m in the file.`);
            lines.push(`${modelExchange ? 'ME' : 'CS'} ${fmiVersion} start ${exp(startGap)}, ${modelExchange ? 'event' : 'run'} ${exp(eventGap)}`);
        }
    }
    // SSP: its Konjugate part has an interface (every state an output), whose parameters are the exposed ones; the export dialog's Expose
    // them offers the rod's length as it offers every constant parameter, and the part's FMU then takes it from the system, a host's
    // value reaching the start's re-settle.
    let nextId = 1000;
    const exposed = exposeBakedParameters(document, () => (nextId += 1));
    const rodShared = exposed.sharedParameters.find((shared) => shared.id === exposed.nodes[0].conditions[0].parameters.find((item) => item.id === rod.id).sharedParameterId);
    assert.ok(rodShared, 'Expose them links the rod\'s length to a shared parameter of its own.');
    const symbol = rodShared.symbol;
    const { bytes: sspBytes, plan } = await buildSspExport(structuredClone(exposed), { fmuDirectory: work, engineOptions: options, name: 'Pendulum' });
    const sspEntries = unzipSync(new Uint8Array(sspBytes));
    const ssd = Buffer.from(sspEntries['SystemStructure.ssd']).toString('utf8');
    assert.ok(ssd.includes(`<ssd:Connector name="${symbol}" kind="parameter"`), `The pendulum's SSP offers the rod's length as a system parameter, ${symbol}.`);
    const inner = plan.konjugateParts[0].path;
    assert.ok(variablesOf(sspEntries[inner]).includes(symbol), `The pendulum's SSP part offers ${symbol}, the rod's length: ${variablesOf(sspEntries[inner]).join(', ')}.`);
    const partStart = await pythonJob(coSimulation, { fmu: await fmuPath(sspEntries[inner]), step: 0.01, stop: 0.01, script: [['write', symbol, rodLength], ['read']] }, fmpyInterpreter);
    const sspGap = Math.max(...names.map((name, index) => Math.abs(partStart.reads[0][partStart.names.indexOf(name)] - startExpected[index])));
    assert.ok(sspGap <= 1e-12, `The pendulum's SSP part with the rod set before the start is ${exp(sspGap)} from the engine's start with ${rodLength} m in the file.`);
    lines.push(`SSP part start ${exp(sspGap)}`);
    // Tuning fits it: the rod marked tunable, fitted to the engine's X position with 1.3 m in the file.
    const tuned = structuredClone(document);
    tuned.nodes[0].conditions[0].parameters.find((item) => item.id === rod.id).tuning = { minimum: 0.5, maximum: 2 };
    const csv = ['time,x', ...reference.samples.filter((_, index) => index % 10 === 0).map((sample) => `${sample.time},${sample.states.find((entry) => entry.stateId === 2).value}`)].join('\n');
    const fitted = await fitWithEngine(JSON.stringify(tuned), csv, { backend: 'nlopt-bobyqa', maxIterations: 200 }, options);
    assert.equal(fitted.available, true, `The fit did not run: ${JSON.stringify(fitted.error ?? fitted.diagnostics ?? '')}`);
    const value = fitted.report.finalParameters.find((item) => (item.id ?? item.parameterId) === rod.id)?.value;
    assert.ok(Math.abs(value - rodLength) < 1e-3, `Tuning fits the rod's length to ${value}, the run's ${rodLength}.`);
    lines.push(`tuning fitted ${value.toFixed(6)} m`);
    return `1. The pendulum's rod length, read only by the derived position level, is set by a host as the engine takes it: ${lines.join('; ')}.`;
}

// ---- 2. The step-end time in the plain C++ and Python exports -----------------------------------------------------------------------------
// An Update set from t at each step's end, u = t, and x' = u: the engine takes the step-end time as (n + 1)·h (stepTimeAfter), not a sum of
// steps; at h = 0.1 the sum drifts from it by rounding within a few steps (0.1 + 0.1 + 0.1 = 0.30000000000000004). The exported programs
// take it as the engine does, so u, and x through it, are the engine's to the bit.
export function clockModel({ method = 'nodeByNode', settle = false } = {}) {
    const model = createModel('Clock');
    const clock = model.node('Clock', { states: [['x', 'X', 0, ''], ['u', 'U', 0, 's', 'update']] });
    model.sourceTerm(clock, 'u', 't', { t: time });
    model.sourceTerm(clock, 'x', 'u', { u: state(clock, 'u') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    Object.assign(document.runConfigurations[0], { method, targetTime: 5 });
    if (settle) document.nodes[0].updates = 'settle';
    return document;
}
async function stepEndTime() {
    const lines = [];
    for (const [label, document] of [['the clock (node by node, once per step)', clockModel()], ['the clock (RK4, settled within the step)', clockModel({ method: 'rungeKutta4', settle: true })], ['the clock (node by node, settled within the step)', clockModel({ settle: true })]]) {
        const result = await (await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...document.runConfigurations[0] }, options, { onUpdate: () => {} })).completion;
        const ids = document.nodes.flatMap((node) => node.states.map((item) => item.id));
        const engineRows = result.samples.map((sample) => [sample.time, ...ids.map((id) => sample.states.find((entry) => entry.stateId === id).value)]);
        // The C++ built with the engine's flags is the engine's to the bit throughout; the Python, which has no fused multiply-add, is in u
        // (what reads t) and within rounding in x.
        const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
        assert.ok(cpp.same, `${label} exported as C++ is not the engine's to the bit: ${JSON.stringify(cpp.first)} (${exp(cpp.worst)}).`);
        const pythonRows = await programRows(document, 'python');
        const u = compareRows(engineRows.map((row) => [row[0], row[2]]), pythonRows.map((row) => [row[0], row[2]]));
        assert.ok(u.same, `${label} exported as Python has u apart from the engine's: ${JSON.stringify(u.first)} (${exp(u.worst)}).`);
        const all = compareRows(engineRows, pythonRows);
        assert.ok(all.worst <= 1e-14, `${label} exported as Python is ${exp(all.worst)} from the engine.`);
        lines.push(`${label}: C++ bitwise, Python u bitwise (x ${exp(all.worst)})`);
    }
    return `2. The plain exports take the step-end time as (n + 1)·h, as the engine does: ${lines.join(', ')}.`;
}

const cases = [['1', pendulumRod], ['2', stepEndTime]];
let failed = 0;
for (const [name, check] of main ? cases : []) {
    if (only.length && !only.includes(name)) continue;
    try {
        console.log(`ok - ${await check()}`);
    } catch (error) {
        failed += 1;
        console.log(`not ok - case ${name}: ${error.message}`);
    }
}
if (main) {
    await rm(work, { recursive: true, force: true });
    await removeReviewWork();
}
if (main && failed) {
    console.log(`${failed} case(s) failed.`);
    process.exit(1);
}
