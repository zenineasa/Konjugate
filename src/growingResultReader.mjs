/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A result written as it grows (docs/resultFileFormat.md, Version 3), read from its file: whether it is finished, still growing or was
// cut short. It answers what src/indexedResultReader.mjs does for a result of version 2, and reads one signal without the others, thinned
// to the lowest and highest of each stretch. Where the frames are is kept; numbers are read as they are asked for.

import { open } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { decodeResultCheckpointExtras, decodeResultFrameIndex, decodeResultNote, decodeResultRunHeader } from './engineProtocol.mjs';
import { ColumnCache } from './columnCache.mjs';
import { countBefore, countUpTo } from './readingSeries.mjs';
import { giveWay, nearestRow, readSeriesFrom, seriesBatches } from './resultSeries.mjs';
import { envelopeOf } from './signalEnvelope.mjs';

const frameHeaderLength = 12;
const groupSize = 16;

// A checkpoint's uuid: its run's, with its sample's number added in (checkpointUuid in engine/src/resultWriter.cpp).
export function checkpointUuid(runUuid, sample) {
    if (runUuid.length !== 36) return runUuid;
    return runUuid.slice(0, 24) + (BigInt(`0x${runUuid.slice(24)}`) ^ (BigInt(sample) & 0xffffffffffffn)).toString(16).padStart(12, '0');
}

const doubles = (bytes) => {
    const values = new Float64Array(bytes.length / 8);
    new Uint8Array(values.buffer).set(bytes);
    return values;
};

export async function openGrowingResult(path, { cache = new ColumnCache(64 * 1024 * 1024) } = {}) {
    const handle = await open(path, 'r');
    const readUpTo = async (length, position) => {
        const buffer = Buffer.allocUnsafe(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        return buffer.subarray(0, bytesRead);
    };
    const readExactly = async (length, position) => {
        const buffer = await readUpTo(length, position);
        if (buffer.length !== length) throw new Error('The KJR result file is truncated.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        return buffer;
    };
    // A frame whole, its checksum right; null where the file has none (cut short, still being written, or spoiled).
    const readFrame = async (position) => {
        const head = await readUpTo(frameHeaderLength, position);
        if (head.length < frameHeaderLength || !'HBTSCNI'.includes(String.fromCharCode(head[0])) || head[0] === 0) return null;
        const payload = await readUpTo(head.readUInt32LE(4), position + frameHeaderLength);
        if (payload.length !== head.readUInt32LE(4) || crc32(payload, crc32(head.subarray(0, 8))) !== head.readUInt32LE(8)) return null;
        return { kind: String.fromCharCode(head[0]), stream: head.readUInt16LE(2), payload };
    };
    try {
        if ((await readUpTo(4, 0)).toString('latin1') !== 'KJR\x03') throw new Error('Unsupported KJR result format.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const first = await readFrame(4);
        if (first?.kind !== 'H') throw new Error('The KJR result has a header that cannot be read.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const header = decodeResultRunHeader(first.payload);
        if (header.resultVersion !== 3) throw new Error(`Unsupported KJR result version ${header.resultVersion}.`); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const stateCount = header.stateIds.length;
        const columnCount = stateCount + header.parts.length;

        // Where everything is, for the run's samples (stream 0) and any other stream: the blocks in order (a whole block in place of the
        // parts of it) and the summaries by level, from 1; the checkpoints' extras; and the last note.
        const tables = new Map();
        const tableOf = (stream) => {
            if (!tables.has(stream)) tables.set(stream, { blocks: [], summaries: [] });
            return tables.get(stream);
        };
        const { blocks, summaries } = tableOf(0);
        const extraFrames = [];
        let note = { metadata: null, stabilityFindings: [], interventions: [] };
        let position = 4 + frameHeaderLength + first.payload.length;
        let complete = false;
        const takeAll = async (frames) => {
            const notes = frames.filter((frame) => frame.kind === 'N');
            for (const frame of frames) {
                const { blocks, summaries } = tableOf(frame.stream);
                if (frame.kind === 'B' || frame.kind === 'T') {
                    while (blocks.length && blocks.at(-1).firstSample >= frame.firstSample) blocks.pop();
                    blocks.push(frame);
                } else if (frame.kind === 'C') extraFrames.push(frame);
                else if (frame.kind === 'S') (summaries[frame.level] ??= []).push(frame);
            }
            if (notes.length) note = decodeResultNote((await readFrame(notes.at(-1).offset)).payload);
        };
        // What an index says of a frame, read from the frame itself.
        const described = ({ kind, stream, payload }, offset) => {
            const frame = { kind, stream, offset, length: payload.length, firstSample: 0, count: 0, startTime: 0, endTime: 0, dataOffset: 0, level: 0 };
            if (kind === 'B' || kind === 'T') {
                const count = payload.readUInt32LE(8);
                const without = payload.readUInt32LE(16);
                const data = 24 + 4 * (without + without % 2);
                Object.assign(frame, {
                    firstSample: Number(payload.readBigUInt64LE(0)), count, dataOffset: offset + frameHeaderLength + data,
                    startTime: payload.readDoubleLE(data), endTime: payload.readDoubleLE(data + 8 * (count - 1))
                });
            } else if (kind === 'S') {
                const groups = payload.readUInt32LE(8);
                const level = payload.readUInt32LE(16);
                Object.assign(frame, {
                    level, count: groups * groupSize ** level, firstSample: Number(payload.readBigUInt64LE(0)) * groupSize ** level,
                    dataOffset: offset + frameHeaderLength + 24, startTime: payload.readDoubleLE(24), endTime: payload.readDoubleLE(24 + 8 * (2 * groups - 1))
                });
            } else if (kind === 'C') {
                const samples = [...decodeResultCheckpointExtras(payload).keys()];
                Object.assign(frame, { firstSample: samples[0], count: samples.at(-1) - samples[0] + 1 });
            }
            return frame;
        };
        // The frames from `position` on, as far as there are whole ones. An index on the way says where those before it are, so only what
        // comes after the last one is read whole.
        const scan = async () => {
            const { size } = await handle.stat();
            let pending = [];
            const frames = [];
            let at = position;
            let taken = position;
            for (;;) {
                if (size - at < frameHeaderLength) break;
                const head = await readUpTo(frameHeaderLength, at);
                const kind = String.fromCharCode(head[0]);
                if (head.length < frameHeaderLength || !'BTSCNI'.includes(kind) || at + frameHeaderLength + head.readUInt32LE(4) > size) break;
                const next = at + frameHeaderLength + head.readUInt32LE(4);
                const index = kind === 'I' ? await readFrame(at) : null;
                if (kind === 'I' && !index) break;
                if (index) {
                    const listed = decodeResultFrameIndex(index.payload).frames.filter((frame) => frame.offset >= taken);
                    frames.push(...listed);
                    pending = [];
                    taken = next;
                } else pending.push(at);
                at = next;
            }
            for (const offset of pending) {
                const frame = await readFrame(offset);
                if (!frame) { at = offset; break; }
                frames.push(described(frame, offset));
                taken = offset + frameHeaderLength + frame.payload.length;
            }
            position = taken;
            await takeAll(frames);
            complete = size - position === 12 && (await readUpTo(12, position)).subarray(8).toString('latin1') === 'KJIX';
        };
        // A finished file says where its last index is, and each where the one before it is.
        const readIndexes = async () => {
            const { size } = await handle.stat();
            if (size < 28) return false;
            const end = await readExactly(12, size - 12);
            if (end.subarray(8).toString('latin1') !== 'KJIX') return false;
            const lists = [];
            for (let at = Number(end.readBigUInt64LE(0)); at;) {
                const frame = await readFrame(at);
                if (frame?.kind !== 'I') return false;
                const index = decodeResultFrameIndex(frame.payload);
                lists.unshift(index.frames);
                at = index.previous;
            }
            await takeAll(lists.flat());
            position = size - 12;
            complete = true;
            return true;
        };
        if (!await readIndexes()) await scan();

        const owner = cache.owner();
        const cached = (key, length, offset) => cache.get(owner, key, async () => doubles(await readExactly(8 * length, offset)));
        // A block's times (column -1) or one of its columns.
        const sampleCountOf = (blocks) => (blocks.length ? blocks.at(-1).firstSample + blocks.at(-1).count : 0);
        const sampleCount = () => sampleCountOf(blocks);
        const blockColumn = (block, column) => cached(`${block.offset}:${column}`, block.count, block.dataOffset + 8 * block.count * (column + 1));
        // A block whole, its numbers column by column; and one of its samples.
        const wholeBlock = async (block) => ({ times: await blockColumn(block, -1), all: await cached(`${block.offset}:all`, block.count * columnCount, block.dataOffset + 8 * block.count) });
        const sampleOf = ({ times, all }, row) => ({
            time: times[row],
            states: header.stateIds.map((stateId, state) => ({ stateId, value: all[state * times.length + row] })),
            ...(header.parts.length ? { parts: header.parts.map((_, part) => all[(stateCount + part) * times.length + row]) } : {})
        });
        const distance = (block, time) => (time < block.startTime ? block.startTime - time : time > block.endTime ? time - block.endTime : 0);
        const withoutCheckpoint = async (block) => {
            const start = block.offset + frameHeaderLength;
            const head = await readExactly(block.dataOffset - start, start);
            return new Set(Array.from({ length: head.readUInt32LE(16) }, (_, index) => head.readUInt32LE(24 + 4 * index)));
        };
        const extraCache = new Map();
        const extrasOf = async (frame) => {
            if (!extraCache.has(frame.offset)) {
                extraCache.set(frame.offset, decodeResultCheckpointExtras((await readFrame(frame.offset)).payload));
                if (extraCache.size > 2) extraCache.delete(extraCache.keys().next().value);
            }
            return extraCache.get(frame.offset);
        };
        const checkpointOf = async (block, row) => {
            const sample = block.firstSample + row;
            const { time, states } = sampleOf(await wholeBlock(block), row);
            let extra = null;
            for (const frame of extraFrames) {
                if (sample < frame.firstSample || sample >= frame.firstSample + frame.count) continue;
                extra = structuredClone((await extrasOf(frame)).get(sample) ?? extra);
            }
            return {
                ...(extra ?? { providerStates: [] }),
                uuid: checkpointUuid(header.runUuid, sample), time, states,
                solver: { ...(extra?.solver ?? { version: 1 }), kind: extra?.solver.kind || header.solverKind }
            };
        };

        // A stream's samples a column at a time, and, where its summaries have them, in stretches, for readSeriesFrom.
        const sourceOf = ({ blocks, summaries }) => {
            // The number of the first sample at or after a time, or past it with `after`.
            const sampleAt = async (time, after = false) => {
                const counting = after ? countUpTo : countBefore;
                for (const block of blocks) {
                    if (after ? block.endTime <= time : block.endTime < time) continue;
                    return block.firstSample + counting(await blockColumn(block, -1), time, (at) => at);
                }
                return sampleCountOf(blocks);
            };

            // The run's samples a column at a time, and, where the summaries have them, in stretches, for readSeries.
            const source = {
                sampleAt,
                async columns(columns, from, to, visit) {
                    for (const block of blocks) {
                        const low = Math.max(from, block.firstSample);
                        const high = Math.min(to, block.firstSample + block.count);
                        if (low >= high) continue;
                        await giveWay();
                        const times = await blockColumn(block, -1);
                        for (const [place, column] of columns.entries()) {
                            const values = await blockColumn(block, column);
                            for (let sample = low; sample < high; sample += 1) visit(place, sample, times[sample - block.firstSample], values[sample - block.firstSample]);
                        }
                    }
                },
                // As many groups of a summary as make up the samples asked for, of the highest level that does not make the stretches much longer.
                stretchOf(each) {
                    let size = 1;
                    for (let level = 1; summaries[level]?.length && 4 * groupSize ** level <= each; level += 1) size = groupSize ** level;
                    return Math.ceil(each / size) * size;
                },
                // From the summaries of the highest level whose groups fall whole into the stretches, and the samples themselves where there
                // are none.
                async stretches(columns, from, to, each, take) {
                    let level = 0;
                    while (each % groupSize ** (level + 1) === 0 && summaries[level + 1]?.length) level += 1;
                    const size = groupSize ** level;
                    const takeSamples = (low, high) => source.columns(columns, low, high, (place, sample, time, value) => take(place, sample, time, time, value, value));
                    let at = from;
                    for (const frame of level ? summaries[level] : []) {
                        if (frame.firstSample >= to) break;
                        if (frame.firstSample + frame.count <= at) continue;
                        const groups = frame.count / size;
                        const firstGroup = Math.max(0, Math.ceil((at - frame.firstSample) / size));
                        const lastGroup = Math.min(groups, Math.floor((to - frame.firstSample) / size));
                        if (firstGroup >= lastGroup) continue;
                        await takeSamples(at, frame.firstSample + firstGroup * size);
                        await giveWay();
                        const part = (number, key) => cached(`${frame.offset}:${key}`, groups, frame.dataOffset + 8 * groups * number);
                        const [starts, ends] = [await part(0, 's'), await part(1, 'e')];
                        for (const [place, column] of columns.entries()) {
                            const [low, high] = [await part(2 + 2 * column, `l${column}`), await part(3 + 2 * column, `h${column}`)];
                            for (let group = firstGroup; group < lastGroup; group += 1) take(place, frame.firstSample + group * size, starts[group], ends[group], low[group], high[group]);
                        }
                        at = frame.firstSample + lastGroup * size;
                    }
                    await takeSamples(at, to);
                }
            };
            return source;
        };
        const source = sourceOf(tableOf(0));
        const { sampleAt } = source;
        const reader = {
            stateIds: [...header.stateIds],
            streams: header.streams,
            // Another stream's columns (or only some of them), drawn as a run's signals are; and what it covers.
            readStream(id, options, only = null) {
                const stream = header.streams.find((candidate) => candidate.id === id);
                if (!stream) return Promise.resolve([]);
                const columns = stream.columns.map((_, column) => column);
                return readSeriesFrom(sourceOf(tableOf(id)), columns, only ?? columns, options);
            },
            describeStream(id) {
                const { blocks } = tableOf(id);
                return { sampleCount: sampleCountOf(blocks), startTime: blocks[0]?.startTime ?? null, endTime: blocks.at(-1)?.endTime ?? null };
            },
            get complete() { return complete; },
            get endTime() { return blocks.at(-1)?.endTime ?? null; },
            get metadata() {
                return {
                    ...note.metadata,
                    sampleCount: sampleCount(),
                    samples: [],
                    ...(header.parts.length ? { parts: header.parts } : {}),
                    stabilityFindings: note.stabilityFindings,
                    interventions: note.interventions,
                    checkpoints: lastCheckpoint ? [lastCheckpoint] : []
                };
            },
            // Takes in what has been written since.
            refresh() {
                refreshing ??= takeNew().finally(() => { refreshing = null; });
                return refreshing;
            },
            async readSamples({ startTime = -Infinity, endTime = Infinity, maximumSamples = Infinity } = {}) {
                const from = await sampleAt(startTime);
                const matching = await sampleAt(endTime, true) - from;
                if (matching <= 0) return [];
                const retained = Number.isFinite(maximumSamples) ? Math.min(matching, Math.max(1, Math.floor(maximumSamples))) : matching;
                const wanted = retained === matching ? null : retained === 1 ? [0] : Array.from({ length: retained }, (_, index) => Math.round(index * (matching - 1) / (retained - 1)));
                const samples = [];
                let next = 0;
                for (const block of blocks) {
                    const low = Math.max(from, block.firstSample);
                    const high = Math.min(from + matching, block.firstSample + block.count);
                    if (low >= high || (wanted && (next >= wanted.length || from + wanted[next] >= high))) continue;
                    const whole = await wholeBlock(block);
                    if (wanted) for (; next < wanted.length && from + wanted[next] < high; next += 1) samples.push(sampleOf(whole, from + wanted[next] - block.firstSample));
                    else for (let sample = low; sample < high; sample += 1) samples.push(sampleOf(whole, sample - block.firstSample));
                }
                return samples;
            },
            async readNearestSample(time) {
                if (!blocks.length) return null;
                const block = blocks.reduce((closest, candidate) => (distance(candidate, time) < distance(closest, time) ? candidate : closest));
                const whole = await wholeBlock(block);
                return sampleOf(whole, nearestRow(whole.times, time));
            },
            // The checkpoint nearest a time (the earlier of two as near), as a startCheckpoint takes it; null with none. With `atOrBefore`,
            // the last at or before it (the nearest when there is none so early), as src/indexedResultReader.mjs reads it.
            async readCheckpoint(time, { atOrBefore = false } = {}) {
                let best = null;
                const at = time === Infinity ? blocks.at(-1)?.endTime ?? 0 : time;
                if (atOrBefore) {
                    for (const block of [...blocks].sort((a, b) => a.firstSample - b.firstSample)) {
                        if (block.startTime > at + 1e-9) break;
                        const without = await withoutCheckpoint(block);
                        const times = await blockColumn(block, -1);
                        for (let row = 0; row < times.length; row += 1) {
                            if (!without.has(row) && times[row] <= at + 1e-9 && (!best || times[row] >= best.time)) best = { block, row, time: times[row] };
                        }
                    }
                    if (best) return checkpointOf(best.block, best.row);
                }
                for (const block of [...blocks].sort((a, b) => distance(a, at) - distance(b, at) || a.firstSample - b.firstSample)) {
                    if (best && distance(block, at) > best.off) break;
                    const without = await withoutCheckpoint(block);
                    const times = await blockColumn(block, -1);
                    for (let row = 0; row < times.length; row += 1) {
                        const off = Math.abs(times[row] - at);
                        if (!without.has(row) && (!best || off < best.off || (off === best.off && times[row] < best.time))) best = { block, row, off, time: times[row] };
                    }
                }
                return best ? checkpointOf(best.block, best.row) : null;
            },
            // A signal, or several, drawn with so many points (src/resultSeries.mjs).
            readSeries: (signalIds, options) => readSeriesFrom(source, header.stateIds.map(Number), signalIds, options),
            // Streams state columns in bounded-size batches for comparison.
            seriesBatches: (signalIds, options) => seriesBatches(source, header.stateIds.map(Number), signalIds, options),
            // A recorded part's, by its place in `parts`.
            readPartSeries: (parts, options) => readSeriesFrom(source, header.parts.map((_, part) => part), parts, options, stateCount),
            // One column's stretches of so many samples, as they are drawn: { times, endTimes, low, high }.
            async readStretches(column, each, { startTime = -Infinity, endTime = Infinity } = {}) {
                const from = await sampleAt(startTime);
                const envelope = envelopeOf(each);
                await source.stretches([column], from, await sampleAt(endTime, true), each, (_place, ...stretch) => envelope.take(...stretch));
                return envelope.result;
            },
            async close() {
                cache.release(owner);
                extraCache.clear();
                await handle.close();
            }
        };
        // (One at a time: two would take in the same frames.)
        let refreshing = null;
        const takeNew = async () => {
            if (complete) return;
            await scan();
            lastCheckpoint = await reader.readCheckpoint(Infinity);
        };
        let lastCheckpoint = await reader.readCheckpoint(Infinity);
        return reader;
    } catch (error) {
        await handle.close().catch(() => {});
        throw error;
    }
}
