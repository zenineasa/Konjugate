/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A result written as it grows (docs/resultFileFormat.md, Version 3), read from its file: whether it is finished, still growing or was
// cut short. It answers what src/indexedResultReader.mjs does for a result of version 2, and reads one signal without the others, thinned
// to the lowest and highest of each stretch. Where the frames are is kept; numbers are read as they are asked for.

import { open } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { decodeResultCheckpointExtras, decodeResultFrameIndex, decodeResultNote, decodeResultRunHeader } from './engineProtocol.mjs';
import { countBefore, countUpTo } from './readingSeries.mjs';
import { nearestResultSample } from './resultSession.mjs';

const frameHeaderLength = 12;
const groupSize = 16;
const cachedColumnBytes = 64 * 1024 * 1024;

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

export async function openGrowingResult(path) {
    const handle = await open(path, 'r');
    const readUpTo = async (length, position) => {
        const buffer = Buffer.allocUnsafe(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        return buffer.subarray(0, bytesRead);
    };
    const readExactly = async (length, position) => {
        const buffer = await readUpTo(length, position);
        if (buffer.length !== length) throw new Error('The KJR result file is truncated.');
        return buffer;
    };
    // A frame whole, its checksum right; null where the file has none (cut short, still being written, or spoiled).
    const readFrame = async (position) => {
        const head = await readUpTo(frameHeaderLength, position);
        if (head.length < frameHeaderLength || !'HBTSCNI'.includes(String.fromCharCode(head[0])) || head[0] === 0) return null;
        const payload = await readUpTo(head.readUInt32LE(4), position + frameHeaderLength);
        if (payload.length !== head.readUInt32LE(4) || crc32(payload, crc32(head.subarray(0, 8))) !== head.readUInt32LE(8)) return null;
        return { kind: String.fromCharCode(head[0]), payload };
    };
    try {
        if ((await readUpTo(4, 0)).toString('latin1') !== 'KJR\x03') throw new Error('Unsupported KJR result format.');
        const first = await readFrame(4);
        if (first?.kind !== 'H') throw new Error('The KJR result has a header that cannot be read.');
        const header = decodeResultRunHeader(first.payload);
        if (header.resultVersion !== 3) throw new Error(`Unsupported KJR result version ${header.resultVersion}.`);
        const stateCount = header.stateIds.length;
        const columnCount = stateCount + header.parts.length;

        // Where everything is: the blocks in order (a whole block in place of the parts of it), the checkpoints' extras and the summaries,
        // the last of these by level, and the last note.
        const blocks = [];
        const extraFrames = [];
        const summaries = []; // by level, from 1: frames in order
        let note = { metadata: null, stabilityFindings: [], interventions: [] };
        let position = 4 + frameHeaderLength + first.payload.length;
        let complete = false;
        const takeAll = async (frames) => {
            const notes = frames.filter((frame) => frame.kind === 'N');
            for (const frame of frames) {
                if (frame.kind === 'B' || frame.kind === 'T') {
                    while (blocks.length && blocks.at(-1).firstSample >= frame.firstSample) blocks.pop();
                    blocks.push(frame);
                } else if (frame.kind === 'C') extraFrames.push(frame);
                else if (frame.kind === 'S') (summaries[frame.level] ??= []).push(frame);
            }
            if (notes.length) note = decodeResultNote((await readFrame(notes.at(-1).offset)).payload);
        };
        // What an index says of a frame, read from the frame itself.
        const described = ({ kind, payload }, offset) => {
            const frame = { kind, offset, length: payload.length, firstSample: 0, count: 0, startTime: 0, endTime: 0, dataOffset: 0, level: 0 };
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

        const sampleCount = () => (blocks.length ? blocks.at(-1).firstSample + blocks.at(-1).count : 0);
        const columnCache = new Map(); // a frame's offset and a column -> its numbers, the least recently used first
        let cachedBytes = 0;
        const cached = async (key, length, offset) => {
            const found = columnCache.get(key);
            if (found) {
                columnCache.delete(key);
                columnCache.set(key, found);
                diagnostics.cacheHits += 1;
                return found;
            }
            const values = doubles(await readExactly(8 * length, offset));
            diagnostics.columnReads += 1;
            columnCache.set(key, values);
            cachedBytes += values.byteLength;
            for (const [oldest, old] of columnCache) {
                if (cachedBytes <= cachedColumnBytes || oldest === key) break;
                columnCache.delete(oldest);
                cachedBytes -= old.byteLength;
            }
            return values;
        };
        const diagnostics = { columnReads: 0, cacheHits: 0 };
        // A block's times (column -1) or one of its columns.
        const blockColumn = (block, column) => cached(`${block.offset}:${column}`, block.count, block.dataOffset + 8 * block.count * (column + 1));
        const samplesOf = async (block) => {
            const times = await blockColumn(block, -1);
            const all = doubles(await readExactly(8 * block.count * columnCount, block.dataOffset + 8 * block.count));
            const value = (column, row) => all[column * block.count + row];
            return Array.from(times, (time, row) => ({
                time,
                states: header.stateIds.map((stateId, state) => ({ stateId, value: value(state, row) })),
                ...(header.parts.length ? { parts: header.parts.map((_, part) => value(stateCount + part, row)) } : {})
            }));
        };
        const blockCache = new Map();
        const readBlock = async (block) => {
            const found = blockCache.get(block.offset);
            if (found) {
                blockCache.delete(block.offset);
                blockCache.set(block.offset, found);
                return found;
            }
            const samples = await samplesOf(block);
            blockCache.set(block.offset, samples);
            if (blockCache.size > 4) blockCache.delete(blockCache.keys().next().value);
            return samples;
        };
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
            const { time, states } = (await readBlock(block))[row];
            let extra = null;
            for (const frame of extraFrames) {
                if (sample < frame.firstSample || sample >= frame.firstSample + frame.count) continue;
                extra = structuredClone((await extrasOf(frame)).get(sample) ?? extra);
            }
            return {
                ...(extra ?? { providerStates: [] }),
                uuid: checkpointUuid(header.runUuid, sample), time, states: structuredClone(states),
                solver: { ...(extra?.solver ?? { version: 1 }), kind: extra?.solver.kind || header.solverKind }
            };
        };

        // The samples of [from, to) as numbers of one column, with their times.
        const columnStretch = async (column, from, to) => {
            const parts = [];
            for (const block of blocks) {
                const low = Math.max(from, block.firstSample);
                const high = Math.min(to, block.firstSample + block.count);
                if (low >= high) continue;
                const [times, values] = [await blockColumn(block, -1), await blockColumn(block, column)];
                parts.push([times.subarray(low - block.firstSample, high - block.firstSample), values.subarray(low - block.firstSample, high - block.firstSample)]);
            }
            return parts;
        };
        // The number of the first sample at or after a time, or past it with `after`.
        const sampleAt = async (time, after = false) => {
            const counting = after ? countUpTo : countBefore;
            for (const block of blocks) {
                if (after ? block.endTime <= time : block.endTime < time) continue;
                return block.firstSample + counting(await blockColumn(block, -1), time, (at) => at);
            }
            return sampleCount();
        };

        const reader = {
            stateIds: [...header.stateIds],
            get complete() { return complete; },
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
            async refresh() {
                if (complete) return;
                await scan();
                lastCheckpoint = await reader.readCheckpoint(Infinity);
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
                    const all = await readBlock(block);
                    if (!wanted) samples.push(...all.slice(low - block.firstSample, high - block.firstSample));
                    else for (; next < wanted.length && from + wanted[next] < high; next += 1) samples.push(all[from + wanted[next] - block.firstSample]);
                }
                return samples;
            },
            async readNearestSample(time) {
                if (!blocks.length) return null;
                const block = blocks.reduce((closest, candidate) => (distance(candidate, time) < distance(closest, time) ? candidate : closest));
                return nearestResultSample({ samples: await readBlock(block) }, time);
            },
            // The checkpoint nearest a time (the earlier of two as near), as a startCheckpoint takes it; null with none.
            async readCheckpoint(time) {
                let best = null;
                const at = time === Infinity ? blocks.at(-1)?.endTime ?? 0 : time;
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
            // One signal from a time to another, at about so many points: { times, values } of the samples themselves when there are no
            // more than that, and otherwise { times, endTimes, low, high }, each the lowest and highest of a stretch of them, so that
            // nothing between two points is missed. `column` is a state's place in stateIds, or a part's after them.
            async readColumn(column, { startTime = -Infinity, endTime = Infinity, points = 2000 } = {}) {
                const from = await sampleAt(startTime);
                const to = await sampleAt(endTime, true);
                const count = Math.max(0, to - from);
                if (count <= points) {
                    const parts = await columnStretch(column, from, to);
                    return { times: parts.flatMap(([times]) => [...times]), values: parts.flatMap(([, values]) => [...values]) };
                }
                // The highest level whose stretches are no longer than a point's, and as many of them to a point as it takes.
                const each = count / points;
                let level = 0;
                while (groupSize ** (level + 1) <= each && summaries[level + 1]?.length) level += 1;
                const size = groupSize ** level;
                const merged = Math.max(1, Math.ceil(each / size)) * size;
                const result = { times: [], endTimes: [], low: [], high: [] };
                let filling = -1;
                const take = (sample, start, end, low, high) => {
                    const point = Math.floor((sample - from) / merged);
                    if (point !== filling) {
                        filling = point;
                        result.times.push(start);
                        result.endTimes.push(end);
                        result.low.push(low);
                        result.high.push(high);
                        return;
                    }
                    const last = result.low.length - 1;
                    result.endTimes[last] = end;
                    if (low < result.low[last] || Number.isNaN(result.low[last])) result.low[last] = low;
                    if (high > result.high[last] || Number.isNaN(result.high[last])) result.high[last] = high;
                };
                let at = from;
                const takeSamples = async (until) => {
                    for (const [times, values] of await columnStretch(column, at, until)) for (let row = 0; row < times.length; row += 1) take(at++, times[row], times[row], values[row], values[row]);
                };
                for (const frame of level ? summaries[level] : []) {
                    if (frame.firstSample >= to) break;
                    if (frame.firstSample + frame.count <= at) continue;
                    const groups = frame.count / size;
                    const firstGroup = Math.max(0, Math.ceil((at - frame.firstSample) / size));
                    const lastGroup = Math.min(groups, Math.floor((to - frame.firstSample) / size));
                    if (firstGroup >= lastGroup) continue;
                    await takeSamples(frame.firstSample + firstGroup * size);
                    const part = (number, key) => cached(`${frame.offset}:${key}`, groups, frame.dataOffset + 8 * groups * number);
                    const [starts, ends, low, high] = [await part(0, 's'), await part(1, 'e'), await part(2 + 2 * column, `l${column}`), await part(3 + 2 * column, `h${column}`)];
                    for (let group = firstGroup; group < lastGroup; group += 1) take(frame.firstSample + group * size, starts[group], ends[group], low[group], high[group]);
                    at = frame.firstSample + lastGroup * size;
                }
                await takeSamples(to);
                return result;
            },
            diagnostics: () => ({ ...diagnostics, cachedColumns: columnCache.size, cachedBytes }),
            async close() {
                columnCache.clear();
                blockCache.clear();
                extraCache.clear();
                await handle.close();
            }
        };
        let lastCheckpoint = await reader.readCheckpoint(Infinity);
        return reader;
    } catch (error) {
        await handle.close().catch(() => {});
        throw error;
    }
}
