/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareReadersWithOriginal, compareWithOriginal, prepareReaderComparison } from '../src/fmuComparison.mjs';
import { openIndexedResult } from '../src/indexedResultReader.mjs';
import { plotPointsForWidth } from '../src/signalEnvelope.mjs';
import { resultFile } from './fixtures/engineMessages.mjs';

// The bug hunt's stale "Compare with original": the comparison stayed with the window, so another project's FMU, or a second FMU with
// the same output names, was compared with a run it did not come from.
const fmuNode = (id, stateId) => ({ id, implementation: { kind: 'fmi', outputs: [{ key: 'x', stateId }] }, states: [{ id: stateId }] });
const samples = [0, 1].map((time) => ({ time, states: [{ stateId: 2, value: time * 2 }, { stateId: 4, value: 99 }] }));
const original = { modelName: 'springMassDamper', times: [0, 1], outputs: { x: [0, 2] }, nodeId: 1 };
const outputName = (node, output) => output.key;

test('only the node the exported FMU was placed as is compared with the original run', () => {
    const outcome = compareWithOriginal({ original, nodes: [fmuNode(1, 2), fmuNode(3, 4)], samples, outputName });
    assert.equal(outcome.title, 'Identical to springMassDamper\'s run: largest difference 0 over 2 values.');
    assert.deepEqual(outcome.lines, ['x: 2 samples, largest difference 0 (identical).'], 'The second FMU with the same output names is not listed.');
});

test('no comparison when its node is gone, or in a project the FMU was never tried in', () => {
    assert.equal(compareWithOriginal({ original, nodes: [fmuNode(3, 4)], samples, outputName }), null, 'Another project\'s FMU with the same output name is not compared.');
    assert.equal(compareWithOriginal({ original, nodes: [{ ...fmuNode(1, 2), deleted: true }], samples, outputName }), null);
    assert.equal(compareWithOriginal({ original: null, nodes: [fmuNode(1, 2)], samples, outputName }), null);
    assert.equal(compareWithOriginal({ original: { ...original, nodeId: undefined }, nodes: [fmuNode(1, 2)], samples, outputName }), null);
});

test('opening or starting another project leaves its comparison behind', async () => {
    const renderer = await readFile(new URL('../src/renderer/renderer.mjs', import.meta.url), 'utf8');
    const load = renderer.slice(renderer.indexOf('async function loadProjectDocument('), renderer.indexOf('clearRenderedModel();', renderer.indexOf('async function loadProjectDocument(')));
    assert.match(load, /originalComparison = null;/);
    assert.match(load, /\$\('#compareOriginalPanel'\)\.hidden = true;/);
});

test('large runs kept for comparison stay at plot resolution while streaming batch comparison, cursor, and export stay exact', async (t) => {
    const count = 6000;
    const times = Array.from({ length: count }, (_, index) => index * 0.01);
    const valueAt = (index, offset = 0) => [
        index === 2345 ? 420 : Math.sin(index / 30),
        (index === 4567 ? -310 : Math.cos(index / 19)) + (index === 2345 ? offset : 0),
        index * 0.001
    ];
    const batches = [];
    for (let start = 0; start < count; start += 1000) batches.push(times.slice(start, start + 1000));
    const origBytes = resultFile({ stateIds: [1, 2, 3], batches, values: (time) => valueAt(Math.round(time * 100), 0) });
    const fmuBytes = resultFile({ stateIds: [10, 20], batches, values: (time) => valueAt(Math.round(time * 100), 0.25).slice(0, 2) });
    const dir = await mkdtemp(join(tmpdir(), 'konjugate-cmp-'));
    await writeFile(join(dir, 'orig.bin'), origBytes);
    await writeFile(join(dir, 'fmu.bin'), fmuBytes);
    const origReader = await openIndexedResult(join(dir, 'orig.bin'));
    const fmuReader = await openIndexedResult(join(dir, 'fmu.bin'));
    t.after(async () => {
        await origReader.close();
        await fmuReader.close();
        await rm(directorySafe(dir), { recursive: true, force: true });
    });

    const maxPoints = plotPointsForWidth(320, 1);
    const prepared = await prepareReaderComparison(origReader, {
        modelName: 'LargeModel',
        outputs: [{ name: 'x', stateId: 1 }, { name: 'y', stateId: 2 }],
        maxPoints,
        batchSize: 512
    });
    assert.equal(prepared.sampleCount, count);
    assert.ok(prepared.traces.x.length <= maxPoints && prepared.traces.y.length <= maxPoints, 'Comparison traces stay within the plot budget.');
    assert.equal(Math.max(...prepared.traces.x.map((point) => point.value)), 420);
    assert.equal(Math.min(...prepared.traces.y.map((point) => point.value)), -310);

    const streamed = await compareReadersWithOriginal({
        originalReader: origReader,
        fmuReader,
        modelName: 'LargeModel',
        outputs: [
            { name: 'x', originalStateId: 1, fmuStateId: 10 },
            { name: 'y', originalStateId: 2, fmuStateId: 20 }
        ],
        batchSize: 512
    });
    assert.equal(streamed.compared, count * 2);
    assert.match(streamed.title, /0\.25/);
    assert.equal(streamed.lines[0], 'x: 6,000 samples, largest difference 0 (identical).');
    assert.match(streamed.lines[1], /y: 6,000 samples, largest difference 0\.25/);

    const reference = compareWithOriginal({
        original: {
            modelName: 'LargeModel',
            times,
            outputs: {
                x: times.map((_, index) => valueAt(index, 0)[0]),
                y: times.map((_, index) => valueAt(index, 0)[1])
            },
            nodeId: 1
        },
        nodes: [{ id: 1, implementation: { kind: 'fmi', outputs: [{ key: 'x', stateId: 10 }, { key: 'y', stateId: 20 }] }, states: [{ id: 10 }, { id: 20 }] }],
        samples: await fmuReader.readSamples(),
        outputName: (_node, output) => output.key
    });
    assert.deepEqual(streamed, reference);

    // Cursor and export on the same reader remain exact at the spike sample.
    assert.equal((await origReader.readNearestSample(23.45)).states[0].value, 420);
    const exported = await origReader.readSeries([1], { startTime: 0, endTime: Infinity, maxPoints: Infinity });
    assert.equal(exported[0].samples.length, count);
    assert.equal(exported[0].samples[2345].value, 420);
});

const directorySafe = (dir) => dir;
