/* Copyright © 2026 Zenin Easa Panthakkalakath */

// FMI Model Exchange import, stage 2 (docs/proposals/modelExchange.md, "Events, with jumps"): FMUs with event indicators, time events,
// step events and state jumps, integrated by Konjugate with the rest of the model, checked against FMPy, against the exact solution and
// against the same FMUs run in Co-Simulation.
//
//   - Euler, to the bit: the Reference FMUs BouncingBall (an indicator and a jump) and Stair (time events; in FMI 3.0 also
//     completedIntegratorStep), FMI 2.0 and 3.0, under Euler node by node at h = 2^-10 to t = 3 equal FMPy 0.3.21's fixed-step Euler at
//     every 0.125 s, and take their events at the substep ends FMPy takes them at. Both take a state event at the end of the step an
//     indicator changed sign in and a time event at the end of the step reaching it, and with h a power of two every h * dx is exact, so the
//     same derivatives give the same bits. (FMPy's Euler compares each step's indicators with those before the previous event, so it also
//     takes an event that changes nothing at the step after each bounce; Konjugate compares with those after the event and does not.)
//   - Located: BouncingBall under Runge–Kutta 4, Adaptive (Tsit5, Dormand–Prince 5(4)) and Stiff (Rodas5P, BDF) bounces at the exact
//     instants (t1 = sqrt(2 h0 / g), each flight 2 v / g after it) and keeps the exact heights between them: the ball's motion is a
//     parabola, which Runge–Kutta 4 integrates exactly and the others to their tolerance, so the bounce times agree within 1e-9 and the
//     samples within 1e-7 (Runge–Kutta 4 within 1e-11).
//   - Stair's time events land on the instant under every located method (its counter is k + 1 from t = k on), and Feedthrough's discrete
//     inputs are taken at the instant opening each global step (input events; a sample at a step's end is taken before the next opens), its
//     discrete output then holding the input taken there, its continuous output its continuous input at every stage.
//   - Resource (a file of its own read at instantiation) runs in Model Exchange and gives what it gives in Co-Simulation.
//   - A reset of Konjugate's and BouncingBall's bounce at one instant: one round, every reset and the FMU's update reading the values
//     just before the instant (the reset records the velocity before the bounce, not after it); a reset that changes an FMU's input,
//     taken by the FMU in the next round of the same instant.
//   - A checkpoint continued across an event, to the bit, under Euler, Runge–Kutta 4 and Tsit5; a live session's restore with the ball's
//     states replaced is an event (a ball put below the floor, falling, bounces at once).
//   - terminateSimulation (the hand-authored Lag FMU's stopAt): the node is frozen, its states and outputs held, the run goes on; a live
//     session going back to before it runs the FMU again.
//   - Stair continued from a checkpoint between its time events takes only the next one; Lag reporting a next event time already taken
//     (staleEventAt) takes it once and runs on; Lag's step event (stepEventAt) halves x once (Runge–Kutta 4, Tsit5, BDF, Euler).
//   - An FMU indicator chattering faster than location's limit (Lag's sin 2 pi f t): its events after the limit are taken at the internal
//     steps' starts, said in a finding; at 50 Hz each crossing is one event, none taken twice.
//   - The same FMU in Co-Simulation and in Model Exchange: BouncingBall in Co-Simulation (its own fixed-step scheme at 0.01 inside each
//     step, events at its own step ends) against Model Exchange under Euler node by node at 0.01: the same velocities to rounding before the
//     first bounce, heights within the schemes' first-order difference, the bounce in the same step.
//   - Co-Simulation import (the side fix this stage carries): a run continued from a checkpoint takes a changed tunable parameter and stops,
//     naming it and both values, at a changed fixed one, as Model Exchange import does; continued with one binding fewer, it restores.
//   - A model with an ME node with events: FMU export refuses it by the node's name (as for a Co-Simulation node); SSP export writes it,
//     and the package opened again (the component in Co-Simulation until stage 3) gives the original's numbers with the node in
//     Co-Simulation.
//   - With KONJUGATE_OPENMODELICA_HOME: a bouncing ball and a model with time events and a when-clause, built by OpenModelica as Model
//     Exchange FMUs (fixtures/modelExchange/BouncingBallOM.mo, Sampler.mo), compared with FMPy's Euler to the bit and with OMSimulator's
//     CVODE within its tolerance (1e-6 for the ball, whose bounces CVODE finds to its tolerance; 1e-9 for the exact ramp). Skipped, and
//     said, without it; KONJUGATE_OMSIMULATOR_PYTHON names a Python 3.10 or later with lxml for OMSimulator's package (else python3).
//
//   node tests/engine/fmiModelExchangeEvents.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmiResolver.mjs';
import { runWithEngine, startEngineRun, validateWithEngine } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { engineOptionsFor, installReferenceFmu, referenceFmuArchive } from './fixtures/referenceFmuFidelity.mjs';
import { installLagFmu } from './fixtures/modelExchange/lagFixture.mjs';
import { refuseFmuNodes } from '../../src/codeExport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { libraryPreparer } from '../sspFixtures.mjs';

const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const STEP = 2 ** -10;
const INTERVAL = 0.125;
const STOP = 3;
const lines = [];

const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchangeEvents-'));
const options = engineOptionsFor(packages);

let nextId = 1000;
function fmuNode(id, name, { installed, ports }, fmuInterface, bind = {}) {
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface });
    const bindings = built.implementation.bindings.flatMap((binding) => {
        const given = bind[binding.key];
        if (!given) return [];
        return [given.value !== undefined ? { key: binding.key, kind: 'value', value: given.value } : { key: binding.key, kind: 'state', stateId: given.stateId }];
    });
    return { id, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings, providerApiVersion: 1 } };
}
const stateOf = (node, key) => node.implementation.states?.find((entry) => entry.key === key)?.stateId ?? node.implementation.outputs.find((entry) => entry.key === key).stateId;
function project(nodes, edges = []) {
    const exchange = nodes.some((node) => node.implementation?.interface === 'modelExchange');
    const resets = edges.some((edge) => edge.resets?.length) || nodes.some((node) => node.resets?.length);
    const requires = [...(exchange ? ['fmiModelExchange'] : []), ...(resets ? ['resets'] : [])];
    return { format: 'konjugate', version: 1, metadata: { projectName: 'Model Exchange events' }, ...(requires.length ? { requires } : {}), nodes, edges, runConfigurations: [], activeRunConfigurationId: null };
}
async function run(document, configuration) {
    try {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) return { error: String(outcome.error ?? outcome.diagnostics ?? 'no result') };
        return outcome.result;
    } catch (error) {
        const report = await validateWithEngine(JSON.stringify(document), options).catch(() => null);
        const issues = (report?.report?.issues ?? []).map((issue) => issue.message).join(' ');
        return { error: `${error.message}${issues ? ` ${issues}` : ''}` };
    }
}
async function samplesOf(document, configuration) {
    const result = await run(document, configuration);
    if (result.error) throw new Error(result.error);
    return result;
}
const valueAt = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;
const sameBits = (left, right) => left.length === right.length && left.every((value, index) => Object.is(value, right[index]));

// ---- The exact bouncing ball (Reference FMUs 0.0.42, BouncingBall: h0 = 1, g = 9.81, e = 0.7, stops once it leaves the floor slower than
// v_min = 0.1, h then DBL_MIN, v and g 0) --------------------------------------------------------------------------------------------------
const GRAVITY = 9.81;
const RESTITUTION = 0.7;
function exactBall(stop, h0 = 1, v0 = 0, t0 = 0) {
    const flights = [];
    // The first impact from (h0, v0) falling: h0 + v0 s - g s^2 / 2 = 0.
    let start = t0;
    let height = h0;
    let speed = v0;
    const bounces = [];
    for (;;) {
        const s = (speed + Math.sqrt(speed * speed + 2 * GRAVITY * height)) / GRAVITY;
        flights.push({ start, height, speed, end: start + s });
        const impact = start + s;
        if (impact > stop) break;
        bounces.push(impact);
        const after = RESTITUTION * (GRAVITY * s - speed);
        if (after < 0.1) {
            flights.push({ start: impact, height: 0, speed: 0, end: Infinity, rest: true });
            break;
        }
        start = impact;
        height = 0;
        speed = after;
    }
    return {
        bounces,
        at(time) {
            const flight = flights.find((entry) => time >= entry.start && time < entry.end) ?? flights.at(-1);
            if (flight.rest) return { h: 0, v: 0 };
            const s = time - flight.start;
            return { h: flight.height + flight.speed * s - GRAVITY * s * s / 2, v: flight.speed - GRAVITY * s };
        }
    };
}

// ---- FMPy's runs -----------------------------------------------------------------------------------------------------------------------
const fmpyInstalled = appleSilicon || spawnSync(process.env.PYTHON || 'python3', ['-E', '-c', 'import fmpy'], { encoding: 'utf8' }).status === 0;
const fmpy = appleSilicon ? JSON.parse(await readFile(join(fixtures, 'fmpyModelExchangeEvents.json'), 'utf8')) : fmpyInstalled ? await fmpyHere() : null;
async function fmpyHere() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmpyEvents-'));
    try {
        const fmus = [];
        for (const fmiVersion of ['2.0', '3.0']) {
            for (const name of ['BouncingBall', 'Stair']) {
                const path = join(directory, `${name}${fmiVersion[0]}.fmu`);
                await writeFile(path, await referenceFmuArchive(fmiVersion, name));
                fmus.push(`${name}${fmiVersion[0]}=${path}`);
            }
        }
        const output = join(directory, 'fmpy.json');
        const done = spawnSync(process.env.PYTHON || 'python3', ['-E', join(fixtures, 'fmpyModelExchangeEvents.py'), output, String(STOP), ...fmus], { encoding: 'utf8' });
        if (done.status !== 0) throw new Error(`FMPy's Model Exchange runs failed: ${done.error?.message ?? done.stderr}`);
        return JSON.parse(await readFile(output, 'utf8'));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

try {
    const balls = { '2.0': await installReferenceFmu('2.0', 'BouncingBall', packages), '3.0': await installReferenceFmu('3.0', 'BouncingBall', packages) };
    const stairs = { '2.0': await installReferenceFmu('2.0', 'Stair', packages), '3.0': await installReferenceFmu('3.0', 'Stair', packages) };

    // ---- Euler to the bit against FMPy ------------------------------------------------------------------------------------------------
    if (!fmpy) {
        lines.push('FMPy\'s Euler comparison skipped: FMPy is not installed here (pip install fmpy==0.3.21).');
    } else {
        for (const fmiVersion of ['2.0', '3.0']) {
            for (const [name, fmu, keys] of [['BouncingBall', balls[fmiVersion], ['h', 'v']], ['Stair', stairs[fmiVersion], ['counter']]]) {
                const node = fmuNode(1, name, fmu, 'modelExchange');
                const result = await samplesOf(project([node]), { targetTime: STOP, globalTimeStep: STEP, outputInterval: INTERVAL });
                const theirs = fmpy.runs.find((entry) => entry.name === `${name}${fmiVersion[0]}`);
                assert.equal(result.samples.length, theirs.time.length, `${name} ${fmiVersion}: as many samples as FMPy.`);
                result.samples.forEach((sample, index) => {
                    assert.equal(sample.time, theirs.time[index]);
                    for (const key of keys) {
                        const mine = valueAt(sample, stateOf(node, key));
                        assert.ok(Object.is(mine, theirs.values[key][index]), `${name} ${fmiVersion} Euler: ${key} at t = ${sample.time} is ${mine}, FMPy's ${theirs.values[key][index]}.`);
                    }
                });
                const taken = result.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                assert.ok(taken.length > 0, `${name} ${fmiVersion}: Euler takes events.`);
                assert.ok(taken.every((time) => theirs.events.includes(time)), `${name} ${fmiVersion}: every event Konjugate takes (${taken}) FMPy takes too (${theirs.events}).`);
                // FMPy's extra event after each bounce changes nothing; every event that changes something Konjugate takes too.
                const changing = name === 'Stair' ? theirs.events : theirs.events.filter((time, index) => index === 0 || time - theirs.events[index - 1] > 1.5 * STEP);
                assert.deepEqual(taken, changing, `${name} ${fmiVersion}: the events Konjugate takes are the ones that change something.`);
                assert.equal(result.modelExchangeEvents.atSubsteps, taken.length);
                assert.equal(result.modelExchangeEvents.latestSubstep, STEP);
            }
        }
        lines.push(`BouncingBall and Stair (FMI 2.0, 3.0) under Euler at h = 2^-10 equal FMPy ${fmpy.fmpy}'s Euler to the bit at ${fmpy.runs[0].time.length} points to t = ${STOP}, events at the same substep ends.`);
    }

    // ---- Exact bounces under the located methods --------------------------------------------------------------------------------------
    {
        const exact = exactBall(STOP);
        for (const fmiVersion of ['2.0', '3.0']) {
            const node = fmuNode(1, 'Ball', balls[fmiVersion], 'modelExchange');
            for (const method of ['rungeKutta4', 'tsit5', 'dormandPrince54', 'rodas5p', 'bdf']) {
                const configuration = { targetTime: STOP, globalTimeStep: method === 'rungeKutta4' ? 2 ** -7 : INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
                const result = await samplesOf(project([node]), configuration);
                const taken = result.modelExchangeEvents.eventList.map((event) => event.time);
                assert.equal(taken.length, exact.bounces.length, `${method} ${fmiVersion}: ${taken.length} bounces (${taken}), the exact ball ${exact.bounces.length} (${exact.bounces}).`);
                taken.forEach((time, index) => assert.ok(Math.abs(time - exact.bounces[index]) < 1e-9, `${method} ${fmiVersion}: bounce ${index + 1} at ${time}, exactly ${exact.bounces[index]}.`));
                const within = method === 'rungeKutta4' ? 1e-11 : 1e-7;
                for (const sample of result.samples) {
                    const expected = exact.at(sample.time);
                    for (const key of ['h', 'v']) {
                        const value = valueAt(sample, stateOf(node, key));
                        assert.ok(Math.abs(value - expected[key]) < within, `${method} ${fmiVersion}: ${key} at t = ${sample.time} is ${value}, exactly ${expected[key]}.`);
                    }
                }
            }
        }
        lines.push(`BouncingBall (FMI 2.0, 3.0) under Runge–Kutta 4, Tsit5, Dormand–Prince 5(4), Rodas5P and BDF: all ${exact.bounces.length} bounces within 1e-9 of the exact instants, heights and velocities within 1e-7 (Runge–Kutta 4 1e-11).`);
    }

    // ---- Stair's time events on the instant; Feedthrough's input events; Resource ---------------------------------------------------
    {
        for (const fmiVersion of ['2.0', '3.0']) {
            const node = fmuNode(1, 'Stair', stairs[fmiVersion], 'modelExchange');
            for (const method of ['rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
                const result = await samplesOf(project([node]), { targetTime: STOP, globalTimeStep: 0.375, outputInterval: 0.375, method, tolerance: { relative: 1e-8, absolute: 1e-8 } });
                const taken = result.modelExchangeEvents.eventList.map((event) => event.time);
                assert.deepEqual(taken, [1, 2, 3], `${method} ${fmiVersion}: Stair's time events at ${taken}.`);
                for (const sample of result.samples) {
                    const expected = 1 + Math.floor(sample.time + 1e-9);
                    assert.equal(valueAt(sample, stateOf(node, 'counter')), expected, `${method} ${fmiVersion}: Stair's counter at t = ${sample.time}.`);
                }
            }
        }
        lines.push('Stair (FMI 2.0, 3.0): time events at t = 1, 2, 3 exactly under Runge–Kutta 4, Tsit5, Rodas5P and BDF with global steps of 0.375.');

        for (const fmiVersion of ['2.0', '3.0']) {
            const feedthrough = await installReferenceFmu(fmiVersion, 'Feedthrough', packages);
            const clock = { id: 5, name: 'Clock', states: [{ id: 51, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], numerics: { substepsPerGlobalStep: 1 },
                sourceTerms: [{ id: 52, state: 'z', expression: '1', expressionModel: { latex: '1', bindings: [], output: { stateId: 51 }, mathJson: 1 }, parameters: [] }] };
            const node = fmuNode(1, 'Feedthrough', feedthrough, 'modelExchange', { float64DiscreteInput: { stateId: 51 }, float64ContinuousInput: { stateId: 51 }, int32Input: { value: 7 } });
            for (const method of ['rungeKutta4', 'tsit5', 'euler']) {
                const configuration = method === 'euler' ? { targetTime: 1, globalTimeStep: 0.25, outputInterval: 0.25 } : { targetTime: 1, globalTimeStep: 0.25, outputInterval: 0.25, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
                const result = await samplesOf(project([node, clock]), configuration);
                result.samples.forEach((sample, index) => {
                    const z = valueAt(sample, 51);
                    assert.ok(Math.abs(z - sample.time) < 1e-12);
                    // Taken at the instant opening each global step, after the sample at its start: the sample at a step's end shows what was
                    // taken at the step's start.
                    const taken = index === 0 ? 0 : valueAt(result.samples[index - 1], 51);
                    assert.ok(Object.is(valueAt(sample, stateOf(node, 'float64DiscreteOutput')), taken), `${method} ${fmiVersion}: the discrete output at t = ${sample.time} is the discrete input taken at the step's start, ${taken}.`);
                    assert.ok(Object.is(valueAt(sample, stateOf(node, 'float64ContinuousOutput')), z), `${method} ${fmiVersion}: the continuous output at t = ${sample.time}.`);
                    assert.equal(valueAt(sample, stateOf(node, 'int32Output')), 7);
                });
                assert.equal(result.modelExchangeEvents.taken, 3, `${method} ${fmiVersion}: an input event at every global step's instant within the run.`);
            }
        }
        lines.push('Feedthrough (FMI 2.0, 3.0): discrete inputs taken at every global step\'s instant (input events) under Runge–Kutta 4, Tsit5 and Euler.');

        for (const fmiVersion of ['2.0', '3.0']) {
            const resource = await installReferenceFmu(fmiVersion, 'Resource', packages);
            const me = fmuNode(1, 'Resource', resource, 'modelExchange');
            const cs = fmuNode(1, 'Resource', resource, 'coSimulation');
            const ran = { targetTime: 1, globalTimeStep: 0.5, outputInterval: 0.5 };
            const [meRun, csRun] = [await samplesOf(project([me]), ran), await samplesOf(project([cs]), ran)];
            const y = valueAt(meRun.samples.at(-1), stateOf(me, 'y'));
            assert.equal(y, valueAt(csRun.samples.at(-1), stateOf(cs, 'y')));
            assert.ok(y > 0, `Resource ${fmiVersion} reads its file in Model Exchange: y = ${y}.`);
        }
        lines.push('Resource (FMI 2.0, 3.0) reads its own file in Model Exchange and gives what it gives in Co-Simulation.');
    }

    // ---- Resets and FMU events at one instant -----------------------------------------------------------------------------------------
    {
        const ball = fmuNode(1, 'Ball', balls['3.0'], 'modelExchange');
        const h = stateOf(ball, 'h');
        const v = stateOf(ball, 'v');
        // A Konjugate node recording the bounces: on h < 0 a reset counts the bounce and records the velocity, reading the values just before
        // the instant (the impact's, negative), as the FMU's own update reads them.
        const recorder = { id: 2, name: 'Recorder', states: [{ id: 21, name: 'bounces', symbol: 'n', initialValue: 0, unit: '' }, { id: 22, name: 'impact', symbol: 'w', initialValue: 0, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [] };
        const reads = [{ kind: 'state', nodeId: 1, stateId: h, symbol: 'h' }, { kind: 'state', nodeId: 1, stateId: v, symbol: 'v' }, { kind: 'state', nodeId: 2, stateId: 21, symbol: 'n' }];
        const below = ['Less', 'h', 0];
        const watcher = {
            id: 3, name: 'Watches', source: { nodeId: 1, stateId: h }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', enabled: true, equation: '',
            equationModel: { latex: '', output: { role: 'target', stateId: 21 }, bindings: [], mathJson: null }, parameters: [],
            resets: [
                { id: 31, role: 'target', stateId: 21, when: { latex: 'h < 0', mathJson: below }, value: { latex: 'n + 1', mathJson: ['Add', 'n', 1] }, bindings: reads },
                { id: 32, role: 'target', stateId: 22, when: { latex: 'h < 0', mathJson: below }, value: { latex: 'v', mathJson: 'v' }, bindings: reads }
            ]
        };
        const exact = exactBall(1.25);
        for (const method of ['rungeKutta4', 'tsit5']) {
            const result = await samplesOf(project([ball, recorder], [watcher]), { targetTime: 1.25, globalTimeStep: method === 'rungeKutta4' ? 2 ** -7 : INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: 1e-10, absolute: 1e-10 } });
            const end = result.samples.at(-1);
            assert.equal(valueAt(end, 21), 2, `${method}: two bounces counted by the reset.`);
            const second = exact.bounces[1];
            const impact = -(GRAVITY * (second - exact.bounces[0]) - RESTITUTION * GRAVITY * exact.bounces[0]);
            assert.ok(Math.abs(valueAt(end, 22) - impact) < 1e-7, `${method}: the reset read the velocity just before the second bounce, ${impact}, not after it: ${valueAt(end, 22)}.`);
            assert.ok(Math.abs(valueAt(end, v) - exact.at(1.25).v) < 1e-7, `${method}: the ball itself bounced: v = ${valueAt(end, v)}.`);
        }
        // A reset that changes an FMU's input: a Konjugate state set to 5 when the ball bounces, read by Feedthrough's discrete
        // input, which the FMU takes in the next round of the same instant: its discrete output is 5 from the bounce on.
        const feedthrough = await installReferenceFmu('3.0', 'Feedthrough', packages);
        const level = { id: 4, name: 'Level', states: [{ id: 41, name: 'level', symbol: 'l', initialValue: 0, unit: '' }], numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [] };
        const through = fmuNode(5, 'Feedthrough', feedthrough, 'modelExchange', { float64DiscreteInput: { stateId: 41 } });
        const setter = {
            id: 6, name: 'Sets', source: { nodeId: 1, stateId: h }, target: { nodeId: 4, stateId: 41 }, directionality: 'directed', enabled: true, equation: '',
            equationModel: { latex: '', output: { role: 'target', stateId: 41 }, bindings: [], mathJson: null }, parameters: [],
            resets: [{ id: 61, role: 'target', stateId: 41, when: { latex: 'h < 0', mathJson: below }, value: { latex: '5', mathJson: 5 }, bindings: [{ kind: 'state', nodeId: 1, stateId: h, symbol: 'h' }] }]
        };
        const result = await samplesOf(project([ball, level, through], [setter]), { targetTime: 0.6, globalTimeStep: 0.05, outputInterval: 0.05, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 } });
        const first = exact.bounces[0];
        for (const sample of result.samples) {
            const expected = sample.time >= first ? 5 : 0;
            assert.equal(valueAt(sample, stateOf(through, 'float64DiscreteOutput')), expected, `Feedthrough's discrete output at t = ${sample.time}, the bounce at ${first}.`);
        }
        const atBounce = result.modelExchangeEvents.eventList.filter((event) => Math.abs(event.time - first) < 1e-9).map((event) => event.nodeId).sort();
        assert.deepEqual(atBounce, [1, 5], `At the bounce the ball and Feedthrough each take an event: ${JSON.stringify(result.modelExchangeEvents.eventList)}.`);
        lines.push('A reset and BouncingBall\'s bounce at one instant read the values before it (Runge–Kutta 4, Tsit5); a reset changing Feedthrough\'s input is taken in the next round of the same instant.');
    }

    // ---- A checkpoint across an event; a session's restore as an event ---------------------------------------------------------------
    {
        const ball = fmuNode(1, 'Ball', balls['2.0'], 'modelExchange');
        const ids = [stateOf(ball, 'h'), stateOf(ball, 'v')];
        for (const method of ['euler', 'rungeKutta4', 'tsit5']) {
            const configuration = method === 'euler' ? { globalTimeStep: STEP * 8, outputInterval: INTERVAL } : { globalTimeStep: method === 'rungeKutta4' ? 0.0625 : INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: 1e-8, absolute: 1e-8 } };
            if (method === 'euler') ball.numerics = { substepsPerGlobalStep: 8 };
            const whole = await samplesOf(project([ball]), { ...configuration, targetTime: 2 });
            const first = await samplesOf(project([ball]), { ...configuration, targetTime: 0.5 });
            const continued = await samplesOf(project([ball]), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
            const ends = (result) => ids.map((id) => valueAt(result.samples.at(-1), id));
            assert.ok(sameBits(ends(continued), ends(whole)), `${method}: continued across the bounces from t = 0.5: ${ends(continued)}, the whole run ${ends(whole)}.`);
            ball.numerics = { substepsPerGlobalStep: 1 };
        }
        lines.push('A checkpoint at t = 0.5 continued across the following bounces to t = 2 matches the whole run to the bit (Euler, Runge–Kutta 4, Tsit5).');

        const session = await EngineSession.start(JSON.stringify(project([ball])), { globalTimeStep: 0.01, outputInterval: 0.01, checkpointInterval: 0.1, method: 'rungeKutta4' }, options);
        try {
            await session.advanceTo(0.3, { takeCheckpoints: true });
            const before = exactBall(0.2).at(0.2);
            // Put the ball 1 cm below the floor, still falling: restored, it is an event, and the FMU's update bounces it at once.
            await session.restoreCheckpoint(0.2, [{ stateId: ids[0], value: -0.01 }]);
            const advanced = await session.advanceTo(0.25);
            const at = (sample) => ids.map((id) => sample.values[session.stateIds.indexOf(id)]);
            const [hEnd, vEnd] = at(advanced.samples.at(-1));
            const away = RESTITUTION * -before.v;
            const s = 0.05;
            assert.ok(Math.abs(vEnd - (away - GRAVITY * s)) < 1e-11, `After the restore the ball left the floor at ${away}: v at 0.25 is ${vEnd}.`);
            assert.ok(Math.abs(hEnd - (away * s - GRAVITY * s * s / 2)) < 1e-11, `After the restore h at 0.25 is ${hEnd}.`);
        } finally {
            await session.close();
        }
        lines.push('A live session\'s restore with the ball put below the floor is an event: the FMU bounces it at once (Runge–Kutta 4, exact to 1e-11).');
    }

    // ---- terminateSimulation --------------------------------------------------------------------------------------------------------
    {
        const directory = await mkdtemp(join(tmpdir(), 'konjugateLagStop-'));
        try {
            const lag = await installLagFmu(packages, directory);
            const node = fmuNode(1, 'Lag', lag, 'modelExchange', { stopAt: { value: 0.55 } });
            const x = stateOf(node, 'x');
            for (const method of ['rungeKutta4', 'tsit5', 'euler']) {
                const configuration = method === 'euler' ? { targetTime: 1.5, globalTimeStep: 0.05, outputInterval: 0.05 } : { targetTime: 1.5, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
                const result = await samplesOf(project([node]), configuration);
                const stopped = result.samples.filter((sample) => sample.time >= 0.55 - 1e-12).map((sample) => valueAt(sample, x));
                assert.ok(stopped.length > 5 && stopped.every((value) => Object.is(value, stopped[0])), `${method}: Lag's state holds from its stop on: ${stopped}.`);
                const expected = method === 'euler' ? (1 - 0.05) ** 11 : Math.exp(-0.55);
                // Runge–Kutta 4's error at 0.125 is some 1e-7; Tsit5 keeps its tolerance; Euler's x (1 - h) at each step, to rounding.
                assert.ok(Math.abs(stopped[0] - expected) < { euler: 1e-14, rungeKutta4: 1e-6, tsit5: 1e-8 }[method], `${method}: Lag stopped at x = ${stopped[0]}, expected ${expected}.`);
                assert.equal(result.samples.at(-1).time, 1.5, `${method}: the run goes on to its end.`);
            }
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
        lines.push('terminateSimulation (Lag\'s stopAt = 0.55): the node is frozen at the time event, its state held, and the run goes on (Runge–Kutta 4, Tsit5, Euler).');
    }

    // ---- A time event across a checkpoint; a stale next event time; a step event; a live restore after the FMU ended ------------------
    // Stair continued from t = 2.5 takes its next time event at 3 only, as the whole run does (its counter is not stepped again at the
    // restore, which the event a fresh instance's initialization at t = 0 reports would do).
    {
        for (const fmiVersion of ['2.0', '3.0']) {
            const stair = fmuNode(1, 'Stair', stairs[fmiVersion], 'modelExchange');
            const counter = stateOf(stair, 'counter');
            for (const method of ['euler', 'rungeKutta4', 'tsit5']) {
                const configuration = { globalTimeStep: INTERVAL, outputInterval: INTERVAL, ...(method === 'euler' ? {} : { method, tolerance: { relative: 1e-8, absolute: 1e-8 } }) };
                const whole = await samplesOf(project([stair]), { ...configuration, targetTime: 3.5 });
                const first = await samplesOf(project([stair]), { ...configuration, targetTime: 2.5 });
                const continued = await samplesOf(project([stair]), { ...configuration, targetTime: 3.5, startCheckpoint: first.checkpoints.at(-1) });
                const taken = continued.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                assert.deepEqual(taken, [3], `Stair ${fmiVersion} ${method} continued from 2.5: its events at ${taken}.`);
                assert.equal(valueAt(continued.samples.at(-1), counter), valueAt(whole.samples.at(-1), counter), `Stair ${fmiVersion} ${method}: the counter continued from 2.5 is the whole run's.`);
            }
        }
        lines.push('Stair (FMI 2.0, 3.0) continued from a checkpoint at t = 2.5 takes its next time event at 3 only, its counter the whole run\'s (Euler, Runge–Kutta 4, Tsit5).');

        const directory = await mkdtemp(join(tmpdir(), 'konjugateLagEvents-'));
        try {
            const lag = await installLagFmu(packages, directory);
            // A run that stands still is cancelled after a minute, its engine stopped, rather than left running.
            const withinAMinute = async (document, configuration, what) => {
                const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
                const timer = setTimeout(() => void execution.cancel(), 60000);
                try {
                    return await execution.completion;
                } catch (error) {
                    throw new Error(`${what} did not finish: ${error.message}`);
                } finally {
                    clearTimeout(timer);
                }
            };
            // Lag reports staleEventAt = 0.3 as its next event, and once taken goes on reporting it: no event, not a run standing still at 0.3.
            {
                const node = fmuNode(1, 'Lag', lag, 'modelExchange', { staleEventAt: { value: 0.3 } });
                const x = stateOf(node, 'x');
                for (const method of ['rungeKutta4', 'tsit5', 'bdf', 'euler']) {
                    const configuration = method === 'euler' ? { targetTime: 1, globalTimeStep: 0.05, outputInterval: 0.05 } : { targetTime: 1, globalTimeStep: 0.05, outputInterval: 0.05, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
                    const result = await withinAMinute(project([node]), configuration, `Lag with a stale next event time under ${method}`);
                    assert.equal(result.samples.at(-1).time, 1);
                    const expected = method === 'euler' ? 0.95 ** 20 : Math.exp(-1);
                    const end = valueAt(result.samples.at(-1), x);
                    assert.ok(Math.abs(end - expected) < { euler: 1e-14, rungeKutta4: 1e-7, tsit5: 1e-8, bdf: 1e-6 }[method], `${method}: Lag with a stale next event time ends at x = ${end}, expected ${expected}.`);
                    const taken = result.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                    assert.equal(taken.filter((time) => Math.abs(time - 0.3) < 1e-9).length, 1, `${method}: Lag's time event at 0.3 is taken once: ${taken}.`);
                }
            }
            // A step event: the first completed integrator step at or after stepEventAt = 0.5 asks for one, at which Lag halves x.
            {
                const node = fmuNode(1, 'Lag', lag, 'modelExchange', { stepEventAt: { value: 0.5 } });
                const x = stateOf(node, 'x');
                for (const method of ['rungeKutta4', 'tsit5', 'bdf', 'euler']) {
                    const configuration = method === 'euler' ? { targetTime: 1, globalTimeStep: 0.05, outputInterval: 0.05 } : { targetTime: 1, globalTimeStep: 0.05, outputInterval: 0.05, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
                    const result = await samplesOf(project([node]), configuration);
                    const expected = 0.5 * (method === 'euler' ? 0.95 ** 20 : Math.exp(-1));
                    const end = valueAt(result.samples.at(-1), x);
                    assert.ok(Math.abs(end - expected) < { euler: 1e-14, rungeKutta4: 1e-7, tsit5: 1e-8, bdf: 1e-6 }[method], `${method}: Lag halved at its step event ends at x = ${end}, expected ${expected}.`);
                    const taken = result.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                    assert.equal(taken.length, 1, `${method}: one step event: ${taken}.`);
                    assert.ok(taken[0] >= 0.5 - 1e-12 && taken[0] <= 0.55 + 1e-12, `${method}: the step event is taken at the step after 0.5: ${taken[0]}.`);
                }
            }
            lines.push('Lag reporting a next event time already taken (0.3, FMI forbids it) takes it once and runs on to its end; Lag\'s step event halves x once, at the step after 0.5 (Runge–Kutta 4, Tsit5, BDF, Euler).');
            // A live session going back to before the FMU ended the simulation (stopAt = 0.55): the FMU runs again from the checkpoint.
            {
                const node = fmuNode(1, 'Lag', lag, 'modelExchange', { stopAt: { value: 0.55 } });
                const x = stateOf(node, 'x');
                const session = await EngineSession.start(JSON.stringify(project([node])), { globalTimeStep: 0.05, outputInterval: 0.05, checkpointInterval: 0.1, method: 'rungeKutta4' }, options);
                try {
                    await session.advanceTo(1, { takeCheckpoints: true });
                    await session.restoreCheckpoint(0.3);
                    const advanced = await session.advanceTo(0.5);
                    const end = advanced.samples.at(-1).values[session.stateIds.indexOf(x)];
                    assert.ok(Math.abs(end - Math.exp(-0.5)) < 1e-7, `Lag restored at 0.3 after it ended at 0.55 decays again: x at 0.5 is ${end}, expected ${Math.exp(-0.5)}.`);
                } finally {
                    await session.close();
                }
            }
            lines.push('A live session restored to before Lag ended the simulation (stopAt = 0.55) runs Lag again from the checkpoint (Runge–Kutta 4).');
            // An FMU indicator that changes faster than location's limit (sin 2 pi 200 t): once the conditions chatter, an FMU whose indicator
            // changed at an internal step's start takes its event there, and the run says so.
            {
                const chattering = await installLagFmu(packages, directory, { chatter: true });
                const node = fmuNode(1, 'Lag', chattering, 'modelExchange', { chatterFrequency: { value: 200 } });
                const seen = stateOf(node, 'eventsSeen');
                const result = await samplesOf(project([node]), { targetTime: 1, globalTimeStep: 1, outputInterval: 1, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 } });
                const taken = result.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                assert.ok(taken.length > 100, `Lag's chattering indicator: ${taken.length} events.`);
                const located = taken[99];
                const later = taken.filter((time) => time > located && time < 1);
                assert.ok(later.length > 0, `Lag's chattering indicator: events after the conditions began to chatter at ${located}: ${later}.`);
                assert.equal(valueAt(result.samples.at(-1), seen) - valueAt(result.samples[0], seen), taken.filter((time) => time > 0).length, 'Lag saw an event update for each event the run took.');
                const findings = (result.stabilityFindings ?? []).map((finding) => finding.code);
                assert.ok(findings.includes('eventsChattering') && findings.includes('modelExchangeEventsChattering'), `The chattering run says so, and that FMU events were taken at internal steps' starts: ${findings}.`);
            }
            // At 50 Hz, its indicator exactly zero at the start: each crossing is one event, none taken again at the instant it was put at
            // (an update that moves nothing leaves the indicator a rounding from zero, on either side, and it waits to move away).
            {
                const chattering = await installLagFmu(packages, directory, { chatter: true });
                const node = fmuNode(1, 'Lag', chattering, 'modelExchange', { chatterFrequency: { value: 50 } });
                const result = await samplesOf(project([node]), { targetTime: 1, globalTimeStep: 1, outputInterval: 1, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 } });
                const taken = result.modelExchangeEvents?.eventList?.map((event) => event.time) ?? [];
                assert.equal(new Set(taken).size, taken.length, `Lag's 50 Hz indicator: no instant taken twice: ${taken.slice(0, 12)}.`);
                assert.ok(!(result.stabilityFindings ?? []).some((finding) => finding.code === 'eventsChattering'), 'Lag\'s 50 Hz indicator does not chatter.');
            }
            lines.push('An FMU indicator chattering faster than location\'s limit (Tsit5): after the limit its events are taken at the internal steps\' starts it changed by, not lost, and the run says so; at 50 Hz each crossing is one event.');
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    }

    // ---- The same FMU in Co-Simulation and in Model Exchange -------------------------------------------------------------------------
    // BouncingBall's Co-Simulation binary integrates with its own fixed-step scheme at 0.01 inside each step, which moves h with the velocity
    // already updated, and takes a bounce at the end of the internal step it happened in; Konjugate's Euler at 0.01 moves h with the velocity
    // at the step's start. Their velocities agree to rounding (1e-13) until the first bounce (both v += 0.01 g, summed in their own orders), their heights differ by their
    // schemes' first-order difference (at most g h t), and they bounce in the same step, both within one step of the exact instant.
    {
        const first = exactBall(1).bounces[0];
        for (const fmiVersion of ['2.0', '3.0']) {
            const cs = fmuNode(1, 'Ball', balls[fmiVersion], 'coSimulation');
            const me = fmuNode(1, 'Ball', balls[fmiVersion], 'modelExchange');
            const ran = { targetTime: 1, globalTimeStep: 0.01, outputInterval: 0.01 };
            const [csRun, meRun] = [await samplesOf(project([cs]), ran), await samplesOf(project([me]), ran)];
            const bounceOf = (result, node) => result.samples.find((sample) => valueAt(sample, stateOf(node, 'v')) > 0).time;
            const [csBounce, meBounce] = [bounceOf(csRun, cs), bounceOf(meRun, me)];
            assert.equal(csBounce, meBounce, `BouncingBall ${fmiVersion}: Co-Simulation bounces in the step ending at ${csBounce}, Model Exchange at ${meBounce}.`);
            assert.ok(meBounce - first > 0 && meBounce - first <= 0.01 + 1e-12, `BouncingBall ${fmiVersion}: the bounce is in the step after the exact instant ${first}: ${meBounce}.`);
            let largest = 0;
            csRun.samples.filter((sample) => sample.time < first).forEach((sample, index) => {
                const other = meRun.samples[index];
                const velocity = Math.abs(valueAt(sample, stateOf(cs, 'v')) - valueAt(other, stateOf(me, 'v')));
                assert.ok(velocity <= 1e-13, `BouncingBall ${fmiVersion}: v at t = ${sample.time} differs between the interfaces by ${velocity}.`);
                const difference = Math.abs(valueAt(sample, stateOf(cs, 'h')) - valueAt(other, stateOf(me, 'h')));
                assert.ok(difference <= GRAVITY * 0.01 * sample.time + 1e-12, `BouncingBall ${fmiVersion}: h at t = ${sample.time} differs by ${difference}.`);
                largest = Math.max(largest, difference);
            });
            lines.push(`BouncingBall ${fmiVersion} in Co-Simulation and in Model Exchange (Euler at 0.01): the same velocities to rounding before the bounce, heights within ${largest.toExponential(1)} (their schemes' first-order difference), the bounce in the same step.`);
        }
    }

    // ---- Co-Simulation import: a checkpoint keeps what its parameters were set to ---------------------------------------------------
    // A run continued from a checkpoint with BouncingBall's tunable e changed takes it (the next bounce leaves at the new e), and with its
    // fixed g changed stops, naming g and both values, as the run itself does and as Model Exchange import does.
    {
        const ran = { globalTimeStep: 0.01, outputInterval: 0.01 };
        for (const fmiVersion of ['2.0', '3.0']) {
            const ball = fmuNode(1, 'Ball', balls[fmiVersion], 'coSimulation');
            ball.implementation.bindings = [{ key: 'e', kind: 'parameter', sharedParameterId: 90 }, { key: 'g', kind: 'parameter', sharedParameterId: 91 }];
            const withParameters = (e, g) => ({
                ...project([ball]),
                sharedParameters: [{ id: 90, name: 'e', symbol: 'e', value: e, unit: '', mode: 'constant' }, { id: 91, name: 'g', symbol: 'g', value: g, unit: '', mode: 'constant' }]
            });
            const v = stateOf(ball, 'v');
            const first = await samplesOf(withParameters(0.7, -9.81), { ...ran, targetTime: 0.3 });
            const kept = await samplesOf(withParameters(0.7, -9.81), { ...ran, targetTime: 0.6, startCheckpoint: first.checkpoints.at(-1) });
            const tuned = await samplesOf(withParameters(0.9, -9.81), { ...ran, targetTime: 0.6, startCheckpoint: first.checkpoints.at(-1) });
            const away = (result) => result.samples.find((sample) => valueAt(sample, v) > 0);
            const [keptAway, tunedAway] = [away(kept), away(tuned)];
            assert.equal(keptAway.time, tunedAway.time);
            const ratio = valueAt(tunedAway, v) / valueAt(keptAway, v);
            assert.ok(ratio > 1.2 && ratio < 1.35, `Co-Simulation ${fmiVersion}: continued with e = 0.9 the ball leaves the floor at ${valueAt(tunedAway, v)}, at e = 0.7 ${valueAt(keptAway, v)}.`);
            const refused = await run(withParameters(0.7, -5), { ...ran, targetTime: 0.6, startCheckpoint: first.checkpoints.at(-1) });
            assert.match(refused.error ?? '', /'g'[^]*-9\.81[^]*-5/, `Co-Simulation ${fmiVersion}: a fixed g changed for the continued run stops it in words: ${refused.error}`);
            // Continued with g no longer bound (one binding fewer than the checkpoint was written with): the FMU's state is restored as it was.
            const fewer = { ...withParameters(0.7, -9.81), nodes: [{ ...ball, implementation: { ...ball.implementation, bindings: [ball.implementation.bindings[0]] } }] };
            fewer.sharedParameters = fewer.sharedParameters.slice(0, 1);
            const unbound = await run(fewer, { ...ran, targetTime: 0.6, startCheckpoint: first.checkpoints.at(-1) });
            assert.ok(!unbound.error, `Co-Simulation ${fmiVersion}: continued with a binding fewer: ${unbound.error}`);
            const unboundAway = away(unbound);
            assert.ok(unboundAway.time === keptAway.time && Object.is(valueAt(unboundAway, v), valueAt(keptAway, v)), `Co-Simulation ${fmiVersion}: continued with a binding fewer the ball leaves the floor as it does with both bound.`);
        }
        lines.push('Co-Simulation import continued from a checkpoint (BouncingBall, FMI 2.0, 3.0): a changed tunable e is taken, a changed fixed g stops the run naming both values, and one binding fewer restores the FMU\'s state as it was.');
    }

    lines.push(...await checkExportRoundTrip(balls['3.0']));

    const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
    if (!openModelica) {
        lines.push('OpenModelica checks skipped: set KONJUGATE_OPENMODELICA_HOME to an OpenModelica installation to run them.');
    } else {
        lines.push(...await checkOpenModelica(openModelica));
    }
    console.log(`fmiModelExchangeEvents: passed.\n  ${lines.join('\n  ')}`);
} finally {
    await rm(packages, { recursive: true, force: true });
}

// ---- A model with an ME node with events, exported and imported again ----------------------------------------------------------------
// FMU export (C++, Python, an FMU) refuses a model with an FMU node by its name, either interface, as it did (codeExport.fmuNode). SSP
// export writes the FMU as a component of its own beside the FMU Konjugate builds for the rest (here z' = h); until SSP's Model Exchange
// components run (stage 3, which writes implementation="ModelExchange"), the component comes back in Co-Simulation, so the opened
// package is compared with the original run with BouncingBall in Co-Simulation: the ball to the bit, z to the rounding of the exported
// part's own integration (1e-12). Notes for stage 5 (ME export): the same document is the round trip's fixture once Konjugate exports
// Model Exchange; the ball's samples here are its Co-Simulation reference.
async function checkExportRoundTrip(ball) {
    const engineOptions = { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false };
    const modelOf = (fmuInterface) => {
        const node = fmuNode(1, 'Ball', ball, fmuInterface);
        const h = stateOf(node, 'h');
        const integral = { id: 2, name: 'Integral', type: 'Body', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, states: [{ id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [],
            appearance: { type: 'primitive', shape: 'box', color: '#5d7885' } };
        const reads = { id: 3, name: 'Reads', source: { nodeId: 1, stateId: h }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: 'h', parameters: [],
            equationModel: { latex: 'h', output: { role: 'target', stateId: 21 }, mathJson: 'h', bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: h, symbol: 'h' }] } };
        return { ...project([node, integral], [reads]), runConfigurations: [{ id: 900, name: 'Run', targetTime: 1, globalTimeStep: 0.01, outputInterval: 0.01 }], activeRunConfigurationId: 900 };
    };
    const exchange = modelOf('modelExchange');
    assert.throws(() => refuseFmuNodes(exchange), (error) => error.key === 'codeExport.fmuNode', 'FMU export refuses a model with an ME FMU node by its name, as it refuses a Co-Simulation one.');
    const { bytes, plan } = await buildSspExport(structuredClone(exchange), { fmuDirectory: packages, engineOptions, name: 'Bouncing', sspVersion: '2.0' });
    assert.deepEqual(plan.problems, []);
    const opened = await importSspSystem(readSspArchive(bytes, { fileName: 'Bouncing.ssp' }), { prepareFmu: libraryPreparer(packages) });
    assert.deepEqual(opened.report.notBroughtIn, [], 'Everything exported comes back in.');
    const settings = { targetTime: 1, globalTimeStep: 0.01, outputInterval: 0.01 };
    const flat = (document) => {
        const done = stripEdgeGroups(executionProjectDocument(document));
        done.requires = (done.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
        return done;
    };
    const back = await samplesOf(flat(opened.document), settings);
    const cosimulation = modelOf('coSimulation');
    const reference = await samplesOf(cosimulation, settings);
    const named = (result, document) => {
        const names = new Map();
        for (const node of flat(document).nodes) for (const state of node.states ?? []) names.set(state.id, `${state.name}`);
        return result.samples.map((sample) => Object.fromEntries(sample.states.map((state) => [names.get(state.stateId), state.value])));
    };
    const [backValues, referenceValues] = [named(back, opened.document), named(reference, cosimulation)];
    assert.equal(backValues.length, referenceValues.length);
    let largest = 0;
    backValues.forEach((sample, index) => {
        for (const key of ['h', 'v']) {
            assert.ok(Object.is(sample[key], referenceValues[index][key]), `The opened package's ${key} at sample ${index} is ${sample[key]}, the original's (Co-Simulation) ${referenceValues[index][key]}.`);
        }
        largest = Math.max(largest, Math.abs(sample['Integral.z'] - referenceValues[index].z));
    });
    assert.ok(largest <= 1e-12, `z in the opened package differs from the original's by ${largest}.`);
    return [`A model with BouncingBall in Model Exchange exports as SSP and opens again (the component in Co-Simulation until stage 3): the ball to the bit against the original in Co-Simulation, z within ${largest.toExponential(1)}; FMU export refuses it by the node's name, as for Co-Simulation.`];
}
// ---- FMUs with events built by OpenModelica ----------------------------------------------------------------------------------------
// BouncingBallOM (fixtures/modelExchange/BouncingBallOM.mo: when h <= 0, reinit(v, -e pre(v))) and Sampler (Sampler.mo: a ramp held at
// sample(0.25, 0.25), time events, and counted once past 0.6, a when-clause on a crossing), built as FMI 2.0 Model Exchange FMUs by omc,
// run by FMPy (Euler at 2^-10, as above: to the bit, Konjugate's events among FMPy's), by OMSimulator (CVODE at relative tolerance 1e-10)
// and by Konjugate. Konjugate's Tsit5 at 1e-10 lands on the bounces and the samples where they are; CVODE's root finding puts a bounce
// within its own tolerance of the instant, and each bounce's error carries into the flight after it, so the two agree within 1e-6 (and
// Konjugate's ball within 1e-7 of the exact one, as the Reference FMU's); the sampled ramp is exact in both (x' = 1), within 1e-9.
async function checkOpenModelica(home) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateOpenModelicaEvents-'));
    try {
        for (const name of ['BouncingBallOM', 'Sampler']) await writeFile(join(directory, `${name}.mo`), await readFile(join(fixtures, `${name}.mo`)));
        await writeFile(join(directory, 'build.mos'), ['BouncingBallOM', 'Sampler'].map((name) => `loadFile("${name}.mo"); getErrorString();\nbuildModelFMU(${name}, version="2.0", fmuType="me", platforms={"static"}); getErrorString();\n`).join(''));
        const omc = join(home, 'bin', process.platform === 'win32' ? 'omc.exe' : 'omc');
        const built = spawnSync(omc, ['build.mos'], { cwd: directory, encoding: 'utf8' });
        const paths = { ball: join(directory, 'BouncingBallOM.fmu'), sampler: join(directory, 'Sampler.fmu') };
        if (built.status !== 0 || !Object.values(paths).every((path) => existsSync(path))) throw new Error(`omc could not build the event FMUs: ${built.stdout}${built.stderr}`);
        const fmus = {};
        for (const [key, path] of Object.entries(paths)) {
            const installed = await installFmuArchive(await readFile(path), { directory: packages, version: '1.0.0', overwrite: true });
            fmus[key] = { installed, ports: await describeInstalledFmuPorts(packages, installed.guid, installed.version) };
        }
        const done = [];
        const ball = fmuNode(1, 'Ball', fmus.ball, 'modelExchange');
        const sampler = fmuNode(1, 'Sampler', fmus.sampler, 'modelExchange');
        const stop = 2;
        // FMPy's Euler, to the bit.
        if (fmpyInstalled) {
            const output = join(directory, 'fmpy.json');
            const ran = spawnSync(process.env.PYTHON || 'python3', ['-E', join(fixtures, 'fmpyModelExchangeEvents.py'), output, String(stop), `Ball=${paths.ball}`, `Sampler=${paths.sampler}`], { encoding: 'utf8' });
            if (ran.status !== 0) throw new Error(`FMPy's runs of the OpenModelica FMUs failed: ${ran.stderr}`);
            const fmpyRuns = JSON.parse(await readFile(output, 'utf8'));
            for (const [node, name, keys] of [[ball, 'Ball', ['h', 'v']], [sampler, 'Sampler', ['x', 'held', 'count']]]) {
                const result = await samplesOf(project([node]), { targetTime: stop, globalTimeStep: STEP, outputInterval: INTERVAL });
                const theirs = fmpyRuns.runs.find((entry) => entry.name === name);
                assert.equal(result.samples.length, theirs.time.length);
                result.samples.forEach((sample, index) => {
                    for (const key of keys) {
                        const mine = valueAt(sample, stateOf(node, key));
                        assert.ok(Object.is(mine, theirs.values[key][index]), `OpenModelica's ${name} Euler: ${key} at t = ${sample.time} is ${mine}, FMPy's ${theirs.values[key][index]}.`);
                    }
                });
                const taken = result.modelExchangeEvents.eventList.map((event) => event.time);
                assert.ok(taken.length > 0 && taken.every((time) => theirs.events.includes(time)), `OpenModelica's ${name}: Konjugate's events (${taken}) are among FMPy's (${theirs.events}).`);
            }
            done.push(`OpenModelica's BouncingBallOM and Sampler (FMI 2.0 Model Exchange) under Euler at 2^-10 equal FMPy ${fmpyRuns.fmpy}'s Euler to the bit at ${fmpyRuns.runs[0].time.length} points, events at the same substep ends.`);
        } else {
            done.push('OpenModelica FMUs against FMPy skipped: FMPy is not installed here.');
        }
        // OMSimulator's CVODE, within tolerance; and the exact ball.
        const omsOutput = join(directory, 'oms.json');
        const library = (await readdir(join(home, 'lib'))).map((entry) => join(home, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator')));
        const omsRun = spawnSync(process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3', [join(fixtures, 'omsimulatorModelExchange.py'), omsOutput, `Ball=${paths.ball}:h,v`, `Sampler=${paths.sampler}:x,held`],
            { encoding: 'utf8', env: { ...process.env, PYTHONPATH: library ?? '' } });
        if (omsRun.status !== 0) throw new Error(`OMSimulator's runs of the OpenModelica FMUs failed: ${omsRun.stderr}`);
        const omsRuns = JSON.parse(await readFile(omsOutput, 'utf8'));
        const tight = { targetTime: stop, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 } };
        const exact = exactBall(stop);
        let largest = { ball: 0, sampler: 0 };
        for (const [node, name, keys, key] of [[ball, 'Ball', ['h', 'v'], 'ball'], [sampler, 'Sampler', ['x', 'held'], 'sampler']]) {
            const result = await samplesOf(project([node]), tight);
            const cvode = omsRuns.runs.find((entry) => entry.name === name && entry.solver === 'cvode');
            result.samples.forEach((sample, index) => {
                for (const variable of keys) {
                    const mine = valueAt(sample, stateOf(node, variable));
                    const difference = Math.abs(mine - cvode.values[variable][index]);
                    largest[key] = Math.max(largest[key], difference);
                    assert.ok(difference <= (key === 'ball' ? 1e-6 : 1e-9), `OpenModelica's ${name} Tsit5: ${variable} at t = ${sample.time} is ${mine}, OMSimulator's CVODE ${cvode.values[variable][index]}.`);
                    if (key === 'ball') assert.ok(Math.abs(mine - exact.at(sample.time)[variable]) < 1e-7, `OpenModelica's ball: ${variable} at t = ${sample.time} is ${mine}, exactly ${exact.at(sample.time)[variable]}.`);
                }
                if (key === 'sampler') {
                    const held = valueAt(sample, stateOf(node, 'held'));
                    assert.ok(Math.abs(held - Math.floor(sample.time / 0.25 + 1e-9) * 0.25) < 1e-12, `Sampler: held at t = ${sample.time} is ${held}.`);
                    assert.equal(valueAt(sample, stateOf(node, 'count')), sample.time > 0.6 ? 1 : 0, `Sampler: count at t = ${sample.time}.`);
                }
            });
            if (key === 'ball') {
                // OpenModelica's indicator is the relation h <= 0, which changes again as the ball leaves the floor it was put on, a rounding
                // after the bounce: an event of its own (CVODE sees it too) that changes nothing. Every event is at a bounce, every bounce has one.
                const taken = result.modelExchangeEvents.eventList.map((event) => event.time);
                const near = (time) => exact.bounces.find((bounce) => Math.abs(time - bounce) < 1e-9);
                assert.ok(taken.every((time) => near(time) !== undefined), `OpenModelica's ball takes events only at its bounces: ${taken}, exactly ${exact.bounces}.`);
                assert.ok(exact.bounces.every((bounce) => taken.some((time) => Math.abs(time - bounce) < 1e-9)), `OpenModelica's ball bounces at every exact instant: ${taken}, exactly ${exact.bounces}.`);
            }
        }
        done.push(`OpenModelica's FMUs under Tsit5 at 1e-10: BouncingBallOM within ${largest.ball.toExponential(1)} of OMSimulator's CVODE and 1e-7 of the exact ball, bounces within 1e-9 of the exact instants; Sampler within ${largest.sampler.toExponential(1)}, held (to rounding) and counted at the exact instants.`);
        return done;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
