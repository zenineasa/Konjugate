/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSeriesFrom } from '../src/resultSeries.mjs';
import { readVisualizerSeries } from '../src/visualizerSeries.mjs';

const count = 1000;
const value = (column, sample) => (column === 0 ? (sample === 501 ? 99 : 0) : 2 * sample);
const source = {
    sampleAt: async (time, after = false) => Math.max(0, Math.min(count, after ? Math.floor(time) + 1 : Math.ceil(time))),
    columns: async (columns, from, to, visit) => {
        for (const [place, column] of columns.entries()) for (let sample = from; sample < to; sample += 1) visit(place, sample, sample, value(column, sample));
    }
};
const reader = { endTime: count - 1, readSeries: (signalIds, options) => readSeriesFrom(source, [5, 6], signalIds, options) };
const signals = [{ signalId: 5, name: 'Spike' }, { signalId: 6, name: 'Ramp' }];
const read = (options, latest) => readVisualizerSeries({ signals, reader, latest }, [6, 5, 77], options);
const times = ({ samples }) => samples.map(({ time }) => time);

test('a visualizer is given its signals with the same times, however they are thinned for it', async () => {
    const [spike, ramp, ...rest] = await read({ maxPoints: 100 });
    assert.deepEqual([spike.name, ramp.name, rest], ['Spike', 'Ramp', []]);
    assert.deepEqual(times(spike), times(ramp));
    assert.ok(spike.samples.length <= 101);
    assert.deepEqual([times(ramp)[0], times(ramp).at(-1)], [0, 999]);
    assert.ok(ramp.samples.every((sample) => sample.value === 2 * sample.time));
    assert.equal((await read({ maxPoints: Infinity }))[0].samples.length, count);
    // A stretch of it, in full.
    assert.deepEqual(times((await read({ startTime: 490, endTime: 510, maxPoints: 100 }))[0]), Array.from({ length: 21 }, (_, index) => 490 + index));
});

test('an envelope keeps a spike of one sample', async () => {
    assert.ok((await read({ maxPoints: 100 }))[0].samples.every((sample) => sample.value === 0));
    const [spike] = await read({ maxPoints: 100, thinning: 'envelope' });
    assert.ok(spike.samples.length <= 100 && spike.samples.some((sample) => sample.value === 99));
});

test('a run still going ends with the samples its file does not have yet', async () => {
    const latest = [998, 999, 1000, 1001].map((time) => ({ time, states: [{ stateId: 5, value: 1 }, { stateId: 6, value: 2 * time }] }));
    assert.deepEqual(times((await read({ startTime: 997, maxPoints: 100 }, latest))[1]), [997, 998, 999, 1000, 1001]);
    assert.deepEqual(times((await read({ startTime: 997, endTime: 1000 }, latest))[1]), [997, 998, 999, 1000]);
    for (const thinning of ['even', 'envelope']) {
        const [spike, ramp] = await read({ maxPoints: 100, thinning }, latest);
        assert.ok(ramp.samples.length <= 101);
        assert.deepEqual([times(ramp)[0], times(ramp).at(-1)], [0, 1001]);
        if (thinning === 'even') assert.deepEqual(times(spike), times(ramp));
        else assert.ok(spike.samples.some((sample) => sample.value === 99));
    }
});
