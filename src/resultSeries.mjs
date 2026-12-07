/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Signals read from a result's file to be drawn or exported, the same way whichever version the file is (src/indexedResultReader.mjs,
// src/growingResultReader.mjs).

import { envelopeOf, envelopePoints, fewestPoints, samplesToAStretch } from './signalEnvelope.mjs';

// Lets everything else that is waiting go first: a long read of what the cache holds would otherwise keep it all waiting.
export const giveWay = () => new Promise((resolve) => { setImmediate(resolve); });

// The place of the time nearest one, the earlier of two as near.
export function nearestRow(times, time) {
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (times[middle] < time) low = middle + 1;
        else high = middle;
    }
    if (low === 0) return 0;
    return Math.abs(times[low] - time) < Math.abs(times[low - 1] - time) ? low : low - 1;
}

// [{ signalId, samples: [{ time, value }] }] for each signal asked for, between two times: as they are when there are no more than
// `maxPoints`, and else thinned to that many, each stretch's lowest and highest kept, or, `thinning: 'even'`, every so many of them, the same
// for every signal, and the last. `signalIds` are the ids of the source's columns, the
// first of them column `firstColumn`. `source`: { sampleAt(time, after), columns(columns, from, to, visit(place, sample, time, value)) }, and,
// for a source that has them ready, { stretchOf(each), stretches(columns, from, to, each, take(place, sample, startTime, endTime, low, high)) },
// the first giving how many samples to a stretch, no fewer than `each`, it has.
export async function readSeriesFrom(source, ids, signalIds, { startTime = 0, endTime = Infinity, maxPoints = 4000, thinning = 'envelope' } = {}, firstColumn = 0) {
    const asked = signalIds.map(Number);
    const series = asked.map((signalId) => ({ signalId, samples: [] }));
    const places = asked.map((signalId, place) => ({ place, column: ids.indexOf(signalId) })).filter(({ column }) => column >= 0);
    const from = await source.sampleAt(startTime);
    const to = await source.sampleAt(endTime, true);
    if (to <= from || !places.length) return series;
    const columns = places.map(({ column }) => column + firstColumn);
    const points = Math.max(2, maxPoints);
    if (to - from <= points) {
        await source.columns(columns, from, to, (place, _sample, time, value) => series[places[place].place].samples.push({ time, value }));
        return series;
    }
    if (thinning === 'even') {
        const stride = Math.ceil((to - from) / points);
        await source.columns(columns, from, to, (place, sample, time, value) => {
            if ((sample - from) % stride === 0 || sample === to - 1) series[places[place].place].samples.push({ time, value });
        });
        return series;
    }
    const enough = samplesToAStretch(to - from, points);
    const each = source.stretchOf?.(enough) ?? enough;
    const ends = places.map(() => ({}));
    await source.columns(columns, from, from + 1, (place, _sample, time, value) => { ends[place].first = { time, value }; });
    await source.columns(columns, to - 1, to, (place, _sample, time, value) => { ends[place].last = { time, value }; });
    if (points < fewestPoints) {
        places.forEach(({ place }, number) => { series[place].samples = [ends[number].first, ends[number].last]; });
        return series;
    }
    const envelopes = places.map(() => envelopeOf(each));
    if (source.stretches) await source.stretches(columns, from, to, each, (place, ...stretch) => envelopes[place].take(...stretch));
    else await source.columns(columns, from, to, (place, sample, time, value) => envelopes[place].take(sample, time, time, value, value));
    places.forEach(({ place }, number) => { series[place].samples = envelopePoints(envelopes[number].result, ends[number].first, ends[number].last); });
    return series;
}

// Streams consecutive batches of at most `batchSize` samples ({ times: Float64Array, columns: Map<signalId, Float64Array> })
// so callers such as FMU comparison can inspect large results in bounded memory.
export async function* seriesBatches(source, ids, signalIds, { startTime = 0, endTime = Infinity, batchSize = 2048 } = {}) {
    const asked = signalIds.map(Number);
    const places = asked.map((signalId) => ({ signalId, column: ids.indexOf(signalId) })).filter(({ column }) => column >= 0);
    const from = await source.sampleAt(startTime);
    const to = await source.sampleAt(endTime, true);
    if (to <= from || !places.length) return;
    const columns = places.map(({ column }) => column);
    const step = Math.max(1, Math.floor(batchSize));
    for (let batchStart = from; batchStart < to; batchStart += step) {
        const batchEnd = Math.min(to, batchStart + step);
        const count = batchEnd - batchStart;
        const times = new Float64Array(count);
        const bySignal = new Map(places.map(({ signalId }) => [signalId, new Float64Array(count)]));
        const arrays = places.map(({ signalId }) => bySignal.get(signalId));
        await source.columns(columns, batchStart, batchEnd, (place, sample, time, value) => {
            const row = sample - batchStart;
            if (place === 0) times[row] = time;
            arrays[place][row] = value;
        });
        yield { times, columns: bySignal };
    }
}
