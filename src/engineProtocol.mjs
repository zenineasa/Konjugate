/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Deliberately Buffer-free (Uint8Array/DataView/TextDecoder only), unlike a first pass at this
// file that leaned on Node's Buffer global throughout. That worked for years because every real
// caller happened to hand this Buffer instances (Node's own fs/child_process APIs, or Electron's
// renderer, which polyfills a minimal Buffer global even under contextIsolation) -- but Buffer
// does not exist in a real browser tab at all, which is exactly the environment
// docs/proposals/webEdition.md's src/webEngineAdapter.mjs needs this module to work in, and where
// this was actually caught (decodeResultFile crashing on a plain Uint8Array from a WASM module's
// virtual filesystem, no Buffer in sight). Every function below now accepts and returns plain
// Uint8Array, which Buffer instances already satisfy (Buffer extends Uint8Array), so nothing about
// the existing Node-side callers changes.

import { scheduleModeNumbers, waveformProblem, waveformShapes } from './parameterSchedule.mjs';

function concatBytes(arrays) {
    const length = arrays.reduce((total, array) => total + array.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    for (const array of arrays) {
        result.set(array, offset);
        offset += array.length;
    }
    return result;
}

function equalBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
    return true;
}

// bytes/offset rather than an instance method (Buffer's own readDoubleLE/readUInt32BE shape) since
// plain Uint8Array has no such methods -- DataView needs bytes.buffer plus bytes' OWN byteOffset
// (not 0) since bytes may itself be a subarray view into a larger underlying ArrayBuffer.
function readDoubleLE(bytes, offset = 0) {
    return new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getFloat64(0, true);
}

function writeDoubleLE(bytes, offset, value) {
    new DataView(bytes.buffer, bytes.byteOffset + offset, 8).setFloat64(0, value, true);
}

function readUInt32BE(bytes, offset = 0) {
    return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
}

function writeUInt32BE(bytes, offset, value) {
    new DataView(bytes.buffer, bytes.byteOffset + offset, 4).setUint32(0, value, false);
}

function decodeUtf8(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
}

const base64Codes = new TextEncoder().encode('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/');
const base64Padding = 0x3d; // '='
const asciiDecoder = new TextDecoder('ascii');
// providerStates' payload and a checkpoint's solver state are deliberately base64 (see decodeResultHeaderPayload's own comment
// below for why) -- btoa() only accepts a string, not raw bytes, so this encodes directly instead. The characters are written into
// one array and made into a string once: a string built a character at a time is kept by V8 as a rope of one-character pieces,
// about 32 bytes of memory per character, which made a decoded result's checkpoints some thirty times their size
// (docs/proposals/largerProjects.md, recommendation 13).
function encodeBase64(bytes) {
    const characters = new Uint8Array(Math.ceil(bytes.length / 3) * 4);
    let written = 0;
    for (let index = 0; index < bytes.length; index += 3) {
        const byte0 = bytes[index];
        const byte1 = index + 1 < bytes.length ? bytes[index + 1] : undefined;
        const byte2 = index + 2 < bytes.length ? bytes[index + 2] : undefined;
        characters[written++] = base64Codes[byte0 >> 2];
        characters[written++] = base64Codes[((byte0 & 0x03) << 4) | (byte1 === undefined ? 0 : byte1 >> 4)];
        characters[written++] = byte1 === undefined ? base64Padding : base64Codes[((byte1 & 0x0f) << 2) | (byte2 === undefined ? 0 : byte2 >> 6)];
        characters[written++] = byte2 === undefined ? base64Padding : base64Codes[byte2 & 0x3f];
    }
    return asciiDecoder.decode(characters);
}

function readVarint(buffer, offset) {
    let value = 0;
    let shift = 0;
    while (offset < buffer.length && shift <= 49) {
        const byte = buffer[offset++];
        value += (byte & 0x7f) * 2 ** shift;
        if (!(byte & 0x80)) return { value, offset };
        shift += 7;
    }
    throw new Error('Invalid Protobuf varint.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
}

function encodeVarint(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('A Protobuf varint must be a non-negative safe integer.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    const bytes = [];
    do {
        const byte = value % 128;
        value = Math.floor(value / 128);
        bytes.push(byte | (value ? 0x80 : 0));
    } while (value);
    return new Uint8Array(bytes);
}

function encodedField(number, wireType, payload) {
    return concatBytes([encodeVarint(number * 8 + wireType), payload]);
}

function encodedMessageField(number, payload) {
    return encodedField(number, 2, concatBytes([encodeVarint(payload.length), payload]));
}

function encodedDoubleField(number, value) {
    if (!Number.isFinite(value)) throw new Error('A Protobuf double must be finite.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    const payload = new Uint8Array(8);
    writeDoubleLE(payload, 0, value);
    return encodedField(number, 1, payload);
}

export function encodeEngineCommand(sequence, command) {
    if (!Number.isSafeInteger(sequence) || sequence <= 0) throw new Error('Engine command sequences must be positive safe integers.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    let payload;
    let payloadField;
    if (command.type === 'setPacing') {
        const modes = { fastest: 1, realTime: 2, limitedRatio: 3 };
        const mode = modes[command.pacing?.mode];
        if (!mode) throw new Error('Unsupported simulation pacing mode.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        const ratio = command.pacing.mode === 'realTime' ? 1 : Number(command.pacing.simulationSecondsPerWallSecond ?? 1);
        if (!(ratio > 0) || !Number.isFinite(ratio)) throw new Error('Simulation pacing requires a finite positive ratio.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        payload = concatBytes([
            encodedField(1, 0, encodeVarint(mode)),
            encodedDoubleField(2, ratio)
        ]);
        payloadField = 3;
    } else if (command.type === 'setRunState') {
        const states = { running: 1, paused: 2, stopped: 3 };
        const state = states[command.state];
        if (!state) throw new Error('Unsupported execution state.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        payload = encodedField(1, 0, encodeVarint(state));
        payloadField = 4;
    } else if (command.type === 'setParameterValue') {
        if (!Number.isSafeInteger(command.parameterId) || command.parameterId <= 0) {
            throw new Error('A live parameter requires a positive safe integer identifier.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
        payload = concatBytes([
            encodedField(1, 0, encodeVarint(command.parameterId)),
            encodedDoubleField(2, Number(command.value))
        ]);
        payloadField = 5;
    } else if (command.type === 'scheduleParameterValue') {
        if (!Number.isSafeInteger(command.parameterId) || command.parameterId <= 0) {
            throw new Error('A parameter schedule requires a positive safe integer identifier.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
        const mode = scheduleModeNumbers[command.mode];
        if (!mode) throw new Error('Unsupported parameter schedule mode.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        const waveform = command.mode === 'waveform' ? command.waveform : null;
        if (command.mode === 'waveform') {
            const problem = waveformProblem(waveform);
            if (problem) throw new Error(problem);
        }
        const samples = command.mode === 'piecewise' ? (command.samples ?? []) : [];
        if (command.mode === 'piecewise' && samples.length < 2) {
            throw new Error('A piecewise parameter schedule requires at least two samples.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
        payload = concatBytes([
            encodedField(1, 0, encodeVarint(command.parameterId)),
            encodedField(2, 0, encodeVarint(mode)),
            encodedDoubleField(3, Number(command.startTime ?? 0)),
            encodedDoubleField(4, Number(command.duration ?? 0)),
            encodedDoubleField(5, Number(command.targetValue ?? 0)),
            encodedDoubleField(6, Number(command.baseValue ?? 0)),
            ...samples.map((sample) => encodedMessageField(7, concatBytes([
                encodedDoubleField(1, Number(sample.time)),
                encodedDoubleField(2, Number(sample.value))
            ]))),
            ...(waveform ? [
                encodedField(8, 0, encodeVarint(waveformShapes[waveform.shape].number)),
                encodedDoubleField(9, waveform.amplitude),
                encodedDoubleField(10, waveform.frequency),
                encodedDoubleField(11, waveform.phaseDegrees ?? 0),
                encodedDoubleField(12, waveform.dutyCycle ?? 0),
                encodedField(13, 0, encodeVarint(waveform.seed ?? 0))
            ] : [])
        ]);
        payloadField = 6;
    } else if (command.type === 'advanceTo') {
        payload = concatBytes([encodedDoubleField(1, Number(command.time)), ...(command.takeCheckpoints ? [encodedField(2, 0, encodeVarint(1))] : []),
            ...(command.recordStream ? [encodedField(3, 0, encodeVarint(command.recordStream))] : [])]);
        payloadField = 7;
    } else if (command.type === 'appendInputSamples') {
        if (!Number.isSafeInteger(command.parameterId) || command.parameterId <= 0) throw new Error('An input requires a positive safe integer parameter identifier.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        payload = concatBytes([
            encodedField(1, 0, encodeVarint(command.parameterId)),
            ...(command.samples ?? []).map((sample) => encodedMessageField(2, concatBytes([
                encodedDoubleField(1, Number(sample.time)),
                encodedDoubleField(2, Number(sample.value))
            ]))),
            ...(command.replaceFrom !== undefined ? [encodedField(3, 0, encodeVarint(1)), encodedDoubleField(4, Number(command.replaceFrom))] : []),
            // Past followFrom, the input follows a state of the model (a controller taking over from the readings), within its
            // limits when it has them (`followLimits` { minimum, maximum }).
            ...(command.followStateId ? [encodedField(5, 0, encodeVarint(command.followStateId)), encodedDoubleField(6, Number(command.followFrom))] : []),
            ...(command.followStateId && command.followLimits ? [encodedField(7, 0, encodeVarint(1)), encodedDoubleField(8, Number(command.followLimits.minimum)), encodedDoubleField(9, Number(command.followLimits.maximum))] : [])
        ]);
        payloadField = 8;
    } else if (command.type === 'restoreCheckpoint') {
        payload = concatBytes([
            encodedDoubleField(1, Number(command.time)),
            ...(command.overrides ?? []).map((override) => encodedMessageField(2, concatBytes([
                encodedField(1, 0, encodeVarint(override.stateId)),
                encodedDoubleField(2, Number(override.value))
            ])))
        ]);
        payloadField = 9;
    } else if (command.type === 'restoreState') {
        const values = new Uint8Array(8 * command.values.length);
        command.values.forEach((value, index) => {
            if (!Number.isFinite(value)) throw new Error('A state to restore must be finite.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
            writeDoubleLE(values, 8 * index, value);
        });
        payload = concatBytes([
            encodedDoubleField(1, Number(command.time)),
            encodedField(2, 2, concatBytes([encodeVarint(values.length), values])),
            ...(command.providerStates ?? []).map((saved) => encodedMessageField(3, concatBytes([
                encodedField(1, 0, encodeVarint(saved.nodeId)),
                encodedField(2, 2, concatBytes([encodeVarint(saved.payload.length), saved.payload]))
            ]))),
            // Version 2 programs' memory, as a checkpoint keeps it (decodedProgramMemory's shape).
            ...(command.programMemory ?? []).map((memory) => encodedMessageField(4, encodedProgramMemory(memory)))
        ]);
        payloadField = 10;
    } else if (command.type === 'retainCheckpointsFrom') {
        payload = encodedDoubleField(1, Number(command.time));
        payloadField = 11;
    } else if (command.type === 'startRecord') {
        const text = (number, value) => {
            const bytes = new TextEncoder().encode(value);
            return encodedField(number, 2, concatBytes([encodeVarint(bytes.length), bytes]));
        };
        payload = concatBytes([text(1, command.path), ...command.streams.map((stream) => encodedMessageField(2, concatBytes([
            encodedField(1, 0, encodeVarint(stream.id)), text(2, stream.name), ...stream.columns.map((column) => text(3, String(column)))
        ])))]);
        payloadField = 14;
    } else if (command.type === 'recordSamples') {
        const packed = (number, values) => {
            const bytes = new Uint8Array(8 * values.length);
            values.forEach((value, index) => writeDoubleLE(bytes, 8 * index, value));
            return encodedField(number, 2, concatBytes([encodeVarint(bytes.length), bytes]));
        };
        payload = concatBytes([encodedField(1, 0, encodeVarint(command.stream)), packed(2, command.times), packed(3, command.values)]);
        payloadField = 15;
    } else if (command.type === 'flushRecord') {
        payload = command.finish ? encodedField(1, 0, encodeVarint(1)) : new Uint8Array();
        payloadField = 16;
    } else {
        throw new Error('Unsupported engine command.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    }
    const message = concatBytes([
        encodedField(1, 0, encodeVarint(1)),
        encodedField(2, 0, encodeVarint(sequence)),
        encodedMessageField(payloadField, payload),
        ...(command.batch ? [encodedField(12, 0, encodeVarint(command.batch))] : []),
        // Held by the run until it reaches this time (EngineCommand.apply_at); left out, it is carried out at once.
        ...(command.applyAt > 0 ? [encodedDoubleField(13, command.applyAt)] : [])
    ]);
    if (message.length > 1024 * 1024) throw new Error('The engine command frame is too large.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    const frame = new Uint8Array(message.length + 4);
    writeUInt32BE(frame, 0, message.length);
    frame.set(message, 4);
    return frame;
}

function fields(buffer) {
    const result = [];
    let offset = 0;
    while (offset < buffer.length) {
        const key = readVarint(buffer, offset);
        offset = key.offset;
        const number = Math.floor(key.value / 8);
        const wireType = key.value % 8;
        if (wireType === 0) {
            const item = readVarint(buffer, offset);
            offset = item.offset;
            result.push({ number, wireType, value: item.value });
        } else if (wireType === 1) {
            if (offset + 8 > buffer.length) throw new Error('Truncated Protobuf fixed64 field.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
            result.push({ number, wireType, value: buffer.subarray(offset, offset + 8) });
            offset += 8;
        } else if (wireType === 2) {
            const length = readVarint(buffer, offset);
            offset = length.offset;
            if (offset + length.value > buffer.length) throw new Error('Truncated Protobuf length-delimited field.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
            result.push({ number, wireType, value: buffer.subarray(offset, offset + length.value) });
            offset += length.value;
        } else if (wireType === 5) {
            if (offset + 4 > buffer.length) throw new Error('Truncated Protobuf fixed32 field.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
            result.push({ number, wireType, value: buffer.subarray(offset, offset + 4) });
            offset += 4;
        } else {
            throw new Error(`Unsupported Protobuf wire type ${wireType}.`); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
    }
    return result;
}

function packedDoubles(buffer) {
    if (buffer.length % 8) throw new Error('A packed double field has an invalid length.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    const values = [];
    for (let offset = 0; offset < buffer.length; offset += 8) values.push(readDoubleLE(buffer, offset));
    return values;
}

function decodedStateTable(buffer) {
    return fields(buffer).filter((item) => item.number === 1 && item.wireType === 2).map((item) => {
        const identifier = fields(item.value).find((value) => value.number === 1 && value.wireType === 0);
        if (!Number.isSafeInteger(identifier?.value) || identifier.value <= 0) {
            throw new Error('The engine returned an invalid state identifier.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
        return identifier.value;
    });
}

function decodedSampleBatch(buffer) {
    // Its recorded parts only when it has them, so a batch without (every streamed one, every one written before parts were
    // recorded) decodes exactly as it always did.
    const batch = { times: [], stateCount: 0, values: [] };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 2) batch.times = batch.times.concat(packedDoubles(item.value));
        else if (item.number === 2 && item.wireType === 0) batch.stateCount = item.value;
        else if (item.number === 3 && item.wireType === 2) batch.values = batch.values.concat(packedDoubles(item.value));
        else if (item.number === 4 && item.wireType === 0) batch.partCount = item.value;
        else if (item.number === 5 && item.wireType === 2) batch.partValues = (batch.partValues ?? []).concat(packedDoubles(item.value));
    }
    return batch;
}

// The parts a result recorded (ResultFile.part_table, docs/proposals/unifiedEntityEditors.md, decision 11): what each term written
// as an equation added to, or gave, a state at each sample. None in a result written before parts were recorded.
function decodedPartTable(buffer) {
    return fields(buffer).filter((item) => item.number === 1 && item.wireType === 2).map((item) => {
        const part = { sourceId: 0, stateId: 0, negated: false };
        for (const value of fields(item.value)) {
            if (value.number === 1 && value.wireType === 0) part.sourceId = value.value;
            else if (value.number === 2 && value.wireType === 0) part.stateId = value.value;
            else if (value.number === 3 && value.wireType === 0) part.negated = Boolean(value.value);
        }
        return part;
    });
}

// A sample's recorded parts, in the part table's order, when its batch holds one value of each for every sample; else none.
function sampleParts(batch, sampleIndex) {
    if (!batch.partCount || batch.partValues?.length !== batch.times.length * batch.partCount) return null;
    return batch.partValues.slice(sampleIndex * batch.partCount, (sampleIndex + 1) * batch.partCount);
}

export function decodeResultIndexPayload(buffer) {
    const index = { resultVersion: 0, sampleCount: 0, batches: [] };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 0) index.resultVersion = field.value;
        else if (field.number === 2 && field.wireType === 0) index.sampleCount = field.value;
        else if (field.number === 3 && field.wireType === 2) {
            const entry = { startTime: 0, endTime: 0, offset: 0, length: 0, sampleCount: 0 };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 1) entry.startTime = readDoubleLE(item.value);
                else if (item.number === 2 && item.wireType === 1) entry.endTime = readDoubleLE(item.value);
                else if (item.number === 3 && item.wireType === 0) entry.offset = item.value;
                else if (item.number === 4 && item.wireType === 0) entry.length = item.value;
                else if (item.number === 5 && item.wireType === 0) entry.sampleCount = item.value;
            }
            index.batches.push(entry);
        }
    }
    return index;
}

// A version 2 program's memory in a checkpoint (protocol ProgramMemory), as the JSON a startCheckpoint's programMemory takes:
// { ownerId, ownerKind, layout, fields: [{ name, type, reals?, integers?, words? }] }, 64-bit integers and words as decimal strings so no
// digit is lost (docs/proposals/programSdkV2.md, Automatic memory checkpoints).
function readBigVarint(buffer, offset) {
    let value = 0n;
    let shift = 0n;
    while (offset < buffer.length) {
        const byte = buffer[offset++];
        value |= BigInt(byte & 0x7f) << shift;
        if (!(byte & 0x80)) return { value, offset };
        shift += 7n;
    }
    throw new Error('Invalid Protobuf varint.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
}

function decodedProgramMemoryField(buffer) {
    const field = { name: '', type: 0 };
    const reals = [];
    const integers = [];
    const words = [];
    let offset = 0;
    while (offset < buffer.length) {
        const key = readBigVarint(buffer, offset);
        offset = key.offset;
        const number = Number(key.value >> 3n);
        const wireType = Number(key.value & 7n);
        if (wireType === 0) {
            const item = readBigVarint(buffer, offset);
            offset = item.offset;
            if (number === 2) field.type = Number(item.value);
            else if (number === 4) integers.push(String((item.value >> 1n) ^ -(item.value & 1n)));
        } else if (wireType === 1) {
            const bytes = buffer.subarray(offset, offset + 8);
            offset += 8;
            const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
            if (number === 3) reals.push(view.getFloat64(0, true));
            else if (number === 5) words.push(String(view.getBigUint64(0, true)));
        } else if (wireType === 2) {
            const length = readBigVarint(buffer, offset);
            offset = length.offset;
            const bytes = buffer.subarray(offset, offset + Number(length.value));
            offset += Number(length.value);
            if (number === 1) field.name = decodeUtf8(bytes);
            else if (number === 3) reals.push(...packedDoubles(bytes));
            else if (number === 5) {
                const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
                for (let at = 0; at < bytes.length; at += 8) words.push(String(view.getBigUint64(at, true)));
            } else if (number === 4) {
                for (let at = 0; at < bytes.length;) {
                    const item = readBigVarint(bytes, at);
                    at = item.offset;
                    integers.push(String((item.value >> 1n) ^ -(item.value & 1n)));
                }
            }
        } else if (wireType === 5) {
            offset += 4;
        } else {
            throw new Error(`Unsupported Protobuf wire type ${wireType}.`); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
        }
    }
    if (reals.length) field.reals = reals;
    if (integers.length) field.integers = integers;
    if (words.length) field.words = words;
    return field;
}

function encodeBigVarint(value) {
    const bytes = [];
    let rest = BigInt.asUintN(64, BigInt(value));
    do {
        const byte = Number(rest & 0x7fn);
        rest >>= 7n;
        bytes.push(byte | (rest ? 0x80 : 0));
    } while (rest);
    return new Uint8Array(bytes);
}

function encodedFixed64(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt.asUintN(64, BigInt(value)), true);
    return bytes;
}

// decodedProgramMemory's shape back into protocol ProgramMemory, for a session's restoreState.
export function encodedProgramMemory(memory) {
    const fieldBytes = (field) => {
        const reals = field.reals ?? [];
        const realBytes = new Uint8Array(8 * reals.length);
        reals.forEach((value, index) => writeDoubleLE(realBytes, 8 * index, Number(value)));
        const integers = concatBytes((field.integers ?? []).map((value) => {
            const big = BigInt(value);
            return encodeBigVarint(big < 0n ? (-big << 1n) - 1n : big << 1n);
        }));
        const words = concatBytes((field.words ?? []).map((value) => encodedFixed64(value)));
        const name = new TextEncoder().encode(field.name ?? '');
        return concatBytes([
            encodedField(1, 2, concatBytes([encodeVarint(name.length), name])),
            ...(field.type ? [encodedField(2, 0, encodeVarint(field.type))] : []),
            ...(reals.length ? [encodedField(3, 2, concatBytes([encodeVarint(realBytes.length), realBytes]))] : []),
            ...(integers.length ? [encodedField(4, 2, concatBytes([encodeVarint(integers.length), integers]))] : []),
            ...(words.length ? [encodedField(5, 2, concatBytes([encodeVarint(words.length), words]))] : [])
        ]);
    };
    return concatBytes([
        encodedField(1, 0, encodeVarint(Number(memory.ownerId))),
        ...(memory.ownerKind ? [encodedField(2, 0, encodeVarint(memory.ownerKind))] : []),
        ...(memory.termIndex ? [encodedField(3, 0, encodeVarint(memory.termIndex))] : []),
        encodedField(4, 1, encodedFixed64(memory.layout ?? '0')),
        ...(memory.fields ?? []).map((field) => encodedMessageField(5, fieldBytes(field)))
    ]);
}

export function decodedProgramMemory(buffer) {
    const memory = { ownerId: 0, ownerKind: 0, layout: '0', fields: [] };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 0) memory.ownerId = item.value;
        else if (item.number === 2 && item.wireType === 0) memory.ownerKind = item.value;
        else if (item.number === 3 && item.wireType === 0) memory.termIndex = item.value;
        else if (item.number === 4 && item.wireType === 1) memory.layout = String(new DataView(item.value.buffer, item.value.byteOffset, 8).getBigUint64(0, true));
        else if (item.number === 5 && item.wireType === 2) memory.fields.push(decodedProgramMemoryField(item.value));
    }
    return memory;
}

// One state's value the Updates were settled from at a checkpoint (protocol SettledFrom).
function decodedSettledFrom(buffer) {
    const from = { stateId: 0, value: 0 };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 0) from.stateId = item.value;
        else if (item.number === 2 && item.wireType === 1) from.value = readDoubleLE(item.value);
    }
    return from;
}

// One checkpoint of a result's header (protocol ResultCheckpoint), as a startCheckpoint takes it, its values by the state table.
export function decodeCheckpointPayload(buffer, stateIds) {
    const checkpoint = { uuid: '', time: 0, values: [], solver: { kind: '', version: 0 }, providerStates: [] };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 2) checkpoint.uuid = decodeUtf8(item.value);
        else if (item.number === 2 && item.wireType === 1) checkpoint.time = readDoubleLE(item.value);
        else if (item.number === 3 && item.wireType === 2) checkpoint.values = checkpoint.values.concat(packedDoubles(item.value));
        else if (item.number === 4 && item.wireType === 2) checkpoint.solver.kind = decodeUtf8(item.value);
        else if (item.number === 5 && item.wireType === 0) checkpoint.solver.version = item.value;
        // solver_state: a method's hidden state, to continue to the bit (docs/proposals/integrators.md); only when there is one.
        // Base64, as providerStates' payloads, so the checkpoint goes back to the engine as a startCheckpoint verbatim.
        else if (item.number === 7 && item.wireType === 2) checkpoint.solver.state = encodeBase64(item.value);
        else if (item.number === 6 && item.wireType === 2) {
            // Base64, not a raw byte array: this shape is meant to be reused verbatim as a
            // startCheckpoint.providerStates entry on restart (mirroring how a decoded
            // checkpoint's `values` already matches startCheckpoint.states' shape), and
            // a restart configuration is plain JSON with no native bytes type.
            let nodeId = 0;
            let payload = '';
            for (const providerItem of fields(item.value)) {
                if (providerItem.number === 1 && providerItem.wireType === 0) nodeId = providerItem.value;
                else if (providerItem.number === 2 && providerItem.wireType === 2) payload = encodeBase64(providerItem.value);
            }
            checkpoint.providerStates.push({ nodeId, payload });
        } else if (item.number === 8 && item.wireType === 2) {
            // A version 2 program's memory, shaped as startCheckpoint.programMemory takes it, so it goes back verbatim.
            (checkpoint.programMemory ??= []).push(decodedProgramMemory(item.value));
        } else if (item.number === 9 && item.wireType === 2) {
            // What the Updates were settled from at the checkpoint, as startCheckpoint.settledFrom takes it.
            (checkpoint.settledFrom ??= []).push(decodedSettledFrom(item.value));
        }
    }
    if (checkpoint.values.length !== stateIds.length) throw new Error('A KJR checkpoint has an inconsistent state vector.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    const { uuid, time, solver, values, providerStates, programMemory, settledFrom } = checkpoint;
    return {
        uuid, time, solver,
        states: stateIds.map((stateId, index) => ({ stateId, value: values[index] })),
        providerStates,
        ...(programMemory ? { programMemory } : {}),
        ...(settledFrom ? { settledFrom } : {})
    };
}

// When a checkpoint was taken, without the rest of it: a result has one for every sample, and all of them decoded are many times
// what the file is.
export function checkpointPayloadTime(buffer) {
    const time = fields(buffer).find((item) => item.number === 2 && item.wireType === 1);
    return time ? readDoubleLE(time.value) : 0;
}

// The frames of a result written as it grows (docs/resultFileFormat.md, Version 3), but for its blocks and summaries, which are packed
// numbers (src/growingResultReader.mjs).
export function decodeResultRunHeader(buffer) {
    const header = { resultVersion: 0, stateIds: [], parts: [], runUuid: '', solverKind: '', streams: [] };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 0) header.resultVersion = field.value;
        else if (field.number === 2 && field.wireType === 2) header.stateIds = decodedStateTable(field.value);
        else if (field.number === 3 && field.wireType === 2) header.parts = decodedPartTable(field.value);
        else if (field.number === 4 && field.wireType === 2) header.runUuid = decodeUtf8(field.value);
        else if (field.number === 5 && field.wireType === 2) header.solverKind = decodeUtf8(field.value);
        else if (field.number === 6 && field.wireType === 2) {
            const stream = { id: 0, name: '', columns: [] };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 0) stream.id = item.value;
                else if (item.number === 2 && item.wireType === 2) stream.name = decodeUtf8(item.value);
                else if (item.number === 3 && item.wireType === 2) stream.columns.push(decodeUtf8(item.value));
            }
            header.streams.push(stream);
        }
    }
    return header;
}

// What is known of the run: what a result's metadata says, its findings and the changes made while it ran.
export function decodeResultNote(buffer) {
    const note = { metadata: null, stabilityFindings: [], interventions: [] };
    for (const field of fields(buffer)) {
        if (field.number === 2 && field.wireType === 2) note.metadata = JSON.parse(decodeUtf8(field.value));
        else if (field.number === 6 && field.wireType === 2) note.stabilityFindings.push(decodedStabilityFinding(field.value));
        else if (field.number === 7 && field.wireType === 2) note.interventions.push(decodedIntervention(field.value));
    }
    return note;
}

// What checkpoints need besides their samples' values: a Map of a sample's number to it, shaped as decodeCheckpointPayload's.
export function decodeResultCheckpointExtras(buffer) {
    const extras = new Map();
    for (const field of fields(buffer)) {
        if (field.number !== 1 || field.wireType !== 2) continue;
        let sample = 0;
        let checkpoint = null;
        for (const item of fields(field.value)) {
            if (item.number === 1 && item.wireType === 0) sample = item.value;
            else if (item.number === 2 && item.wireType === 2) checkpoint = decodeCheckpointPayload(item.value, []);
        }
        extras.set(sample, checkpoint);
    }
    return extras;
}

export function decodeResultFrameIndex(buffer) {
    const index = { previous: 0, frames: [] };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 0) index.previous = field.value;
        else if (field.number === 2 && field.wireType === 2) {
            const frame = { kind: '', offset: 0, length: 0, firstSample: 0, count: 0, startTime: 0, endTime: 0, dataOffset: 0, level: 0, stream: 0 };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 0) frame.kind = String.fromCharCode(item.value);
                else if (item.number === 2 && item.wireType === 0) frame.offset = item.value;
                else if (item.number === 3 && item.wireType === 0) frame.length = item.value;
                else if (item.number === 4 && item.wireType === 0) frame.firstSample = item.value;
                else if (item.number === 5 && item.wireType === 0) frame.count = item.value;
                else if (item.number === 6 && item.wireType === 1) frame.startTime = readDoubleLE(item.value);
                else if (item.number === 7 && item.wireType === 1) frame.endTime = readDoubleLE(item.value);
                else if (item.number === 8 && item.wireType === 0) frame.dataOffset = item.value;
                else if (item.number === 9 && item.wireType === 0) frame.level = item.value;
                else if (item.number === 10 && item.wireType === 0) frame.stream = item.value;
            }
            index.frames.push(frame);
        }
    }
    return index;
}

// A result's header. Its checkpoints are left as they are in it, to be decoded one at a time (decodeCheckpointPayload).
export function decodeResultHeaderPayload(buffer) {
    const header = { resultVersion: 0, metadata: null, stateIds: [], checkpointPayloads: [] };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 0) header.resultVersion = field.value;
        else if (field.number === 8 && field.wireType === 2) header.parts = decodedPartTable(field.value);
        else if (field.number === 2 && field.wireType === 2) header.metadata = JSON.parse(decodeUtf8(field.value));
        else if (field.number === 3 && field.wireType === 2) header.stateIds = decodedStateTable(field.value);
        else if (field.number === 5 && field.wireType === 2) {
            header.checkpointPayloads.push(field.value);
        }
    }
    return header;
}

// A sample batch as packed numbers, its values sample by sample, as they are in it.
export function decodeSampleBatchNumbers(buffer) {
    const batch = { times: new Float64Array(), values: new Float64Array(), partValues: new Float64Array(), stateCount: 0, partCount: 0 };
    const doubles = (known, bytes) => {
        if (bytes.length % 8) throw new Error('A packed double field has an invalid length.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const values = new Float64Array(known.length + bytes.length / 8);
        values.set(known);
        new Uint8Array(values.buffer, known.byteLength).set(bytes);
        return values;
    };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 2) batch.times = doubles(batch.times, item.value);
        else if (item.number === 2 && item.wireType === 0) batch.stateCount = item.value;
        else if (item.number === 3 && item.wireType === 2) batch.values = doubles(batch.values, item.value);
        else if (item.number === 4 && item.wireType === 0) batch.partCount = item.value;
        else if (item.number === 5 && item.wireType === 2) batch.partValues = doubles(batch.partValues, item.value);
    }
    return batch;
}

export function decodeSampleBatchPayload(buffer, stateIds) {
    const batch = decodedSampleBatch(buffer);
    if (batch.stateCount !== stateIds.length || batch.values.length !== batch.times.length * stateIds.length) {
        throw new Error('A KJR sample batch has inconsistent dimensions.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    return batch.times.map((time, sampleIndex) => {
        const parts = sampleParts(batch, sampleIndex);
        return {
            time,
            states: stateIds.map((stateId, stateIndex) => ({
                stateId,
                value: batch.values[sampleIndex * stateIds.length + stateIndex]
            })),
            ...(parts ? { parts } : {})
        };
    });
}

// A value an engine message puts into its sentence (MessageArgument in protocol/engineProtocol.proto), as the report decoder
// (src/reportProtocol.mjs) gives it: { name, number } or { name, text }, with entityKind and entityId for a part of the model.
export function decodedMessageArgument(buffer) {
    const argument = { name: '' };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 2) argument.name = decodeUtf8(item.value);
        else if (item.number === 2 && item.wireType === 1) argument.number = readDoubleLE(item.value);
        else if (item.number === 3 && item.wireType === 2) argument.text = decodeUtf8(item.value);
        else if (item.number === 4 && item.wireType === 2) argument.entityKind = decodeUtf8(item.value);
        else if (item.number === 5 && item.wireType === 2) argument.entityId = decodeUtf8(item.value);
    }
    return argument;
}

function decodedStabilityFinding(buffer) {
    // docs/proposals/numericalStabilityDiagnostics.md's during-run phase -- a real
    // protobuf field (StabilityFindingReport), not JSON, for the same reason the one-shot
    // report messages moved off hand-written JSON: doubles like globalTime natively
    // survive Infinity/NaN in protobuf, where a hand-rolled JSON string would not.
    const finding = { nodeId: 0, stateId: 0, code: '', message: '', globalTime: 0, arguments: [] };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 0) finding.nodeId = item.value;
        else if (item.number === 2 && item.wireType === 0) finding.stateId = item.value;
        else if (item.number === 3 && item.wireType === 2) finding.code = decodeUtf8(item.value);
        else if (item.number === 4 && item.wireType === 2) finding.message = decodeUtf8(item.value);
        else if (item.number === 5 && item.wireType === 1) finding.globalTime = readDoubleLE(item.value);
        else if (item.number === 6 && item.wireType === 2) finding.arguments.push(decodedMessageArgument(item.value));
    }
    return finding;
}

// A result file read whole. `checkpoints: 'last'` decodes the last one only: what is done with a result needs no other until a fork
// asks for one (openIndexedResult's readCheckpoint).
// A KJR 2 result's layout, read from its header and its index and checked against each other, without decoding a sample batch or a
// checkpoint: what decodeResultFile, forEachResultBatch and resultCheckpointNearest read the rest through.
function resultLayout(buffer) {
    if (buffer.length < 16 || !equalBytes(buffer.subarray(0, 4), new Uint8Array([0x4b, 0x4a, 0x52, 0x02]))) {
        throw new Error('Unsupported KJR result format.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    if (!equalBytes(buffer.subarray(-4), new TextEncoder().encode('KJIX'))) throw new Error('The KJR result index footer is missing.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    const headerLength = readUInt32BE(buffer, 4);
    const headerEnd = 8 + headerLength;
    const indexLength = readUInt32BE(buffer, buffer.length - 8);
    const indexStart = buffer.length - 8 - indexLength;
    if (headerEnd > indexStart) throw new Error('The KJR result section lengths are invalid.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    let resultVersion = 0;
    let metadata = null;
    let stateIds = [];
    let parts = [];
    const checkpointPayloads = [];
    const stabilityFindings = [];
    const interventions = [];
    for (const field of fields(buffer.subarray(8, headerEnd))) {
        if (field.number === 1 && field.wireType === 0) resultVersion = field.value;
        else if (field.number === 8 && field.wireType === 2) parts = decodedPartTable(field.value);
        else if (field.number === 2 && field.wireType === 2) metadata = JSON.parse(decodeUtf8(field.value));
        else if (field.number === 3 && field.wireType === 2) stateIds = decodedStateTable(field.value);
        else if (field.number === 6 && field.wireType === 2) {
            stabilityFindings.push(decodedStabilityFinding(field.value));
        }
        else if (field.number === 7 && field.wireType === 2) interventions.push(decodedIntervention(field.value));
        else if (field.number === 5 && field.wireType === 2) {
            checkpointPayloads.push(field.value);
        }
    }
    let indexVersion = 0;
    let sampleCount = 0;
    const batches = [];
    for (const field of fields(buffer.subarray(indexStart, buffer.length - 8))) {
        if (field.number === 1 && field.wireType === 0) indexVersion = field.value;
        else if (field.number === 2 && field.wireType === 0) sampleCount = field.value;
        else if (field.number === 3 && field.wireType === 2) {
            const entry = { startTime: 0, endTime: 0, offset: 0, length: 0, sampleCount: 0 };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 1) entry.startTime = readDoubleLE(item.value);
                else if (item.number === 2 && item.wireType === 1) entry.endTime = readDoubleLE(item.value);
                else if (item.number === 3 && item.wireType === 0) entry.offset = item.value;
                else if (item.number === 4 && item.wireType === 0) entry.length = item.value;
                else if (item.number === 5 && item.wireType === 0) entry.sampleCount = item.value;
            }
            batches.push(entry);
        }
    }
    if (resultVersion !== 2 || indexVersion !== 2 || metadata?.resultVersion !== 2) {
        throw new Error(`Unsupported KJR result version ${resultVersion}.`); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    let expectedOffset = headerEnd;
    for (const entry of batches) {
        if (entry.offset !== expectedOffset || entry.offset + 4 + entry.length > indexStart ||
            readUInt32BE(buffer, entry.offset) !== entry.length) throw new Error('The KJR result batch index is invalid.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        expectedOffset = entry.offset + 4 + entry.length;
    }
    if (expectedOffset !== indexStart || batches.reduce((total, entry) => total + entry.sampleCount, 0) !== sampleCount) {
        throw new Error('The KJR result sample index is incomplete.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    return { resultVersion, metadata, stateIds, parts, checkpointPayloads, stabilityFindings, interventions, sampleCount, batches };
}

// A sample batch read through the index, checked against its index entry.
function indexedBatch(buffer, entry, stateIds) {
    const batch = decodedSampleBatch(buffer.subarray(entry.offset + 4, entry.offset + 4 + entry.length));
    if (batch.stateCount !== stateIds.length || batch.times.length !== entry.sampleCount ||
        batch.values.length !== batch.times.length * stateIds.length ||
        batch.times[0] !== entry.startTime || batch.times.at(-1) !== entry.endTime) {
        throw new Error('A KJR sample batch is inconsistent with its index.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    return batch;
}

// The checkpoints asked for, decoded: 'last' (the default: what a window continues a run from), 'all' (what a fork from any instant or a
// launcher's baseline needs) or 'none'. Every checkpoint is a state vector and the method's solver state, one per sample, so decoding all
// of them is most of a result's memory (docs/proposals/largerProjects.md, recommendation 14); one is read when needed by
// resultCheckpointNearest, or from the file by the readers of src/resultFile.mjs.
function chosenCheckpointPayloads(checkpointPayloads, checkpoints) {
    if (checkpoints === 'all') return checkpointPayloads;
    if (checkpoints === 'none') return [];
    return checkpointPayloads.slice(-1);
}

export function decodeResultFile(buffer, { startTime = -Infinity, endTime = Infinity, maximumSamples = Infinity, nearestTime = null, checkpoints = 'last' } = {}) {
    const { metadata, stateIds, parts, checkpointPayloads, stabilityFindings, interventions, sampleCount, batches } = resultLayout(buffer);
    let selectedBatches = batches.filter((entry) => entry.endTime >= startTime && entry.startTime <= endTime);
    if (Number.isFinite(nearestTime) && batches.length) {
        selectedBatches = [batches.reduce((closest, entry) => {
            const distance = nearestTime < entry.startTime ? entry.startTime - nearestTime
                : nearestTime > entry.endTime ? nearestTime - entry.endTime : 0;
            const closestDistance = nearestTime < closest.startTime ? closest.startTime - nearestTime
                : nearestTime > closest.endTime ? nearestTime - closest.endTime : 0;
            return distance < closestDistance ? entry : closest;
        })];
    }
    const selectedCount = selectedBatches.reduce((total, entry) => total + entry.sampleCount, 0);
    const stride = Number.isFinite(maximumSamples) && maximumSamples > 0
        ? Math.max(1, Math.ceil(selectedCount / maximumSamples)) : 1;
    const samples = [];
    let selectedIndex = 0;
    for (const entry of selectedBatches) {
        const batch = indexedBatch(buffer, entry, stateIds);
        batch.times.forEach((time, sampleIndex) => {
            const inRange = Number.isFinite(nearestTime) || (time >= startTime && time <= endTime);
            const retain = selectedIndex % stride === 0 || selectedIndex === selectedCount - 1;
            const sampleValues = inRange && retain ? sampleParts(batch, sampleIndex) : null;
            if (inRange && retain) samples.push({
                time,
                states: stateIds.map((stateId, stateIndex) => ({
                    stateId,
                    value: batch.values[sampleIndex * stateIds.length + stateIndex]
                })),
                ...(sampleValues ? { parts: sampleValues } : {})
            });
            selectedIndex += 1;
        });
    }
    return {
        ...metadata,
        sampleCount,
        samples,
        // The recorded parts, in the order of each sample's `parts`; absent for a result written before they were recorded.
        ...(parts.length ? { parts } : {}),
        stabilityFindings,
        interventions,
        checkpoints: chosenCheckpointPayloads(checkpointPayloads, checkpoints).map((payload) => decodeCheckpointPayload(payload, stateIds))
    };
}

// A result's samples streamed batch by batch through its index, never more than one batch decoded at a time: visit({ stateIds, parts,
// times, values, partCount, partValues }) for each batch with a sample from startTime to endTime, its times and values as Float64Arrays
// (values sample by sample, each sample's states in stateIds' order; partValues likewise, in parts' order, when the result records parts).
// Returns the result's metadata and its sample count, as decodeResultFile gives them, without its samples or checkpoints.
export function forEachResultBatch(buffer, visit, { startTime = -Infinity, endTime = Infinity } = {}) {
    const { metadata, stateIds, parts, stabilityFindings, interventions, sampleCount, batches } = resultLayout(buffer);
    for (const entry of batches) {
        if (entry.endTime < startTime || entry.startTime > endTime) continue;
        const batch = indexedBatch(buffer, entry, stateIds);
        const recordsParts = Boolean(batch.partCount) && batch.partValues?.length === batch.times.length * batch.partCount;
        visit({
            stateIds, parts, times: Float64Array.from(batch.times), values: Float64Array.from(batch.values),
            partCount: recordsParts ? batch.partCount : 0, partValues: recordsParts ? Float64Array.from(batch.partValues) : new Float64Array(0)
        });
    }
    return { ...metadata, sampleCount, ...(parts.length ? { parts } : {}), stabilityFindings, interventions };
}

// A result's samples as typed columns (docs/proposals/largerProjects.md, recommendation 15): `times`, and `values` sample by sample, each
// sample's states in `stateIds`' order, as Float64Arrays, 8 bytes a value where one { stateId, value } a value took some 65 to 73; the
// recorded parts likewise in `partValues`, in `parts`' order, with `partsPresent` saying which samples have them (a batch written
// without parts has none). Read batch by batch through the index; the rest as decodeResultFile gives it, its checkpoints too.
// resultColumnSample gives a sample in decodeResultFile's shape, for a caller not yet reading columns.
export function decodeResultColumns(buffer, { checkpoints = 'last' } = {}) {
    const layout = resultLayout(buffer);
    const { metadata, stateIds, parts, checkpointPayloads, stabilityFindings, interventions, sampleCount, batches } = layout;
    const width = stateIds.length;
    const partCount = parts.length;
    const times = new Float64Array(sampleCount);
    const values = new Float64Array(sampleCount * width);
    const partValues = partCount ? new Float64Array(sampleCount * partCount).fill(Number.NaN) : null;
    const partsPresent = partCount ? new Uint8Array(sampleCount) : null;
    let filled = 0;
    for (const entry of batches) {
        filled = fillBatchColumns(buffer, entry, stateIds, partCount, { times, values, partValues, partsPresent }, filled);
    }
    return {
        ...metadata,
        sampleCount,
        stateIds,
        times,
        values,
        ...(partCount ? { parts, partValues, partsPresent } : {}),
        stabilityFindings,
        interventions,
        checkpoints: chosenCheckpointPayloads(checkpointPayloads, checkpoints).map((payload) => decodeCheckpointPayload(payload, stateIds))
    };
}

// A sample batch's doubles read through the index straight into the columns from sample `filled` on, with no array of numbers between
// (each packed field copied double by double), checked against its index entry as indexedBatch checks it; returns the next sample.
function fillBatchColumns(buffer, entry, stateIds, partCount, columns, filled) {
    const width = stateIds.length;
    const bytes = buffer.subarray(entry.offset + 4, entry.offset + 4 + entry.length);
    const copy = (packed, target, start, limit) => {
        if (packed.length % 8) throw new Error('A packed double field has an invalid length.'); // i18n-ignore: the engine protocol's own check: a bug
        const count = packed.length / 8;
        if (start + count > limit) throw new Error('A KJR sample batch is inconsistent with its index.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
        const view = new DataView(packed.buffer, packed.byteOffset, packed.length);
        for (let index = 0; index < count; index += 1) target[start + index] = view.getFloat64(index * 8, true);
        return count;
    };
    let timeCount = 0;
    let valueCount = 0;
    let stateCount = 0;
    let batchPartCount = 0;
    const partScratch = [];
    for (const item of fields(bytes)) {
        if (item.number === 1 && item.wireType === 2) timeCount += copy(item.value, columns.times, filled + timeCount, filled + entry.sampleCount);
        else if (item.number === 2 && item.wireType === 0) stateCount = item.value;
        else if (item.number === 3 && item.wireType === 2) valueCount += copy(item.value, columns.values, filled * width + valueCount, (filled + entry.sampleCount) * width);
        else if (item.number === 4 && item.wireType === 0) batchPartCount = item.value;
        else if (item.number === 5 && item.wireType === 2) partScratch.push(item.value);
    }
    if (stateCount !== width || timeCount !== entry.sampleCount || valueCount !== timeCount * width ||
        columns.times[filled] !== entry.startTime || columns.times[filled + timeCount - 1] !== entry.endTime) {
        throw new Error('A KJR sample batch is inconsistent with its index.'); // i18n-ignore: the result file's own format check: a damaged file or a bug
    }
    // Its parts only when it records every part at every sample of it, as decodeResultFile reads them.
    const partBytes = partScratch.reduce((total, packed) => total + packed.length, 0);
    if (partCount && batchPartCount === partCount && partBytes === timeCount * partCount * 8) {
        let written = 0;
        for (const packed of partScratch) written += copy(packed, columns.partValues, filled * partCount + written, (filled + timeCount) * partCount);
        columns.partsPresent.fill(1, filled, filled + timeCount);
    }
    return filled + timeCount;
}

// Whether a result is held as columns (decodeResultColumns) rather than as samples (decodeResultFile).
export const isResultColumns = (result) => result?.times instanceof Float64Array && result?.values instanceof Float64Array;

// The sample at `index` of a result held as columns, in decodeResultFile's shape: { time, states: [{ stateId, value }], parts? }.
export function resultColumnSample(columns, index) {
    const width = columns.stateIds.length;
    const sample = { time: columns.times[index], states: columns.stateIds.map((stateId, position) => ({ stateId, value: columns.values[index * width + position] })) };
    if (columns.partsPresent?.[index]) {
        const partCount = columns.parts.length;
        sample.parts = Array.from(columns.partValues.subarray(index * partCount, (index + 1) * partCount));
    }
    return sample;
}

// Every sample of a result held as columns, in decodeResultFile's shape.
export function resultColumnSamples(columns) {
    return Array.from({ length: columns.times.length }, (_, index) => resultColumnSample(columns, index));
}

// A result held in memory (decodeResultColumns' columns, or decodeResultFile's samples) as the engine reads a result of version 2
// (docs/resultFileFormat.md): its state table and its samples, nothing else (no metadata, checkpoints or parts). The web edition gives it to
// the engine's resultCsv, which writes Export CSV there as it does on the desktop.
export function encodeResultSamplesFile(result) {
    const columns = isResultColumns(result);
    const stateIds = columns ? [...result.stateIds].map(Number) : [...new Set((result.samples ?? []).flatMap((sample) => sample.states.map((state) => Number(state.stateId))))];
    const width = stateIds.length;
    const count = columns ? result.times.length : (result.samples?.length ?? 0);
    const place = new Map(stateIds.map((stateId, index) => [stateId, index]));
    const timeOf = (index) => (columns ? result.times[index] : Number(result.samples[index].time));
    const valuesOf = (index, into, at) => {
        if (columns) {
            into.set(result.values.subarray(index * width, (index + 1) * width), at);
            return;
        }
        into.fill(Number.NaN, at, at + width);
        for (const state of result.samples[index].states) into[at + place.get(Number(state.stateId))] = Number(state.value);
    };
    const packedDoubles = (number, numbers) => encodedMessageField(number, new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength));
    const header = concatBytes([
        encodedField(1, 0, encodeVarint(2)),
        encodedMessageField(3, concatBytes(stateIds.map((stateId) => encodedMessageField(1, encodedField(1, 0, encodeVarint(stateId))))))
    ]);
    const parts = [new TextEncoder().encode('KJR\x02'), new Uint8Array(4), header];
    writeUInt32BE(parts[1], 0, header.length);
    let position = 8 + header.length;
    const entries = [];
    // At most 4,096 samples to a batch, as the engine writes them, and fewer for a wide model, so a batch stays within 64 MB.
    const perBatch = Math.max(1, Math.min(4096, Math.floor((1 << 23) / Math.max(1, width))));
    for (let first = 0; first < count; first += perBatch) {
        const many = Math.min(perBatch, count - first);
        const times = new Float64Array(many);
        const values = new Float64Array(many * width);
        for (let index = 0; index < many; index += 1) {
            times[index] = timeOf(first + index);
            valuesOf(first + index, values, index * width);
        }
        const batch = concatBytes([packedDoubles(1, times), encodedField(2, 0, encodeVarint(width)), ...(values.length ? [packedDoubles(3, values)] : [])]);
        const length = new Uint8Array(4);
        writeUInt32BE(length, 0, batch.length);
        parts.push(length, batch);
        entries.push(concatBytes([encodedDoubleFieldAny(1, times[0]), encodedDoubleFieldAny(2, times[many - 1]), encodedField(3, 0, encodeVarint(position)),
            encodedField(4, 0, encodeVarint(batch.length)), encodedField(5, 0, encodeVarint(many))]));
        position += 4 + batch.length;
    }
    const index = concatBytes([encodedField(1, 0, encodeVarint(2)), encodedField(2, 0, encodeVarint(count)), ...entries.map((entry) => encodedMessageField(3, entry))]);
    const ending = new Uint8Array(8);
    writeUInt32BE(ending, 0, index.length);
    ending.set(new TextEncoder().encode('KJIX'), 4);
    parts.push(index, ending);
    return concatBytes(parts);
}

// A double field whatever its value (a time may be any number the run wrote).
function encodedDoubleFieldAny(number, value) {
    const payload = new Uint8Array(8);
    writeDoubleLE(payload, 0, value);
    return encodedField(number, 1, payload);
}

// The one checkpoint nearest a time (the earlier of two as near), decoded from the result's bytes without decoding the others, as
// src/indexedResultReader.mjs reads one from the file; null when the result has none.
export function resultCheckpointNearest(buffer, time) {
    const { stateIds, checkpointPayloads } = resultLayout(buffer);
    if (!checkpointPayloads.length) return null;
    let nearest = 0;
    let nearestTime = checkpointPayloadTime(checkpointPayloads[0]);
    for (let position = 1; position < checkpointPayloads.length; position += 1) {
        const candidate = checkpointPayloadTime(checkpointPayloads[position]);
        if (Math.abs(candidate - time) < Math.abs(nearestTime - time)) {
            nearest = position;
            nearestTime = candidate;
        }
    }
    return decodeCheckpointPayload(checkpointPayloads[nearest], stateIds);
}

const scheduleModeNames = Object.fromEntries(Object.entries(scheduleModeNumbers).map(([name, number]) => [number, name]));
const waveformShapeNames = Object.fromEntries(Object.entries(waveformShapes).map(([name, { number }]) => [number, name]));

// A parameter change the engine applied (protocol Intervention): { time, kind: 'value', parameterId, value } for a value set, or
// { time, kind: 'schedule', parameterId, mode, startTime, duration, targetValue, baseValue, samples?, waveform? } for a step, ramp,
// pulse, piecewise schedule or waveform, shaped like the command that was sent, plus the simulation time it took effect at.
function decodedIntervention(buffer) {
    const intervention = { time: 0 };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 1) intervention.time = readDoubleLE(field.value);
        else if (field.number === 2 && field.wireType === 2) {
            Object.assign(intervention, { kind: 'value', parameterId: 0, value: 0 });
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 0) intervention.parameterId = item.value;
                else if (item.number === 2 && item.wireType === 1) intervention.value = readDoubleLE(item.value);
            }
        } else if (field.number === 3 && field.wireType === 2) {
            Object.assign(intervention, { kind: 'schedule', parameterId: 0, mode: 'step', startTime: 0, duration: 0, targetValue: 0, baseValue: 0 });
            const samples = [];
            const waveform = { shape: 'sine', amplitude: 0, frequency: 0, phaseDegrees: 0, dutyCycle: 0, seed: 0 };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 0) intervention.parameterId = item.value;
                else if (item.number === 2 && item.wireType === 0) intervention.mode = scheduleModeNames[item.value] ?? 'step';
                else if (item.number === 3 && item.wireType === 1) intervention.startTime = readDoubleLE(item.value);
                else if (item.number === 4 && item.wireType === 1) intervention.duration = readDoubleLE(item.value);
                else if (item.number === 5 && item.wireType === 1) intervention.targetValue = readDoubleLE(item.value);
                else if (item.number === 6 && item.wireType === 1) intervention.baseValue = readDoubleLE(item.value);
                else if (item.number === 7 && item.wireType === 2) {
                    const sample = { time: 0, value: 0 };
                    for (const part of fields(item.value)) {
                        if (part.number === 1 && part.wireType === 1) sample.time = readDoubleLE(part.value);
                        else if (part.number === 2 && part.wireType === 1) sample.value = readDoubleLE(part.value);
                    }
                    samples.push(sample);
                } else if (item.number === 8 && item.wireType === 0) waveform.shape = waveformShapeNames[item.value] ?? 'sine';
                else if (item.number === 9 && item.wireType === 1) waveform.amplitude = readDoubleLE(item.value);
                else if (item.number === 10 && item.wireType === 1) waveform.frequency = readDoubleLE(item.value);
                else if (item.number === 11 && item.wireType === 1) waveform.phaseDegrees = readDoubleLE(item.value);
                else if (item.number === 12 && item.wireType === 1) waveform.dutyCycle = readDoubleLE(item.value);
                else if (item.number === 13 && item.wireType === 0) waveform.seed = item.value;
            }
            if (intervention.mode === 'piecewise') intervention.samples = samples;
            if (intervention.mode === 'waveform') intervention.waveform = waveform;
        }
    }
    return intervention;
}

// A session's answer to one command (SessionReply in protocol/engineProtocol.proto). A provider's saved state stays as bytes.
function decodedSessionReply(buffer) {
    const reply = { sequence: 0, ok: false, message: '', time: 0, values: [], providerStates: [], computeNanoseconds: 0, checkpointsTaken: 0 };
    for (const item of fields(buffer)) {
        if (item.number === 1 && item.wireType === 0) reply.sequence = item.value;
        else if (item.number === 2 && item.wireType === 0) reply.ok = Boolean(item.value);
        else if (item.number === 3 && item.wireType === 2) reply.message = decodeUtf8(item.value);
        else if (item.number === 4 && item.wireType === 1) reply.time = readDoubleLE(item.value);
        else if (item.number === 5 && item.wireType === 2) reply.values = reply.values.concat(packedDoubles(item.value));
        else if (item.number === 5 && item.wireType === 1) reply.values.push(readDoubleLE(item.value));
        else if (item.number === 6 && item.wireType === 2) {
            const saved = { nodeId: 0, payload: new Uint8Array(0) };
            for (const part of fields(item.value)) {
                if (part.number === 1 && part.wireType === 0) saved.nodeId = part.value;
                else if (part.number === 2 && part.wireType === 2) saved.payload = part.value.slice();
            }
            reply.providerStates.push(saved);
        } else if (item.number === 7 && item.wireType === 0) reply.computeNanoseconds = item.value;
        else if (item.number === 8 && item.wireType === 0) reply.checkpointsTaken = item.value;
        else if (item.number === 9 && item.wireType === 2) (reply.programMemory ??= []).push(decodedProgramMemory(item.value));
    }
    return reply;
}

export function decodeEngineEvent(buffer) {
    const event = { protocolVersion: 0 };
    for (const field of fields(buffer)) {
        if (field.number === 1 && field.wireType === 0) event.protocolVersion = field.value;
        else if (field.number === 2 && field.wireType === 2) {
            const capabilities = { metisAvailable: false, metisVersion: '' };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 0) capabilities.metisAvailable = Boolean(item.value);
                else if (item.number === 2 && item.wireType === 2) capabilities.metisVersion = decodeUtf8(item.value);
                else if (item.number === 4 && item.wireType === 2) (capabilities.parameterScheduleModes ??= []).push(decodeUtf8(item.value));
                else if (item.number === 5 && item.wireType === 0) capabilities.heldCommands = Boolean(item.value);
            }
            event.capabilities = capabilities;
        } else if (field.number === 3 && field.wireType === 2) {
            event.stateTable = decodedStateTable(field.value);
        } else if (field.number === 4 && field.wireType === 2) {
            event.sampleBatch = decodedSampleBatch(field.value);
        } else if (field.number === 5 && field.wireType === 2) {
            event.sessionReply = decodedSessionReply(field.value);
        } else if (field.number === 6 && field.wireType === 2) {
            const algebraicStateIds = [];
            const features = [];
            for (const item of fields(field.value)) {
                if (item.number === 2 && item.wireType === 2) features.push(decodeUtf8(item.value));
                else if (item.number === 1 && item.wireType === 0) algebraicStateIds.push(item.value);
                else if (item.number === 1 && item.wireType === 2) {
                    for (let offset = 0; offset < item.value.length;) {
                        const varint = readVarint(item.value, offset);
                        algebraicStateIds.push(varint.value);
                        offset = varint.offset;
                    }
                }
            }
            event.sessionInfo = { algebraicStateIds, features };
        } else if (field.number === 7 && field.wireType === 2) {
            // Why the run stopped (RunFailure): its code and values, besides the English stderr says.
            const runFailure = { code: '', message: '', arguments: [] };
            for (const item of fields(field.value)) {
                if (item.number === 1 && item.wireType === 2) runFailure.code = decodeUtf8(item.value);
                else if (item.number === 2 && item.wireType === 2) runFailure.message = decodeUtf8(item.value);
                else if (item.number === 3 && item.wireType === 2) runFailure.arguments.push(decodedMessageArgument(item.value));
            }
            event.runFailure = runFailure;
        }
    }
    if (event.protocolVersion !== 1) throw new Error(`Unsupported engine protocol version ${event.protocolVersion}.`); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
    return event;
}

export class FramedEngineEventDecoder {
    #header = new Uint8Array(4);
    #headerOffset = 0;
    #payload = null;
    #payloadOffset = 0;

    append(chunk) {
        const events = [];
        let offset = 0;
        while (offset < chunk.length) {
            if (!this.#payload) {
                const headerBytes = Math.min(4 - this.#headerOffset, chunk.length - offset);
                this.#header.set(chunk.subarray(offset, offset + headerBytes), this.#headerOffset);
                this.#headerOffset += headerBytes;
                offset += headerBytes;
                if (this.#headerOffset < 4) break;
                const length = readUInt32BE(this.#header, 0);
                if (length > 64 * 1024 * 1024) throw new Error('The engine protocol frame is too large.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
                this.#payload = new Uint8Array(length);
                this.#payloadOffset = 0;
            }
            const payloadBytes = Math.min(this.#payload.length - this.#payloadOffset, chunk.length - offset);
            this.#payload.set(chunk.subarray(offset, offset + payloadBytes), this.#payloadOffset);
            this.#payloadOffset += payloadBytes;
            offset += payloadBytes;
            if (this.#payloadOffset === this.#payload.length) {
                events.push(decodeEngineEvent(this.#payload));
                this.#headerOffset = 0;
                this.#payload = null;
                this.#payloadOffset = 0;
            }
        }
        return events;
    }
}
