/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract for resets at events (docs/proposals/resetAtEvent.md):
//   - a bouncing ball, "when h < 0: v⁺ = −e·v", bounces at the exact instants under Runge–Kutta 4, Adaptive (Dormand–Prince and Tsit5) and
//     Stiff (Rodas4, Rodas5P), and within its tolerance under BDF, each bounce's speed e times the one before; with a rest speed it comes to
//     rest; the plain ball stops with the Zeno message at the instant its bounces pile up at;
//   - the serial, thread-pool and partitioned backends give the same bits, and a run to T equals a run to T / 2 continued from its checkpoint,
//     mid-bounce, under every method, Euler included;
//   - Euler, node by node, applies them at substep ends, up to a substep late, and says so in the result, conflicts included;
//   - a counter counts every crossing, nine to a global step; resets that set each other without end stop the run by name; two resets of
//     one state at one instant take the first listed and say so; a condition true at the start does not fire; one an Update makes true
//     fires at the global step; resets at one instant read the values just before it;
//   - a reset at a step's start leaves the method nothing of a state from before it, and the step retaken to land on an event is not read,
//     a rounding past it, as a change of its own: a passive walker takes the same strides under every located method.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateResets-'));
let runs = 0;
async function attempt(model, configuration) {
    const index = runs++;
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(configurationPath, JSON.stringify({ name: `run${index}`, ...configuration }));
    const { code, diagnostics } = await execute(['run', model, '--configuration', configurationPath, '--output', outputPath]);
    return { code, diagnostics, result: code === 0 ? decodeResultFile(await readFile(outputPath), { checkpoints: 'all' }) : null };
}
async function run(model, configuration) {
    const { code, diagnostics, result } = await attempt(model, configuration);
    assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
    return result;
}
async function modelPath(name, document) {
    const path = join(directory, `${name}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    return path;
}
const valuesOf = (result) => result.samples.flatMap((sample) => sample.states.map((state) => state.value));
const sameBits = (left, right) => left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
const stateBinding = (stateId, symbol) => ({ kind: 'state', nodeId: 1, stateId, symbol });
const parameterBinding = (parameterId, symbol) => ({ kind: 'parameter', parameterId, symbol });
const parameter = (id, symbol, value) => ({ id, name: symbol, symbol, value, unit: '', mode: 'constant' });
const term = (id, stateId, state, mathJson, bindings, parameters = [], extra = {}) => ({
    id, state, expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters, ...extra
});
const reset = (id, stateId, state, when, value, bindings, parameters = [], extra = {}) => ({
    id, state, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings, parameters, ...extra
});
const document = ({ states, sourceTerms = [], resets, substeps = 1 }) => ({
    format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
    nodes: [{ id: 1, name: 'Ball', type: 'Point mass', position: [0, 0, 0], numerics: { substepsPerGlobalStep: substeps }, states, sourceTerms, resets,
        appearance: { type: 'primitive', shape: 'sphere', color: '#a05d3a' } }],
    edges: []
});

// The ball: h0 = 1 m, g = 9.81 m/s², e = 0.8; with a rest speed, gravity stops while it rests on the floor.
const e = 0.8;
const g = 9.81;
function ball({ rest = false } = {}) {
    const gravity = rest ? ['Which', ['Or', ['Greater', 'height', 0], ['Greater', 'velocity', 0]], ['Negate', 'gravity'], 'True', 0] : ['Negate', 'gravity'];
    const bounced = ['Negate', ['Multiply', 'restitution', 'velocity']];
    return document({
        states: [{ id: 2, name: 'Height', symbol: 'height', initialValue: 1, unit: 'm' }, { id: 3, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' }],
        sourceTerms: [
            term(4, 2, 'height', 'velocity', [stateBinding(3, 'velocity')]),
            term(5, 3, 'velocity', gravity, [parameterBinding(6, 'gravity'), stateBinding(2, 'height'), stateBinding(3, 'velocity')], [parameter(6, 'gravity', g)])
        ],
        resets: [reset(21, 3, 'velocity', ['Less', 'height', 0], rest ? ['Which', ['Greater', bounced, 'restSpeed'], bounced, 'True', 0] : bounced,
            [stateBinding(2, 'height'), stateBinding(3, 'velocity'), parameterBinding(22, 'restitution'), ...(rest ? [parameterBinding(23, 'restSpeed')] : [])],
            [parameter(22, 'restitution', e), ...(rest ? [parameter(23, 'restSpeed', 0.1)] : [])])]
    });
}
const firstImpact = Math.sqrt(2 / g);
const impacts = [firstImpact];
while (impacts.length < 40) impacts.push(impacts.at(-1) + 2 * e ** impacts.length * firstImpact);
const accumulation = firstImpact * (1 + e) / (1 - e);

try {
    const plain = await modelPath('ball', ball());
    const resting = await modelPath('restingBall', ball({ rest: true }));
    // A global step a power of two, so a run continued from a checkpoint steps on the same instants as the uninterrupted one.
    const timing = { targetTime: 3.5, globalTimeStep: 2 ** -7, outputInterval: 2 ** -7 };
    const methods = [{ method: 'rungeKutta4' }, { method: 'dormandPrince54' }, { method: 'tsit5' }, { method: 'rodas4' }, { method: 'rodas5p' }, { method: 'bdf' }];
    for (const method of methods) {
        const serial = await run(plain, { ...timing, ...method, execution: { backend: 'serial' } });
        const fired = serial.integration.eventList.filter((event) => event.resetId === 21);
        assert.equal(serial.integration.resets, 9, `${method.method}: nine bounces before 3.5 s.`);
        const tolerance = method.method === 'bdf' ? 1e-6 : 1e-12;
        fired.forEach((event, index) => {
            assert.ok(Math.abs(event.time - impacts[index]) <= tolerance, `${method.method}: bounce ${index} at ${impacts[index]} s, not ${event.time} s.`);
            assert.ok(Math.abs(event.after / event.before + e) <= 1e-12, `${method.method}: each bounce leaves at e times its speed.`);
            assert.equal(event.round, 0);
        });
        for (const execution of [{ backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', partitionCount: 2, workerThreads: 2 }]) {
            assert.ok(sameBits(valuesOf(serial), valuesOf(await run(plain, { ...timing, ...method, execution }))), `${method.method}: ${execution.backend} must give the serial bits.`);
        }
        // Continued from a checkpoint in mid-flight: the uninterrupted run's bits.
        const checkpoint = serial.checkpoints[Math.floor(serial.checkpoints.length / 2)];
        const resumed = await run(plain, { ...timing, ...method, startCheckpoint: checkpoint });
        assert.ok(sameBits(resumed.samples.at(-1).states.map((state) => state.value), serial.samples.at(-1).states.map((state) => state.value)),
            `${method.method}: a run continued from its checkpoint must end on the uninterrupted run's bits.`);
        // With a rest speed the ball comes to rest on the floor, and runs on.
        const rested = await run(resting, { ...timing, targetTime: 10, ...method });
        const [height, velocity] = rested.samples.at(-1).states.map((state) => state.value);
        assert.equal(velocity, 0, `${method.method}: the ball rests.`);
        assert.ok(Math.abs(height) < 1e-9, `${method.method}: on the floor, not ${height} m.`);
    }

    // The plain ball asks for infinitely many bounces before t∞ = t1 (1 + e) / (1 - e): the run stops there, saying when they pile up.
    for (const method of [{ method: 'rungeKutta4' }, { method: 'dormandPrince54' }, { method: 'rodas4' }]) {
        const zeno = await attempt(plain, { ...timing, targetTime: 6, ...method });
        assert.notEqual(zeno.code, 0, `${method.method}: the Zeno ball must stop.`);
        const piled = /pile up at about ([\d.]+) s/.exec(zeno.diagnostics);
        assert.ok(piled, `${method.method}: the message says where the bounces pile up: ${zeno.diagnostics}`);
        assert.ok(Math.abs(Number(piled[1]) - accumulation) < 1e-3, `${method.method}: they pile up at ${accumulation} s, not ${piled[1]} s.`);
        assert.match(zeno.diagnostics, /Ball's reset of Velocity fired \d+ times between/);
    }

    // Euler, node by node: at substep ends, up to a substep late, said in the result; the same bits on every backend and from a checkpoint.
    const eulerTiming = { targetTime: 2, globalTimeStep: 2 ** -10, outputInterval: 2 ** -7 };
    const euler = await run(plain, { ...eulerTiming, execution: { backend: 'serial' } });
    assert.equal(euler.integration, undefined);
    assert.deepEqual(euler.resetsAtSubsteps.resets, [{ resetId: 21, stateId: 3, substep: 2 ** -10 }]);
    assert.equal(euler.resetsAtSubsteps.fired, 3);
    euler.resetsAtSubsteps.eventList.forEach((event, index) => {
        assert.ok(event.time >= impacts[index] - 0.01 && event.time <= impacts[index] + 0.01, `Euler's bounce ${index} near ${impacts[index]} s, not ${event.time} s.`);
    });
    for (const execution of [{ backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', partitionCount: 2, workerThreads: 2 }]) {
        assert.ok(sameBits(valuesOf(euler), valuesOf(await run(plain, { ...eulerTiming, execution }))), `Euler: ${execution.backend} must give the serial bits.`);
    }
    const eulerCheckpoint = euler.checkpoints[Math.floor(euler.checkpoints.length / 2)];
    assert.ok(eulerCheckpoint.solver.state, 'An Euler checkpoint of a model with resets keeps whether each condition held.');
    const eulerResumed = await run(plain, { ...eulerTiming, startCheckpoint: eulerCheckpoint });
    assert.ok(sameBits(eulerResumed.samples.at(-1).states.map((state) => state.value), euler.samples.at(-1).states.map((state) => state.value)),
        'Euler: a run continued from its checkpoint must end on the uninterrupted run\'s bits.');

    // A counter: an integrate-and-fire neuron, V' = (I - V) / τ, V⁺ = 0 and n⁺ = n + 1 when V > θ, period T = τ ln(I / (I - θ)); about nine
    // spikes a global step of 0.1 s, every one counted, at its instant.
    const tau = 0.01;
    const current = 1.5;
    const threshold = 1;
    const period = tau * Math.log(current / (current - threshold));
    const neuron = await modelPath('neuron', document({
        states: [{ id: 2, name: 'Potential', symbol: 'potential', initialValue: 0, unit: '' }, { id: 3, name: 'Spikes', symbol: 'spikes', initialValue: 0, unit: '' }],
        sourceTerms: [term(4, 2, 'potential', ['Divide', ['Add', 'current', ['Negate', 'potential']], 'tau'], [stateBinding(2, 'potential'), parameterBinding(5, 'current'), parameterBinding(6, 'tau')],
            [parameter(5, 'current', current), parameter(6, 'tau', tau)])],
        resets: [
            reset(21, 2, 'potential', ['Greater', 'potential', 'threshold'], 0, [stateBinding(2, 'potential'), parameterBinding(22, 'threshold')], [parameter(22, 'threshold', threshold)]),
            reset(23, 3, 'spikes', ['Greater', 'potential', 'threshold'], ['Add', 'spikes', 1], [stateBinding(2, 'potential'), stateBinding(3, 'spikes'), parameterBinding(24, 'threshold')], [parameter(24, 'threshold', threshold)])
        ]
    }));
    const counted = await run(neuron, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } });
    for (const sample of counted.samples) {
        const spikes = sample.states.find((state) => state.stateId === 3).value;
        assert.equal(spikes, Math.floor(sample.time / period + 1e-9), `At ${sample.time} s, ${Math.floor(sample.time / period)} spikes, not ${spikes}.`);
    }
    const spikeTimes = counted.integration.eventList.filter((event) => event.resetId === 23).map((event) => event.time);
    spikeTimes.forEach((time, index) => assert.ok(Math.abs(time - (index + 1) * period) < 1e-8, `Spike ${index + 1} at ${(index + 1) * period} s, not ${time} s.`));

    // Resets that set each other without end at one instant stop the run, by name: a toggle that fires on every crossing of its own condition.
    const endless = await modelPath('endless', document({
        states: [{ id: 2, name: 'Time', symbol: 'clock', initialValue: 0, unit: 's' }, { id: 3, name: 'Toggle', symbol: 'toggle', initialValue: 1, unit: '' }],
        sourceTerms: [term(4, 2, 'clock', 1, [])],
        resets: [
            reset(21, 3, 'toggle', ['Greater', 'clock', 0.5], 0, [stateBinding(2, 'clock')]),
            reset(22, 3, 'toggle', ['Less', 'toggle', 0.5], ['Add', 1, ['Negate', 'toggle']], [stateBinding(3, 'toggle')], [], { fires: 'crosses' })
        ]
    }));
    for (const method of [{}, { method: 'rungeKutta4' }]) {
        const stopped = await attempt(endless, { targetTime: 1, globalTimeStep: 0.25, outputInterval: 0.25, ...method });
        assert.notEqual(stopped.code, 0, `${method.method ?? 'Euler'}: an endless cascade stops the run.`);
        assert.match(stopped.diagnostics, /Resets set each other without end at .* s: Ball's reset of Toggle fired 100 times without time passing/);
    }

    // At one instant every reset reads the values just before it: two states swapped, each from the other's old value; and two resets of one
    // state at that instant take the first listed, said once.
    const swap = await modelPath('swap', document({
        states: [{ id: 2, name: 'Clock', symbol: 'clock', initialValue: 0, unit: 's' }, { id: 3, name: 'X', symbol: 'x', initialValue: 1, unit: '' }, { id: 4, name: 'Y', symbol: 'y', initialValue: 2, unit: '' }],
        sourceTerms: [term(5, 2, 'clock', 1, [])],
        resets: [
            reset(21, 3, 'x', ['Greater', 'clock', 0.5], 'y', [stateBinding(2, 'clock'), stateBinding(4, 'y')]),
            reset(22, 4, 'y', ['Greater', 'clock', 0.5], 'x', [stateBinding(2, 'clock'), stateBinding(3, 'x')]),
            reset(23, 4, 'y', ['Greater', 'clock', 0.5], 100, [stateBinding(2, 'clock')])
        ]
    }));
    for (const method of [{}, { method: 'rungeKutta4' }, { method: 'dormandPrince54' }]) {
        const swapped = await run(swap, { targetTime: 1, globalTimeStep: 0.125, outputInterval: 0.125, ...method });
        const [, x, y] = swapped.samples.at(-1).states.map((state) => state.value);
        assert.deepEqual([x, y], [2, 1], `${method.method ?? 'Euler'}: x and y swapped, each from the other's value just before.`);
        // Euler, node by node, too: the node's substep ends meet the conflict, and the run says so as the whole-model methods do.
        const conflicts = [...(swapped.stabilityFindings ?? []), ...(swapped.duringRunStabilityFindings ?? [])].filter((finding) => finding.code === 'resetsConflict');
        assert.equal(conflicts.length, 1, `${method.method ?? 'Euler'}: the conflict is said once.`);
        assert.match(conflicts[0].message, /^Y had two resets at [0-9.]+ s; the first listed under it was taken\.$/, `${method.method ?? 'Euler'}: the note names the state.`);
    }

    // A condition true at the start does not fire; one an Update makes true fires at the global step it is made true at.
    const updated = await modelPath('updated', {
        ...document({
            states: [{ id: 2, name: 'Clock', symbol: 'clock', initialValue: 0, unit: 's', kind: 'rate' }, { id: 3, name: 'Gate', symbol: 'gate', initialValue: 0, unit: '', kind: 'update' },
                { id: 4, name: 'Count', symbol: 'count', initialValue: 0, unit: '', kind: 'rate' }, { id: 5, name: 'Low', symbol: 'low', initialValue: 0, unit: '', kind: 'rate' }],
            sourceTerms: [term(6, 2, 'clock', 1, []), term(7, 3, 'gate', ['Which', ['Greater', 'clock', 0.3], 1, 'True', 0], [stateBinding(2, 'clock')])],
            resets: [
                reset(21, 4, 'count', ['Greater', 'gate', 0.5], ['Add', 'count', 1], [stateBinding(3, 'gate'), stateBinding(4, 'count')]),
                reset(22, 5, 'low', ['Less', 'clock', 10], ['Add', 'low', 1], [stateBinding(2, 'clock'), stateBinding(5, 'low')])
            ]
        })
    });
    for (const method of [{}, { method: 'rungeKutta4' }]) {
        const gated = await run(updated, { targetTime: 1, globalTimeStep: 0.25, outputInterval: 0.25, ...method });
        const at = (time) => gated.samples.find((sample) => Math.abs(sample.time - time) < 1e-12).states;
        const value = (states, id) => states.find((state) => state.stateId === id).value;
        assert.equal(value(at(0.5), 4), 0, 'The gate opens at the step ending at 0.5 s; the count fires at that instant, after the Updates, so the sample there still reads 0.');
        assert.equal(value(at(0.75), 4), 1, 'Fired once, at the global step its Update made the condition true.');
        assert.equal(value(at(1), 5), 0, 'A condition true at the start never fires.');
    }

    // A state no stage integrates, set only by resets, read by another reset's condition (konjugate-114's walker, a passive walker on a slope
    // of 0.0096 rad): at a heel strike the stance and swing legs swap (θ⁺ = −θ, φ⁺ = −2θ, ω and ν mapped) and Foot clear c⁺ = 0, when
    // φ − 2θ > 0 ∧ ν − 2ω > 0 ∧ c > 0.5; c⁺ = 1 when φ − 2θ < 0 ∧ θ < 0, once the swing foot has passed the stance foot. A reset at a step's
    // start once left the method's own copy of c from before it, so the next search for a change read c = 1 at the step's end and the strike
    // fired again at the global step, its condition false; and the step retaken to land on Foot clear's instant ends a rounding on the other
    // side of θ = 0, which was read as a change of its own and fired the reset twice. Under every method that locates them, the walker now
    // takes the same strides: Foot clear and a strike in turn, each once, never at a global step's instant with its condition false.
    const walkerBindings = [stateBinding(2, 'theta'), stateBinding(3, 'omega'), stateBinding(4, 'phi'), stateBinding(5, 'nu'), stateBinding(16, 'c')];
    const strikes = ['And', ['Greater', ['Add', 'phi', ['Negate', ['Multiply', 2, 'theta']]], 0], ['Greater', ['Add', 'nu', ['Negate', ['Multiply', 2, 'omega']]], 0], ['Greater', 'c', 0.5]];
    const slope = (id) => parameter(id, 'gamma', 0.0096);
    const walker = await modelPath('walker', document({
        states: [
            { id: 2, name: 'Stance angle', symbol: 'theta', initialValue: 0.2031794407889326, unit: 'rad', kind: 'rate' },
            { id: 3, name: 'Stance rate', symbol: 'omega', initialValue: -0.2024095470965396, unit: 'rad/s', kind: 'rate' },
            { id: 4, name: 'Leg angle', symbol: 'phi', initialValue: 0.4063588815778652, unit: 'rad', kind: 'rate' },
            { id: 5, name: 'Leg rate', symbol: 'nu', initialValue: -0.016482993978215003, unit: 'rad/s', kind: 'rate' },
            { id: 16, name: 'Foot clear', symbol: 'c', initialValue: 0, unit: '', kind: 'rate' }
        ],
        sourceTerms: [
            term(6, 2, 'theta', 'omega', [stateBinding(3, 'omega')]),
            term(7, 3, 'omega', ['Sin', ['Add', 'theta', ['Negate', 'gamma']]], [stateBinding(2, 'theta'), parameterBinding(8, 'gamma')], [slope(8)]),
            term(9, 4, 'phi', 'nu', [stateBinding(5, 'nu')]),
            term(10, 5, 'nu', ['Add', ['Sin', ['Add', 'theta', ['Negate', 'gamma']]], ['Multiply', ['Sin', 'phi'], ['Add', ['Power', 'omega', 2], ['Negate', ['Cos', ['Add', 'theta', ['Negate', 'gamma']]]]]]],
                [stateBinding(2, 'theta'), stateBinding(3, 'omega'), stateBinding(4, 'phi'), parameterBinding(15, 'gamma')], [slope(15)])
        ],
        resets: [
            reset(11, 2, 'theta', strikes, ['Negate', 'theta'], walkerBindings),
            reset(12, 3, 'omega', strikes, ['Multiply', ['Cos', ['Multiply', 2, 'theta']], 'omega'], walkerBindings),
            reset(13, 4, 'phi', strikes, ['Negate', ['Multiply', 2, 'theta']], walkerBindings),
            reset(14, 5, 'nu', strikes, ['Multiply', ['Cos', ['Multiply', 2, 'theta']], ['Add', 1, ['Negate', ['Cos', ['Multiply', 2, 'theta']]]], 'omega'], walkerBindings),
            reset(17, 16, 'c', strikes, 0, walkerBindings),
            reset(18, 16, 'c', ['And', ['Less', ['Add', 'phi', ['Negate', ['Multiply', 2, 'theta']]], 0], ['Less', 'theta', 0]], 1, [stateBinding(2, 'theta'), stateBinding(4, 'phi')])
        ]
    }));
    const strideTimes = {};
    for (const method of [{ method: 'rungeKutta4' }, { method: 'dormandPrince54' }, { method: 'tsit5' }, { method: 'rodas4' }, { method: 'rodas5p' }, { method: 'bdf' }]) {
        const walked = await run(walker, { targetTime: 20, globalTimeStep: 0.01, outputInterval: 0.01, ...method, ...(method.method === 'rungeKutta4' ? {} : { tolerance: { relative: 1e-12, absolute: 1e-14 } }) });
        const fired = walked.integration.eventList.filter((event) => event.resetId !== undefined);
        const instants = [...new Set(fired.map((event) => event.time))];
        const groups = instants.map((time) => fired.filter((event) => event.time === time).map((event) => event.resetId).join(','));
        assert.deepEqual(groups, Array.from({ length: 10 }, (_, index) => (index % 2 ? '11,12,13,14,17' : '18')), `${method.method}: Foot clear and a strike in turn, each once: ${groups.join(' | ')}`);
        for (const event of fired) {
            assert.equal(event.round, 0);
            if (event.resetId === 17) assert.equal(event.before, 1, `${method.method}: a strike only with the foot clear (${event.time} s).`);
            if (event.resetId === 18) assert.equal(event.before, 0, `${method.method}: Foot clear only once a strike has set it down (${event.time} s).`);
        }
        strideTimes[method.method] = instants;
    }
    for (const [method, instants] of Object.entries(strideTimes)) {
        instants.forEach((time, index) => assert.ok(Math.abs(time - strideTimes.dormandPrince54[index]) < 1e-8, `${method}: stride event ${index} at ${strideTimes.dormandPrince54[index]} s, not ${time} s.`));
    }

    console.log('✓ resets: the ball bounces at its exact instants under every located method and within tolerance under BDF, rests with a rest speed and stops at its '
        + 'Zeno point by name; the same bits on every backend and from a checkpoint, Euler included at substep ends; a counter counts every spike; cascades, '
        + 'conflicts, the start and an Update\'s edge behave as the proposal says, every reset reading the values just before its instant.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
