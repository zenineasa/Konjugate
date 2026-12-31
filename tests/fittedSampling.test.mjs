/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Sampling a part for its fitted version (docs/proposals/fittedParts.md, stage 3), without the engine: a plan gives the same runs for a
// seed and others for another, corners first; parallel and serial runs give the same samples; a cancelled sampling keeps what finished
// and a later one runs only the rest, ending where an uninterrupted one does; a run that fails is kept as failed and never fitted; and
// more runs go where a fit is least sure. tests/engine/fittedBench.mjs runs real benches.

import assert from 'node:assert/strict';
import test from 'node:test';
import { benchDocument, benchSample, partNeedsSettling, partPorts } from '../src/fittedBench.mjs';
import { planPoints, runSamples, samplesTable, samplingPoints, topUpPoints } from '../src/fittedSampling.mjs';

const ranges = [{ key: 'temperature', minimum: 300, maximum: 1100 }, { key: 'gap', minimum: 0, maximum: 2 }];

test('a plan gives the same runs for a seed, a Latin hypercube with the corners first', () => {
    const first = samplingPoints({ ranges, count: 20, seed: 7 });
    assert.deepEqual(samplingPoints({ ranges, count: 20, seed: 7 }), first);
    assert.notDeepEqual(samplingPoints({ ranges, count: 20, seed: 8 }), first);
    // Four corners (a quarter of 20 is 5), then 16 points, one in each of 16 strata of each input.
    assert.deepEqual(first.slice(0, 4).map((point) => [point.temperature, point.gap]), [[300, 0], [1100, 0], [300, 2], [1100, 2]]);
    for (const range of ranges) {
        const strata = first.slice(4).map((point) => Math.floor((point[range.key] - range.minimum) / (range.maximum - range.minimum) * 16)).sort((left, right) => left - right);
        assert.deepEqual(strata, Array.from({ length: 16 }, (unused, index) => index), range.key);
    }
    // More runs added to a plan are its own block, seeded from the plan: the same first runs, and the same added ones.
    const plan = { method: 'latinHypercube', seed: 7, ranges, blocks: [{ kind: 'initial', count: 20 }, { kind: 'more', count: 8 }, { kind: 'topUp', points: [{ temperature: 500, gap: 1 }] }] };
    const points = planPoints(plan);
    assert.equal(points.length, 29);
    assert.deepEqual(points.slice(0, 20), first);
    assert.deepEqual(planPoints(plan), points);
    assert.deepEqual(points[28], { temperature: 500, gap: 1 });
});

// A bench that answers at once, from the point: what the part would give, a little late for some runs to finish out of order.
const fakeBench = (point, index) => new Promise((resolve) => setTimeout(() => resolve({ outputs: { reactivity: -0.0015 * (point.temperature - 292), sd: 1e-4 }, settled: true }), (index * 7) % 5));

test('parallel and serial runs give the same samples, in the plan\'s order, a deviation kept as the output\'s own', async () => {
    const points = samplingPoints({ ranges, count: 24, seed: 3 });
    const serial = await runSamples({ points, runBench: fakeBench, concurrency: 1, deviations: { reactivity: 'sd' } });
    const parallel = await runSamples({ points, runBench: fakeBench, concurrency: 6, deviations: { reactivity: 'sd' } });
    assert.deepEqual(parallel, serial);
    assert.deepEqual(serial.map((sample) => sample.index), Array.from({ length: 24 }, (unused, index) => index));
    assert.deepEqual(serial[0].outputs, { reactivity: -0.0015 * (points[0].temperature - 292) });
    assert.deepEqual(serial[0].standardDeviations, { reactivity: 1e-4 });
});

test('a cancelled sampling keeps what finished, and a later one runs only the rest', async () => {
    const points = samplingPoints({ ranges, count: 30, seed: 5 });
    const whole = await runSamples({ points, runBench: fakeBench, concurrency: 3 });
    const controller = new AbortController();
    const kept = [];
    const first = await runSamples({ points, runBench: fakeBench, concurrency: 3, signal: controller.signal, onSample: (sample) => {
        kept.push(sample);
        if (kept.length === 10) controller.abort();
    } });
    assert.ok(first.length >= 10 && first.length < 30, `${first.length} runs before stopping`);
    assert.deepEqual(first.map((sample) => sample.index).sort((left, right) => left - right), kept.map((sample) => sample.index).sort((left, right) => left - right));
    const ran = [];
    const resumed = await runSamples({ points, existing: first, runBench: (point, index) => { ran.push(index); return fakeBench(point, index); }, concurrency: 3 });
    assert.equal(ran.length, 30 - first.length, 'Only the runs not yet there are run.');
    assert.ok(ran.every((index) => !first.some((sample) => sample.index === index)));
    assert.deepEqual(resumed, whole);
});

test('a run that fails is kept as failed, and the table to fit leaves it and unsettled runs out', async () => {
    const points = samplingPoints({ ranges, count: 8, seed: 2 });
    const samples = await runSamples({ points, runBench: async (point, index) => {
        if (index === 3) throw new Error('The program raised ValueError.');
        return { outputs: { reactivity: point.temperature, sd: 0.5 }, settled: index !== 5 };
    }, deviations: { reactivity: 'sd' } });
    assert.equal(samples[3].failed, 'The program raised ValueError.');
    assert.equal(samples[5].settled, false);
    const { csv, deviationColumns } = samplesTable(samples, ['temperature', 'gap'], ['reactivity']);
    const lines = csv.trim().split('\n');
    assert.equal(lines[0], 'temperature,gap,reactivity,reactivitySd');
    assert.equal(lines.length, 1 + 6);
    assert.deepEqual(deviationColumns, { reactivity: 'reactivitySd' });
});

test('more runs go where the fit is least sure, apart from each other, the same for a seed', () => {
    const points = samplingPoints({ ranges, count: 40, seed: 9 });
    const samples = points.map((point, index) => ({ index, inputs: point, outputs: { y: point.temperature }, settled: true }));
    // The fit is wrong only for hot runs with a large gap.
    const predictions = samples.map((sample) => sample.outputs.y + (sample.inputs.temperature > 900 && sample.inputs.gap > 1.4 ? 50 : 0));
    const more = topUpPoints({ ranges, samples, predictions, outputKey: 'y', count: 4, seed: 1 });
    assert.equal(more.length, 4);
    assert.deepEqual(topUpPoints({ ranges, samples, predictions, outputKey: 'y', count: 4, seed: 1 }), more);
    for (const point of more) assert.ok(point.temperature > 750 && point.gap > 1, JSON.stringify(point));
});

test('a bench is the part alone, every input a value, each fitted output an Update state of its own', () => {
    const document = {
        format: 'konjugate', version: 1, requires: ['fittedParts'], nodes: [
            { id: 1, name: 'Core', position: [0, 0, 0], states: [{ id: 2, name: 'Fuel', symbol: 'fuel', initialValue: 300, unit: 'K', kind: 'rate' }, { id: 3, name: 'Rho', symbol: 'rho', initialValue: 0, unit: '', kind: 'update' }],
                sourceTerms: [{ id: 4, state: 'fuel', expression: '1', expressionModel: { mathJson: 1 } }],
                implementation: { kind: 'python', providerApiVersion: 2, source: 'class Core(Node): ...', bindings: [{ key: 'temperature', kind: 'state', nodeId: 1, stateId: 2 }],
                    outputs: [{ key: 'reactivity', stateId: 3 }, { key: 'power', stateId: 2 }], fitted: { use: 'live' } } }
        ], edges: []
    };
    const { document: bench, outputs } = benchDocument(document, { kind: 'node', nodeId: 1 }, { temperature: 640 }, { outputs: ['reactivity'], outputUnits: { reactivity: '' } });
    const [node] = bench.nodes;
    assert.equal(bench.requires, undefined, 'A bench runs the live part.');
    assert.deepEqual(node.sourceTerms, []);
    assert.deepEqual(node.implementation.bindings, [{ key: 'temperature', kind: 'value', value: 640 }]);
    assert.equal(node.implementation.fitted, undefined);
    assert.deepEqual(outputs.map((output) => output.key), ['reactivity']);
    assert.ok(node.states.every((state) => state.kind === 'update'));
    assert.deepEqual(partPorts(document.nodes[0].implementation).inputs, ['temperature']);
    assert.ok(!partNeedsSettling(document.nodes[0].implementation));
    assert.ok(partNeedsSettling(document.nodes[0].implementation, { memory: [{ name: 'held' }] }));
    assert.ok(partNeedsSettling({ kind: 'fmi' }));
    // A program in the older format settles unless its description says it remembers nothing.
    const plugin = { kind: 'plugin', providerApiVersion: 1 };
    assert.ok(partNeedsSettling(plugin));
    assert.ok(partNeedsSettling(plugin, { ok: true, inputs: [], outputs: [] }));
    assert.ok(!partNeedsSettling(plugin, { ok: true, inputs: [], outputs: [], remembers: false }));
    assert.throws(() => benchDocument(document, { kind: 'node', nodeId: 1 }, {}), /no value for input temperature/);
    // Each output is its average over the window, settled when the averages over the window's two halves differ by at most the tolerance.
    const result = { samples: [0, 1, 2, 3].map((time) => ({ time, states: [{ stateId: outputs[0].stateId, value: time < 2 ? time : 2 + 1e-9 * time }] })) };
    assert.deepEqual(benchSample(result, outputs, { window: 1, tolerance: 1e-6 }), { outputs: { reactivity: ((2 + 2e-9) + (2 + 3e-9)) / 2 }, settled: true });
    assert.equal(benchSample(result, outputs, { window: 2, tolerance: 1e-6 }).settled, false);
    assert.deepEqual(benchSample(result, outputs, { window: 0, tolerance: 1e-6 }), { outputs: { reactivity: 2 + 3e-9 }, settled: true }, 'A window of one instant is its value.');
    assert.deepEqual(benchSample(result, outputs), { outputs: { reactivity: 2 + 3e-9 }, settled: true }, 'Without settling, the last value.');
    // A turbulent room's temperature flickers by a kelvin about 300 K: settled on average, at its average, though no instant is steady.
    const flicker = (drift) => ({ samples: Array.from({ length: 41 }, (_, index) => ({ time: 6 * index,
        states: [{ stateId: outputs[0].stateId, value: 300 + 0.5 * Math.sin(1.7 * index) + drift * 6 * index }] })) });
    const steady = benchSample(flicker(0), outputs, { window: 120, tolerance: 0.002 });
    assert.ok(steady.settled, 'Flicker about a steady value settles.');
    assert.ok(Math.abs(steady.outputs.reactivity - 300) < 0.1, `its average: ${steady.outputs.reactivity}`);
    assert.equal(benchSample(flicker(0.02), outputs, { window: 120, tolerance: 0.002 }).settled, false, 'Rising by 0.02 K/s it has not settled.');
    const broken = { samples: [0, 1, 2].map((time) => ({ time, states: [{ stateId: outputs[0].stateId, value: time === 1 ? NaN : 1 }] })) };
    assert.equal(benchSample(broken, outputs, { window: 2, tolerance: 1 }).settled, false, 'A value not a number never settles.');
});

test('the memory a run took goes to the one watching the runs, not into the sample kept', async () => {
    const points = [{ u: 1 }, { u: 2 }];
    const seen = [];
    const samples = await runSamples({ points, runBench: async (point) => ({ outputs: { y: point.u }, peakMemory: 1000 * point.u }), onSample: (sample) => seen.push(sample) });
    assert.deepEqual(seen.map((sample) => sample.peakMemory).sort(), [1000, 2000]);
    assert.ok(samples.every((sample) => !('peakMemory' in sample)), 'The project keeps no memory figure.');
});
