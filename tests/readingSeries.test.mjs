/* Copyright © 2026 Zenin Easa Panthakkalakath */

// One signal's readings kept in time order (src/readingSeries.mjs): what it answers is what sorting everything received would.

import test from 'node:test';
import assert from 'node:assert/strict';
import { countBefore, countUpTo, ReadingSeries } from '../src/readingSeries.mjs';

const reading = (time, value = time, extra = {}) => ({ time, value, quality: 'good', revision: 0, ...extra });
const times = (readings) => readings.map(({ time }) => time);

test('counts the readings up to and before a time', () => {
    const readings = [1, 2, 2.5, 4].map((time) => reading(time));
    assert.deepEqual([0, 1, 2.2, 4, 9].map((time) => countUpTo(readings, time)), [0, 1, 2, 4, 4]);
    assert.deepEqual([0, 1, 2.2, 4, 9].map((time) => countBefore(readings, time)), [0, 0, 2, 3, 4]);
    assert.deepEqual([countUpTo([], 1), countBefore([], 1)], [0, 0]);
});

test('puts a reading that comes late in its place, and a later revision in place of the earlier', () => {
    const series = new ReadingSeries();
    for (const time of [3, 1, 2]) assert.equal(series.put(reading(time)), true);
    assert.deepEqual(times(series.good), [1, 2, 3]);
    const before = series.at(2);
    assert.equal(series.put(reading(2, 20, { revision: 1 })), true);
    assert.equal(series.put(reading(2, 30, { revision: 0 })), false, 'An earlier revision that comes after is not taken.');
    assert.equal(series.at(2).value, 20);
    assert.equal(before.value, 2, 'Whoever holds the earlier reading still has what it was.');
    assert.equal(series.at(2.5), undefined);
});

test('a reading marked bad leaves the good ones, and comes back when made good', () => {
    const series = new ReadingSeries();
    for (const time of [1, 2, 3]) series.put(reading(time));
    series.put(reading(2, 2, { quality: 'bad', revision: 1 }));
    assert.deepEqual([times(series.good), times(series.all)], [[1, 3], [1, 2, 3]]);
    assert.equal(series.lastGood(2.5).time, 1);
    series.put(reading(2, 2, { quality: 'bad', revision: 2 }));
    assert.deepEqual(times(series.good), [1, 3], 'Marked bad again, nothing else goes.');
    series.put(reading(2, 5, { revision: 3 }));
    assert.deepEqual(series.good.map(({ value }) => value), [1, 5, 3]);
});

test('a stretch comes with what was in force at its start', () => {
    const series = new ReadingSeries();
    for (const time of [0, 10, 20, 30, 40, 50]) series.put(reading(time));
    assert.deepEqual(times(series.goodAround(30, 40)), [10, 20, 30, 40]);
    assert.deepEqual(times(series.goodAround(35, 40)), [20, 30, 40]);
    assert.deepEqual(times(series.goodAround(0, 10)), [0, 10]);
    assert.deepEqual(times(series.goodAround(90, 95)), [40, 50], 'With none in it, what was in force.');
    assert.deepEqual(times(series.goodUpTo(20)), [0, 10, 20]);
    assert.equal(series.lastGood(-1), undefined);
});

test('lets go of what is before a time but the two in force there, and takes it back', () => {
    const series = new ReadingSeries();
    for (const time of [0, 10, 20, 30, 40, 50]) series.put(reading(time, time, time === 25 ? { quality: 'bad' } : {}));
    series.put(reading(15, 0, { quality: 'bad' }));
    const before = series.goodAround(40, 50);
    series.letGoBefore(40);
    assert.deepEqual([times(series.good), times(series.all)], [[20, 30, 40, 50], [20, 30, 40, 50]]);
    assert.deepEqual(series.goodAround(40, 50), before, 'What is looked at from there is the same.');
    series.letGoBefore(5);
    assert.deepEqual(times(series.good), [20, 30, 40, 50], 'Nothing is there before it.');
    const back = [0, 10, 20].map((time) => reading(time, -time));
    assert.deepEqual(times(series.takeBack(back)), [0, 10], 'Only what is not held.');
    assert.deepEqual([times(series.good), times(series.all)], [[0, 10, 20, 30, 40, 50], [0, 10, 20, 30, 40, 50]]);
    assert.equal(series.at(20).value, 20);
});

test('answers as sorting everything received would, however the readings come', () => {
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const series = new ReadingSeries();
    const kept = new Map();
    for (let count = 0; count < 3000; count += 1) {
        const time = Math.floor(random() * 400);
        const given = reading(time, random(), { quality: random() < 0.2 ? 'bad' : 'good', revision: Math.floor(random() * 4) });
        const known = kept.get(time);
        const taken = !known || given.revision >= known.revision;
        if (taken) kept.set(time, given);
        assert.equal(series.put(given), taken);
    }
    const sorted = [...kept.values()].sort((a, b) => a.time - b.time);
    assert.deepEqual(series.all, sorted);
    assert.deepEqual(series.good, sorted.filter(({ quality }) => quality !== 'bad'));
});
