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

// docs/proposals/largerProjects.md, recommendation 16: a live run's plot keeps the lowest and highest of each stretch of its history as
// it grows, so however often the history is taken again, every value it ever had lies between the two drawn for its stretch, and a spike
// of one sample is drawn; a plot asks for a low and a high for each pixel column it has.
test('a live history taken again and again keeps every value between its stretch\'s low and high, and every spike', async () => {
    const { compactSamples, plotPointsForWidth } = await import('../src/signalEnvelope.mjs');
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const original = Array.from({ length: 10000 }, (_, index) => ({
        time: index * 0.1,
        states: [
            { stateId: 3, value: index === 6789 ? 500 : Math.sin(index / 40) + random() * 0.2 },
            { stateId: 8, value: index === 1234 ? -900 : index % 97 === 0 ? Number.NaN : Math.cos(index / 15) }
        ]
    }));
    let history = original;
    for (let round = 0; round < 6; round += 1) history = [...compactSamples(history.slice(0, Math.floor(history.length / 2)), 4), ...history.slice(Math.floor(history.length / 2))];
    assert.ok(history.length < 3500, `${history.length} samples kept`);
    for (const position of [0, 1]) {
        const drawn = history.map((sample) => sample.states[position].value).filter((value) => !Number.isNaN(value));
        const values = original.map((sample) => sample.states[position].value).filter((value) => !Number.isNaN(value));
        assert.equal(Math.max(...drawn), Math.max(...values));
        assert.equal(Math.min(...drawn), Math.min(...values));
        // Each value lies between the two drawn at the times either side of it.
        let place = 0;
        for (const sample of original) {
            const value = sample.states[position].value;
            if (Number.isNaN(value)) continue;
            while (place + 1 < history.length && history[place + 1].time <= sample.time) place += 1;
            const around = [history[place], history[Math.min(place + 1, history.length - 1)]].map((kept) => kept.states[position].value);
            const stretch = history[place].time === sample.time && place > 0 ? [...around, history[place - 1].states[position].value] : around;
            assert.ok(value >= Math.min(...stretch.filter((item) => !Number.isNaN(item))) - 1e-12 && value <= Math.max(...stretch.filter((item) => !Number.isNaN(item))) + 1e-12,
                `${value} at ${sample.time} lies outside what is drawn there`);
        }
    }
    assert.deepEqual(compactSamples(original.slice(0, 1), 4), original.slice(0, 1), 'A stretch of one sample is kept as it is.');
    assert.equal(plotPointsForWidth(400, 2), 2 * 800 + 4);
    assert.equal(plotPointsForWidth(333.5, 1), 2 * 334 + 4);
    assert.equal(plotPointsForWidth(0, 2), 4000, 'A plot not laid out yet asks for the default.');
});

test('every pixel column gets at most two points (plus endpoints) with the true extremes in each column', async () => {
    const { plotPointsForWidth, samplesToAStretch } = await import('../src/signalEnvelope.mjs');
    const count = 12000;
    const raw = series(count, (index) => {
        if (index === 5432) return 125;
        if (index === 9876) return -140;
        return Math.sin(index / 19) * 10 + Math.cos(index / 7) * 3;
    });
    for (const [width, dpr] of [[300, 1], [420, 2], [600, 1]]) {
        const columns = Math.ceil(width * dpr);
        const maxPoints = plotPointsForWidth(width, dpr);
        const thinned = thinnedSeries(raw, maxPoints);
        assert.ok(thinned.length <= maxPoints && thinned.length <= 2 * columns + 2, `${thinned.length} points for ${columns} columns`);
        assert.deepEqual([thinned[0], thinned.at(-1)], [raw[0], raw.at(-1)]);
        const each = samplesToAStretch(count, maxPoints);
        // Strip the prepended `first` and appended `last` to verify every stretch has <= 2 points and exact column extremes.
        const interior = thinned.slice(1, -1);
        let cursor = 0;
        for (let start = 0; start < count; start += each) {
            const stretch = raw.slice(start, start + each);
            const tMin = stretch[0].time;
            const tMax = stretch.at(-1).time;
            const inStretch = [];
            while (cursor < interior.length && interior[cursor].time >= tMin && interior[cursor].time <= tMax) {
                inStretch.push(interior[cursor]);
                cursor += 1;
            }
            assert.ok(inStretch.length >= 1 && inStretch.length <= 2, `${inStretch.length} points in stretch starting at ${start}`);
            const values = stretch.map((item) => item.value);
            const expectedMin = Math.min(...values);
            const expectedMax = Math.max(...values);
            assert.equal(Math.min(...inStretch.map((item) => item.value)), expectedMin);
            assert.equal(Math.max(...inStretch.map((item) => item.value)), expectedMax);
        }
        assert.equal(cursor, interior.length);
    }
});
