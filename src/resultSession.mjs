/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { isResultColumns, resultColumnSample } from './engineProtocol.mjs';
import { thinnedSeries } from './signalEnvelope.mjs';

// A result is held as samples (decodeResultFile) or as columns (decodeResultColumns, docs/proposals/largerProjects.md, recommendation
// 15); every function here reads either, and gives the same.
const countOf = (result) => (isResultColumns(result) ? result.times.length : result?.samples?.length ?? 0);
const timeOf = (result, index) => Number(isResultColumns(result) ? result.times[index] : result.samples[index].time);
const sampleOf = (result, index) => (isResultColumns(result) ? resultColumnSample(result, index) : result.samples[index]);
// A recorded part's value at a sample: undefined where the sample has none, as `sample.parts?.[part]` reads.
function partOf(result, index, part) {
    if (!isResultColumns(result)) return result.samples[index].parts?.[part];
    if (!result.partsPresent?.[index] || part < 0 || part >= result.parts.length) return undefined;
    return result.partValues[index * result.parts.length + part];
}

export const defaultPlaybackSampleLimit = 4000;
const defaultPlaybackValueLimit = 250000;

export function suggestedPlaybackRate(duration) {
    const seconds = Number(duration);
    if (seconds <= 300) return 1;
    if (seconds <= 600) return 2;
    if (seconds <= 1800) return 5;
    return 10;
}

// The places of `maximumSamples` samples of `count`, evenly from the first to the last.
function downsampledIndices(count, maximumSamples) {
    if (count <= maximumSamples) return Array.from({ length: count }, (_, index) => index);
    const selected = [];
    let previousIndex = -1;
    for (let outputIndex = 0; outputIndex < maximumSamples; ++outputIndex) {
        const index = Math.round(outputIndex * (count - 1) / (maximumSamples - 1));
        if (index !== previousIndex) selected.push(index);
        previousIndex = index;
    }
    return selected;
}

export function downsampleSamples(samples, maximumSamples = defaultPlaybackSampleLimit) {
    if (!Array.isArray(samples) || samples.length <= maximumSamples) return samples ?? [];
    return downsampledIndices(samples.length, maximumSamples).map((index) => samples[index]);
}

export function rendererResultProjection(result, maximumSamples = defaultPlaybackSampleLimit) {
    // Each sample's values: its states and, in a result that records them, its parts.
    const first = countOf(result) ? sampleOf(result, 0) : null;
    const stateCount = (first?.states?.length ?? 0) + (first?.parts?.length ?? 0);
    const valueBoundedLimit = Math.max(2, Math.floor(defaultPlaybackValueLimit / Math.max(1, stateCount)));
    const limit = Math.min(maximumSamples, valueBoundedLimit);
    if (isResultColumns(result)) {
        // The window is sent samples, never the columns themselves.
        const { times: _times, values: _values, partValues: _partValues, partsPresent: _partsPresent, stateIds: _stateIds, ...rest } = result;
        return {
            ...rest,
            sampleCount: result.sampleCount ?? result.times.length,
            samples: downsampledIndices(result.times.length, limit).map((index) => resultColumnSample(result, index)),
            checkpoints: result.checkpoints?.length ? [result.checkpoints.at(-1)] : []
        };
    }
    const samples = downsampleSamples(result.samples, limit);
    return {
        ...result,
        sampleCount: result.sampleCount ?? result.samples?.length ?? 0,
        samples,
        checkpoints: result.checkpoints?.length ? [result.checkpoints.at(-1)] : []
    };
}

export function resultSignalSeries(result, signalIds, { startTime = 0, endTime = Infinity, maxPoints = 4000 } = {}) {
    const valuesBySignal = new Map(signalIds.map((signalId) => [signalId, []]));
    if (isResultColumns(result)) {
        const width = result.stateIds.length;
        const wanted = result.stateIds.map((stateId, position) => [valuesBySignal.get(stateId), position]).filter(([values]) => values);
        for (let index = 0; index < result.times.length; index += 1) {
            const time = result.times[index];
            if (time < startTime || time > endTime) continue;
            for (const [values, position] of wanted) values.push({ time, value: result.values[index * width + position] });
        }
    } else {
        for (const sample of result.samples ?? []) {
            if (sample.time < startTime || sample.time > endTime) continue;
            for (const state of sample.states) valuesBySignal.get(state.stateId)?.push({ time: Number(sample.time), value: Number(state.value) });
        }
    }
    return signalIds.map((signalId) => ({ signalId, samples: thinnedSeries(valuesBySignal.get(signalId), Math.max(2, maxPoints)) }));
}

// The same of recorded parts, by their places in the result's `parts`: as the desktop reads them from a result's file.
export function resultPartSeries(result, parts, { startTime = 0, endTime = Infinity, maxPoints = 4000 } = {}) {
    const within = [];
    for (let index = 0; index < countOf(result); index += 1) {
        const time = timeOf(result, index);
        if (time >= startTime && time <= endTime) within.push(index);
    }
    return parts.map((part) => ({
        signalId: part,
        samples: thinnedSeries(within.map((index) => ({ time: timeOf(result, index), value: partOf(result, index, part) ?? NaN })), Math.max(2, maxPoints))
    }));
}

export function nearestResultSample(result, time) {
    const count = countOf(result);
    if (!count) return null;
    let low = 0;
    let high = count - 1;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (timeOf(result, middle) < time) low = middle + 1;
        else high = middle;
    }
    if (low === 0) return sampleOf(result, 0);
    return Math.abs(timeOf(result, low) - time) < Math.abs(timeOf(result, low - 1) - time)
        ? sampleOf(result, low) : sampleOf(result, low - 1);
}

// ---- Recorded parts (docs/proposals/unifiedEntityEditors.md, decision 11): what each term written as an equation added to, or
// gave, a state at each sample, in a result that records them (result.parts, each sample's `parts` in that order).

// A part by what it is: the term's or relationship's id, the state it lands on, and whether it is a two-way relationship's
// negated term at its far end.
export const partKey = (sourceId, stateId, negated = false) => `${Number(sourceId)}:${Number(stateId)}:${negated ? 1 : 0}`;

// Each recorded part's value at `sample`, by partKey; empty for a result that records none, or a sample without them.
export function samplePartValues(result, sample) {
    const values = new Map();
    const parts = result?.parts ?? [];
    if (!parts.length || !Array.isArray(sample?.parts) || sample.parts.length !== parts.length) return values;
    parts.forEach((part, index) => {
        if (Number.isFinite(sample.parts[index])) values.set(partKey(part.sourceId, part.stateId, part.negated), sample.parts[index]);
    });
    return values;
}

// Whether a relationship is an array member whose array's parts were omitted from `result`.
export function arrayPartsOmittedFor(result, relationship) {
    if (!result || relationship?.arrayId == null || !Array.isArray(result.omittedArrayParts)) return false;
    return result.omittedArrayParts.some((entry) => Number(entry.id) === Number(relationship.arrayId));
}

// What the relationship's Results tab says when it has no series to plot.
export function relationshipResultsEmptyState(result, relationship, { isProgram = false, several = false } = {}) {
    if (!result) return { titleKey: 'cards.edge.noSimulationResults', messageKey: 'cards.edge.runTheModelTo' };
    return {
        titleKey: 'cards.edge.results.nothingRecorded',
        messageKey: isProgram ? 'cards.edge.results.program'
            : arrayPartsOmittedFor(result, relationship) ? 'cards.edge.results.arrayOmitted'
                : several ? 'cards.edge.results.several'
                    : !(result.parts ?? []).length ? 'cards.edge.results.older'
                        : 'cards.edge.results.notInRun'
    };
}

// The series of a relationship's recorded parts over a run, one for each end it lands on; `describe(part)` names each.
export function relationshipPartSeries(result, relationshipId, describe) {
    return (result?.parts ?? [])
        .map((part, index) => ({ part, index }))
        .filter(({ part }) => Number(part.sourceId) === Number(relationshipId))
        .map(({ part, index }) => ({
            ...describe(part),
            partIndex: index,
            samples: Array.from({ length: countOf(result) }, (_, sample) => sample)
                .filter((sample) => Number.isFinite(partOf(result, sample, index)))
                .map((sample) => ({ time: timeOf(result, sample), value: partOf(result, sample, index) }))
        }))
        .filter((series) => series.samples.length);
}
