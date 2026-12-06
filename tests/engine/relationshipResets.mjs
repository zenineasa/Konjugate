/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract for a relationship's resets (docs/proposals/resetAtEvent.md, stage 3):
//   - two carts colliding, a relationship with no equation and a reset at each end at one condition, each reading the values just before
//     the instant: under Runge–Kutta 4, Adaptive and Stiff the collision is at its exact instant, the velocities after it are the
//     analytic ones for an elastic and an inelastic collision, and momentum is conserved; the same bits on every backend and from a
//     checkpoint taken mid-run;
//   - Euler, node by node, applies a relationship's reset at the end of the global step it happened in, up to one global step late, and says
//     so; its checkpoints keep whether each condition held;
//   - pulse coupling: when node A's state crosses a threshold, A's state is set and B's is kicked; a kick taking B over its own threshold fires
//     B's own reset in the next round of the same instant, as Mirollo and Strogatz's absorption asks;
//   - additive kicks: k kicks of one state at one instant add up to k·Δ, a setting reset at that instant applies first, and kicks taking a
//     state over its threshold fire its own reset in the next round;
//   - validation refuses a reset onto a state its end does not have, one reading a third node, one onto a program's node, and one with no
//     end named; a relationship with resets and no equation is valid, one with neither is not.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';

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

const directory = await mkdtemp(join(tmpdir(), 'konjugateRelationshipResets-'));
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
async function validate(name, document) {
    const path = await modelPath(name, document);
    const reportPath = join(directory, `${name}.report`);
    await execute(['validate', path, '--report', reportPath]);
    return decodeValidationReport(await readFile(reportPath));
}
const valuesOf = (result) => result.samples.flatMap((sample) => sample.states.map((state) => state.value));
const sameBits = (left, right) => left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
const lastValue = (result, stateId) => result.samples.at(-1).states.find((state) => state.stateId === stateId).value;
const stateBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
const parameterBinding = (parameterId, symbol) => ({ kind: 'parameter', parameterId, symbol });
const parameter = (id, symbol, value) => ({ id, name: symbol, symbol, value, unit: '', mode: 'constant' });
const term = (id, stateId, mathJson, bindings, parameters = []) => ({
    id, state: bindings.find((binding) => binding.stateId === stateId)?.symbol ?? 'x', expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters
});
const reset = (id, role, stateId, when, value, bindings, extra = {}) => ({
    id, role, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings, ...extra
});
const node = (id, name, states, sourceTerms = [], extra = {}) => ({
    id, name, type: 'Body', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, states, sourceTerms,
    appearance: { type: 'primitive', shape: 'box', color: '#5d7885' }, ...extra
});
// A relationship with no equation: it acts only through its resets.
const resetsOnly = (id, name, source, target, parameters, resets) => ({
    id, name, source: { nodeId: source.id, stateId: source.states[0].id }, target: { nodeId: target.id, stateId: target.states[0].id },
    directionality: 'directed', enabled: true, equation: '',
    equationModel: { latex: '', output: { role: 'target', stateId: target.states[0].id }, bindings: [], mathJson: null },
    parameters, resets, appearance: { color: '#9c83c4', offset: 0 }
});
const project = (nodes, edges) => ({ format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' }, nodes, edges });

// Two carts on a frictionless track: A (mass 1, from x = 0 at 2 m/s) catches B (mass 3, from x = 1 at -0.5 m/s), touching when their
// centres are 0.2 m apart. They collide once, at t* = (1 - 0.2) / 2.5 = 0.32 s, the velocities after it those of a collision with restitution
// e: vA⁺ = ((mA - e mB) vA + (1 + e) mB vB) / (mA + mB), vB⁺ = ((mB - e mA) vB + (1 + e) mA vA) / (mA + mB).
const masses = { a: 1, b: 3 };
const start = { xA: 0, vA: 2, xB: 1, vB: -0.5 };
const width = 0.2;
const contact = (start.xB - start.xA - width) / (start.vA - start.vB);
function carts(restitution) {
    const cartA = node(1, 'Cart A', [{ id: 2, name: 'Position', symbol: 'x', initialValue: start.xA, unit: 'm' }, { id: 3, name: 'Velocity', symbol: 'v', initialValue: start.vA, unit: 'm/s' }],
        [term(4, 2, 'v', [stateBinding(1, 3, 'v')])]);
    const cartB = node(5, 'Cart B', [{ id: 6, name: 'Position', symbol: 'x', initialValue: start.xB, unit: 'm' }, { id: 7, name: 'Velocity', symbol: 'v', initialValue: start.vB, unit: 'm/s' }],
        [term(8, 6, 'v', [stateBinding(5, 7, 'v')])]);
    const reads = [stateBinding(1, 2, 'x_A'), stateBinding(5, 6, 'x_B'), stateBinding(1, 3, 'v_A'), stateBinding(5, 7, 'v_B'),
        parameterBinding(11, 'mA'), parameterBinding(12, 'mB'), parameterBinding(13, 'e'), parameterBinding(14, 'width')];
    const touching = ['Less', ['Add', 'x_B', ['Negate', 'x_A']], 'width'];
    const total = ['Add', 'mA', 'mB'];
    const after = (own, ownMass, other, otherMass) => ['Divide',
        ['Add', ['Multiply', ['Add', ownMass, ['Negate', ['Multiply', 'e', otherMass]]], own], ['Multiply', ['Add', 1, 'e'], otherMass, other]], total];
    const collision = resetsOnly(10, 'Collision', cartA, cartB,
        [parameter(11, 'mA', masses.a), parameter(12, 'mB', masses.b), parameter(13, 'e', restitution), parameter(14, 'width', width)],
        [reset(15, 'source', 3, touching, after('v_A', 'mA', 'v_B', 'mB'), reads), reset(16, 'target', 7, touching, after('v_B', 'mB', 'v_A', 'mA'), reads)]);
    return project([cartA, cartB], [collision]);
}
const analytic = (restitution) => {
    const total = masses.a + masses.b;
    const vA = ((masses.a - restitution * masses.b) * start.vA + (1 + restitution) * masses.b * start.vB) / total;
    const vB = ((masses.b - restitution * masses.a) * start.vB + (1 + restitution) * masses.a * start.vA) / total;
    const xA = start.xA + start.vA * contact;
    const xB = start.xB + start.vB * contact;
    return { vA, vB, at: (time) => ({ xA: xA + vA * (time - contact), xB: xB + vB * (time - contact) }) };
};
const momentum = (vA, vB) => masses.a * vA + masses.b * vB;

try {
    const timing = { targetTime: 1, globalTimeStep: 2 ** -6, outputInterval: 2 ** -6 };
    for (const restitution of [1, 0.5]) {
        const model = await modelPath(`carts${restitution}`, carts(restitution));
        const exact = analytic(restitution);
        const methods = [{ method: 'rungeKutta4' }, { method: 'dormandPrince54' }, { method: 'tsit5' }, { method: 'rodas4' }, { method: 'rodas5p' }];
        for (const method of methods) {
            const serial = await run(model, { ...timing, ...method, execution: { backend: 'serial' } });
            const fired = serial.integration.eventList.filter((event) => event.resetId !== undefined);
            assert.deepEqual(fired.map((event) => event.resetId), [15, 16], `${method.method}: both ends set once, at one instant.`);
            assert.equal(serial.integration.resets, 2);
            for (const event of fired) {
                assert.ok(Math.abs(event.time - contact) <= 1e-12, `${method.method}: the carts touch at ${contact} s, not ${event.time} s.`);
                assert.equal(event.round, 0);
            }
            assert.ok(Math.abs(fired[0].after - exact.vA) <= 1e-14, `${method.method}, e = ${restitution}: A leaves at ${exact.vA} m/s, not ${fired[0].after}.`);
            assert.ok(Math.abs(fired[1].after - exact.vB) <= 1e-14, `${method.method}, e = ${restitution}: B leaves at ${exact.vB} m/s, not ${fired[1].after}.`);
            // Each end read the other's value just before the instant, not the one just set.
            assert.equal(fired[0].before, start.vA);
            assert.equal(fired[1].before, start.vB);
            const vA = lastValue(serial, 3);
            const vB = lastValue(serial, 7);
            assert.ok(Math.abs(momentum(vA, vB) - momentum(start.vA, start.vB)) <= 1e-14, `${method.method}: momentum is conserved.`);
            const where = exact.at(timing.targetTime);
            assert.ok(Math.abs(lastValue(serial, 2) - where.xA) <= 1e-11 && Math.abs(lastValue(serial, 6) - where.xB) <= 1e-11,
                `${method.method}, e = ${restitution}: the carts end at the analytic positions.`);
            if (restitution === 1) {
                const energy = (a, b) => 0.5 * masses.a * a * a + 0.5 * masses.b * b * b;
                assert.ok(Math.abs(energy(vA, vB) - energy(start.vA, start.vB)) <= 1e-13, `${method.method}: an elastic collision keeps the energy.`);
            }
            for (const execution of [{ backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', partitionCount: 2, workerThreads: 2 }]) {
                assert.ok(sameBits(valuesOf(serial), valuesOf(await run(model, { ...timing, ...method, execution }))), `${method.method}: ${execution.backend} must give the serial bits.`);
            }
            for (const checkpoint of [serial.checkpoints[Math.floor(serial.checkpoints.length / 4)], serial.checkpoints[Math.floor(serial.checkpoints.length / 2)]]) {
                const resumed = await run(model, { ...timing, ...method, startCheckpoint: checkpoint });
                assert.ok(sameBits(resumed.samples.at(-1).states.map((state) => state.value), serial.samples.at(-1).states.map((state) => state.value)),
                    `${method.method}: a run continued from its checkpoint at ${checkpoint.time} s must end on the uninterrupted run's bits.`);
            }
        }

        // Euler, node by node: the relationship's resets at the end of the global step the carts touched in, up to one global step late.
        for (const exponent of [6, 8, 10]) {
            const step = 2 ** -exponent;
            const eulerTiming = { targetTime: 1, globalTimeStep: step, outputInterval: 2 ** -6 };
            const euler = await run(model, { ...eulerTiming, execution: { backend: 'serial' } });
            assert.deepEqual(euler.resetsAtSubsteps.resets, [{ resetId: 15, stateId: 3, substep: step, relationshipId: 10 }, { resetId: 16, stateId: 7, substep: step, relationshipId: 10 }]);
            assert.equal(euler.resetsAtSubsteps.fired, 2);
            const late = Math.ceil(contact / step) * step;
            for (const event of euler.resetsAtSubsteps.eventList) assert.equal(event.time, late, `Euler at ${step} s: set at the end of the step the carts touched in.`);
            // Free carts move exactly under Euler, so the velocities after are the analytic ones; only where it happened is late.
            assert.ok(Math.abs(lastValue(euler, 3) - exact.vA) <= 1e-14 && Math.abs(lastValue(euler, 7) - exact.vB) <= 1e-14);
            assert.ok(Math.abs(momentum(lastValue(euler, 3), lastValue(euler, 7)) - momentum(start.vA, start.vB)) <= 1e-14, 'Euler: momentum is conserved.');
            const where = exact.at(1);
            const error = Math.abs(lastValue(euler, 2) - where.xA);
            assert.ok(error <= (start.vA - exact.vA) * step + 1e-12, `Euler at ${step} s: A is out by at most a step's worth of the change in its velocity, not ${error} m.`);
            for (const execution of [{ backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', partitionCount: 2, workerThreads: 2 }]) {
                assert.ok(sameBits(valuesOf(euler), valuesOf(await run(model, { ...eulerTiming, execution }))), `Euler: ${execution.backend} must give the serial bits.`);
            }
            const checkpoint = euler.checkpoints.find((candidate) => candidate.time > contact - 0.1 && candidate.time < contact);
            assert.ok(checkpoint?.solver.state, 'An Euler checkpoint of a model with a relationship\'s resets keeps whether each condition held.');
            const resumed = await run(model, { ...eulerTiming, startCheckpoint: checkpoint });
            assert.ok(sameBits(resumed.samples.at(-1).states.map((state) => state.value), euler.samples.at(-1).states.map((state) => state.value)),
                'Euler: a run continued from its checkpoint before the collision must end on the uninterrupted run\'s bits.');
        }
    }

    // Pulse coupling: A integrates and fires, V' = (I - V) / τ, period T = τ ln(I / (I - θ)); when A crosses θ, its relationship to B sets
    // A to 0 and kicks B by ε. B, leaking towards I_B < θ, never fires alone; a kick taking it over θ fires its own reset to 0 in round 1 of
    // the same instant (absorption).
    const tau = 0.01;
    const threshold = 1;
    const currentA = 1.5;
    const currentB = 0.9;
    const period = tau * Math.log(currentA / (currentA - threshold));
    function pulses(strength) {
        const leak = (nodeId, stateId, currentId) => ['Divide', ['Add', 'current', ['Negate', 'v']], 'tau'];
        const neuronA = node(20, 'A', [{ id: 21, name: 'Potential', symbol: 'v', initialValue: 0, unit: '' }],
            [term(30, 21, leak(), [stateBinding(20, 21, 'v'), parameterBinding(31, 'current'), parameterBinding(32, 'tau')], [parameter(31, 'current', currentA), parameter(32, 'tau', tau)])]);
        const neuronB = node(22, 'B', [{ id: 23, name: 'Potential', symbol: 'v', initialValue: 0.5, unit: '' }],
            [term(33, 23, leak(), [stateBinding(22, 23, 'v'), parameterBinding(34, 'current'), parameterBinding(35, 'tau')], [parameter(34, 'current', currentB), parameter(35, 'tau', tau)])],
            { resets: [{ id: 36, state: 'v', stateId: 23, when: { latex: 'v > \\theta', mathJson: ['Greater', 'v', 'theta'] }, value: { latex: '0', mathJson: 0 },
                bindings: [stateBinding(22, 23, 'v'), parameterBinding(37, 'theta')], parameters: [parameter(37, 'theta', threshold)] }] });
        const fires = ['Greater', 'v_A', 'theta'];
        const reads = [stateBinding(20, 21, 'v_A'), stateBinding(22, 23, 'v_B'), parameterBinding(25, 'theta'), parameterBinding(26, 'epsilon')];
        const pulse = resetsOnly(24, 'Pulse', neuronA, neuronB, [parameter(25, 'theta', threshold), parameter(26, 'epsilon', strength)],
            [reset(27, 'source', 21, fires, 0, reads), reset(28, 'target', 23, fires, ['Add', 'v_B', 'epsilon'], reads)]);
        return project([neuronA, neuronB], [pulse]);
    }
    // B's potential just after each of A's spikes, in closed form between them.
    const expectedB = (strength, spikes) => {
        const decay = Math.exp(-period / tau);
        let value = 0.5;
        const after = [];
        for (let spike = 0; spike < spikes; ++spike) {
            value = currentB + (value - currentB) * decay + strength;
            const absorbed = value > threshold;
            if (absorbed) value = 0;
            after.push({ value, absorbed });
        }
        return after;
    };
    for (const strength of [0.05, 0.2]) {
        const model = await modelPath(`pulses${strength}`, pulses(strength));
        const spikes = 9;
        const expected = expectedB(strength, spikes);
        for (const method of [{ method: 'dormandPrince54', tolerance: { relative: 1e-11, absolute: 1e-13 } }, { method: 'rungeKutta4', stepsPerGlobalStep: 64 }]) {
            const result = await run(model, { targetTime: spikes * period + period / 2, globalTimeStep: 0.01, outputInterval: 0.01, ...method });
            const list = result.integration.eventList.filter((event) => event.resetId !== undefined);
            const kicks = list.filter((event) => event.resetId === 28);
            assert.equal(kicks.length, spikes, `${method.method}, ε = ${strength}: B is kicked at each of A's spikes.`);
            kicks.forEach((kick, index) => {
                assert.ok(Math.abs(kick.time - (index + 1) * period) <= 1e-8, `${method.method}: kick ${index + 1} at ${(index + 1) * period} s, not ${kick.time} s.`);
                assert.ok(Math.abs(kick.after - kick.before - strength) <= 1e-15, `${method.method}: each kick adds ε.`);
                assert.equal(kick.round, 0);
                const absorbed = list.find((event) => event.resetId === 36 && event.time === kick.time);
                assert.equal(Boolean(absorbed), expected[index].absorbed, `${method.method}, ε = ${strength}: spike ${index + 1} ${expected[index].absorbed ? 'absorbs' : 'does not absorb'} B.`);
                if (absorbed) {
                    assert.equal(absorbed.round, 1, 'B fires in the round after the kick, at the same instant.');
                    assert.equal(absorbed.before, kick.after);
                    assert.equal(absorbed.after, 0);
                }
                const value = absorbed ? absorbed.after : kick.after;
                assert.ok(Math.abs(value - expected[index].value) <= 1e-6, `${method.method}, ε = ${strength}: B is ${expected[index].value} after spike ${index + 1}, not ${value}.`);
            });
            // A's own reset fires with the kick, at round 0, and is the relationship's.
            assert.equal(list.filter((event) => event.resetId === 27).length, spikes);
        }
        // Euler, node by node: the kick at the end of the global step A crossed in; B's own reset in the round after it, at that instant.
        const euler = await run(model, { targetTime: spikes * period + period / 2, globalTimeStep: 2 ** -12, outputInterval: 2 ** -8 });
        const kicks = euler.resetsAtSubsteps.eventList.filter((event) => event.resetId === 28);
        assert.equal(kicks.length, spikes, `Euler, ε = ${strength}: a kick for each spike.`);
        kicks.forEach((kick, index) => assert.ok(Math.abs(kick.time - (index + 1) * period) <= 2 ** -12 * (index + 2), `Euler: kick ${index + 1} near ${(index + 1) * period} s, not ${kick.time} s.`));
        const absorbedUnderEuler = euler.resetsAtSubsteps.eventList.filter((event) => event.resetId === 36);
        assert.equal(absorbedUnderEuler.length, expected.filter((entry) => entry.absorbed).length, `Euler, ε = ${strength}: B absorbed as often.`);
        for (const absorbed of absorbedUnderEuler) assert.equal(absorbed.round, 1);
    }

    // Additive kicks (docs/proposals/resetAtEvent.md, Additive kicks): k clocks, identical, each with a relationship to one hub that kicks it,
    // x⁺ = x + Δ, when its clock passes 0.5; all k cross at one instant, and their kicks add up to k·Δ, each read from the hub's value just
    // before. A relationship setting the hub (x⁺ = 10) at the same instant applies first, the kicks added to it, whatever their order; and kicks
    // that take the hub over its own threshold fire its own reset in the next round (absorption).
    function kicks(count, { setTo = null, threshold = null } = {}) {
        const clocks = Array.from({ length: count }, (_, index) => node(100 + 10 * index, `Clock ${index + 1}`, [{ id: 101 + 10 * index, name: 'Phase', symbol: 'c', initialValue: 0, unit: '' }],
            [{ ...term(102 + 10 * index, 101 + 10 * index, 1, []), state: 'c' }]));
        const hub = node(50, 'Hub', [{ id: 51, name: 'Level', symbol: 'x', initialValue: 0, unit: '' }, { id: 52, name: 'Fired', symbol: 'n', initialValue: 0, unit: '' }], [],
            threshold === null ? {} : { resets: [
                { id: 53, state: 'x', stateId: 51, when: { latex: 'x > 1', mathJson: ['Greater', 'x', threshold] }, value: { latex: '0', mathJson: 0 }, bindings: [stateBinding(50, 51, 'x')], parameters: [] },
                { id: 54, state: 'n', stateId: 52, when: { latex: 'x > 1', mathJson: ['Greater', 'x', threshold] }, value: { latex: 'n + 1', mathJson: ['Add', 'n', 1] },
                    bindings: [stateBinding(50, 51, 'x'), stateBinding(50, 52, 'n')], parameters: [] }
            ] });
        const fires = ['Greater', 'clock', 0.5];
        const edges = clocks.map((clock, index) => resetsOnly(200 + 10 * index, `Kick ${index + 1}`, clock, hub, [parameter(201 + 10 * index, 'delta', 0.25)],
            [reset(202 + 10 * index, 'target', 51, fires, ['Add', 'level', 'delta'], [stateBinding(clock.id, clock.states[0].id, 'clock'), stateBinding(50, 51, 'level'), parameterBinding(201 + 10 * index, 'delta')])]));
        // A setting reset listed last, at the same instant: still applied first.
        if (setTo !== null) edges.push(resetsOnly(400, 'Set', clocks[0], hub, [], [reset(401, 'target', 51, fires, setTo, [stateBinding(clocks[0].id, clocks[0].states[0].id, 'clock')])]));
        return project([...clocks, hub], edges);
    }
    const hubLevel = (result) => lastValue(result, 51);
    for (const method of [{}, { method: 'rungeKutta4' }, { method: 'dormandPrince54' }, { method: 'rodas4' }]) {
        const label = method.method ?? 'Euler';
        const timing = { targetTime: 1, globalTimeStep: 0.125, outputInterval: 0.125, ...method };
        for (const count of [1, 2, 3, 5]) {
            const summed = await run(await modelPath(`kicks${count}${label}`, kicks(count)), timing);
            assert.equal(hubLevel(summed), count * 0.25, `${label}: ${count} kicks at one instant add up to ${count}·Δ.`);
            if (count > 1) assert.deepEqual(summed.resetKicks && { count: summed.resetKicks.count, stateId: summed.resetKicks.stateId, instants: summed.resetKicks.instants },
                { count, stateId: 51, instants: 1 }, `${label}: the run says ${count} kicks were added at once.`);
            else assert.equal(summed.resetKicks, undefined, `${label}: one kick at an instant is nothing to say.`);
        }
        const set = await run(await modelPath(`kicksSet${label}`, kicks(3, { setTo: 10 })), timing);
        assert.equal(hubLevel(set), 10.75, `${label}: the setting reset applies first, and the three kicks are added to it.`);
        const absorbed = await run(await modelPath(`kicksAbsorbed${label}`, kicks(5, { threshold: 1 })), timing);
        assert.deepEqual([hubLevel(absorbed), lastValue(absorbed, 52)], [0, 1], `${label}: five kicks take the hub over 1, and its own reset fires in the next round.`);
        const list = (absorbed.integration?.eventList ?? absorbed.resetsAtSubsteps.eventList).filter((event) => event.resetId !== undefined);
        assert.ok(list.some((event) => event.resetId === 53 && event.round === 1 && event.before === 1.25), `${label}: absorbed in round 1, from 1.25.`);
    }

    // Validation: what a relationship's reset may set and read; a relationship with resets and no equation is valid, one with neither is not.
    const valid = await validate('valid', carts(1));
    assert.equal(valid.valid, true, JSON.stringify(valid.issues));
    const broken = (change) => {
        const document = carts(1);
        change(document.edges[0], document);
        return document;
    };
    const codes = async (name, document) => (await validate(name, document)).issues.filter((issue) => issue.severity === 'error').map((issue) => `${issue.code}.${(issue.arguments ?? []).find((argument) => argument.name === 'variant')?.text ?? ''}`);
    assert.ok((await codes('wrongEnd', broken((edge) => { edge.resets[0].stateId = 7; }))).includes('resetStateInvalid.relationshipMissing'));
    assert.ok((await codes('noRole', broken((edge) => { delete edge.resets[0].role; }))).includes('resetStateInvalid.role'));
    assert.ok((await codes('thirdNode', broken((edge, document) => {
        document.nodes.push(node(40, 'Wall', [{ id: 41, name: 'Position', symbol: 'w', initialValue: 2, unit: 'm' }]));
        edge.resets[0].bindings.push(stateBinding(40, 41, 'w'));
    }))).includes('resetConditionInvalid.notEnds'));
    assert.ok((await codes('equality', broken((edge) => { edge.resets[0].when.mathJson = ['Equal', 'x_A', 'x_B']; }))).includes('resetConditionInvalid.ordering'));
    assert.ok((await codes('neither', broken((edge) => { delete edge.resets; }))).includes('edgeEquationEmpty.'));
    assert.ok((await codes('update', broken((edge, document) => { document.nodes[0].states[1].kind = 'update'; document.nodes[0].states[0].kind = 'rate'; }))).includes('resetIntoUpdateState.'));

    console.log('✓ relationship resets: two carts collide at their exact instant under every located method, elastically and not, with the analytic '
        + 'velocities and momentum conserved; Euler sets them at the end of the global step they touched in; the same bits on every backend and from '
        + 'checkpoints; pulse coupling sets A, kicks B and fires B\'s own reset in the next round when a kick takes it over; kicks at one instant add up, after a setting reset; validation says what may be set and read.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
