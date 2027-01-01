/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The reader a window's result is played from and forked by (src/indexedResultReader.mjs): its checkpoints, read from the file one at a
// time, are what reading the whole file gives.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../src/engineProtocol.mjs';
import { openIndexedResult } from '../src/indexedResultReader.mjs';
import { seriesToCsv } from './engine/fixtures/resultExportReference.mjs';
import { rendererResultProjection } from '../src/resultSession.mjs';
import { plotPointsForWidth, samplesToAStretch } from '../src/signalEnvelope.mjs';
import { resultFile } from './fixtures/engineMessages.mjs';

async function opened(t, file) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-indexed-'));
    const path = join(directory, 'result.bin');
    await writeFile(path, file);
    const reader = await openIndexedResult(path);
    t.after(async () => { await reader.close(); await rm(directory, { recursive: true, force: true }); });
    return reader;
}

test('a checkpoint is read from the file as the whole file gives it, and the nearest to a time is the one read', async (t) => {
    const checkpoints = [0, 1, 2, 4].map((time) => ({
        uuid: `c-${time}`, time, values: [time / 3, -time], solverKind: 'dormandPrince', solverVersion: 2, solverState: [time, 7],
        providerStates: [{ nodeId: 8, payload: [time, 2, 3] }], settledFrom: [{ stateId: 3, value: time / 7 }]
    }));
    const file = resultFile({ header: { checkpoints } });
    const whole = decodeResultFile(file, { checkpoints: 'all' }).checkpoints;
    const reader = await opened(t, file);
    assert.ok(whole[1].solver.state && whole[1].settledFrom && whole[1].providerStates.length, 'With all that a fork needs.');
    for (const checkpoint of whole) assert.deepEqual(await reader.readCheckpoint(checkpoint.time), checkpoint);
    assert.deepEqual(await reader.readCheckpoint(-5), whole[0]);
    assert.deepEqual(await reader.readCheckpoint(99), whole[3]);
    assert.deepEqual(await reader.readCheckpoint(1.5), whole[1], 'The earlier of two as near.');
    assert.deepEqual(await reader.readCheckpoint(3.1), whole[3]);
    assert.deepEqual(await Promise.all([2, 0, 4].map((time) => reader.readCheckpoint(time))), [whole[2], whole[0], whole[3]]);
});

test('only the last checkpoint is held', async (t) => {
    const checkpoints = Array.from({ length: 500 }, (_, time) => ({ uuid: `c-${time}`, time, values: [time, time] }));
    const file = resultFile({ header: { checkpoints } });
    const reader = await opened(t, file);
    assert.deepEqual(reader.metadata.checkpoints, [decodeResultFile(file).checkpoints.at(-1)]);
    assert.equal((await reader.readCheckpoint(250)).uuid, 'c-250');
});

test('a result with no checkpoint has none to read', async (t) => {
    const reader = await opened(t, resultFile());
    assert.deepEqual(reader.metadata.checkpoints, []);
    assert.equal(await reader.readCheckpoint(0), null);
});

// docs/proposals/largerProjects.md, recommendation 17: "Fork here" in a run whose checkpoints were spaced reads the last at or before the
// sample, and replays from it; with none so early, the first.
test('the checkpoint at or before a time is read as the one a fork replays from', async (t) => {
    const checkpoints = [0, 1, 2, 4].map((time) => ({ uuid: `c-${time}`, time, values: [time / 3, -time], solverKind: 'euler', solverVersion: 1 }));
    const file = resultFile({ header: { checkpoints } });
    const whole = decodeResultFile(file, { checkpoints: 'all' }).checkpoints;
    const reader = await opened(t, file);
    assert.deepEqual(await reader.readCheckpoint(3.9, { atOrBefore: true }), whole[2], 'Not the nearest (4) but the one before.');
    assert.deepEqual(await reader.readCheckpoint(4, { atOrBefore: true }), whole[3], 'At the time, that one.');
    assert.deepEqual(await reader.readCheckpoint(1.5, { atOrBefore: true }), whole[1]);
    assert.deepEqual(await reader.readCheckpoint(-1, { atOrBefore: true }), whole[0], 'None so early: the first.');
    assert.deepEqual(await reader.readCheckpoint(3.9), whole[3], 'Without it, the nearest, as before.');
});

test('plotted series bound points per pixel column with true extremes while cursor and export read exact stored samples', async (t) => {
    const count = 6000;
    const times = Array.from({ length: count }, (_, index) => index * 0.01);
    const valueAt = (index) => [
        index === 2345 ? 999 : Math.sin(index / 25),
        index === 4567 ? -888 : Math.cos(index / 17)
    ];
    const samples = times.map((time, index) => ({ time, values: valueAt(index) }));
    const batches = [];
    for (let offset = 0; offset < count; offset += 1000) batches.push(times.slice(offset, offset + 1000));
    const file = resultFile({ stateIds: [1, 2], batches, values: (time) => valueAt(Math.round(time * 100)) });
    const whole = decodeResultFile(file, { checkpoints: 'none' });
    const projection = rendererResultProjection(whole);
    assert.ok(projection.sampleCount === count && projection.samples.length < count);

    const reader = await opened(t, file);
    const maxPoints = plotPointsForWidth(350, 1);
    const plotted = await reader.readSeries([1, 2], { startTime: 0, endTime: Infinity, maxPoints });
    assert.ok(plotted[0].samples.length <= maxPoints && plotted[1].samples.length <= maxPoints);
    assert.equal(Math.max(...plotted[0].samples.map((point) => point.value)), 999);
    assert.equal(Math.min(...plotted[1].samples.map((point) => point.value)), -888);
    // Every stretch has <= 2 points and exact min/max.
    const each = samplesToAStretch(count, maxPoints);
    const interior = plotted[0].samples.slice(1, -1);
    let cursor = 0;
    for (let start = 0; start < count; start += each) {
        const stretch = samples.slice(start, start + each);
        const inStretch = [];
        while (cursor < interior.length && interior[cursor].time >= stretch[0].time - 1e-12 && interior[cursor].time <= stretch.at(-1).time + 1e-12) {
            inStretch.push(interior[cursor]);
            cursor += 1;
        }
        assert.ok(inStretch.length >= 1 && inStretch.length <= 2);
        const values = stretch.map((sample) => sample.values[0]);
        assert.equal(Math.min(...inStretch.map((point) => point.value)), Math.min(...values));
        assert.equal(Math.max(...inStretch.map((point) => point.value)), Math.max(...values));
    }

    // Cursor read: exact value at an index omitted by the 4000-sample projection.
    const exactSpike = await reader.readNearestSample(23.45);
    assert.equal(exactSpike.time, 23.45);
    assert.equal(exactSpike.states[0].value, 999);
    const exactDip = await reader.readNearestSample(45.67);
    assert.equal(exactDip.time, 45.67);
    assert.equal(exactDip.states[1].value, -888);

    // Export read: exact full-resolution values for all 6000 samples.
    const exported = await reader.readSeries([1, 2], { startTime: 0, endTime: Infinity, maxPoints: Infinity });
    assert.equal(exported[0].samples.length, count);
    const csv = seriesToCsv(exported, [{ signalId: 1, header: 'A' }, { signalId: 2, header: 'B' }]);
    const rows = csv.split('\n');
    assert.equal(rows.length, count + 1);
    assert.equal(rows[2346], `${samples[2345].time},999,${samples[2345].values[1]}`);
    assert.equal(rows[4568], `${samples[4567].time},${samples[4567].values[0]},-888`);

    // Zoomed-in read: a window that still needs thinning keeps <= 2 per column and true extremes; a tighter window that fits returns every sample.
    const zoomedMedium = await reader.readSeries([1], { startTime: 10, endTime: 30, maxPoints });
    assert.ok(zoomedMedium[0].samples.length <= maxPoints);
    assert.equal(Math.max(...zoomedMedium[0].samples.map((point) => point.value)), 999);
    const zoomedTight = await reader.readSeries([1], { startTime: 22, endTime: 25, maxPoints });
    assert.equal(zoomedTight[0].samples.length, 301);
    assert.equal(zoomedTight[0].samples.find((point) => Math.abs(point.time - 23.45) < 1e-9)?.value, 999);
});

test('a small result whose samples fit the plot width is read and drawn in full without thinning', async (t) => {
    const count = 400;
    const times = Array.from({ length: count }, (_, index) => index * 0.01);
    const file = resultFile({ stateIds: [1], batches: [times], values: (time) => [Math.sin(time * 5)] });
    const reader = await opened(t, file);
    const maxPoints = plotPointsForWidth(300, 1); // 604 > 400
    const series = await reader.readSeries([1], { startTime: 0, endTime: Infinity, maxPoints });
    assert.equal(series[0].samples.length, count);
});
