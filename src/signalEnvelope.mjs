/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A signal thinned for drawing: the lowest and highest of each stretch of its samples, so that a spike of a single sample is drawn however
// few points there are. Taking samples evenly, as was done, misses what lies between two of them.

// Takes a signal's samples in order, or stretches of them already thinned, into stretches of `each` samples, counted from the run's first,
// so that what is drawn of a run does not change with where it is drawn from.
export function envelopeOf(each) {
    const result = { times: [], endTimes: [], low: [], high: [] };
    let filling = -1;
    return {
        result,
        // The stretch beginning at sample `sample`, from one time to another, and the lowest and highest in it.
        take(sample, startTime, endTime, low, high) {
            const point = Math.floor(sample / each);
            if (point !== filling) {
                filling = point;
                result.times.push(startTime);
                result.endTimes.push(endTime);
                result.low.push(low);
                result.high.push(high);
                return;
            }
            const last = result.low.length - 1;
            result.endTimes[last] = endTime;
            // A value that is not a number is passed over while there is one that is.
            if (low < result.low[last] || Number.isNaN(result.low[last])) result.low[last] = low;
            if (high > result.high[last] || Number.isNaN(result.high[last])) result.high[last] = high;
        }
    };
}

// Fewer points than a stretch between the first and the last sample takes: only those two are drawn.
export const fewestPoints = 6;

// How many samples to a stretch, for `count` of them drawn with at most `points` points: two to a stretch, one of which may be cut off at
// either end, and the first and the last sample.
export const samplesToAStretch = (count, points) => Math.ceil(count / Math.max(1, Math.floor((points - 4) / 2)));

// The points to draw of an envelope: both ends of each stretch, in the order the signal seems to go, between its first and last sample.
export function envelopePoints({ times, endTimes, low, high }, first, last) {
    const points = first ? [first] : [];
    for (let index = 0; index < times.length; index += 1) {
        if (low[index] === high[index] || times[index] === endTimes[index]) {
            points.push({ time: times[index], value: low[index] });
            continue;
        }
        const before = index ? low[index - 1] + high[index - 1] : first ? 2 * first.value : low[index] + high[index];
        const after = index + 1 < times.length ? low[index + 1] + high[index + 1] : last ? 2 * last.value : low[index] + high[index];
        const [start, end] = after >= before ? [low[index], high[index]] : [high[index], low[index]];
        points.push({ time: times[index], value: start }, { time: endTimes[index], value: end });
    }
    if (last) points.push(last);
    // The first and the last sample may be at the same times as the stretches they are in: drawn as a line upright, not one going back.
    return points;
}

// A signal's samples as they are when there are no more than `points`, and else thinned to that many.
export function thinnedSeries(samples, points) {
    if (samples.length <= points) return samples;
    if (points < fewestPoints) return [samples[0], samples.at(-1)];
    const envelope = envelopeOf(samplesToAStretch(samples.length, points));
    samples.forEach(({ time, value }, index) => envelope.take(index, time, time, value, value));
    return envelopePoints(envelope.result, samples[0], samples.at(-1));
}
