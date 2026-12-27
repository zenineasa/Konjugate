/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Sampling a part for its fitted version (docs/proposals/fittedParts.md, Sampling; recommendation 5). Where the runs go: a Latin
// hypercube over the varied inputs, seeded and recorded, so the same request gives the same inputs, with corners among the first runs,
// since a fit is most often wrong at its edges. The runs are independent and go to as many benches at once as asked; each finished run is
// handed on at once, so cancelling keeps it, and a later call runs only the ones not yet there. After a fit, more runs can be placed where
// it is least sure: where the held-out error of the runs around is largest, away from runs already there.

// A seeded generator (mulberry32): the same numbers for a seed on every platform.
export function seededRandom(seed) {
    let state = (Number(seed) >>> 0) || 1;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

const shuffle = (count, random) => {
    const order = Array.from({ length: count }, (unused, index) => index);
    for (let index = count - 1; index > 0; --index) {
        const pick = Math.floor(random() * (index + 1));
        [order[index], order[pick]] = [order[pick], order[index]];
    }
    return order;
};

// `count` points in [0, 1)^dimensions, a Latin hypercube: each input's range cut into `count` strata, one point in each, at random within
// it, the strata of the inputs paired at random.
function latinHypercube(count, dimensions, random) {
    const columns = Array.from({ length: dimensions }, () => shuffle(count, random));
    return Array.from({ length: count }, (unused, point) => columns.map((column) => (column[point] + random()) / count));
}

// The corners of [0, 1]^dimensions to put first: every one when they are at most a quarter of the runs, else a seeded choice of that many.
function corners(count, dimensions, random) {
    const total = 2 ** dimensions;
    const room = Math.floor(count / 4);
    if (!room || dimensions > 20) return [];
    const all = total <= room ? Array.from({ length: total }, (unused, index) => index) : shuffle(total, random).slice(0, room);
    return all.map((index) => Array.from({ length: dimensions }, (unused, dimension) => ((index >> dimension) & 1)));
}

// Where `count` runs go over `ranges` ([{ key, minimum, maximum }]) for `seed`: corners first (unless `withCorners` is false), then a Latin
// hypercube. Each point is { key: value }.
export function samplingPoints({ ranges, count, seed = 1, withCorners = true }) {
    const random = seededRandom(seed);
    const dimensions = ranges.length;
    const first = withCorners ? corners(count, dimensions, random) : [];
    const unit = [...first, ...latinHypercube(count - first.length, dimensions, random)];
    return unit.map((point) => Object.fromEntries(ranges.map((range, dimension) => [range.key, range.minimum + (range.maximum - range.minimum) * point[dimension]])));
}

// Every run a plan holds, in order: its first block and each block added after it (`more`: a Latin hypercube of its own, seeded from the
// plan's seed and the block's place; `topUp`: points kept as they were placed). A plan: { method: 'latinHypercube', seed, ranges, blocks:
// [{ kind: 'initial' | 'more', count } | { kind: 'topUp', points }] }.
export function planPoints(plan) {
    const points = [];
    (plan.blocks ?? []).forEach((block, index) => {
        if (block.kind === 'topUp') points.push(...block.points);
        else points.push(...samplingPoints({ ranges: plan.ranges, count: block.count, seed: index === 0 ? plan.seed : (plan.seed * 1000003 + index) >>> 0, withCorners: block.kind === 'initial' }));
    });
    return points;
}

// Runs the plan's points that `existing` (samples with `index`) does not have yet, at most `concurrency` at once. `runBench(point, index)`
// gives { outputs, settled } (and standard deviations when an output names another as its own); each finished run goes to `onSample` at
// once. When `signal` is aborted, no more runs start, and the ones under way are waited for and kept. Returns every sample, in the plan's
// order. A run that fails is a sample with `failed` and the reason, never fitted.
export async function runSamples({ points, existing = [], runBench, concurrency = 1, signal = null, onSample = () => {}, deviations = {} }) {
    const done = new Map(existing.map((sample) => [sample.index, sample]));
    const pending = points.map((point, index) => ({ point, index })).filter(({ index }) => !done.has(index));
    let next = 0;
    const worker = async () => {
        while (next < pending.length && !signal?.aborted) {
            const { point, index } = pending[next++];
            let sample;
            let peakMemory = 0;
            try {
                const outcome = await runBench(point, index);
                peakMemory = outcome.peakMemory ?? 0;
                const standardDeviations = Object.fromEntries(Object.entries(deviations).map(([key, column]) => [key, outcome.outputs[column]]));
                const outputs = Object.fromEntries(Object.entries(outcome.outputs).filter(([key]) => !Object.values(deviations).includes(key)));
                sample = { index, inputs: point, outputs, ...(Object.keys(standardDeviations).length ? { standardDeviations } : {}), settled: outcome.settled !== false };
            } catch (error) {
                sample = { index, inputs: point, outputs: {}, settled: false, failed: String(error?.message ?? error) };
            }
            done.set(index, sample);
            // The memory the run took, when measured, goes to the one watching the runs, not into the sample kept.
            onSample(peakMemory > 0 ? { ...sample, peakMemory } : sample);
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, pending.length)) }, worker));
    return [...done.values()].sort((left, right) => left.index - right.index);
}

// The samples a fit uses, as the CSV fitTable reads (docs/engineCli.md): a column per input and output, and a standard deviation column
// `<key>Sd` for an output that has one. Unsettled and failed runs are left out.
export function samplesTable(samples, inputKeys, outputKeys) {
    const used = samples.filter((sample) => sample.settled && !sample.failed);
    const weighted = outputKeys.filter((key) => used.some((sample) => Number.isFinite(sample.standardDeviations?.[key])));
    const header = [...inputKeys, ...outputKeys, ...weighted.map((key) => `${key}Sd`)];
    const cell = (value) => (Number.isFinite(value) ? String(value) : '');
    const rows = used.map((sample) => [...inputKeys.map((key) => cell(sample.inputs[key])), ...outputKeys.map((key) => cell(sample.outputs[key])),
        ...weighted.map((key) => cell(sample.standardDeviations?.[key]))].join(','));
    return { csv: `${header.join(',')}\n${rows.join('\n')}\n`, deviationColumns: Object.fromEntries(weighted.map((key) => [key, `${key}Sd`])) };
}

// `count` more points where a fit is least sure: from a seeded pool of candidates over `ranges`, each scored by the held-out error of the
// three runs nearest it (a fitTable candidate's heldOutPredictions, in the order of `samples` used for it) and how far it is from the
// nearest run; taken best first, each at least half the runs' typical spacing from the others taken.
export function topUpPoints({ ranges, samples, predictions, outputKey, count, seed = 1 }) {
    const dimensions = ranges.length;
    const scaled = (point) => ranges.map((range) => (point[range.key] - range.minimum) / ((range.maximum - range.minimum) || 1));
    const used = samples.filter((sample) => sample.settled && !sample.failed && Number.isFinite(sample.outputs?.[outputKey]));
    if (used.length !== predictions.length) throw new Error('The predictions are not those of these samples.'); // i18n-ignore: for the code calling it
    const runs = used.map((sample, index) => ({ at: scaled(sample.inputs), error: Math.abs(predictions[index] - sample.outputs[outputKey]) }));
    const distance = (left, right) => Math.sqrt(left.reduce((sum, value, dimension) => sum + (value - right[dimension]) ** 2, 0));
    const spacing = (1 / Math.max(1, runs.length)) ** (1 / Math.max(1, dimensions));
    const pool = samplingPoints({ ranges, count: Math.max(25 * count, 100), seed: (seed * 2654435761) >>> 0, withCorners: false });
    const scored = pool.map((point) => {
        const at = scaled(point);
        const nearest = runs.map((run) => ({ run, away: distance(at, run.at) })).sort((left, right) => left.away - right.away).slice(0, 3);
        const error = nearest.reduce((sum, entry) => sum + entry.run.error, 0) / Math.max(1, nearest.length);
        return { point, at, score: error * (1 + (nearest[0]?.away ?? 0) / spacing) };
    }).sort((left, right) => right.score - left.score);
    const taken = [];
    for (const candidate of scored) {
        if (taken.length >= count) break;
        if (taken.every((other) => distance(other.at, candidate.at) >= spacing / 2)) taken.push(candidate);
    }
    return taken.map((entry) => entry.point);
}
