/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { open } from 'node:fs/promises';
import { ColumnCache } from './columnCache.mjs';
import { checkpointPayloadTime, decodeCheckpointPayload, decodeResultHeaderPayload, decodeResultIndexPayload, decodeSampleBatchNumbers } from './engineProtocol.mjs';
import { giveWay, nearestRow, readSeriesFrom, seriesBatches } from './resultSeries.mjs';
import { countBefore, countUpTo } from './readingSeries.mjs';

async function readExactly(handle, length, position) {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead !== length) throw new Error('The KJR result file is truncated.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    return buffer;
}

// A result's header, with where each checkpoint is in the file and when it was taken, and nothing else of them: there is one for every
// sample, with every state's value, which together are more than the samples. One is read when it is asked for. (On its own, so that
// nothing of the header's bytes is kept by what reads the file later.)
function readHeader(bytes) {
    const { checkpointPayloads, ...header } = decodeResultHeaderPayload(bytes);
    return {
        header,
        checkpoints: {
            times: Float64Array.from(checkpointPayloads, checkpointPayloadTime),
            offsets: Float64Array.from(checkpointPayloads, (payload) => 8 + payload.byteOffset - bytes.byteOffset),
            lengths: Uint32Array.from(checkpointPayloads, (payload) => payload.length)
        }
    };
}

export async function openIndexedResult(path, { cache = new ColumnCache(64 * 1024 * 1024) } = {}) {
    const handle = await open(path, 'r');
    try {
        const { size } = await handle.stat();
        if (size < 16) throw new Error('Unsupported KJR result format.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const prefix = await readExactly(handle, 8, 0);
        if (!prefix.subarray(0, 4).equals(Buffer.from([0x4b, 0x4a, 0x52, 0x02]))) throw new Error('Unsupported KJR result format.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const footer = await readExactly(handle, 8, size - 8);
        if (!footer.subarray(4).equals(Buffer.from('KJIX'))) throw new Error('The KJR result index footer is missing.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const headerLength = prefix.readUInt32BE(4);
        const indexLength = footer.readUInt32BE(0);
        const indexStart = size - 8 - indexLength;
        const headerEnd = 8 + headerLength;
        if (headerEnd > indexStart) throw new Error('The KJR result section lengths are invalid.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const { header, checkpoints } = readHeader(await readExactly(handle, headerLength, 8));
        const checkpointAt = async (position) => decodeCheckpointPayload(await readExactly(handle, checkpoints.lengths[position], checkpoints.offsets[position]), header.stateIds);
        const index = decodeResultIndexPayload(await readExactly(handle, indexLength, indexStart));
        if (header.resultVersion !== 2 || header.metadata?.resultVersion !== 2 || index.resultVersion !== 2) {
            throw new Error(`Unsupported KJR result version ${header.resultVersion}.`); // i18n-ignore: the result file's own format check: a damaged file or a bug
        }
        let expectedOffset = headerEnd;
        for (const entry of index.batches) {
            if (entry.offset !== expectedOffset || entry.offset + 4 + entry.length > indexStart) throw new Error('The KJR result batch index is invalid.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
            expectedOffset = entry.offset + 4 + entry.length;
        }
        if (expectedOffset !== indexStart || index.batches.reduce((total, entry) => total + entry.sampleCount, 0) !== index.sampleCount) {
            throw new Error('The KJR result sample index is incomplete.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        }
        const lastCheckpoint = checkpoints.times.length ? await checkpointAt(checkpoints.times.length - 1) : null;
        const owner = cache.owner();
        const partCount = header.parts?.length ?? 0;
        const readBatch = (entry) => cache.get(owner, entry.offset, async () => {
            const frame = await readExactly(handle, entry.length + 4, entry.offset);
            if (frame.readUInt32BE(0) !== entry.length) throw new Error('The KJR result batch length is invalid.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
            const batch = decodeSampleBatchNumbers(frame.subarray(4));
            if (batch.times.length !== entry.sampleCount || batch.times[0] !== entry.startTime || batch.times.at(-1) !== entry.endTime ||
                batch.stateCount !== header.stateIds.length || batch.values.length !== batch.times.length * batch.stateCount) {
                throw new Error('A KJR sample batch is inconsistent with its index.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
            }
            return batch;
        });
        // One of a batch's samples, as the rest of Konjugate takes it.
        const sampleOf = (batch, row) => ({
            time: batch.times[row],
            states: header.stateIds.map((stateId, state) => ({ stateId, value: batch.values[row * batch.stateCount + state] })),
            ...(batch.partCount && batch.partValues.length === batch.times.length * batch.partCount
                ? { parts: Array.from(batch.partValues.subarray(row * batch.partCount, (row + 1) * batch.partCount)) } : {})
        });
        // Where each batch's first sample is among the run's.
        const firstSamples = [];
        index.batches.reduce((first, entry) => { firstSamples.push(first); return first + entry.sampleCount; }, 0);
        // The number of the first sample at or after a time, or past it with `after`.
        const sampleAt = async (time, after = false) => {
            for (const [position, entry] of index.batches.entries()) {
                if (after ? entry.endTime <= time : entry.endTime < time) continue;
                return firstSamples[position] + (after ? countUpTo : countBefore)((await readBatch(entry)).times, time, (at) => at);
            }
            return index.sampleCount;
        };
        // The run's samples a column at a time, for readSeries.
        const source = {
            sampleAt,
            async columns(columns, from, to, visit) {
                for (const [position, entry] of index.batches.entries()) {
                    const first = firstSamples[position];
                    const low = Math.max(from, first);
                    const high = Math.min(to, first + entry.sampleCount);
                    if (low >= high) continue;
                    await giveWay();
                    const batch = await readBatch(entry);
                    columns.forEach((column, place) => {
                        const isState = column < batch.stateCount;
                        const values = isState ? batch.values : batch.partValues;
                        const stride = isState ? batch.stateCount : batch.partCount;
                        const offset = isState ? column : column - batch.stateCount;
                        for (let sample = low; sample < high; sample += 1) visit(place, sample, batch.times[sample - first], values[(sample - first) * stride + offset] ?? NaN);
                    });
                }
            }
        };
        return {
            stateIds: [...header.stateIds],
            metadata: {
                ...header.metadata,
                sampleCount: index.sampleCount,
                samples: [],
                // The recorded parts, in the order of each sample's `parts`; absent for a result written before they were recorded.
                ...(header.parts?.length ? { parts: header.parts } : {}),
                // The last one, which a run is extended from; any other by readCheckpoint.
                checkpoints: lastCheckpoint ? [lastCheckpoint] : []
            },
            async readSamples({ startTime = -Infinity, endTime = Infinity, maximumSamples = Infinity } = {}) {
                const from = await sampleAt(startTime);
                const matching = await sampleAt(endTime, true) - from;
                if (matching <= 0) return [];
                const retained = Number.isFinite(maximumSamples) ? Math.min(matching, Math.max(1, Math.floor(maximumSamples))) : matching;
                const wanted = retained === matching ? null : retained === 1 ? [0] : Array.from(
                    { length: retained }, (_value, outputIndex) => Math.round(outputIndex * (matching - 1) / (retained - 1)));
                const samples = [];
                let next = 0;
                for (const [position, entry] of index.batches.entries()) {
                    const first = firstSamples[position];
                    const low = Math.max(from, first);
                    const high = Math.min(from + matching, first + entry.sampleCount);
                    if (low >= high || (wanted && (next >= wanted.length || from + wanted[next] >= high))) continue;
                    const batch = await readBatch(entry);
                    if (wanted) for (; next < wanted.length && from + wanted[next] < high; next += 1) samples.push(sampleOf(batch, from + wanted[next] - first));
                    else for (let sample = low; sample < high; sample += 1) samples.push(sampleOf(batch, sample - first));
                }
                return samples;
            },
            // A signal, or several, drawn with so many points (src/resultSeries.mjs).
            readSeries: (signalIds, options) => readSeriesFrom(source, header.stateIds.map(Number), signalIds, options),
            // Streams state columns in bounded-size batches for comparison.
            seriesBatches: (signalIds, options) => seriesBatches(source, header.stateIds.map(Number), signalIds, options),
            // A recorded part's, by its place in `parts`.
            readPartSeries: (parts, options) => readSeriesFrom(source, Array.from({ length: partCount }, (_, part) => part), parts, options, header.stateIds.length),
            // The checkpoint nearest a time (the earlier of two as near), as a startCheckpoint takes it; null with none. With `atOrBefore`,
            // the last at or before it (the first when there is none so early): a fork from a sample without a checkpoint of its own, in a
            // run whose checkpoints were spaced to fit their budget, replays from it (docs/proposals/largerProjects.md, recommendation 17).
            async readCheckpoint(time, { atOrBefore = false } = {}) {
                if (!checkpoints.times.length) return null;
                if (atOrBefore) {
                    let last = 0;
                    for (let position = 1; position < checkpoints.times.length; position += 1) if (checkpoints.times[position] <= time + 1e-9) last = position;
                    return checkpointAt(last);
                }
                let nearest = 0;
                for (let position = 1; position < checkpoints.times.length; position += 1) {
                    if (Math.abs(checkpoints.times[position] - time) < Math.abs(checkpoints.times[nearest] - time)) nearest = position;
                }
                return checkpointAt(nearest);
            },
            async readNearestSample(time) {
                if (!index.batches.length) return null;
                const entry = index.batches.reduce((closest, candidate) => {
                    const distance = time < candidate.startTime ? candidate.startTime - time : time > candidate.endTime ? time - candidate.endTime : 0;
                    const closestDistance = time < closest.startTime ? closest.startTime - time : time > closest.endTime ? time - closest.endTime : 0;
                    return distance < closestDistance ? candidate : closest;
                });
                const batch = await readBatch(entry);
                return sampleOf(batch, nearestRow(batch.times, time));
            },
            async close() {
                cache.release(owner);
                await handle.close();
            }
        };
    } catch (error) {
        await handle.close().catch(() => {});
        throw error;
    }
}
