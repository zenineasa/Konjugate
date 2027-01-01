/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Loops between Model Exchange FMUs (docs/proposals/algebraicConstraints.md, stage 1): outputs that depend instantly on each other in a
// ring, solved together by Newton at every stage (the instant system, engine/src/instantSystem.cpp), where Konjugate used to refuse them.
//
//   - Here, with the hand-authored Lag FMU (fixtures/fmi2LagModelExchangeFixture.cpp, compiled here): a plant y = x + u / 2, x' = -x + u and
//     a gain y = -2 u in a ring, so u = -x, y = x / 2 and x = e^-2t. Every method against that (Euler node by node, Runge–Kutta 4 with its
//     order measured at 4, Dormand–Prince 5(4), Tsit5, Rodas4, Rodas5P, BDF), and the loop's outputs agreeing at every sample; the run's
//     summary of the loop; a singular ring (y = x + u against u = y) refused by name as modelExchangeLoopSingular; a loop given one Newton
//     try (constraints.iterationLimit) refused as modelExchangeLoopDidNotConverge; a run continued from a checkpoint across events of the
//     plant (a step event and a time event) equal to the uninterrupted run to the bit; serial and thread-pool backends at several worker
//     counts giving the same bits (the partitioned backend takes no FMU nodes yet, and says so); and tuning gradients beside and through the
//     loop (stage 4: a rate reaching it through the plant's second input), exact against whole-run differences with and without the FMU's
//     directional derivatives, the objective with sensitivities equal to the one without to the bit.
//   - What a review of stage 1 found, with Lag variants (directional derivatives; a second input v): a stiff loop under Rodas4 and Rodas5P
//     at 1e-3 as accurate without directional derivatives as with them; a Jacobian kept from before a jump not trusted on a small
//     correction; a session back at a checkpoint with states replaced solving from it, not from its latest point; a wrong derivative of an
//     output found before the loop's first Jacobian; a reset changing what the loop reads; two tears; a ring of three FMUs.
//   - A mixed loop (stage 2): the plant's ring closed through a native gain written as an algebraic state, its FMU output and the state one
//     block, as the editor's algebraicBlocks names it, against x = e^-2t under every method. An FMU giving initial outputs beside an
//     algebraic state whose condition holds at the start: the first sample on that branch.
//   - With KONJUGATE_OPENMODELICA_HOME (an OpenModelica installation): the proposal's plant and proportional controller
//     (fixtures/modelExchange/LoopPlant.mo, LoopController.mo: x' = -x + u, y = x + u / 2, u = 2 (r - y), r = 1), each built as an FMI 2.0 and
//     3.0 Model Exchange FMU by omc; exactly x = (1 - e^-2t) / 2. Konjugate under every method against that; against OpenModelica simulating
//     both as one model (LoopSystem.mo, which tears the loop itself, IDA at 1e-12); against OMSimulator running the two FMUs as an SSP with
//     KINSOL solving the loop (--algLoopSolver=kinsol; KONJUGATE_OMSIMULATOR_PYTHON names its Python): its explicit Euler at h = 2^-10 against
//     Konjugate's, x within 1e-13 and the outputs within the loop's tolerance 1e-10 (each tool's loop solver stops within its own tolerance), its CVODE at 1e-5 within 5e-4 of the exact
//     solution (it fails at 1e-7 and tighter on these FMUs); FMPy (which solves no loops) running each FMU alone, its input held, equal to
//     Konjugate's Euler to the bit; LoopPlantEvents (x put back to 0 at 0.3) continued from a checkpoint to the bit; and the reference r read
//     from a Konjugate state with a tuned rate, exact through the loop. Skipped, and said, without it.
//
//   node tests/engine/modelExchangeLoops.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { checkGradientWithEngine, runWithEngine, validateWithEngine } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { writeSspArchive } from '../../src/sspPackage.mjs';
import { engineOptionsFor } from './fixtures/referenceFmuFidelity.mjs';
import { installLagFmu } from './fixtures/modelExchange/lagFixture.mjs';
import { markAlgebraicStates } from '../../src/algebraicStates.mjs';

const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const STEP = 2 ** -10;
const INTERVAL = 0.125;
const STOP = 2;
const METHODS = ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'bdf'];
const lines = [];

const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchangeLoops-'));
const options = engineOptionsFor(packages);

let nextId = 1000;
// A node running an installed FMU in Model Exchange, built as the card builds it, its inputs and parameters bound as `bind` says
// ({ key: { stateId } | { value } | { sharedParameterId } }).
function fmuNode(id, name, { installed, ports }, bind = {}) {
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface: 'modelExchange' });
    return { id, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings: bindingsOf(bind), providerApiVersion: 1 } };
}

function bindingsOf(bind) {
    return Object.entries(bind).map(([key, given]) => {
        if (given.sharedParameterId !== undefined) return { key, kind: 'parameter', sharedParameterId: given.sharedParameterId };
        return given.value !== undefined ? { key, kind: 'value', value: given.value } : { key, kind: 'state', stateId: given.stateId };
    });
}

const stateOf = (node, key) => node.implementation.states?.find((entry) => entry.key === key)?.stateId ?? node.implementation.outputs.find((entry) => entry.key === key).stateId;

function project(nodes, edges = [], extra = {}) {
    return { format: 'konjugate', version: 1, metadata: { projectName: 'Model Exchange loops' }, requires: ['fmiModelExchange'], nodes, edges, runConfigurations: [], activeRunConfigurationId: null, ...extra };
}

// The run's result, or { error } with what stopped it.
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

// Each method's configuration: Euler at h = 2^-10, Runge–Kutta 4 at `step`, the others at tolerance 1e-10.
function configurationFor(method, { step = 2 ** -5, stop = STOP, interval = INTERVAL } = {}) {
    if (method === 'euler') return { targetTime: stop, globalTimeStep: STEP, outputInterval: interval };
    if (method === 'rungeKutta4') return { targetTime: stop, globalTimeStep: step, outputInterval: interval, method };
    return { targetTime: stop, globalTimeStep: interval, outputInterval: interval, method, tolerance: { relative: 1e-10, absolute: 1e-10 } };
}

// Each method's bound on the error against the exact solution at t = 2: Euler's first order at h = 2^-10, Runge–Kutta 4's fourth at 2^-5,
// and the error-controlled methods' tolerance.
const BOUND = { euler: 1e-4, rungeKutta4: 1e-7, dormandPrince54: 1e-8, tsit5: 1e-8, rodas4: 1e-8, rodas5p: 1e-8, bdf: 1e-8 };

// Every state of `later`'s samples equal to the bit to `whole`'s at the same times.
function sameBits(label, whole, later) {
    let compared = 0;
    for (const sample of later.samples) {
        const match = whole.samples.find((candidate) => candidate.time === sample.time);
        assert.ok(match, `${label}: the whole run has no sample at t = ${sample.time}.`);
        for (const state of sample.states) {
            const other = valueAt(match, state.stateId);
            assert.ok(Object.is(state.value, other), `${label}: state ${state.stateId} at t = ${sample.time} is ${state.value}, ${other} in the run it is compared with.`);
            compared += 1;
        }
    }
    assert.ok(compared > 0, `${label}: nothing compared.`);
    return compared;
}

// The objective with sensitivities equal to the one without, at every point, and the parameters `exact` says exact.
function checkSameObjective(label, check, exact) {
    assert.ok(check.available, 'The engine was not found.');
    assert.deepEqual(check.exact, exact, `${label}: exact ${JSON.stringify(check.exact)} (${check.reason}).`);
    for (const point of check.points) {
        assert.ok(Object.is(point.objective, point.plainObjective), `${label}: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
        point.gradient.forEach((value, index) => {
            if (!exact[index]) return assert.equal(value, null, `${label}: parameter ${index} should be left to differences.`);
            const fine = point.finerDifferences[index];
            const scale = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
            assert.ok(Math.abs(value - fine) / scale < 1e-5, `${label}: parameter ${index}: exact ${value}, differences ${fine}.`);
        });
    }
}

// A follower state reading `source` through a tunable gain: follower' = gain (source - follower).
const follower = (sourceNodeId, sourceStateId) => ({
    node: { id: 9, name: 'Follower', states: [{ id: 91, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '' }], sourceTerms: [] },
    edge: {
        id: 95, name: 'Follows', source: { nodeId: sourceNodeId, stateId: sourceStateId }, target: { nodeId: 9, stateId: 91 }, directionality: 'directed', equation: '\\mathrm{gain}\\cdot(\\mathrm{s}-\\mathrm{f})',
        equationModel: {
            latex: '', output: { role: 'target', stateId: 91 }, mathJson: ['Multiply', 'gain', ['Add', 's', ['Negate', 'f']]],
            bindings: [{ kind: 'state', role: 'source', nodeId: sourceNodeId, stateId: sourceStateId, symbol: 's' }, { kind: 'state', role: 'target', nodeId: 9, stateId: 91, symbol: 'f' }, { kind: 'parameter', parameterId: 96, symbol: 'gain' }]
        },
        parameters: [{ id: 96, name: 'Gain', symbol: 'gain', value: 2, unit: '1/s', mode: 'constant', tuning: { minimum: 0.1, maximum: 10 } }]
    }
});

// ---- The Lag loop ------------------------------------------------------------------------------------------------------------------------
// Plant: Lag with c = 1 and g = 1/2 (y = x + u / 2, x' = -x + u); gain: Lag with c = 0 and g = -2 (y = -2 u). Bound in a ring, the plant's u
// is the gain's y and the gain's u the plant's y.
function lagLoop(fmu, { plant = {}, gain = {} } = {}) {
    const p = fmuNode(1, 'Plant', fmu, { c: { value: 1 }, g: { value: 0.5 }, ...plant });
    const q = fmuNode(2, 'Gain', fmu, { c: { value: 0 }, g: { value: -2 }, ...gain });
    p.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(q, 'y') });
    q.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(p, 'y') });
    return { plant: p, gain: q };
}

async function checkLagLoop() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagLoop-'));
    try {
        const fmu = await installLagFmu(packages, directory);
        const { plant, gain } = lagLoop(fmu);
        const [x, y, u] = [stateOf(plant, 'x'), stateOf(plant, 'y'), stateOf(gain, 'y')];
        const errors = [];
        for (const method of METHODS) {
            const result = await samplesOf(project([plant, gain]), configurationFor(method));
            assert.equal(result.samples.length, 17, `${method}: 17 samples.`);
            for (const sample of result.samples) {
                const [xs, ys, us] = [valueAt(sample, x), valueAt(sample, y), valueAt(sample, u)];
                // Each solve accepts its last iterate once its correction is within the threshold, so the outputs agree to rounding.
                assert.ok(Math.abs(ys - xs / 2) <= 1e-12 && Math.abs(us + xs) <= 1e-12, `${method}: at t = ${sample.time} y = ${ys}, u = ${us} with x = ${xs}, not y = x / 2, u = -x.`);
            }
            const error = valueAt(result.samples.at(-1), x) - Math.exp(-2 * STOP);
            assert.ok(Math.abs(error) <= BOUND[method], `${method}: x(2) is off e^-4 by ${error}.`);
            errors.push(`${method} ${error.toExponential(1)}`);
            const loops = result.modelExchangeLoops;
            assert.ok(loops, `${method}: the result says nothing of the loop.`);
            assert.deepEqual(loops.loops, [{ nodeIds: [1, 2], unknowns: 2, tears: 1 }], `${method}: the loop ${JSON.stringify(loops.loops)}.`);
            assert.equal(loops.atGlobalSteps, method === 'euler', `${method}: atGlobalSteps ${loops.atGlobalSteps}.`);
            assert.ok(loops.solves > 0 && loops.iterations >= loops.solves && loops.iterations <= 3 * loops.solves, `${method}: ${loops.iterations} tries in ${loops.solves} solves.`);
        }
        lines.push(`Lag plant and gain in a ring, x = e^-2t at t = 2 (error): ${errors.join(', ')}; y = x / 2 and u = -x within 1e-12 at every sample; one loop of 2 outputs, 1 torn.`);

        // Runge–Kutta 4's order through the loop, solved at every stage.
        const at = async (step) => valueAt((await samplesOf(project([plant, gain]), configurationFor('rungeKutta4', { step, interval: 0.4, stop: 2 }))).samples.at(-1), x) - Math.exp(-4);
        const [coarse, middle, fine] = [await at(0.2), await at(0.1), await at(0.05)];
        const orders = [Math.log2(Math.abs(coarse / middle)), Math.log2(Math.abs(middle / fine))];
        assert.ok(orders.every((order) => order > 3.7 && order < 4.4), `Runge–Kutta 4 through the loop converges at order ${orders.map((order) => order.toFixed(2)).join(', ')}, not 4.`);
        lines.push(`Runge–Kutta 4 through the loop converges at order ${orders.map((order) => order.toFixed(2)).join(' and ')} (steps 0.2, 0.1, 0.05).`);

        // A singular ring: y = x + u against u = y, so y = x + y decides nothing.
        {
            const singular = lagLoop(fmu, { plant: { g: { value: 1 } }, gain: { g: { value: 1 } } });
            const result = await run(project([singular.plant, singular.gain]), configurationFor('rungeKutta4', { stop: 0.125 }));
            assert.match(result.error ?? '', /The outputs of 'Plant' and 'Gain' pass each other's values straight through, so nothing decides them \(at t = 0 s\)\. Put a gain, a state or another FMU in the loop, or run one of them in Co-Simulation\./, `The singular ring: ${result.error}`);
        }

        // A mixed loop (docs/proposals/algebraicConstraints.md, stage 2): the plant's ring closed through a native gain written as an algebraic
        // state, 0 = -2 y - u (the relationship from the plant giving -2 y, the gain's own part -u). Again u = -x, y = x / 2, x = e^-2t: the
        // FMU's output and the algebraic state are one block of two, solved by Newton at every stage, as the editor names it before the run.
        {
            const { markAlgebraicStates, algebraicBlocks } = await import('../../src/algebraicStates.mjs');
            const plant = fmuNode(1, 'Plant', fmu, { c: { value: 1 }, g: { value: 0.5 }, u: { stateId: 31 } });
            const gain = { id: 3, name: 'Native gain', states: [{ id: 31, name: 'u', symbol: 'u', initialValue: 0, unit: '', kind: 'algebraic' }], sourceTerms: [
                { id: 32, state: 'u', expression: '-u', parameters: [], expressionModel: { latex: '-u', output: { stateId: 31 }, mathJson: ['Negate', 'u'], bindings: [{ kind: 'state', nodeId: 3, stateId: 31, symbol: 'u' }] } }
            ] };
            const y = stateOf(plant, 'y');
            const feedback = {
                id: 4, name: 'Feedback', source: { nodeId: 1, stateId: y }, target: { nodeId: 3, stateId: 31 }, directionality: 'directed', enabled: true, equation: '-2 y',
                equationModel: { latex: '-2 y', output: { role: 'target', stateId: 31 }, mathJson: ['Multiply', -2, 'y'], bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: y, symbol: 'y' }] }, parameters: []
            };
            const document = markAlgebraicStates(project([plant, gain], [feedback]));
            const named = algebraicBlocks(document.nodes, document.edges).map((block) => block.states);
            assert.deepEqual(named, [[y, 31].sort((a, b) => a - b)], `The editor names the FMU's output and the gain as one block: ${JSON.stringify(named)}.`);
            const found = [];
            for (const method of METHODS) {
                const result = await samplesOf(document, configurationFor(method));
                for (const sample of result.samples) {
                    const [xs, ys, us] = [valueAt(sample, stateOf(plant, 'x')), valueAt(sample, y), valueAt(sample, 31)];
                    assert.ok(Math.abs(ys - xs / 2) <= 1e-10 && Math.abs(us + xs) <= 1e-10, `The mixed loop under ${method}: at t = ${sample.time} y = ${ys}, u = ${us} with x = ${xs}.`);
                }
                const error = valueAt(result.samples.at(-1), stateOf(plant, 'x')) - Math.exp(-2 * STOP);
                assert.ok(Math.abs(error) <= BOUND[method], `The mixed loop under ${method}: x(2) is off e^-4 by ${error}.`);
                assert.deepEqual(result.constraints.list.map((entry) => [...entry.stateIds].sort((a, b) => a - b)), named, `The mixed loop under ${method}: the engine's blocks ${JSON.stringify(result.constraints.list)}.`);
                found.push(`${method} ${error.toExponential(1)}`);
            }
            lines.push(`A mixed loop, the plant FMU's ring closed through a native gain written as an algebraic state: one block of the FMU's output and the state, as the editor names it; x = e^-2t at t = 2 (error): ${found.join(', ')}; y = x / 2, u = -x within 1e-10 at every sample (an implicit block accepts once its residual is within the solve's tolerance).`);
        }
        // An FMU giving initial outputs beside an algebraic state with a condition true at the start (0 = (s > 0.5 ? 10 : 1) - w, s = 1):
        // the start's solve reads the condition as it holds there, not the latches before the run's first reading (all off), so the first
        // sample is on the condition's branch.
        {
            const { markAlgebraicStates } = await import('../../src/algebraicStates.mjs');
            const plant = fmuNode(1, 'Plant', fmu, { c: { value: 1 }, g: { value: 0 }, u: { value: 0 } });
            const native = { id: 5, name: 'Switched', states: [
                { id: 51, name: 's', symbol: 's', initialValue: 1, unit: '' }, { id: 52, name: 'w', symbol: 'w', initialValue: 0, unit: '', kind: 'algebraic' }
            ], sourceTerms: [
                { id: 53, state: 's', expression: '-s', parameters: [], expressionModel: { latex: '-s', output: { stateId: 51 }, mathJson: ['Negate', 's'], bindings: [{ kind: 'state', nodeId: 5, stateId: 51, symbol: 's' }] } },
                { id: 54, state: 'w', expression: 'W', parameters: [], expressionModel: { latex: 'W', output: { stateId: 52 }, mathJson: ['Add', ['Which', ['Greater', 's', 0.5], 10, 'True', 1], ['Negate', 'w']],
                    bindings: [{ kind: 'state', nodeId: 5, stateId: 51, symbol: 's' }, { kind: 'state', nodeId: 5, stateId: 52, symbol: 'w' }] } }
            ] };
            const document = markAlgebraicStates(project([plant, native]));
            for (const method of ['tsit5', 'rodas5p', 'bdf']) {
                const result = await samplesOf(document, configurationFor(method, { stop: 1 }));
                for (const sample of result.samples) {
                    const expected = valueAt(sample, 51) > 0.5 ? 10 : 1;
                    assert.equal(valueAt(sample, 52), expected, `An FMU's initial outputs beside a switched algebraic state under ${method}: w = ${valueAt(sample, 52)} at t = ${sample.time} with s = ${valueAt(sample, 51)}.`);
                }
            }
            lines.push('An FMU giving initial outputs beside an algebraic state whose condition holds at the start: the first sample is on that branch (Tsit5, Rodas5P, BDF).');
        }
        // One Newton try is too few: its correction is never small enough to accept.
        {
            const result = await run(project([plant, gain]), { ...configurationFor('rungeKutta4'), constraints: { iterationLimit: 1 } });
            assert.match(result.error ?? '', /At t = [^ ]+ s the outputs of 'Plant' and 'Gain' could not be made to agree: 'Plant'\.y was still [^ ]+ off after 1 try\. The FMUs may have no consistent outputs here; try smaller steps, or run one of them in Co-Simulation\./, `One try: ${result.error}`);
            for (const [constraints, words] of [[{ iterationLimit: 0 }, /constraints\.iterationLimit must be a whole number from 1 to 1000000/], [{ tolerance: -1 }, /constraints\.tolerance must be a finite positive number/]]) {
                const refused = await run(project([plant, gain]), { ...configurationFor('rungeKutta4'), constraints });
                assert.match(refused.error ?? '', words, `${JSON.stringify(constraints)}: ${refused.error}`);
            }
            const looser = await samplesOf(project([plant, gain]), { ...configurationFor('rungeKutta4'), constraints: { tolerance: 1e-6 } });
            assert.ok(Math.abs(valueAt(looser.samples.at(-1), x) - Math.exp(-4)) <= 1e-5, 'A looser constraints.tolerance still solves the loop.');
        }
        lines.push('A singular ring (y = x + u against u = y) is refused naming both nodes; one Newton try is refused as not converged, naming the output and its residual; bad constraints settings are refused in words.');

        // Checkpoints across events of the plant: a step event at 0.3 (x halved), a time event at 1.3 (x' = -2x + u from then).
        {
            const events = lagLoop(fmu, { plant: { stepEventAt: { value: 0.3 }, speedUpAt: { value: 1.3 } } });
            const document = project([events.plant, events.gain]);
            const compared = [];
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
                const configuration = { ...configurationFor(method, { step: INTERVAL }), ...(method === 'euler' ? { globalTimeStep: 2 ** -7 } : {}) };
                const whole = await samplesOf(document, configuration);
                assert.ok((whole.modelExchangeEvents?.taken ?? 0) >= 2, `${method}: the plant's events were taken (${JSON.stringify(whole.modelExchangeEvents)}).`);
                const first = await samplesOf(document, { ...configuration, targetTime: 1 });
                const continued = await samplesOf(document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) });
                compared.push(`${method} ${sameBits(`${method} continued from t = 1`, whole, continued)}`);
                const sx = stateOf(events.plant, 'x');
                const sy = stateOf(events.plant, 'y');
                for (const sample of whole.samples) assert.ok(Math.abs(valueAt(sample, sy) - valueAt(sample, sx) / 2) <= 1e-12, `${method}: after the events y = x / 2 at t = ${sample.time}.`);
            }
            lines.push(`A run continued from its checkpoint at t = 1, across the plant's step event and time event, equals the uninterrupted run to the bit (values compared: ${compared.join(', ')}).`);
        }

        // Every backend and worker count, the same bits, with a follower beside the loop. The partitioned backend runs no FMU nodes yet
        // (Model Exchange import's limit, not the loop's), and says so.
        {
            const { node, edge } = follower(1, y);
            const document = project([plant, gain, node], [edge]);
            for (const method of ['euler', 'rungeKutta4', 'rodas5p']) {
                const serial = await samplesOf(document, { ...configurationFor(method), execution: { backend: 'serial' } });
                for (const execution of [{ backend: 'threadPool', workerThreads: 2 }, { backend: 'threadPool', workerThreads: 3 }, { backend: 'threadPool', workerThreads: 4 }]) {
                    const other = await samplesOf(document, { ...configurationFor(method), execution });
                    sameBits(`${method}, ${JSON.stringify(execution)}`, serial, other);
                    assert.equal(other.samples.length, serial.samples.length);
                }
            }
            const partitioned = await run(document, { ...configurationFor('rungeKutta4'), execution: { backend: 'partitioned', workerThreads: 2, partitionCount: 2 } });
            assert.match(partitioned.error ?? '', /not yet supported by the partitioned execution backend/, `The partitioned backend: ${partitioned.error}`);
            lines.push('Serial and thread-pool (2, 3 and 4 workers) backends give the same bits with the loop (Euler, Runge–Kutta 4, Rodas5P); the partitioned backend refuses FMU nodes, as before.');
        }

        // Tuning gradients: a follower's gain, read beside the loop, exact; the objective with sensitivities equal to the one without.
        {
            const { node, edge } = follower(1, y);
            const objective = { expression: 'integral((follower - 0.2)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05, variables: [{ name: 'follower', kind: 'state', id: 91 }] };
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'bdf']) {
                const configuration = { id: 900, ...configurationFor(method, { step: 0.05, interval: 0.05 }), ...(method === 'euler' ? { globalTimeStep: 0.005 } : {}) };
                const document = project([plant, gain, node], [edge], { runConfigurations: [configuration], activeRunConfigurationId: 900 });
                const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[1], [3]] }, options);
                checkSameObjective(`The follower's gain beside the loop, ${method}`, check, [true]);
            }
            lines.push('Tuning gradients beside the loop: a follower\'s gain exact under Euler, Runge–Kutta 4, Tsit5 and BDF, the objective with sensitivities equal to the one without to the bit.');
        }

        // Tuning gradients through the loop (stage 4): the plant's second input v read from a Konjugate state r with a tuned rate (r' = rate (1 - r)),
        // so u = -x - v and x' = -2x - v; the rate reaches the loop, the follower reads the loop's y. Both exact by the implicit function
        // theorem, S_y = (I - h_y)^-1 h_x S_x, against whole-run differences, with the FMU's directional derivatives and without them (central
        // differences of each output); under Rodas5P an FMU's part is not differentiated (programUnderStiff), as before.
        {
            const reference = {
                id: 3, name: 'Reference', states: [{ id: 31, name: 'r', symbol: 'r', initialValue: 0.5, unit: '' }],
                sourceTerms: [{ id: 32, state: 'r', expression: 'rate (1 - r)', parameters: [{ id: 33, name: 'Rate', symbol: 'rate', value: 0.5, unit: '1/s', mode: 'constant', tuning: { minimum: 0.05, maximum: 5 } }],
                    expressionModel: { latex: 'rate (1 - r)', output: { stateId: 31 }, mathJson: ['Multiply', 'rate', ['Add', 1, ['Negate', 'r']]],
                        bindings: [{ kind: 'state', nodeId: 3, stateId: 31, symbol: 'r' }, { kind: 'parameter', parameterId: 33, symbol: 'rate' }] } }]
            };
            const accuracy = [];
            for (const directional of [false, true]) {
                const second = await installLagFmu(packages, directory, { second: true, directional });
                const loop = lagLoop(second, { plant: { v: { stateId: 31 } }, gain: { v: { value: 0 } } });
                const { node, edge } = follower(1, stateOf(loop.plant, 'y'));
                const objective = { expression: 'integral((follower - 0.2)^2 + (x - 0.1)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05,
                    variables: [{ name: 'follower', kind: 'state', id: 91 }, { name: 'x', kind: 'state', id: stateOf(loop.plant, 'x') }] };
                for (const method of ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'bdf']) {
                    const configuration = { id: 900, ...configurationFor(method, { step: 0.05, interval: 0.05 }), ...(method === 'euler' ? { globalTimeStep: 0.005 } : {}) };
                    const document = project([loop.plant, loop.gain, reference, node], [edge], { runConfigurations: [configuration], activeRunConfigurationId: 900 });
                    const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5], [0.7, 1.5]] }, options);
                    assert.equal(check.kind, 'exact', `The rate reaching the loop, ${method}${directional ? ', directional' : ''}: ${check.kind} (${check.reason}).`);
                    let worst = 0;
                    for (const point of check.points) {
                        assert.ok(Object.is(point.objective, point.plainObjective), `The rate reaching the loop, ${method}: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
                        const scale = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
                        point.gradient.forEach((value, index) => { worst = Math.max(worst, Math.abs(value - point.finerDifferences[index]) / scale); });
                    }
                    // Without directional derivatives the FMU's derivatives are central differences (about eight digits).
                    const bound = directional ? 1e-6 : 1e-5;
                    assert.ok(worst <= bound, `The rate reaching the loop, ${method}${directional ? ', directional' : ''}: the exact gradient is ${worst} (relative) from differences. ${JSON.stringify(check.points.map((point) => [point.gradient, point.finerDifferences]))}`);
                    accuracy.push(`${method}${directional ? ' (directional)' : ''} ${worst.toExponential(1)}`);
                }
                const configuration = { id: 900, ...configurationFor('rodas5p', { interval: 0.05 }) };
                const document = project([loop.plant, loop.gain, reference, node], [edge], { runConfigurations: [configuration], activeRunConfigurationId: 900 });
                const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
                assert.equal(check.reason, 'programUnderStiff', `Rodas5P with the loop: ${check.reason}.`);
                checkSameObjective('Rodas5P with the loop', check, [false, false]);
            }
            lines.push(`Tuning gradients through the loop: a rate reaching it and a follower's gain reading it exact (worst relative difference from whole-run differences: ${accuracy.join(', ')}); under Rodas5P left to differences (programUnderStiff).`);
        }

        // An FMU in Model Exchange beside an algebraic state, under BDF forced into the mass-matrix form (stage 4 review): z = a p, p a stored
        // schedule stepping inside a global step, the plant's input u = z, a follower reading the plant's y, and a node of its own switching (so the run has conditions beside the FMU). Where the step lands on p's
        // corner the run finds z again and restarts from it; the sensitivities' run must too, its objective the plain run's to the bit.
        {
            const hub = {
                id: 4, name: 'Hub', states: [{ id: 41, name: 'z', symbol: 'z', initialValue: 0, unit: '', kind: 'algebraic' }],
                sourceTerms: [{ id: 42, state: 'z', expression: 'a p - z', parameters: [
                    { id: 43, name: 'Amp', symbol: 'a', value: 1, unit: '', mode: 'constant', tuning: { minimum: 0.1, maximum: 3 } },
                    { id: 44, name: 'P', symbol: 'p', value: 1, unit: '', mode: 'constant', sharedParameterId: 777 }],
                    expressionModel: { latex: 'a p - z', output: { stateId: 41 }, mathJson: ['Add', ['Multiply', 'a', 'p'], ['Negate', 'z']],
                        bindings: [{ kind: 'state', nodeId: 4, stateId: 41, symbol: 'z' }, { kind: 'parameter', parameterId: 43, symbol: 'a' }, { kind: 'parameter', parameterId: 44, symbol: 'p' }] } }]
            };
            const plant = fmuNode(1, 'Plant', fmu, { c: { value: 1 }, g: { value: 0.5 }, u: { stateId: 41 } });
            const { node, edge } = follower(1, stateOf(plant, 'y'));
            const switcher = {
                id: 5, name: 'Switch', states: [{ id: 51, name: 'r', symbol: 'r', initialValue: 0, unit: '' }],
                sourceTerms: [{ id: 52, state: 'r', expression: 'r', parameters: [], expressionModel: { latex: 'r', output: { stateId: 51 }, mathJson: ['Which', ['Greater', 'r', 0.3], 0.1, 'True', 1],
                    bindings: [{ kind: 'state', nodeId: 5, stateId: 51, symbol: 'r' }] } }]
            };
            const objective = { expression: 'integral((follower - 0.2)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05, variables: [{ name: 'follower', kind: 'state', id: 91 }] };
            const configuration = { id: 900, targetTime: 2, globalTimeStep: 0.05, outputInterval: 0.05, method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 }, constraints: { form: 'massMatrix' } };
            const document = markAlgebraicStates(project([plant, hub, node, switcher], [edge], {
                requires: ['fmiModelExchange'], runConfigurations: [configuration], activeRunConfigurationId: 900,
                sharedParameters: [{ id: 777, name: 'P', symbol: 'p', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1], [0.73, 2], [1.93, 2]] } }]
            }));
            const result = await samplesOf(document, configuration);
            assert.equal(result.constraints?.form, 'massMatrix', `The run's form: ${result.constraints?.form}.`);
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [] }, options);
            assert.equal(check.kind, 'exact', `An FMU beside z under mass-matrix BDF: the gradient is ${check.kind} (${check.reason}).`);
            for (const point of check.points) assert.ok(Object.is(point.objective, point.plainObjective), `An FMU beside z under mass-matrix BDF: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
            lines.push(`An FMU in Model Exchange beside an algebraic state read at a schedule's corner, under BDF in the mass-matrix form: the objective with sensitivities equal to the one without to the bit (gradient ${check.kind}).`);
        }
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- What a review of stage 1 found -----------------------------------------------------------------------------------------------------
// Each case failed before its fix. With the Lag variants: { directional: true } (its derivatives given) and { second: true } (a second input
// v, y = c x + g u + gv v).
const configurationEvery = (method, { stop, interval = INTERVAL, step = interval, tolerance = 1e-10 }) => (method === 'rungeKutta4'
    ? { targetTime: stop, globalTimeStep: step, outputInterval: interval, method }
    : { targetTime: stop, globalTimeStep: interval, outputInterval: interval, method, tolerance: { relative: tolerance, absolute: tolerance } });

// x(t) for x' = A x, A symmetric 2 x 2, from x(0): through its eigenvectors.
function symmetricFlow([[a, b], [, d]], start, time) {
    const mean = (a + d) / 2;
    const radius = Math.hypot((a - d) / 2, b);
    const [l1, l2] = [mean + radius, mean - radius];
    const v1 = Math.abs(b) > 0 ? [b, l1 - a] : [1, 0];
    const norm = Math.hypot(...v1);
    const e1 = [v1[0] / norm, v1[1] / norm];
    const e2 = [-e1[1], e1[0]];
    const c1 = (start[0] * e1[0] + start[1] * e1[1]) * Math.exp(l1 * time);
    const c2 = (start[0] * e2[0] + start[1] * e2[1]) * Math.exp(l2 * time);
    return [c1 * e1[0] + c2 * e2[0], c1 * e1[1] + c2 * e2[1]];
}

async function checkReviewedCases() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLoopReview-'));
    try {
        const install = async (name, variant) => {
            await mkdir(join(directory, name), { recursive: true });
            return installLagFmu(packages, join(directory, name), variant);
        };
        const plain = await install('plain', {});
        const directional = await install('directional', { directional: true });
        const second = await install('second', { second: true });

        // A stiff loop (plant g = 0.001, gain g = -1000, so x' = -501 x) under the Stiff methods at a loose tolerance: without the FMUs'
        // directional derivatives the Jacobian's columns through the loop are differenced by solving it again, which must move its outputs
        // however little the states move (a correction under the threshold is still applied).
        {
            const stiff = (fmu) => lagLoop(fmu, { plant: { g: { value: 0.001 } }, gain: { g: { value: -1000 } } });
            const outcome = {};
            for (const [name, fmu] of [['with', directional], ['without', plain]]) {
                const { plant, gain } = stiff(fmu);
                for (const method of ['rodas4', 'rodas5p']) {
                    const result = await samplesOf(project([plant, gain]), { targetTime: 0.02, globalTimeStep: 0.01, outputInterval: 0.01, method, tolerance: { relative: 1e-3, absolute: 1e-6 } });
                    outcome[`${name} ${method}`] = { error: Math.abs(valueAt(result.samples[1], stateOf(plant, 'x')) / Math.exp(-5.01) - 1), solves: result.modelExchangeLoops.solves };
                }
            }
            for (const method of ['rodas4', 'rodas5p']) {
                const [given, differenced] = [outcome[`with ${method}`], outcome[`without ${method}`]];
                assert.ok(differenced.error <= 2 * given.error + 1e-6, `${method} at 1e-3 without directional derivatives errs ${differenced.error.toExponential(2)}, with them ${given.error.toExponential(2)}.`);
                assert.ok(differenced.solves <= 1.5 * given.solves, `${method} at 1e-3 without directional derivatives solved the loop ${differenced.solves} times, with them ${given.solves}.`);
            }
            const { plant, gain } = stiff(directional);
            const checked = await samplesOf(project([plant, gain]), { targetTime: 0.02, globalTimeStep: 0.01, outputInterval: 0.01, method: 'rodas5p', jacobian: 'check', tolerance: { relative: 1e-3, absolute: 1e-6 } });
            const check = checked.integration?.jacobianCheck;
            assert.ok(check && check.checks > 0 && check.largestDifference <= 1e-4, `jacobian "check" through the stiff loop: ${JSON.stringify(check)}.`);
            lines.push(`A stiff loop (x' = -501 x) at a tolerance of 1e-3: without directional derivatives x(0.01) errs ${outcome['without rodas4'].error.toExponential(1)} (Rodas4, ${outcome['without rodas4'].solves} solves) and ${outcome['without rodas5p'].error.toExponential(1)} (Rodas5P), as with them (${outcome['with rodas4'].error.toExponential(1)}, ${outcome['with rodas4'].solves} solves; ${outcome['with rodas5p'].error.toExponential(1)}); jacobian "check" finds the exact and differenced columns agreeing (largest difference ${check.largestDifference}).`);
        }

        // A Jacobian kept from before a jump that changes the loop: the gain's g goes from -(1e10 - 1) to 0 at its step event (t = 0.25), so
        // the kept I - H is 1e10 where the new one is 1, and the first correction looks small. Accepted on the residual too, the outputs
        // after the event are y = x and u = 0. Euler, node by node, solves the loop at global steps (the jump's values are what the next
        // step reads), so from the event x is Euler's (1 - h)^n exactly; the other methods' samples at the event's instant are before it.
        {
            const { plant, gain } = lagLoop(plain, { plant: { g: { value: 1 } }, gain: { g: { value: -(1e10 - 1) }, stepEventAt: { value: 0.25 }, gAfterEvent: { value: 0 } } });
            const [x, y, u] = [stateOf(plant, 'x'), stateOf(plant, 'y'), stateOf(gain, 'y')];
            for (const method of ['euler', 'rungeKutta4', 'tsit5']) {
                const result = await samplesOf(project([plant, gain]), method === 'euler' ? configurationFor('euler', { stop: 1 }) : configurationEvery(method, { stop: 1, tolerance: 1e-6 }));
                assert.ok((result.modelExchangeEvents?.taken ?? 0) >= 1, `${method}: the gain's step event was taken.`);
                // The jump's solve found its kept Jacobian stale on the residual and worked out a fresh one, rather than accepting at once
                // (an FMU's inputs then changed, the next round of events corrected the outputs anyway, but nothing should rely on that).
                assert.ok(result.modelExchangeLoops.refreshed >= 1, `${method}: the jump's solve accepted with the kept Jacobian (${JSON.stringify(result.modelExchangeLoops)}).`);
                const after = result.samples.filter((entry) => (method === 'euler' ? entry.time >= 0.25 : entry.time > 0.25));
                for (const sample of after) {
                    const [xs, ys, us] = [valueAt(sample, x), valueAt(sample, y), valueAt(sample, u)];
                    assert.ok(Math.abs(ys - xs) <= 1e-9 * Math.abs(xs) && Math.abs(us) <= 1e-9 * Math.abs(xs), `${method}: at t = ${sample.time}, after g became 0, y = ${ys} and u = ${us} with x = ${xs}, not y = x and u = 0.`);
                }
                if (method !== 'euler') continue;
                for (const sample of after.slice(1)) {
                    const ratio = valueAt(sample, x) / valueAt(after[0], x);
                    const exact = (1 - STEP) ** Math.round((sample.time - 0.25) / STEP);
                    assert.ok(Math.abs(ratio / exact - 1) <= 1e-12, `Euler: x(${sample.time}) / x(0.25) is ${ratio}, not (1 - h)^n = ${exact}.`);
                }
            }
            lines.push('A Jacobian kept from before a jump that changes the loop (I - H from 1e10 to 1) is not trusted on a small correction alone: the jump\'s solve refreshes it, after the jump y = x and u = 0 at every sample (Euler, Runge–Kutta 4, Tsit5), and under Euler x(t) / x(0.25) is (1 - h)^n to 1e-12.');
        }

        // A session going back to a checkpoint: with states replaced, its solve starts from the checkpoint's values, not the session's latest
        // point (the same bits as a session that never went past it); without, it carries on as the uninterrupted run did.
        {
            // Gains whose solution rounds differently from different first guesses: y = x / 1.51.
            const { plant, gain } = lagLoop(plain, { plant: { g: { value: 0.3 } }, gain: { g: { value: -1.7 } } });
            const x = stateOf(plant, 'x');
            const document = JSON.stringify(project([plant, gain]));
            const configuration = { globalTimeStep: 0.125, outputInterval: 0.125, checkpointInterval: 0.25, method: 'rungeKutta4' };
            const values = (samples) => samples.map((sample) => [sample.time, ...sample.values]);
            const sameValues = (label, a, b) => {
                assert.equal(a.length, b.length, `${label}: ${a.length} samples against ${b.length}.`);
                a.forEach((row, index) => row.forEach((value, at) => assert.ok(Object.is(value, b[index][at]), `${label}: at t = ${row[0]} value ${at} is ${value}, ${b[index][at]} in the other.`)));
            };
            const far = await EngineSession.start(document, configuration, options);
            const near = await EngineSession.start(document, configuration, options);
            try {
                const whole = await far.advanceTo(1.5, { takeCheckpoints: true });
                await far.restoreCheckpoint(0.5, [{ stateId: x, value: 0.7 }]);
                const fromFar = values((await far.advanceTo(1.25)).samples);
                await near.advanceTo(0.5, { takeCheckpoints: true });
                await near.restoreCheckpoint(0.5, [{ stateId: x, value: 0.7 }]);
                const fromNear = values((await near.advanceTo(1.25)).samples);
                sameValues('Back at t = 0.5 with x = 0.7, from t = 1.5 and from t = 0.5', fromFar, fromNear);
                await far.restoreCheckpoint(0.5);
                const again = values((await far.advanceTo(1.5)).samples);
                sameValues('Back at t = 0.5 as it was, against the uninterrupted advance', again, values(whole.samples.filter((sample) => sample.time > 0.5)));
            } finally {
                await far.close();
                await near.close();
            }
            lines.push('A session back at a checkpoint with x replaced gives the same bits from its latest point (t = 1.5) as from the checkpoint itself; back at it as it was, the bits of the uninterrupted advance.');
        }

        // An FMU in the loop whose directional derivative of its output by its input is wrong (dy/du 20.5 where it is 0.5): found wrong at
        // the start before the loop's first Jacobian, so that Jacobian is differenced and no solve needs a fresh one; continued from a
        // checkpoint to the bit.
        {
            const { plant, gain } = lagLoop(directional, { plant: { outputDerivativeError: { value: 20 } } });
            const [x, y] = [stateOf(plant, 'x'), stateOf(plant, 'y')];
            const document = project([plant, gain]);
            for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
                const configuration = configurationEvery(method, { stop: 2, step: 2 ** -5 });
                const whole = await samplesOf(document, configuration);
                assert.ok(whole.stabilityFindings?.some((item) => item.code === 'modelExchangeDerivativesDiffer' && item.nodeId === 1), `${method}: the plant's wrong derivative was found: ${JSON.stringify(whole.stabilityFindings)}.`);
                assert.equal(whole.modelExchangeLoops.refreshed, 0, `${method}: ${whole.modelExchangeLoops.refreshed} solves needed a fresh Jacobian.`);
                for (const sample of whole.samples) assert.ok(Math.abs(valueAt(sample, y) - valueAt(sample, x) / 2) <= 1e-12, `${method}: y = x / 2 at t = ${sample.time}.`);
                assert.ok(Math.abs(valueAt(whole.samples.at(-1), x) - Math.exp(-4)) <= 1e-6, `${method}: x(2) is ${valueAt(whole.samples.at(-1), x)}.`);
                const first = await samplesOf(document, { ...configuration, targetTime: 1 });
                sameBits(`${method}, a wrong derivative, continued from t = 1`, whole, await samplesOf(document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) }));
            }
            lines.push('A wrong derivative of an output in the loop is found at the start, before the loop\'s first Jacobian: no solve refreshed it, y = x / 2 throughout, and a continued run equals the uninterrupted one to the bit (Runge–Kutta 4, Tsit5, Rodas5P).');
        }

        // A jump by a reset of Konjugate's: a level the gain reads through its second input (gain y = -2 u + level) set to 1 when a clock
        // reaches 0.5. So y = (x + level / 2) / 2 and u = level / 2 - x before and after, x' = -2 x + level / 2.
        {
            const plant = fmuNode(1, 'Plant', plain, { c: { value: 1 }, g: { value: 0.5 } });
            const clock = { id: 3, name: 'Clock', states: [{ id: 31, name: 's', symbol: 's', initialValue: 0, unit: '' }], numerics: { substepsPerGlobalStep: 1 },
                sourceTerms: [{ id: 32, state: 's', expression: '1', parameters: [], expressionModel: { latex: '1', output: { stateId: 31 }, mathJson: 1, bindings: [] } }] };
            const level = { id: 4, name: 'Level', states: [{ id: 41, name: 'level', symbol: 'l', initialValue: 0, unit: '' }], numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [] };
            const gain = fmuNode(2, 'Gain', second, { c: { value: 0 }, g: { value: -2 }, gv: { value: 1 }, v: { stateId: 41 } });
            plant.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(gain, 'y') });
            gain.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(plant, 'y') });
            const setter = {
                id: 5, name: 'Sets', source: { nodeId: 3, stateId: 31 }, target: { nodeId: 4, stateId: 41 }, directionality: 'directed', enabled: true, equation: '',
                equationModel: { latex: '', output: { role: 'target', stateId: 41 }, bindings: [], mathJson: null }, parameters: [],
                resets: [{ id: 51, role: 'target', stateId: 41, when: { latex: 's \\geq 0.5', mathJson: ['GreaterEqual', 's', 0.5] }, value: { latex: '1', mathJson: 1 }, bindings: [{ kind: 'state', nodeId: 3, stateId: 31, symbol: 's' }] }]
            };
            const document = { ...project([plant, gain, clock, level], [setter]), requires: ['fmiModelExchange', 'resets'] };
            const [x, y, u] = [stateOf(plant, 'x'), stateOf(plant, 'y'), stateOf(gain, 'y')];
            // Euler, node by node: an input reading a state is not an event of the FMU's there, so no FMU takes one at the reset; the loop
            // is solved at global steps, and the step after the reset must read it, x_{k+1} = x_k + h (-2 x_k + l_k / 2), l_k = 1 from k = 512.
            let euler = 1;
            for (let step = 0; step < 1 / STEP; step += 1) euler += STEP * (-2 * euler + (step >= 0.5 / STEP ? 0.5 : 0));
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
                const configuration = method === 'euler' ? configurationFor('euler', { stop: 1 }) : configurationEvery(method, { stop: 1, step: 2 ** -5 });
                const whole = await samplesOf(document, configuration);
                assert.equal(valueAt(whole.samples.at(-1), 41), 1, `${method}: the reset set the level.`);
                if (method === 'euler') assert.ok(Math.abs(valueAt(whole.samples.at(-1), x) / euler - 1) <= 1e-12, `Euler: x(1) is ${valueAt(whole.samples.at(-1), x)}, ${euler} by Euler's recursion with the level read from the reset's step.`);
                for (const sample of whole.samples) {
                    const [xs, ys, us, ls] = [valueAt(sample, x), valueAt(sample, y), valueAt(sample, u), valueAt(sample, 41)];
                    assert.ok(Math.abs(ys - (xs + ls / 2) / 2) <= 1e-12 && Math.abs(us - (ls / 2 - xs)) <= 1e-12, `${method}: at t = ${sample.time} y = ${ys}, u = ${us} with x = ${xs}, level ${ls}.`);
                }
                const atJump = Math.exp(-1);
                const exact = 0.25 + (atJump - 0.25) * Math.exp(-2 * 0.5);
                assert.ok(Math.abs(valueAt(whole.samples.at(-1), x) - exact) <= (method === 'euler' ? 1e-3 : 1e-6), `${method}: x(1) is ${valueAt(whole.samples.at(-1), x)}, not ${exact}.`);
                const first = await samplesOf(document, { ...configuration, targetTime: 0.5 });
                sameBits(`${method}, the reset, continued from t = 0.5`, whole, await samplesOf(document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) }));
            }
            lines.push('A reset of Konjugate\'s that changes what the loop reads (a level at a clock\'s 0.5) leaves the loop consistent at every sample, the jump\'s instant included, x(1) exact to 1e-6 (Euler\'s recursion to 1e-12, the step after the reset reading it though no FMU takes an event), and a run continued from t = 0.5 equal to the uninterrupted one (Euler, Runge–Kutta 4, Tsit5, Rodas5P).');
        }

        // Two tears: two plants (k = 1 and 3) and two controllers reading both, y_i = x_i + u_i / 2, u_1 = 2 (y_2 - y_1), u_2 = 2 (y_1 - y_2).
        // So y_1 = (2 x_1 + x_2) / 3, y_2 = (x_1 + 2 x_2) / 3 and x' = A x, A = [[-1 - 2/3, 2/3], [2/3, -3 - 2/3]], x(0) = (1, 1).
        {
            const p1 = fmuNode(1, 'Plant 1', plain, { c: { value: 1 }, g: { value: 0.5 }, k: { value: 1 } });
            const p2 = fmuNode(2, 'Plant 2', plain, { c: { value: 1 }, g: { value: 0.5 }, k: { value: 3 } });
            const c1 = fmuNode(3, 'Controller 1', second, { c: { value: 0 }, g: { value: -2 }, gv: { value: 2 } });
            const c2 = fmuNode(4, 'Controller 2', second, { c: { value: 0 }, g: { value: -2 }, gv: { value: 2 } });
            const [y1, y2] = [stateOf(p1, 'y'), stateOf(p2, 'y')];
            p1.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(c1, 'y') });
            p2.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(c2, 'y') });
            c1.implementation.bindings.push({ key: 'u', kind: 'state', stateId: y1 }, { key: 'v', kind: 'state', stateId: y2 });
            c2.implementation.bindings.push({ key: 'u', kind: 'state', stateId: y2 }, { key: 'v', kind: 'state', stateId: y1 });
            const [x1, x2] = [stateOf(p1, 'x'), stateOf(p2, 'x')];
            const errors = [];
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
                const result = await samplesOf(project([p1, p2, c1, c2]), method === 'euler' ? configurationFor('euler') : configurationEvery(method, { stop: 2, step: 2 ** -6 }));
                assert.deepEqual(result.modelExchangeLoops.loops, [{ nodeIds: [1, 2, 3, 4], unknowns: 4, tears: 2 }], `${method}: the loop ${JSON.stringify(result.modelExchangeLoops.loops)}.`);
                for (const sample of result.samples) {
                    const [a, b] = [valueAt(sample, x1), valueAt(sample, x2)];
                    assert.ok(Math.abs(valueAt(sample, y1) - (2 * a + b) / 3) <= 1e-12 && Math.abs(valueAt(sample, y2) - (a + 2 * b) / 3) <= 1e-12, `${method}: at t = ${sample.time} y = (${valueAt(sample, y1)}, ${valueAt(sample, y2)}) with x = (${a}, ${b}).`);
                }
                const exact = symmetricFlow([[-1 - 2 / 3, 2 / 3], [2 / 3, -3 - 2 / 3]], [1, 1], 2);
                const end = result.samples.at(-1);
                const error = Math.max(Math.abs(valueAt(end, x1) - exact[0]), Math.abs(valueAt(end, x2) - exact[1]));
                assert.ok(error <= (method === 'euler' ? 1e-3 : 1e-7), `${method}: x(2) is off by ${error}.`);
                errors.push(`${method} ${error.toExponential(1)}`);
            }
            lines.push(`Two plants and two controllers reading both: one loop of 4 outputs, 2 torn; y consistent within 1e-12 at every sample; x(2) against the exact solution: ${errors.join(', ')}.`);
        }

        // A ring of three: plant y = x + u / 2, then y = -2 u, then y = u, so again u = -x and x = e^-2t; with y = 2 u in the middle the ring
        // passes its values straight through (1/2 x 2 x 1 = 1) and is refused naming all three.
        {
            const ring = (middle) => {
                const p = fmuNode(1, 'Plant', plain, { c: { value: 1 }, g: { value: 0.5 } });
                const q = fmuNode(2, 'Gain', plain, { c: { value: 0 }, g: { value: middle } });
                const r = fmuNode(3, 'Third', plain, { c: { value: 0 }, g: { value: 1 } });
                p.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(r, 'y') });
                q.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(p, 'y') });
                r.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(q, 'y') });
                return [p, q, r];
            };
            const [p, q, r] = ring(-2);
            const errors = [];
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
                const result = await samplesOf(project([p, q, r]), configurationFor(method));
                assert.deepEqual(result.modelExchangeLoops.loops, [{ nodeIds: [1, 2, 3], unknowns: 3, tears: 1 }], `${method}: the ring ${JSON.stringify(result.modelExchangeLoops.loops)}.`);
                for (const sample of result.samples) {
                    const xs = valueAt(sample, stateOf(p, 'x'));
                    assert.ok(Math.abs(valueAt(sample, stateOf(p, 'y')) - xs / 2) <= 1e-12 && Math.abs(valueAt(sample, stateOf(r, 'y')) + xs) <= 1e-12, `${method}: the ring of three at t = ${sample.time}.`);
                }
                const error = valueAt(result.samples.at(-1), stateOf(p, 'x')) - Math.exp(-4);
                assert.ok(Math.abs(error) <= BOUND[method], `${method}: x(2) is off e^-4 by ${error}.`);
                errors.push(`${method} ${error.toExponential(1)}`);
            }
            const singular = await run(project(ring(2)), configurationFor('rungeKutta4', { stop: 0.125 }));
            assert.match(singular.error ?? '', /The outputs of 'Plant', 'Gain' and 'Third' pass each other's values straight through/, `The singular ring of three: ${singular.error}`);
            lines.push(`A ring of three FMUs: one loop of 3 outputs, 1 torn, x = e^-2t at t = 2 (error): ${errors.join(', ')}; with a gain of 1 around it, refused naming all three.`);
        }
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- OpenModelica's plant and controller -------------------------------------------------------------------------------------------------
async function installFile(path) {
    const installed = await installFmuArchive(await readFile(path), { directory: packages, version: '1.0.0', overwrite: true });
    return { installed, ports: await describeInstalledFmuPorts(packages, installed.guid, installed.version) };
}

function plantAndController(plantFmu, controllerFmu, { r = { value: 1 } } = {}) {
    const plant = fmuNode(1, 'Plant', plantFmu);
    const controller = fmuNode(2, 'Controller', controllerFmu, { r });
    plant.implementation.bindings.push({ key: 'u', kind: 'state', stateId: stateOf(controller, 'u') });
    controller.implementation.bindings.push({ key: 'y', kind: 'state', stateId: stateOf(plant, 'y') });
    return { plant, controller };
}

const exactX = (time) => 0.5 * (1 - Math.exp(-2 * time));

async function checkOpenModelica(home) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLoopOpenModelica-'));
    try {
        for (const file of ['LoopPlant.mo', 'LoopController.mo', 'LoopPlantEvents.mo', 'LoopSystem.mo']) await cp(join(fixtures, file), join(directory, file));
        await writeFile(join(directory, 'build.mos'), [
            'loadFile("LoopPlant.mo"); loadFile("LoopController.mo"); loadFile("LoopPlantEvents.mo"); loadFile("LoopSystem.mo"); getErrorString();',
            ...['2', '3'].flatMap((version) => ['LoopPlant', 'LoopController'].map((model) => `buildModelFMU(${model}, version="${version}.0", fmuType="me", fileNamePrefix="${model}${version}"); getErrorString();`)),
            'buildModelFMU(LoopPlantEvents, version="2.0", fmuType="me", fileNamePrefix="LoopPlantEvents2"); getErrorString();',
            'simulate(LoopSystem, stopTime=2, numberOfIntervals=16, tolerance=1e-12, method="ida", outputFormat="csv"); getErrorString();', ''
        ].join('\n'));
        const omc = join(home, 'bin', process.platform === 'win32' ? 'omc.exe' : 'omc');
        const built = spawnSync(omc, ['build.mos'], { cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        for (const name of ['LoopPlant2', 'LoopController2', 'LoopPlant3', 'LoopController3', 'LoopPlantEvents2']) {
            if (built.status !== 0 || !existsSync(join(directory, `${name}.fmu`))) throw new Error(`omc could not build ${name}.fmu: ${built.stdout}${built.stderr}`);
        }
        const csvPath = join(directory, 'LoopSystem_res.csv');
        if (!existsSync(csvPath)) throw new Error(`OpenModelica did not simulate LoopSystem: ${built.stdout}`);
        const [header, ...rows] = (await readFile(csvPath, 'utf8')).trim().split('\n').map((line) => line.split(',').map((cell) => cell.replace(/"/g, '')));
        const column = (name) => header.indexOf(name);
        const openModelicaX = new Map(rows.map((row) => [Number(row[column('time')]), Number(row[column('plant.x')])]));
        const done = [];

        const fmus = {};
        for (const version of ['2', '3']) {
            fmus[version] = { plant: await installFile(join(directory, `LoopPlant${version}.fmu`)), controller: await installFile(join(directory, `LoopController${version}.fmu`)) };
        }
        // Every method against the exact solution, and against OpenModelica's own simulation of the loop.
        const eulerRuns = {};
        for (const version of ['2', '3']) {
            const { plant, controller } = plantAndController(fmus[version].plant, fmus[version].controller);
            const [x, y, u] = [stateOf(plant, 'x'), stateOf(plant, 'y'), stateOf(controller, 'u')];
            const errors = [];
            let largestFromOpenModelica = 0;
            let largestDisagreement = 0;
            for (const method of METHODS) {
                const result = await samplesOf(project([plant, controller]), configurationFor(method));
                if (method === 'euler') eulerRuns[version] = { result, x, y, u };
                for (const sample of result.samples) {
                    const [xs, ys, us] = [valueAt(sample, x), valueAt(sample, y), valueAt(sample, u)];
                    // Newton stops once its correction is within the loop's tolerance (1e-10 of the outputs here), its Jacobian differenced
                    // (OpenModelica's FMUs give no directional derivatives), so the outputs agree to that, not to rounding.
                    const disagreement = Math.max(Math.abs(ys - (xs + 1) / 2), Math.abs(us - (1 - xs)));
                    largestDisagreement = Math.max(largestDisagreement, disagreement);
                    assert.ok(disagreement <= 1e-10, `FMI ${version}.0 ${method}: at t = ${sample.time} y = ${ys}, u = ${us} with x = ${xs}.`);
                    if (BOUND[method] <= 1e-8 && openModelicaX.has(sample.time)) {
                        const gap = Math.abs(xs - openModelicaX.get(sample.time));
                        largestFromOpenModelica = Math.max(largestFromOpenModelica, gap);
                        assert.ok(gap <= 1e-9, `FMI ${version}.0 ${method}: x at t = ${sample.time} is ${xs}, ${openModelicaX.get(sample.time)} in OpenModelica's simulation of LoopSystem.`);
                    }
                }
                const error = valueAt(result.samples.at(-1), x) - exactX(STOP);
                assert.ok(Math.abs(error) <= BOUND[method], `FMI ${version}.0 ${method}: x(2) is off the exact solution by ${error}.`);
                errors.push(`${method} ${error.toExponential(1)}`);
            }
            const at = async (step) => valueAt((await samplesOf(project([plant, controller]), configurationFor('rungeKutta4', { step, interval: 0.4 }))).samples.at(-1), x) - exactX(STOP);
            const [coarse, middle, fine] = [await at(0.2), await at(0.1), await at(0.05)];
            const orders = [Math.log2(Math.abs(coarse / middle)), Math.log2(Math.abs(middle / fine))];
            assert.ok(orders.every((order) => order > 3.7 && order < 4.4), `FMI ${version}.0: Runge–Kutta 4 converges at order ${orders.join(', ')}.`);
            done.push(`OpenModelica's plant and controller (FMI ${version}.0) in a ring against x = (1 - e^-2t) / 2 at t = 2: ${errors.join(', ')}; y = (x + 1) / 2 and u = 1 - x within ${largestDisagreement.toExponential(1)} at every sample; the error-controlled methods within ${largestFromOpenModelica.toExponential(1)} of OpenModelica's LoopSystem (IDA, 1e-12) at every 0.125 s; Runge–Kutta 4 at order ${orders.map((order) => order.toFixed(2)).join(' and ')}.`);
        }

        // OMSimulator running the two FMUs as an SSP, KINSOL solving the loop.
        const library = readdirSync(join(home, 'lib')).map((entry) => join(home, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator')));
        const work = join(directory, 'oms');
        await mkdir(work, { recursive: true });
        const connector = (name, kind) => `<ssd:Connector name="${name}" kind="${kind}"><ssc:Real/></ssd:Connector>`;
        const ssd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Loop">
  <ssd:System name="Loop">
    <ssd:Elements>
      <ssd:Component name="Plant" type="application/x-fmu-sharedlibrary" source="resources/LoopPlant.fmu" implementation="ModelExchange">
        <ssd:Connectors>${connector('u', 'input')}${connector('y', 'output')}</ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="Controller" type="application/x-fmu-sharedlibrary" source="resources/LoopController.fmu" implementation="ModelExchange">
        <ssd:Connectors>${connector('r', 'input')}${connector('y', 'input')}${connector('u', 'output')}</ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Plant" startConnector="y" endElement="Controller" endConnector="y"/>
      <ssd:Connection startElement="Controller" startConnector="u" endElement="Plant" endConnector="u"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0" stopTime="2"/>
</ssd:SystemStructureDescription>`;
        for (const version of ['2', '3']) {
            const ssp = join(work, `Loop${version}.ssp`);
            await writeFile(ssp, writeSspArchive({ 'SystemStructure.ssd': ssd, 'resources/LoopPlant.fmu': await readFile(join(directory, `LoopPlant${version}.fmu`)), 'resources/LoopController.fmu': await readFile(join(directory, `LoopController${version}.fmu`)) }));
            const runs = {};
            for (const solver of ['euler', 'cvode']) {
                // One run a process: after a failure OMSimulator cannot create another model.
                const job = join(work, `Loop${version}-${solver}.json`);
                const out = join(work, `Loop${version}-${solver}-out.json`);
                await writeFile(job, JSON.stringify({ out, work, cases: [{ name: 'Loop', ssp, solver, step: STEP, interval: INTERVAL, stop: STOP, exchange: ['Plant', 'Controller'], variables: [['Plant', 'x'], ['Plant', 'y'], ['Controller', 'u']], algLoopSolver: 'kinsol', relativeTolerance: 1e-5 }] }));
                const ran = spawnSync(process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3', [join(fixtures, 'omsimulatorSsp.py'), job], { encoding: 'utf8', env: { ...process.env, PYTHONPATH: library ?? '' }, maxBuffer: 64 * 1024 * 1024 });
                if (ran.status !== 0 || !existsSync(out)) throw new Error(`OMSimulator could not run the loop (FMI ${version}.0, ${solver}): ${ran.stderr}`);
                runs[solver] = JSON.parse(await readFile(out, 'utf8')).runs[0];
                assert.ok(runs[solver].ok, `OMSimulator could not run the loop (FMI ${version}.0, ${solver}): ${runs[solver].error}\n${runs[solver].trace ?? ''}`);
            }
            const { result, x, y, u } = eulerRuns[version];
            // x to 1e-13, the outputs within the loop's tolerance (1e-10): each tool's loop solver stops within its own tolerance.
            const largest = {};
            for (const [variable, stateId, bound] of [['Plant.x', x, 1e-13], ['Plant.y', y, 1e-10], ['Controller.u', u, 1e-10]]) {
                largest[variable] = 0;
                result.samples.forEach((sample, index) => {
                    const other = runs.euler.values[variable][index];
                    const gap = Math.abs(valueAt(sample, stateId) - other);
                    largest[variable] = Math.max(largest[variable], gap);
                    assert.ok(gap <= bound, `FMI ${version}.0 Euler: ${variable} at t = ${sample.time} is ${valueAt(sample, stateId)} in Konjugate, ${other} in OMSimulator with KINSOL.`);
                });
            }
            const cvodeError = Math.max(...runs.cvode.values['Plant.x'].map((value, index) => Math.abs(value - exactX(index * INTERVAL))));
            assert.ok(cvodeError <= 5e-4, `OMSimulator's CVODE at 1e-5 is off the exact solution by ${cvodeError}.`);
            done.push(`OMSimulator with KINSOL (FMI ${version}.0): its Euler against Konjugate's at 17 points: x within ${largest['Plant.x'].toExponential(1)}, y within ${largest['Plant.y'].toExponential(1)}, u within ${largest['Controller.u'].toExponential(1)}; its CVODE at 1e-5 within ${cvodeError.toExponential(1)} of the exact solution.`);
        }

        // FMPy, which solves no loops, runs each FMU alone with its input held; Konjugate's Euler of the same, to the bit.
        {
            const plantPath = join(directory, 'LoopPlant2.fmu');
            const controllerPath = join(directory, 'LoopController2.fmu');
            const output = join(directory, 'fmpy.json');
            const ran = spawnSync(process.env.PYTHON || 'python3', ['-E', join(fixtures, 'fmpyModelExchange.py'), output, `Plant=${plantPath}|u=1`, `Controller=${controllerPath}|y=0.6`], { encoding: 'utf8' });
            if (ran.status !== 0) {
                done.push(`FMPy's runs of each FMU alone skipped: ${(ran.stderr || ran.error?.message || '').trim().split('\n').at(-1)}`);
            } else {
                const fmpy = JSON.parse(await readFile(output, 'utf8'));
                const euler = (name) => fmpy.runs.find((entry) => entry.name === name && entry.solver === 'euler');
                const plant = fmuNode(1, 'Plant', fmus['2'].plant, { u: { value: 1 } });
                const plantRun = await samplesOf(project([plant]), configurationFor('euler'));
                for (const variable of ['x', 'y']) {
                    plantRun.samples.forEach((sample, index) => assert.ok(Object.is(valueAt(sample, stateOf(plant, variable)), euler('Plant').values[variable][index]), `The plant alone, Euler: ${variable} at t = ${sample.time} is ${valueAt(sample, stateOf(plant, variable))}, ${euler('Plant').values[variable][index]} in FMPy.`));
                }
                const controller = fmuNode(2, 'Controller', fmus['2'].controller, { r: { value: 1 }, y: { value: 0.6 } });
                const controllerRun = await samplesOf(project([controller]), configurationFor('euler'));
                controllerRun.samples.forEach((sample, index) => assert.ok(Object.is(valueAt(sample, stateOf(controller, 'u')), euler('Controller').values.u[index]), `The controller alone: u at t = ${sample.time} is ${valueAt(sample, stateOf(controller, 'u'))}, ${euler('Controller').values.u[index]} in FMPy.`));
                done.push('FMPy running each FMU alone (the plant with u = 1, the controller with y = 0.6) equals Konjugate\'s Euler of the same to the bit at 17 points.');
            }
        }

        // LoopPlantEvents: x put back to 0 each time it rises through 0.3 (at about 0.46, 0.92, 1.37 and 1.83 s), continued from t = 1.
        {
            const events = await installFile(join(directory, 'LoopPlantEvents2.fmu'));
            const { plant, controller } = plantAndController(events, fmus['2'].controller);
            const document = project([plant, controller]);
            const compared = [];
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
                const configuration = { ...configurationFor(method, { step: INTERVAL }), ...(method === 'euler' ? { globalTimeStep: 2 ** -7 } : {}) };
                const whole = await samplesOf(document, configuration);
                assert.ok((whole.modelExchangeEvents?.taken ?? 0) >= 4, `${method}: LoopPlantEvents' resets were taken (${JSON.stringify(whole.modelExchangeEvents)}).`);
                const first = await samplesOf(document, { ...configuration, targetTime: 1 });
                const continued = await samplesOf(document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) });
                compared.push(`${method} ${sameBits(`LoopPlantEvents ${method} continued from t = 1`, whole, continued)}`);
            }
            done.push(`LoopPlantEvents in the ring, x put back to 0 at 0.3: continued from its checkpoint at t = 1 equals the uninterrupted run to the bit (${compared.join(', ')}).`);
        }

        // The reference read from a Konjugate state with a tuned rate: the rate reaches the loop, and is exact through it (stage 4), as is a
        // follower's gain; the objective with sensitivities equals the one without.
        {
            const reference = {
                id: 3, name: 'Reference', states: [{ id: 31, name: 'r', symbol: 'r', initialValue: 0.5, unit: '' }],
                sourceTerms: [{ id: 32, state: 'r', expression: 'rate (1 - r)', parameters: [{ id: 33, name: 'Rate', symbol: 'rate', value: 0.5, unit: '1/s', mode: 'constant', tuning: { minimum: 0.05, maximum: 5 } }],
                    expressionModel: { latex: 'rate (1 - r)', output: { stateId: 31 }, mathJson: ['Multiply', 'rate', ['Add', 1, ['Negate', 'r']]],
                        bindings: [{ kind: 'state', nodeId: 3, stateId: 31, symbol: 'r' }, { kind: 'parameter', parameterId: 33, symbol: 'rate' }] } }]
            };
            const { plant, controller } = plantAndController(fmus['2'].plant, fmus['2'].controller, { r: { stateId: 31 } });
            const { node, edge } = follower(1, stateOf(plant, 'y'));
            const objective = { expression: 'integral((follower - 0.2)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05, variables: [{ name: 'follower', kind: 'state', id: 91 }] };
            const configuration = { id: 900, ...configurationFor('rungeKutta4', { step: 0.05, interval: 0.05 }) };
            const document = project([plant, controller, reference, node], [edge], { runConfigurations: [configuration], activeRunConfigurationId: 900 });
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
            // In the order the fit tunes them: the gain, the rate.
            checkSameObjective('The rate reaching the loop', check, [true, true]);
            done.push('A tuned rate reaching the OpenModelica loop and a follower\'s gain beside it exact against whole-run differences; the objective with sensitivities equals the one without to the bit.');
        }
        return done;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

try {
    await checkLagLoop();
    await checkReviewedCases();
    const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
    if (!openModelica) lines.push('OpenModelica, OMSimulator and FMPy checks skipped: set KONJUGATE_OPENMODELICA_HOME to an OpenModelica installation to run them.');
    else lines.push(...await checkOpenModelica(openModelica));
    console.log(`modelExchangeLoops: passed.\n  ${lines.join('\n  ')}`);
} finally {
    await rm(packages, { recursive: true, force: true });
}
