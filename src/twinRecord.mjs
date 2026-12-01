/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin's record (docs/proposals/twinFollowedStates.md, "Where the data lives"): its readings and its model's line, written by the
// twin's engine as the twin runs (docs/resultFileFormat.md, Version 3) and read back for what is drawn, so that neither the twin nor its
// window holds them. An engine has a file of its own, and a twin's engine is started again (a refit, a change to the model, a failure): the
// record is all its files, read as one.
//
// What the engine has not said is in its file is kept here until it does, and given to the engine after it when one dies. Readings that
// come out of order (late, or corrected) are kept here as well, and take their place in what is read.

import { stat } from 'node:fs/promises';
import { openGrowingResult } from './growingResultReader.mjs';

const modelStream = 1;
const moveStream = 2;
const firstReadingStream = 3;
// How long what is recorded may be only in the engine: so many moves (a recording played fast makes many in a moment), or milliseconds.
const flushMoves = 16;
const flushEvery = 20000;
const mostInCommand = 4000; // samples
const mostCorrections = 20000;

export class TwinRecord {
    #base;
    #cache;
    #onFailure;
    #names = []; // a reading's signals, by stream from firstReadingStream
    #kept = { pending: [], unsure: [] }; // the moves not yet given to the engine, and those since it last said all was in its file
    #files = []; // { path, reader }
    #pending = new Map(); // signal -> [{ time, value }] not yet given to the engine
    #unsure = new Map(); // signal -> those given since the engine last said all was in its file
    #last = new Map(); // signal -> the time of the last in order
    #corrections = new Map(); // signal -> Map(time -> value, or null for one taken back)
    #flushedAt = performance.now();
    #moves = 0;
    #failed = null;
    #stateIds = [];
    #active = false;

    // `base`: where its files go, each with its number and .kjr after it. `signals`: whose readings are recorded. `onFailure`: told once,
    // in words, when it cannot go on; the twin runs on without it.
    constructor({ base, signals, cache, onFailure = null }) {
        this.#base = base;
        this.#names = [...signals];
        this.#cache = cache;
        this.#onFailure = onFailure;
        for (const name of signals) for (const kept of [this.#pending, this.#unsure]) kept.set(name, []);
    }

    get paths() { return this.#files.map(({ path }) => path); }

    get failed() { return this.#failed; }

    // The stream an advance's samples go to, or 0 while there is no record.
    get stream() { return this.#active && !this.#failed ? modelStream : 0; }

    #fail(message) {
        if (this.#failed) return;
        this.#failed = message;
        this.#active = false;
        for (const kept of [this.#pending, this.#unsure]) for (const name of this.#names) kept.set(name, []);
        this.#corrections.clear();
        this.#kept = { pending: [], unsure: [] };
        this.#onFailure?.(message);
    }

    // A new engine, and the states it reports, in order: its file is started, and what the one before it may not have written is given again.
    async begin(engine, stateIds, outputs = []) {
        if (this.#failed || !engine.features?.includes('record')) return;
        this.#stateIds = [...stateIds];
        for (const [name, readings] of this.#unsure) {
            if (readings.length) this.#pending.set(name, [...readings, ...this.#pending.get(name)]);
            this.#unsure.set(name, []);
        }
        // (A move is of the engine it was made on: those of a model since changed have other states.)
        this.#kept = { pending: [...this.#kept.unsure, ...this.#kept.pending].filter(({ states }) => states === engine.stateIds.length), unsure: [] };
        const path = `${this.#base}.${this.#files.length + 1}.kjr`;
        const [answer] = await engine.send([{
            type: 'startRecord', path,
            streams: [
                { id: modelStream, name: 'model', columns: stateIds },
                { id: moveStream, name: 'moves', columns: ['index', 'now', ...outputs.map((signal) => `applied ${signal}`), ...engine.stateIds] },
                ...this.#names.map((name, index) => ({ id: index + firstReadingStream, name, columns: ['value'] }))
            ]
        }]);
        if (!answer.ok) {
            this.#fail(answer.message);
            return;
        }
        this.#files.push({ path, reader: null, stateIds: [...stateIds], outputs: [...outputs] });
        this.#active = true;
    }

    // A reading as the twin took it, in the twin's time: good, or no longer good. `known` is whether the twin had a good one at that time.
    add(signal, time, value, good, known) {
        if (!this.#pending.has(signal) || this.#failed) return;
        const last = this.#last.get(signal) ?? -Infinity;
        if (time > last) {
            if (!good) return;
            this.#last.set(signal, time);
            this.#pending.get(signal).push({ time, value });
            return;
        }
        if (!good && !known) return;
        if (!this.#corrections.has(signal)) this.#corrections.set(signal, new Map());
        const corrections = this.#corrections.get(signal);
        corrections.set(time, good ? value : null);
        if (corrections.size > mostCorrections) corrections.delete(corrections.keys().next().value);
    }

    // A move made: where it started from, what it set there of each measured signal (null where nothing), and the whole state it started with.
    addMove({ index, anchor, now, applied, values }) {
        if (!this.#active || this.#failed) return;
        this.#kept.pending.push({ time: anchor, states: values.length, row: [index, now, ...applied.map((value) => value ?? NaN), ...values] });
    }

    // Gives the engine what there is for it. Never rejects: a record that cannot go on ends, and the twin does not.
    async write(engine, { flush = this.#moves + 1 >= flushMoves || performance.now() - this.#flushedAt > flushEvery } = {}) {
        if (!this.#active || this.#failed) return;
        this.#moves = flush ? 0 : this.#moves + 1;
        const commands = [];
        const given = [];
        for (const [index, name] of this.#names.entries()) {
            const readings = this.#pending.get(name);
            if (!readings.length) continue;
            this.#pending.set(name, []);
            given.push([name, readings]);
            for (let from = 0; from < readings.length; from += mostInCommand) {
                const part = readings.slice(from, from + mostInCommand);
                commands.push({ type: 'recordSamples', stream: index + firstReadingStream, times: part.map(({ time }) => time), values: part.map(({ value }) => value) });
            }
        }
        for (const [name, readings] of given) this.#unsure.get(name).push(...readings);
        for (const move of this.#kept.pending) commands.push({ type: 'recordSamples', stream: moveStream, times: [move.time], values: move.row });
        this.#kept.unsure.push(...this.#kept.pending);
        this.#kept.pending = [];
        if (flush) commands.push({ type: 'flushRecord' });
        if (!commands.length) return;
        try {
            const failed = (await engine.send(commands)).find((answer) => !answer.ok);
            if (failed) {
                this.#fail(failed.message);
                return;
            }
        } catch {
            return; // The engine has gone: what it was given is kept for the next one.
        }
        if (!flush) return;
        this.#flushedAt = performance.now();
        // All it had been given by then is in its file. (Nothing else is given while this waits.)
        for (const name of this.#names) this.#unsure.set(name, []);
        this.#kept.unsure = [];
    }

    async #open(file) {
        if (!file.reader) file.reader = await openGrowingResult(file.path, { cache: this.#cache });
        else if (!file.reader.complete) await file.reader.refresh();
        return file.reader;
    }

    // Each name's samples, as [{ time, value }], between two times, with at most so many points (src/resultSeries.mjs): a signal's readings,
    // or, named `model:<state id>`, the model's line.
    async readSeries(names, { startTime = -Infinity, endTime = Infinity, maxPoints = 4000 } = {}) {
        const answer = names.map(() => []);
        for (const file of this.#files) {
            let reader;
            try {
                reader = await this.#open(file);
            } catch {
                continue; // Nothing of it is there to read yet, or any more.
            }
            for (const [place, name] of names.entries()) {
                const state = /^model:(\d+)$/.exec(name);
                const stream = state ? modelStream : this.#names.indexOf(name) + firstReadingStream;
                const column = state ? file.stateIds.findIndex((id) => Number(id) === Number(state[1])) : 0;
                if (column < 0 || stream < 1 || (!state && !this.#names.includes(name))) continue;
                const { startTime: first, endTime: last } = reader.describeStream(stream);
                if (first === null || first > endTime || last < startTime) continue;
                const series = await reader.readStream(stream, { startTime, endTime, maxPoints }, [column]);
                // What an engine recorded again for the one before it is taken once.
                const after = answer[place].at(-1)?.time ?? -Infinity;
                for (const sample of series[0]?.samples ?? []) if (sample.time > after) answer[place].push(sample);
            }
        }
        for (const [place, name] of names.entries()) {
            // What has not reached the file.
            const last = answer[place].at(-1)?.time ?? -Infinity;
            for (const { time, value } of [...(this.#unsure.get(name) ?? []), ...(this.#pending.get(name) ?? [])]) {
                if (time > last && time >= startTime && time <= endTime && time > (answer[place].at(-1)?.time ?? -Infinity)) answer[place].push({ time, value });
            }
            const corrections = [...(this.#corrections.get(name) ?? [])].filter(([time]) => time >= startTime && time <= endTime);
            if (corrections.length) {
                const times = new Set(corrections.map(([time]) => time));
                answer[place] = [...answer[place].filter(({ time }) => !times.has(time)), ...corrections.filter(([, value]) => value !== null).map(([time, value]) => ({ time, value }))]
                    .sort((a, b) => a.time - b.time);
            }
        }
        return names.map((name, place) => ({ name, samples: answer[place] }));
    }

    // The moves that started between two times, in order, each once, as addMove was given them.
    async readMoves({ startTime = -Infinity, endTime = Infinity } = {}) {
        const moves = new Map();
        const take = (time, row, outputs) => moves.set(row[0], {
            index: row[0], anchor: time, now: row[1],
            applied: outputs.map((_, place) => (Number.isNaN(row[2 + place]) ? null : row[2 + place])), values: row.slice(2 + outputs.length)
        });
        for (const file of this.#files) {
            const reader = await this.#open(file);
            const { startTime: first, endTime: last } = reader.describeStream(moveStream);
            if (first === null || first > endTime || last < startTime) continue;
            const columns = await reader.readStream(moveStream, { startTime, endTime, maxPoints: Infinity });
            columns[0].samples.forEach(({ time }, place) => take(time, columns.map(({ samples }) => samples[place].value), file.outputs));
        }
        const outputs = this.#files.at(-1)?.outputs ?? [];
        for (const { time, row } of [...this.#kept.unsure, ...this.#kept.pending]) if (time >= startTime && time <= endTime) take(time, row, outputs);
        return [...moves.values()].sort((a, b) => a.anchor - b.anchor);
    }

    // How large it is on the disk, in bytes.
    async size() {
        let bytes = 0;
        for (const { path } of this.#files) bytes += (await stat(path).catch(() => ({ size: 0 }))).size;
        return bytes;
    }

    async close() {
        this.#active = false;
        for (const file of this.#files) {
            await file.reader?.close().catch(() => {});
            file.reader = null;
        }
    }
}
