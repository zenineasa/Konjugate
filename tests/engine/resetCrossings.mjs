/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract for crossings in reset conditions (docs/proposals/resetAtEvent.md, Addendum: crossing operators):
//   - x ↗ 1, h ↘ 0, θ ↕ 0 fire only along the flow: never when a reset jumps a state across, never at a global step's instant (an Update),
//     never at the start; a value exactly on the threshold at the start, leaving it, has not crossed;
//   - each direction is filtered, a guard joined by ∧ is read at the instant, and a graze within rounding fires at most once;
//   - Mirollo and Strogatz's absorption: pulses x_j ↗ 1 kicking the others (x⁺ = x + ε, summed) with each firefly's own x ≥ 1 resetting it
//     merge an absorbed firefly with the one that flashed, to the bit, and it sends no pulse at that instant; written with a level (x_j > 1)
//     the absorbed one pulses in the next round and the two leave the instant apart;
//   - the same under Euler, node by node (a crossing a sign change across a substep, a relationship's across a global step), and under
//     Runge–Kutta 4, Adaptive and Stiff; the same bits on every backend and from a checkpoint;
//   - validation refuses a crossing under ∨ or ¬, two crossings, a chain, and fires: "crosses" beside a crossing, by name.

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

const directory = await mkdtemp(join(tmpdir(), 'konjugateResetCrossings-'));
let runs = 0;
async function modelPath(name, document) {
    const path = join(directory, `${name}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    return path;
}
async function run(model, configuration) {
    const index = runs++;
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(configurationPath, JSON.stringify({ name: `run${index}`, ...configuration }));
    const { code, diagnostics } = await execute(['run', model, '--configuration', configurationPath, '--output', outputPath]);
    if (code !== 0) {
        const reportPath = join(directory, `run${index}.report`);
        await execute(['validate', model, '--report', reportPath]);
        const issues = decodeValidationReport(await readFile(reportPath)).issues.map((issue) => `${issue.code} ${JSON.stringify(issue.arguments ?? [])}`);
        assert.fail(`The run must succeed: ${diagnostics} ${issues.join('; ')}`);
    }
    return decodeResultFile(await readFile(outputPath), { checkpoints: 'all' });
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
const fired = (result) => (result.integration?.eventList ?? result.resetsAtSubsteps?.eventList ?? []).filter((event) => event.resetId !== undefined);
const stateBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
const timeBinding = { kind: 'time', symbol: 't' };
const parameter = (id, symbol, value) => ({ id, name: symbol, symbol, value, unit: '', mode: 'constant' });
const term = (id, state, stateId, mathJson, bindings, extra = {}) => ({ id, state, expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters: [], ...extra });
const nodeReset = (id, state, stateId, when, value, bindings) => ({ id, state, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings, parameters: [] });
const node = (id, name, states, sourceTerms = [], resets = []) => ({
    id, name, position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, states, sourceTerms, ...(resets.length ? { resets } : {}),
    appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' }
});
const project = (nodes, edges = []) => ({ format: 'konjugate', version: 1, requires: ['resets', 'resetCrossings'], metadata: { units: 'SI' }, nodes, edges });
const methods = [{}, { method: 'rungeKutta4' }, { method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } }, { method: 'rodas4', tolerance: { relative: 1e-9, absolute: 1e-11 } }];
const labelOf = (method) => method.method ?? 'Euler';

try {
    // --- Fireflies: S0 = 2, γ = 1 (x' = 2 − x), ε = 0.15; A from 0.95 flashes first, its pulse absorbing C (from 0.9) and kicking B (from 0.3). ---
    function fireflies(level) {
        const ids = [[1, 2], [3, 4], [5, 6]];
        const starts = [0.95, 0.3, 0.9];
        const nodes = ids.map(([nodeId, stateId], index) => node(nodeId, `Firefly ${'ABC'[index]}`, [{ id: stateId, name: 'Excitation', symbol: 'x', initialValue: starts[index], unit: '', kind: 'rate' }],
            [term(nodeId * 10, 'x', stateId, ['Add', 2, ['Negate', 'x']], [stateBinding(nodeId, stateId, 'x')])],
            [nodeReset(nodeId * 10 + 1, 'x', stateId, ['GreaterEqual', 'x', 1], 0, [stateBinding(nodeId, stateId, 'x')])]));
        const edges = [];
        let id = 100;
        for (let i = 0; i < 3; ++i) for (let j = i + 1; j < 3; ++j) {
            const [a, as] = ids[i];
            const [b, bs] = ids[j];
            const pulse = (resetId, role, stateId, fromSymbol, toSymbol) => ({
                id: resetId, role, stateId, when: { latex: 'c', mathJson: [level ? 'Greater' : 'RisesThrough', fromSymbol, 1] },
                value: { latex: 'v', mathJson: ['Add', toSymbol, 'epsilon'] },
                bindings: [stateBinding(a, as, 'xA'), stateBinding(b, bs, 'xB'), { kind: 'parameter', parameterId: id + 1, symbol: 'epsilon' }]
            });
            edges.push({ id, name: `Pulses ${i}-${j}`, source: { nodeId: a, stateId: as }, target: { nodeId: b, stateId: bs }, directionality: 'directed', enabled: true,
                equation: '', equationModel: { latex: '', output: { role: 'target', stateId: bs }, bindings: [], mathJson: null }, parameters: [parameter(id + 1, 'epsilon', 0.15)],
                resets: [pulse(id + 2, 'target', bs, 'xA', 'xB'), pulse(id + 3, 'source', as, 'xB', 'xA')], appearance: { color: '#d9b43c', offset: 0 } });
            id += 10;
        }
        return project(nodes, edges);
    }
    const crossingFireflies = await modelPath('fireflies', fireflies(false));
    const levelFireflies = await modelPath('firefliesLevel', fireflies(true));
    const timing = { targetTime: 2, globalTimeStep: 2 ** -7, outputInterval: 2 ** -7 };
    for (const method of methods) {
        const label = labelOf(method);
        const crossing = await run(crossingFireflies, { ...timing, ...method, execution: { backend: 'serial' } });
        // A flashes first; C, kicked to 1 or past, is absorbed: at 0 with A from then on, to the bit.
        const firstFlash = fired(crossing).find((event) => event.resetId === 11);
        assert.ok(firstFlash, `${label}: A flashes.`);
        const atFirst = fired(crossing).filter((event) => event.time === firstFlash.time);
        assert.ok(atFirst.some((event) => event.resetId === 51 && event.round === 1), `${label}: C is absorbed in round 1 at A's flash.`);
        assert.ok(!atFirst.some((event) => [113, 123].includes(event.resetId)), `${label}: the absorbed C sends no pulse at that instant (it was jumped to 1, not carried).`);
        assert.equal(lastValue(crossing, 2), lastValue(crossing, 6), `${label}: A and C flash as one from then on, to the bit.`);
        for (const execution of [{ backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', partitionCount: 2, workerThreads: 2 }]) {
            assert.ok(sameBits(valuesOf(crossing), valuesOf(await run(crossingFireflies, { ...timing, ...method, execution }))), `${label}: ${execution.backend} must give the serial bits.`);
        }
        const checkpoint = crossing.checkpoints[Math.floor(crossing.checkpoints.length / 2)];
        const resumed = await run(crossingFireflies, { ...timing, ...method, startCheckpoint: checkpoint });
        assert.ok(sameBits(resumed.samples.at(-1).states.map((state) => state.value), crossing.samples.at(-1).states.map((state) => state.value)),
            `${label}: a run continued from its checkpoint must end on the uninterrupted run's bits.`);
        // With a level, C passes 1 in a cascade round and pulses there too, kicking A, which has just gone to 0: they leave apart.
        const level = await run(levelFireflies, { ...timing, ...method });
        assert.notEqual(lastValue(level, 2), lastValue(level, 6), `${label}: written as a level, the absorbed firefly pulses and the two leave apart.`);
    }

    // --- Along the flow only: a reset's jump and an Update's at a global step do not fire a crossing; a level does. ---
    const clock = { id: 2, name: 'Clock', symbol: 'clock', initialValue: 0, unit: 's', kind: 'rate' };
    const jumped = await modelPath('jumped', project([node(1, 'Jumps', [
        clock,
        { id: 3, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: 'rate' },
        { id: 4, name: 'Crossed', symbol: 'crossed', initialValue: 0, unit: '', kind: 'rate' },
        { id: 5, name: 'Levelled', symbol: 'levelled', initialValue: 0, unit: '', kind: 'rate' },
        { id: 6, name: 'Gate', symbol: 'gate', initialValue: 0, unit: '', kind: 'update' },
        { id: 7, name: 'Gate crossed', symbol: 'gateCrossed', initialValue: 0, unit: '', kind: 'rate' },
        { id: 8, name: 'Gate levelled', symbol: 'gateLevelled', initialValue: 0, unit: '', kind: 'rate' }
    ], [
        term(20, 'clock', 2, 1, []),
        term(21, 'gate', 6, ['Which', ['Greater', 'clock', 0.3], 2, 'True', 0], [stateBinding(1, 2, 'clock')])
    ], [
        nodeReset(30, 'y', 3, ['Greater', 'clock', 0.5], 2, [stateBinding(1, 2, 'clock')]),
        nodeReset(31, 'crossed', 4, ['RisesThrough', 'y', 1], ['Add', 'crossed', 1], [stateBinding(1, 3, 'y'), stateBinding(1, 4, 'crossed')]),
        nodeReset(32, 'levelled', 5, ['Greater', 'y', 1], ['Add', 'levelled', 1], [stateBinding(1, 3, 'y'), stateBinding(1, 5, 'levelled')]),
        nodeReset(33, 'gateCrossed', 7, ['RisesThrough', 'gate', 1], ['Add', 'gateCrossed', 1], [stateBinding(1, 6, 'gate'), stateBinding(1, 7, 'gateCrossed')]),
        nodeReset(34, 'gateLevelled', 8, ['Greater', 'gate', 1], ['Add', 'gateLevelled', 1], [stateBinding(1, 6, 'gate'), stateBinding(1, 8, 'gateLevelled')])
    ])]));
    for (const method of methods) {
        const label = labelOf(method);
        const result = await run(jumped, { targetTime: 1, globalTimeStep: 0.125, outputInterval: 0.125, ...method });
        assert.deepEqual([3, 4, 5, 7, 8].map((id) => lastValue(result, id)), [2, 0, 1, 0, 1], `${label}: a jump across fires the level, never the crossing.`);
    }

    // --- Directions, a start on the threshold, a guard, a graze. x = sin 2πt, from 0. ---
    const wave = await modelPath('wave', project([node(1, 'Wave', [
        { id: 2, name: 'X', symbol: 'x', initialValue: 0, unit: '', kind: 'rate' },
        { id: 3, name: 'Up', symbol: 'up', initialValue: 0, unit: '', kind: 'rate' },
        { id: 4, name: 'Down', symbol: 'down', initialValue: 0, unit: '', kind: 'rate' },
        { id: 5, name: 'Either', symbol: 'either', initialValue: 0, unit: '', kind: 'rate' },
        { id: 6, name: 'From zero', symbol: 'fromZero', initialValue: 0, unit: '', kind: 'rate' },
        { id: 7, name: 'Guarded', symbol: 'guarded', initialValue: 0, unit: '', kind: 'rate' },
        { id: 8, name: 'Grazed', symbol: 'grazed', initialValue: 0, unit: '', kind: 'rate' },
        { id: 9, name: 'Never', symbol: 'never', initialValue: 0, unit: '', kind: 'rate' }
    ], [term(20, 'x', 2, ['Multiply', 2 * Math.PI, ['Cos', ['Multiply', 2 * Math.PI, 't']]], [timeBinding])], [
        nodeReset(30, 'up', 3, ['RisesThrough', 'x', 0.5], ['Add', 'up', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 3, 'up')]),
        nodeReset(31, 'down', 4, ['FallsThrough', 'x', 0.5], ['Add', 'down', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 4, 'down')]),
        nodeReset(32, 'either', 5, ['Crosses', 'x', 0.5], ['Add', 'either', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 5, 'either')]),
        // x starts exactly on 0 and rises: leaving a value it was put on is no crossing; it rises through 0 again at t = 1 and 2.
        nodeReset(33, 'fromZero', 6, ['RisesThrough', 'x', 0], ['Add', 'fromZero', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 6, 'fromZero')]),
        // The guard, read at the instant: only the rising crossings after t = 1.2.
        nodeReset(34, 'guarded', 7, ['And', ['RisesThrough', 'x', 0.5], ['Greater', 't', 1.2]], ['Add', 'guarded', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 7, 'guarded'), timeBinding]),
        // The top of the wave, a rounding over 1: at most one crossing each way.
        nodeReset(35, 'grazed', 8, ['RisesThrough', 'x', 0.9999999999], ['Add', 'grazed', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 8, 'grazed')]),
        // A tangency from below never crosses.
        nodeReset(36, 'never', 9, ['RisesThrough', 'x', 1.0001], ['Add', 'never', 1], [stateBinding(1, 2, 'x'), stateBinding(1, 9, 'never')])
    ])]));
    for (const method of [{ method: 'rungeKutta4', stepsPerGlobalStep: 8 }, { method: 'dormandPrince54', tolerance: { relative: 1e-12, absolute: 1e-14 } }, { method: 'rodas4', tolerance: { relative: 1e-10, absolute: 1e-12 } }]) {
        const label = labelOf(method);
        const result = await run(wave, { targetTime: 3.1, globalTimeStep: 0.05, outputInterval: 0.05, ...method });
        assert.deepEqual([3, 4, 5, 6, 7, 9].map((id) => lastValue(result, id)), [4, 3, 7, 3, 2, 0],
            `${label}: up 4 (t ≈ 0.08, 1.08, 2.08, 3.08), down 3, either 7, from zero 3 (not at the start), guarded 2, a tangency 0.`);
        assert.ok(lastValue(result, 8) <= 4, `${label}: a graze within rounding of the top fires at most once a period.`);
        const ups = fired(result).filter((event) => event.resetId === 30).map((event) => event.time);
        ups.forEach((time, index) => assert.ok(Math.abs(time - (index + Math.asin(0.5) / (2 * Math.PI))) < 1e-8, `${label}: rising through 0.5 at its instant, not ${time}.`));
    }
    // Euler: a sign change across a substep, up to a substep late.
    const euler = await run(wave, { targetTime: 3.1, globalTimeStep: 2 ** -10, outputInterval: 2 ** -6 });
    // (Euler's left sums overshoot the wave's top by about π h, so 1.0001 is crossed there: no tangency to test.)
    assert.deepEqual([3, 4, 5, 6, 7].map((id) => lastValue(euler, id)), [4, 3, 7, 3, 2], 'Euler: the same crossings, at substep ends.');
    euler.resetsAtSubsteps.eventList.filter((event) => event.resetId === 30).forEach((event, index) => {
        assert.ok(event.time - (index + Math.asin(0.5) / (2 * Math.PI)) < 2 * 2 ** -10 + 1e-3, `Euler: up ${index} near its instant, not ${event.time}.`);
    });

    // --- Validation: a crossing under ∨ or ¬, two crossings, a chain. ---
    const refused = async (name, when, extra = {}) => {
        const document = project([node(1, 'R', [{ id: 2, name: 'X', symbol: 'x', initialValue: 0, unit: '', kind: 'rate' }], [term(20, 'x', 2, 1, [])],
            [{ ...nodeReset(30, 'x', 2, when, 0, [stateBinding(1, 2, 'x')]), ...extra }])]);
        const report = await validate(name, document);
        return report.issues.filter((issue) => issue.code === 'resetConditionInvalid').map((issue) => (issue.arguments ?? []).find((argument) => argument.name === 'variant')?.text);
    };
    assert.deepEqual(await refused('under', ['Or', ['RisesThrough', 'x', 1], ['Greater', 'x', 2]]), ['crossingPlacement']);
    assert.deepEqual(await refused('not', ['Not', ['RisesThrough', 'x', 1]]), ['crossingPlacement']);
    assert.deepEqual(await refused('two', ['And', ['RisesThrough', 'x', 1], ['FallsThrough', 'x', 2]]), ['twoCrossings']);
    assert.deepEqual(await refused('chain', ['RisesThrough', 0, 'x', 1]), ['crossingChain']);
    assert.deepEqual(await refused('fine', ['And', ['RisesThrough', 'x', 1], ['Greater', 'x', -5]]), []);
    assert.deepEqual(await refused('fires', ['RisesThrough', 'x', 1], { fires: 'crosses' }), ['firesCrossing'], 'fires: "crosses" belongs beside a single comparison only.');
    assert.deepEqual(await refused('firesLevel', ['Greater', 'x', 1], { fires: 'crosses' }), [], 'An older file\'s fires: "crosses" is still read.');

    console.log('✓ reset crossings: fire only along the flow (never on a jump, an Update or at the start), in their direction, under a guard read at '
        + 'the instant, a graze once; fireflies with crossing pulses and summed kicks absorb exactly and send no pulse when absorbed, where levels '
        + 'leave them apart; the same under Euler and every located method, on every backend and from checkpoints; validation refuses misplaced crossings.');
} finally {
    if (!process.env.KEEP) await rm(directory, { recursive: true, force: true });
}
