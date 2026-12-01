/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A signal thinned for drawing (src/signalEnvelope.mjs) keeps the lowest and highest of every stretch, and the app's one cache of numbers
// read from result files (src/columnCache.mjs) keeps within its limit.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ColumnCache } from '../src/columnCache.mjs';
import { resultPartSeries, resultSignalSeries } from '../src/resultSession.mjs';
import { envelopeOf, envelopePoints, thinnedSeries } from '../src/signalEnvelope.mjs';

const series = (count, value) => Array.from({ length: count }, (_, time) => ({ time, value: value(time) }));

test('a spike of one sample is kept wherever it is and however few points there are', () => {
    for (const points of [6, 20, 333, 4000]) {
        for (const at of [0, 1, 5000, 7777, 9998, 9999]) {
            const thinned = thinnedSeries(series(10000, (time) => (time === at ? 50 : Math.sin(time / 500))), points);
            assert.ok(thinned.length <= points, `${thinned.length} for ${points}`);
            assert.equal(Math.max(...thinned.map(({ value }) => value)), 50);
            assert.deepEqual([thinned[0].time, thinned.at(-1).time], [0, 9999]);
            assert.ok(thinned.every(({ time }, index) => !index || time >= thinned[index - 1].time), 'In order of time.');
        }
    }
});

test('a signal with no more samples than points is left as it is', () => {
    const samples = series(100, (time) => time);
    assert.equal(thinnedSeries(samples, 100), samples);
});

test('a smooth signal is drawn the way it goes, up or down', () => {
    for (const slope of [1, -1]) {
        const thinned = thinnedSeries(series(1000, (time) => slope * time), 50);
        assert.ok(thinned.every(({ value }, index) => !index || slope * (value - thinned[index - 1].value) >= 0));
        assert.ok(thinned.every(({ time, value }) => value === slope * time), 'Each point is one of its samples.');
    }
});

test('a value that is not a number is passed over while there is one that is', () => {
    const envelope = envelopeOf(4);
    [NaN, 3, NaN, 1, NaN, NaN, NaN, NaN].forEach((value, sample) => envelope.take(sample, sample, sample, value, value));
    assert.deepEqual([envelope.result.low, envelope.result.high], [[1, NaN], [3, NaN]]);
    assert.equal(envelopePoints(envelope.result).length, 4);
});

test('a result\'s signals and parts are thinned so too, where they are held whole (the web edition)', () => {
    const samples = Array.from({ length: 9000 }, (_, time) => ({ time, states: [{ stateId: 3, value: time === 4321 ? 9 : 0 }], parts: [1, time === 17 ? -5 : 0] }));
    const [signal] = resultSignalSeries({ samples }, [3], { maxPoints: 50 });
    assert.equal(Math.max(...signal.samples.map(({ value }) => value)), 9);
    const [part] = resultPartSeries({ samples }, [1], { maxPoints: 50 });
    assert.equal(Math.min(...part.samples.map(({ value }) => value)), -5);
    assert.ok(signal.samples.length <= 50 && part.samples.length <= 50);
});

test('the cache keeps within its limit, lets go of what was used longest ago, and of a closed owner\'s at once', async () => {
    const cache = new ColumnCache(800);
    const [one, two] = [cache.owner(), cache.owner()];
    const column = (value) => async () => new Float64Array(30).fill(value); // 240 bytes
    for (const key of ['a', 'b', 'c']) await cache.get(one, key, column(1));
    assert.equal(cache.bytes, 720);
    await cache.get(one, 'a', () => assert.fail('It is kept.'));
    await cache.get(two, 'a', column(2));
    assert.equal(cache.bytes, 720);
    await cache.get(one, 'a', () => assert.fail('Used since, it is kept.'));
    let again = 0;
    await cache.get(one, 'b', async () => { again += 1; return new Float64Array(30); });
    assert.equal(again, 1, 'What was used longest ago went.');
    const [first, second] = await Promise.all([cache.get(two, 'x', async () => { again += 1; return new Float64Array(1); }), cache.get(two, 'x', () => assert.fail('Asked for at once, it is loaded once.'))]);
    assert.equal(first, second);
    cache.release(one);
    cache.release(two);
    assert.deepEqual([cache.bytes, cache.size], [0, 0]);
    await cache.get(two, 'late', column(3));
    assert.equal(cache.bytes, 0, 'What a closed one was still reading is not kept.');
    await assert.rejects(cache.get(cache.owner(), 'bad', async () => { throw new Error('cannot be read'); }), /cannot be read/);
    const big = await cache.get(cache.owner(), 'big', async () => ({ times: new Float64Array(500), count: 3 }));
    assert.equal(big.times.length, 500, 'One larger than the limit is given all the same.');
});
