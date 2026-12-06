/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { downsampleSamples, nearestResultSample, rendererResultProjection, resultPartSeries, resultSignalSeries, suggestedPlaybackRate } from '../src/resultSession.mjs';

function samples(count) {
    return Array.from({ length: count }, (_value, index) => ({
        time: index * 0.25,
        states: [{ stateId: 2, value: index }, { stateId: 3, value: index * 2 }]
    }));
}

test('bounds renderer playback samples while retaining both time boundaries', () => {
    const source = samples(10001);
    const selected = downsampleSamples(source, 4000);
    assert.equal(selected.length, 4000);
    assert.equal(selected[0], source[0]);
    assert.equal(selected.at(-1), source.at(-1));

    const projection = rendererResultProjection({ samples: source, checkpoints: [{ time: 0 }, { time: 2500 }] });
    assert.equal(projection.sampleCount, source.length);
    assert.equal(projection.samples.length, 4000);
    assert.deepEqual(projection.checkpoints, [{ time: 2500 }]);

    const wideProjection = rendererResultProjection({
        samples: Array.from({ length: 100 }, (_value, index) => ({
            time: index,
            states: Array.from({ length: 10000 }, (_state, stateIndex) => ({ stateId: stateIndex + 1, value: index }))
        })),
        checkpoints: []
    });
    assert.equal(wideProjection.samples.length, 25);
});

test('reads bounded state series from the retained full result', () => {
    const [series] = resultSignalSeries({ samples: samples(10001) }, [3], {
        startTime: 500,
        endTime: 1500,
        maxPoints: 100
    });
    assert.equal(series.signalId, 3);
    assert.ok(series.samples.length > 80 && series.samples.length <= 100, `${series.samples.length}`);
    assert.deepEqual(series.samples[0], { time: 500, value: 4000 });
    assert.deepEqual(series.samples.at(-1), { time: 1500, value: 12000 });
});

test('suggests bounded playback rates from explicit duration bands', () => {
    assert.equal(suggestedPlaybackRate(1.5), 1);
    assert.equal(suggestedPlaybackRate(300), 1);
    assert.equal(suggestedPlaybackRate(301), 2);
    assert.equal(suggestedPlaybackRate(600), 2);
    assert.equal(suggestedPlaybackRate(601), 5);
    assert.equal(suggestedPlaybackRate(1800), 5);
    assert.equal(suggestedPlaybackRate(1801), 10);
    assert.equal(suggestedPlaybackRate(10000), 10);
});

test('selects exact retained samples around a playback time', () => {
    const result = { samples: samples(5) };
    assert.equal(nearestResultSample(result, 0.24).time, 0.25);
    assert.equal(nearestResultSample(result, 0.6).time, 0.5);
    assert.equal(nearestResultSample(result, -1).time, 0);
    assert.equal(nearestResultSample(result, 10).time, 1);
});

// docs/proposals/largerProjects.md, recommendation 15: a result held as typed columns is read as one held as samples is, by every function
// here: what the window is sent, a signal's and a part's series, the sample nearest a time and a relationship's parts.
test('a result held as typed columns reads as the same result held as samples', async () => {
    const { relationshipPartSeries } = await import('../src/resultSession.mjs');
    const stateIds = [4, 9];
    const parts = [{ sourceId: 11, stateId: 9, negated: false }, { sourceId: 12, stateId: 4, negated: true }];
    const count = 9000;
    const timeAt = (index) => index * 0.01;
    const valueAt = (index, position) => (index === 4321 && position === 1 ? 1e6 : Math.sin(index / 50 + position));
    const partAt = (index, part) => (part === 1 && index % 7 === 0 ? Number.NaN : index * (part + 1));
    const hasParts = (index) => index < 3000 || index >= 6000;
    const samples = Array.from({ length: count }, (_, index) => ({
        time: timeAt(index),
        states: stateIds.map((stateId, position) => ({ stateId, value: valueAt(index, position) })),
        ...(hasParts(index) ? { parts: [partAt(index, 0), partAt(index, 1)] } : {})
    }));
    const columns = {
        lifecycle: 'completed', sampleCount: count, stateIds,
        times: Float64Array.from({ length: count }, (_, index) => timeAt(index)),
        values: Float64Array.from({ length: count * 2 }, (_, place) => valueAt(Math.floor(place / 2), place % 2)),
        parts,
        partValues: Float64Array.from({ length: count * 2 }, (_, place) => (hasParts(Math.floor(place / 2)) ? partAt(Math.floor(place / 2), place % 2) : Number.NaN)),
        partsPresent: Uint8Array.from({ length: count }, (_, index) => (hasParts(index) ? 1 : 0)),
        stabilityFindings: [], interventions: [], checkpoints: [{ time: 0 }, { time: 89.99 }]
    };
    const { times, values, partValues, partsPresent, stateIds: _ids, ...rest } = columns;
    const held = { ...rest, samples };
    assert.deepEqual(rendererResultProjection(columns), rendererResultProjection(held));
    assert.deepEqual(rendererResultProjection(columns, 100), rendererResultProjection(held, 100));
    for (const options of [{}, { startTime: 10, endTime: 50, maxPoints: 300 }, { maxPoints: Infinity }]) {
        assert.deepEqual(resultSignalSeries(columns, [9, 4, 77], options), resultSignalSeries(held, [9, 4, 77], options));
        assert.deepEqual(resultPartSeries(columns, [0, 1, 5], options), resultPartSeries(held, [0, 1, 5], options));
    }
    assert.ok(resultSignalSeries(columns, [9])[0].samples.some((sample) => sample.value === 1e6), 'The spike was thinned away.');
    for (const time of [-1, 0, 12.344, 12.345, 43.21, 1e9]) assert.deepEqual(nearestResultSample(columns, time), nearestResultSample(held, time));
    const describe = (part) => ({ name: `part ${part.sourceId}` });
    assert.deepEqual(relationshipPartSeries(columns, 12, describe), relationshipPartSeries(held, 12, describe));
    assert.deepEqual(relationshipPartSeries(columns, 11, describe), relationshipPartSeries(held, 11, describe));
});
