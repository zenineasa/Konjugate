/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/engineProtocol.mjs encodes and decodes the engine's protobuf messages by hand, so a mistake there (a wrong field number, a
// wire type, a packed field read as unpacked) fails quietly as wrong numbers rather than an error. These tests hold it to the schema
// itself, protocol/engineProtocol.proto, through protobufjs: every command it encodes is read back by protobufjs, and every event,
// session reply and result file protobufjs writes is read back by it, field for field.

import test from 'node:test';
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
    checkpointPayloadTime, decodeCheckpointPayload, decodeEngineEvent, decodeResultColumns, decodeResultFile, isResultColumns, resultColumnSample, resultColumnSamples, decodeResultHeaderPayload, decodeResultIndexPayload, decodeSampleBatchPayload, encodeEngineCommand
} from '../src/engineProtocol.mjs';
import { concat, decodeMessage, encodeMessage as encoded, resultFile, uint32BigEndian as uint32 } from './fixtures/engineMessages.mjs';

const json = (value) => Array.from(new TextEncoder().encode(JSON.stringify(value)));

// What protobufjs reads from a command frame (after its 4-byte length).
function readCommand(frame) {
    const length = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, false);
    assert.equal(length, frame.length - 4, 'The frame starts with its own length.');
    return decodeMessage('EngineCommand', frame.subarray(4));
}

test('every command reads back from the schema as what was sent', () => {
    const cases = [
        [{ type: 'setPacing', pacing: { mode: 'fastest' } }, { setPacing: { mode: 'PACING_MODE_FASTEST', simulationSecondsPerWallSecond: 1 } }],
        [{ type: 'setPacing', pacing: { mode: 'realTime', simulationSecondsPerWallSecond: 7 } }, { setPacing: { mode: 'PACING_MODE_REAL_TIME', simulationSecondsPerWallSecond: 1 } }],
        [{ type: 'setPacing', pacing: { mode: 'limitedRatio', simulationSecondsPerWallSecond: 2.5 } }, { setPacing: { mode: 'PACING_MODE_LIMITED_RATIO', simulationSecondsPerWallSecond: 2.5 } }],
        [{ type: 'setRunState', state: 'stopped' }, { setRunState: { state: 'RUN_STATE_STOPPED' } }],
        [{ type: 'setParameterValue', parameterId: 2 ** 40, value: -3.25 }, { setParameterValue: { parameterId: 2 ** 40, value: -3.25 } }],
        [{ type: 'scheduleParameterValue', parameterId: 9, mode: 'ramp', startTime: 1, duration: 2, targetValue: 3, baseValue: 4 },
            { scheduleParameterValue: { parameterId: 9, mode: 'PARAMETER_SCHEDULE_MODE_RAMP', startTime: 1, duration: 2, targetValue: 3, baseValue: 4 } }],
        [{ type: 'scheduleParameterValue', parameterId: 9, mode: 'piecewise', samples: [{ time: 0, value: 1 }, { time: 5, value: 2 }] },
            { scheduleParameterValue: { parameterId: 9, mode: 'PARAMETER_SCHEDULE_MODE_PIECEWISE', startTime: 0, duration: 0, targetValue: 0, baseValue: 0, samples: [{ time: 0, value: 1 }, { time: 5, value: 2 }] } }],
        [{ type: 'scheduleParameterValue', parameterId: 9, mode: 'waveform', baseValue: 1, waveform: { shape: 'square', amplitude: 2, frequency: 0.5, phaseDegrees: 90, dutyCycle: 0.25, seed: 7 } },
            { scheduleParameterValue: { parameterId: 9, mode: 'PARAMETER_SCHEDULE_MODE_WAVEFORM', startTime: 0, duration: 0, targetValue: 0, baseValue: 1, waveformShape: 'WAVEFORM_SHAPE_SQUARE', amplitude: 2, frequency: 0.5, phaseDegrees: 90, dutyCycle: 0.25, seed: 7 } }],
        [{ type: 'advanceTo', time: 12.5 }, { advanceTo: { time: 12.5 } }],
        [{ type: 'advanceTo', time: 12.5, takeCheckpoints: true }, { advanceTo: { time: 12.5, takeCheckpoints: true } }],
        [{ type: 'appendInputSamples', parameterId: 4, samples: [{ time: 1, value: 10 }, { time: 2, value: 20 }] },
            { appendInputSamples: { parameterId: 4, samples: [{ time: 1, value: 10 }, { time: 2, value: 20 }] } }],
        [{ type: 'appendInputSamples', parameterId: 4, samples: [], replaceFrom: 3 }, { appendInputSamples: { parameterId: 4, replace: true, replaceFrom: 3 } }],
        [{ type: 'appendInputSamples', parameterId: 4, samples: [], followStateId: 7, followFrom: 30 }, { appendInputSamples: { parameterId: 4, followStateId: 7, followFrom: 30 } }],
        [{ type: 'appendInputSamples', parameterId: 4, samples: [], followStateId: 7, followFrom: 30, followLimits: { minimum: 0, maximum: 2000 } },
            { appendInputSamples: { parameterId: 4, followStateId: 7, followFrom: 30, followBounded: true, followMinimum: 0, followMaximum: 2000 } }],
        [{ type: 'restoreCheckpoint', time: 600, overrides: [{ stateId: 2, value: 21.5 }, { stateId: 3, value: -1 }] },
            { restoreCheckpoint: { time: 600, overrides: [{ stateId: 2, value: 21.5 }, { stateId: 3, value: -1 }] } }],
        [{ type: 'restoreState', time: 60, values: [1, 2.5, -3], providerStates: [{ nodeId: 8, payload: new Uint8Array([0, 255, 7]) }] },
            { restoreState: { time: 60, values: [1, 2.5, -3], providerStates: [{ nodeId: 8, payload: [0, 255, 7] }] } }],
        [{ type: 'retainCheckpointsFrom', time: 1200 }, { retainCheckpointsFrom: { time: 1200 } }]
    ];
    cases.forEach(([command, payload], index) => {
        assert.deepEqual(readCommand(encodeEngineCommand(index + 1, command)), { protocolVersion: 1, sequence: index + 1, ...payload }, command.type);
    });
    assert.deepEqual(readCommand(encodeEngineCommand(5, { type: 'advanceTo', time: 1, batch: 3, applyAt: 0.75 })), { protocolVersion: 1, sequence: 5, advanceTo: { time: 1 }, batch: 3, applyAt: 0.75 });
});

test('a command the engine could not carry out is refused before it is sent', () => {
    const refuses = (command, pattern) => assert.throws(() => encodeEngineCommand(1, command), pattern);
    refuses({ type: 'setPacing', pacing: { mode: 'slowest' } }, /Unsupported simulation pacing mode/);
    refuses({ type: 'setPacing', pacing: { mode: 'limitedRatio', simulationSecondsPerWallSecond: 0 } }, /finite positive ratio/);
    refuses({ type: 'setRunState', state: 'sleeping' }, /Unsupported execution state/);
    refuses({ type: 'setParameterValue', parameterId: 3, value: Infinity }, /double must be finite/);
    refuses({ type: 'scheduleParameterValue', parameterId: -1, mode: 'step' }, /positive safe integer/);
    refuses({ type: 'scheduleParameterValue', parameterId: 1, mode: 'zigzag' }, /Unsupported parameter schedule mode/);
    refuses({ type: 'scheduleParameterValue', parameterId: 1, mode: 'piecewise', samples: [{ time: 0, value: 1 }] }, /at least two samples/);
    refuses({ type: 'scheduleParameterValue', parameterId: 1, mode: 'waveform', waveform: { shape: 'noise', amplitude: 1, frequency: 0 } }, /Noise needs a frequency/);
    refuses({ type: 'appendInputSamples', parameterId: 1.5, samples: [] }, /positive safe integer parameter identifier/);
    refuses({ type: 'restoreState', time: 0, values: [1, NaN] }, /state to restore must be finite/);
    refuses({ type: 'restoreCheckpoint', time: 0, overrides: [{ stateId: -2, value: 1 }] }, /non-negative safe integer/);
    refuses({ type: 'explode' }, /Unsupported engine command/);
    const samples = Array.from({ length: 60000 }, (_, index) => ({ time: index, value: index }));
    refuses({ type: 'appendInputSamples', parameterId: 1, samples }, /frame is too large/);
});

test('events written to the schema are read back field for field', () => {
    const event = (payload) => decodeEngineEvent(encoded('EngineEvent', { protocolVersion: 1, ...payload }));
    assert.deepEqual(event({ capabilities: { metisAvailable: true, metisVersion: '5.2', parameterScheduleModes: ['step', 'waveform'], heldCommands: true } }).capabilities,
        { metisAvailable: true, metisVersion: '5.2', parameterScheduleModes: ['step', 'waveform'], heldCommands: true });
    assert.deepEqual(event({ capabilities: {} }).capabilities, { metisAvailable: false, metisVersion: '' }, 'An old engine says nothing of schedules or held commands.');
    assert.deepEqual(event({ stateTable: { states: [{ stateId: 2 }, { stateId: 2 ** 33 }] } }).stateTable, [2, 2 ** 33]);
    assert.deepEqual(event({ sessionInfo: { algebraicStateIds: [3, 300, 2 ** 35], features: ['followState'] } }).sessionInfo, { algebraicStateIds: [3, 300, 2 ** 35], features: ['followState'] }, 'Packed, as proto3 writes it.');
    assert.deepEqual(event({ sessionInfo: {} }).sessionInfo, { algebraicStateIds: [], features: [] }, 'An older engine says nothing of what it can do.');
    assert.deepEqual(event({ runFailure: { code: 'relationshipNonFinite', message: 'The relationship 12 produced a non-finite value for state 3 at 1.000000 s.', arguments: [
        { name: 'relationship', text: '', entityKind: 'edge', entityId: '12' }, { name: 'time', number: 1 }
    ] } }).runFailure, { code: 'relationshipNonFinite', message: 'The relationship 12 produced a non-finite value for state 3 at 1.000000 s.', arguments: [
        { name: 'relationship', text: '', entityKind: 'edge', entityId: '12' }, { name: 'time', number: 1 }
    ] }, 'Why a run stopped, with the values its sentence holds.');
    assert.deepEqual(event({ runFailure: { message: 'Out of memory.' } }).runFailure, { code: '', message: 'Out of memory.', arguments: [] }, 'A failure the engine has no code for.');
    const { providerStates, ...reply } = event({
        sessionReply: { sequence: 41, ok: true, time: 600, values: [20, 5.5], providerStates: [{ nodeId: 8, payload: [1, 2, 3] }], computeNanoseconds: 2 ** 36, checkpointsTaken: 2 }
    }).sessionReply;
    assert.deepEqual(reply, { sequence: 41, ok: true, message: '', time: 600, values: [20, 5.5], computeNanoseconds: 2 ** 36, checkpointsTaken: 2 });
    assert.deepEqual(providerStates.map(({ nodeId, payload }) => ({ nodeId, payload: [...payload] })), [{ nodeId: 8, payload: [1, 2, 3] }], 'A provider\'s saved state stays as bytes.');
    assert.deepEqual(event({ sessionReply: { sequence: 42, message: 'No checkpoint at 5 s.' } }).sessionReply,
        { sequence: 42, ok: false, message: 'No checkpoint at 5 s.', time: 0, values: [], providerStates: [], computeNanoseconds: 0, checkpointsTaken: 0 });
});

test('fields written unpacked, or unknown to this reader, are still read', () => {
    // A repeated varint written one by one (as an older writer may) rather than packed; a reply's single value as a fixed64.
    const info = new Uint8Array([8, 1, 50, 4, 8, 3, 8, 4]);
    assert.deepEqual(decodeEngineEvent(info).sessionInfo, { algebraicStateIds: [3, 4], features: [] });
    const value = new Float64Array([2.5]);
    const reply = new Uint8Array([8, 1, 42, 11, 8, 7, 41, ...new Uint8Array(value.buffer)]);
    assert.deepEqual(decodeEngineEvent(reply).sessionReply.values, [2.5]);
    // A fixed32 field this reader does not know is passed over.
    assert.deepEqual(decodeEngineEvent(new Uint8Array([8, 1, 0x7d, 1, 2, 3, 4])), { protocolVersion: 1 });
});

test('malformed protobuf is refused with what is wrong with it', () => {
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 1, 0x7b])), /Unsupported Protobuf wire type 3/);
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 1, 0x79, 1, 2])), /Truncated Protobuf fixed64 field/);
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 1, 0x7d, 1])), /Truncated Protobuf fixed32 field/);
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 1, 26, 9, 1])), /Truncated Protobuf length-delimited field/);
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 0x80, 0x80])), /Invalid Protobuf varint/);
    assert.throws(() => decodeEngineEvent(encoded('EngineEvent', { protocolVersion: 1, stateTable: { states: [{ stateId: 0 }] } })), /invalid state identifier/);
    assert.throws(() => decodeEngineEvent(new Uint8Array([8, 1, 34, 3, 10, 1, 0])), /packed double field has an invalid length/);
});

// ---- result files ---------------------------------------------------------------------------------------------------------

const times = (result) => result.samples.map((sample) => sample.time);

test('a result file is read whole: its samples, checkpoints, stability findings and interventions', () => {
    const file = resultFile({
        metadata: { solver: 'euler' },
        header: {
            checkpoints: [{ uuid: 'c-1', time: 3, values: [30, 3], solverKind: 'euler', solverVersion: 2, providerStates: [{ nodeId: 8, payload: [1, 2, 3, 4, 5] }] }],
            stabilityFindings: [{ nodeId: 1, stateId: 2, code: 'oscillation', message: 'It rings.', globalTime: Infinity, arguments: [
                { name: 'steps', number: 12 }, { name: 'variant', text: 'grows' }, { name: 'states', text: 'Tank · Level', entityKind: 'state', entityId: '2' }
            ] }],
            interventions: [
                { appliedTime: 1, setValue: { parameterId: 20, value: 0.5 } },
                { appliedTime: 2, schedule: { parameterId: 20, mode: 'PARAMETER_SCHEDULE_MODE_PIECEWISE', samples: [{ time: 0, value: 1 }, { time: 1, value: 2 }] } },
                { appliedTime: 3, schedule: { parameterId: 21, mode: 'PARAMETER_SCHEDULE_MODE_WAVEFORM', baseValue: 1, waveformShape: 'WAVEFORM_SHAPE_TRIANGLE', amplitude: 2, frequency: 0.5, seed: 9 } },
                { appliedTime: 4, schedule: { parameterId: 22, mode: 'PARAMETER_SCHEDULE_MODE_STEP', targetValue: 5 } }
            ]
        }
    });
    const result = decodeResultFile(file);
    assert.equal(result.resultVersion, 2);
    assert.equal(result.solver, 'euler', 'The metadata is spread onto the result.');
    assert.equal(result.sampleCount, 6);
    assert.deepEqual(times(result), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(result.samples[4].states, [{ stateId: 2, value: 40 }, { stateId: 3, value: 4 }]);
    assert.deepEqual(result.checkpoints, [{ uuid: 'c-1', time: 3, solver: { kind: 'euler', version: 2 }, states: [{ stateId: 2, value: 30 }, { stateId: 3, value: 3 }], providerStates: [{ nodeId: 8, payload: 'AQIDBAU=' }] }]);
    assert.deepEqual(result.stabilityFindings, [{ nodeId: 1, stateId: 2, code: 'oscillation', message: 'It rings.', globalTime: Infinity, arguments: [
        { name: 'steps', number: 12 }, { name: 'variant', text: 'grows' }, { name: 'states', text: 'Tank · Level', entityKind: 'state', entityId: '2' }
    ] }], 'A finding keeps the values its sentence holds, a part of the model by its kind and id.');
    assert.deepEqual(result.interventions, [
        { time: 1, kind: 'value', parameterId: 20, value: 0.5 },
        { time: 2, kind: 'schedule', parameterId: 20, mode: 'piecewise', startTime: 0, duration: 0, targetValue: 0, baseValue: 0, samples: [{ time: 0, value: 1 }, { time: 1, value: 2 }] },
        { time: 3, kind: 'schedule', parameterId: 21, mode: 'waveform', startTime: 0, duration: 0, targetValue: 0, baseValue: 1, waveform: { shape: 'triangle', amplitude: 2, frequency: 0.5, phaseDegrees: 0, dutyCycle: 0, seed: 9 } },
        { time: 4, kind: 'schedule', parameterId: 22, mode: 'step', startTime: 0, duration: 0, targetValue: 5, baseValue: 0 }
    ]);
});

test('a provider\'s saved state is base64, padded as the standard has it, whatever its length', () => {
    for (let length = 0; length <= 7; length += 1) {
        const payload = Array.from({ length }, (_, index) => (index * 97 + 13) % 256);
        const result = decodeResultFile(resultFile({ header: { checkpoints: [{ time: 0, values: [0, 0], providerStates: [{ nodeId: 1, payload }] }] } }));
        assert.equal(result.checkpoints[0].providerStates[0].payload, Buffer.from(payload).toString('base64'), `${length} bytes`);
    }
});

test('a result is read in part: a time range, thinned to a number of samples, or the batch nearest a time', () => {
    const file = resultFile({ batches: [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]] });
    assert.deepEqual(times(decodeResultFile(file, { startTime: 3, endTime: 6 })), [3, 4, 5, 6]);
    assert.deepEqual(times(decodeResultFile(file, { maximumSamples: 4 })), [0, 3, 6, 9, 11], 'Every third, and always the last.');
    assert.deepEqual(times(decodeResultFile(file, { nearestTime: 5.5 })), [4, 5, 6, 7], 'The batch that holds it.');
    assert.deepEqual(times(decodeResultFile(file, { nearestTime: 100 })), [8, 9, 10, 11], 'Past the end, the last batch.');
    assert.deepEqual(times(decodeResultFile(file, { nearestTime: -100 })), [0, 1, 2, 3]);
    assert.equal(decodeResultFile(file, { startTime: 20 }).samples.length, 0);
});

test('a result file whose parts disagree is refused', () => {
    assert.throws(() => decodeResultFile(resultFile({ version: 1 })), /Unsupported KJR result version 1/);
    assert.throws(() => decodeResultFile(resultFile({ tamper: (index) => ({ ...index, sampleCount: index.sampleCount + 1 }) })), /sample index is incomplete/);
    assert.throws(() => decodeResultFile(resultFile({ tamper: (index) => ({ ...index, batches: index.batches.map((entry, position) => (position ? { ...entry, offset: entry.offset + 1 } : entry)) }) })), /batch index is invalid/);
    assert.throws(() => decodeResultFile(resultFile({ tamper: (index) => ({ ...index, batches: index.batches.slice(0, 1), sampleCount: 3 }) })), /sample index is incomplete/, 'A batch left out of the index.');
    assert.throws(() => decodeResultFile(resultFile({ tamper: (index) => ({ ...index, batches: index.batches.map((entry) => ({ ...entry, startTime: entry.startTime + 0.5 })) }) })), /inconsistent with its index/);
    assert.throws(() => decodeResultFile(resultFile({ header: { checkpoints: [{ time: 0, values: [1] }] } })), /inconsistent state vector/);
    const file = resultFile();
    const shortened = concat(file.subarray(0, file.length - 8), uint32(file.length), new TextEncoder().encode('KJIX'));
    assert.throws(() => decodeResultFile(shortened), /section lengths are invalid/);
});

test('a result file read with its last checkpoint only is the same but for the others', () => {
    const checkpoints = [0, 1, 2].map((time) => ({ uuid: `c-${time}`, time, values: [time, -time], solverKind: 'euler', solverVersion: 1 }));
    const file = resultFile({ header: { checkpoints } });
    const whole = decodeResultFile(file, { checkpoints: 'all' });
    const last = decodeResultFile(file, { checkpoints: 'last' });
    assert.equal(whole.checkpoints.length, 3);
    assert.deepEqual(last, { ...whole, checkpoints: [whole.checkpoints[2]] });
    // Only the last unless all are asked for (docs/proposals/largerProjects.md, recommendation 14), or none.
    assert.deepEqual(decodeResultFile(file), last);
    assert.deepEqual(decodeResultFile(file, { checkpoints: 'none' }), { ...whole, checkpoints: [] });
    assert.deepEqual(decodeResultFile(resultFile(), { checkpoints: 'last' }).checkpoints, []);
});

test('a result\'s header, index and batches can be read one at a time, for a reader that seeks', () => {
    const { checkpointPayloads, ...header } = decodeResultHeaderPayload(encoded('ResultFile', {
        resultVersion: 2, metadataJson: json({ resultVersion: 2 }), stateTable: { states: [{ stateId: 2 }, { stateId: 3 }] },
        checkpoints: [{ uuid: 'c', time: 1, values: [1, 2], solverKind: 'rk4', solverVersion: 1, providerStates: [{ nodeId: 4, payload: [255] }] }]
    }));
    assert.deepEqual(header, {
        resultVersion: 2, metadata: { resultVersion: 2 }, stateIds: [2, 3]
    });
    assert.equal(checkpointPayloadTime(checkpointPayloads[0]), 1, 'Its time is read without the rest of it.');
    assert.deepEqual(checkpointPayloads.map((payload) => decodeCheckpointPayload(payload, [2, 3])),
        [{ uuid: 'c', time: 1, solver: { kind: 'rk4', version: 1 }, states: [{ stateId: 2, value: 1 }, { stateId: 3, value: 2 }], providerStates: [{ nodeId: 4, payload: '/w==' }] }]);
    assert.throws(() => decodeCheckpointPayload(checkpointPayloads[0], [2]), /inconsistent state vector/);
    assert.deepEqual(decodeResultIndexPayload(encoded('ResultIndex', { resultVersion: 2, sampleCount: 3, batches: [{ startTime: 0, endTime: 2, offset: 40, length: 70, sampleCount: 3 }] })),
        { resultVersion: 2, sampleCount: 3, batches: [{ startTime: 0, endTime: 2, offset: 40, length: 70, sampleCount: 3 }] });
    const batch = encoded('SampleBatch', { times: [0, 1], stateCount: 2, values: [1, 2, 3, 4] });
    assert.deepEqual(decodeSampleBatchPayload(batch, [2, 3]), [
        { time: 0, states: [{ stateId: 2, value: 1 }, { stateId: 3, value: 2 }] },
        { time: 1, states: [{ stateId: 2, value: 3 }, { stateId: 3, value: 4 }] }
    ]);
    assert.throws(() => decodeSampleBatchPayload(batch, [2]), /inconsistent dimensions/);
});

// A checkpoint's solver state and a provider's state come back as base64, as a restart takes them: the same text Node's own base64 gives,
// at every length (each padding), held as one string. Built a character at a time it was a rope of one-character pieces, about 32 bytes
// of memory a character (docs/proposals/largerProjects.md, recommendation 13): 1.3 MB for the 31,647 bytes of a 40-firefly checkpoint.
test('a checkpoint\'s solver and provider states are the base64 Node gives, each held as one string', () => {
    const checkpoint = (state) => encoded('ResultFile', {
        resultVersion: 2, metadataJson: json({ resultVersion: 2 }), stateTable: { states: [{ stateId: 2 }] },
        checkpoints: [{ uuid: 'c', time: 1, values: [1], solverKind: 'dormandPrince', solverVersion: 2, solverState: state, providerStates: [{ nodeId: 4, payload: state }] }]
    });
    for (let length = 1; length <= 9; ++length) {
        const state = Array.from({ length }, (_, index) => (index * 97 + 13) & 255);
        const { checkpointPayloads } = decodeResultHeaderPayload(checkpoint(state));
        const decoded = decodeCheckpointPayload(checkpointPayloads[0], [2]);
        assert.equal(decoded.solver.state, Buffer.from(state).toString('base64'), `${length} bytes`);
        assert.equal(decoded.providerStates[0].payload, Buffer.from(state).toString('base64'), `${length} bytes`);
    }
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc');
    const state = Array.from({ length: 31647 }, (_, index) => (index * 131) & 255);
    const payload = decodeResultHeaderPayload(checkpoint(state)).checkpointPayloads[0];
    collect();
    const before = process.memoryUsage().heapUsed;
    const kept = Array.from({ length: 40 }, () => decodeCheckpointPayload(payload, [2]));
    collect();
    const each = (process.memoryUsage().heapUsed - before) / kept.length;
    assert.equal(kept[0].solver.state, Buffer.from(state).toString('base64'));
    // Two strings of 42,196 characters (the solver's and the provider's), about 84 KB; as ropes they were about 2.7 MB.
    assert.ok(each < 200 * 1024, `A decoded checkpoint holds ${Math.round(each / 1024)} KB.`);
});

// docs/proposals/largerProjects.md, recommendation 15: a result held as typed columns gives every sample decodeResultFile gives, value for
// value, its recorded parts included where its batch has them and absent where it has none, with the rest the same.
function resultWithParts() {
    const stateIds = [2, 3];
    const parts = [{ sourceId: 7, stateId: 3, negated: false }, { sourceId: 8, stateId: 2, negated: true }];
    const batches = [
        { times: [0, 0.5, 1], parts: true },
        { times: [1.5, 2], parts: false },
        { times: [2.5, 3, 3.5, 4], parts: true }
    ];
    const headerBytes = encoded('ResultFile', {
        resultVersion: 2, metadataJson: json({ resultVersion: 2, lifecycle: 'completed' }), stateTable: { states: stateIds.map((stateId) => ({ stateId })) },
        partTable: { parts: parts.map(({ sourceId, stateId, negated }) => ({ sourceId, stateId, negated })) },
        checkpoints: [0, 2, 4].map((time) => ({ uuid: `c-${time}`, time, values: [time, -time], solverKind: 'euler', solverVersion: 1 }))
    });
    let offset = 8 + headerBytes.length;
    const sections = [];
    const entries = [];
    for (const { times, parts: withParts } of batches) {
        const batch = encoded('SampleBatch', {
            times, stateCount: 2, values: times.flatMap((time) => [Math.sin(time), time / 3]),
            ...(withParts ? { partCount: 2, partValues: times.flatMap((time) => [time * 0.1, time === 3 ? Number.NaN : -time]) } : {})
        });
        sections.push(uint32(batch.length), batch);
        entries.push({ startTime: times[0], endTime: times.at(-1), offset, length: batch.length, sampleCount: times.length });
        offset += 4 + batch.length;
    }
    const index = encoded('ResultIndex', { resultVersion: 2, sampleCount: 9, batches: entries });
    return concat(new Uint8Array([0x4b, 0x4a, 0x52, 0x02]), uint32(headerBytes.length), headerBytes, ...sections, index, uint32(index.length), new TextEncoder().encode('KJIX'));
}

test('a result held as typed columns gives every sample, part and detail decodeResultFile gives', () => {
    const file = resultWithParts();
    for (const checkpoints of ['last', 'all', 'none']) {
        const samples = decodeResultFile(file, { checkpoints });
        const columns = decodeResultColumns(file, { checkpoints });
        assert.ok(isResultColumns(columns) && !isResultColumns(samples));
        assert.ok(columns.times instanceof Float64Array && columns.values instanceof Float64Array && columns.partValues instanceof Float64Array);
        assert.equal(columns.values.length, 9 * 2);
        assert.deepEqual(Array.from(columns.partsPresent), [1, 1, 1, 0, 0, 1, 1, 1, 1]);
        const { times, values, partValues, partsPresent, stateIds, ...rest } = columns;
        assert.deepEqual(stateIds, [2, 3]);
        assert.deepEqual({ ...rest, samples: resultColumnSamples(columns) }, samples, checkpoints);
        samples.samples.forEach((sample, index) => assert.deepEqual(resultColumnSample(columns, index), sample));
    }
    assert.ok(Number.isNaN(decodeResultColumns(file).partValues[6 * 2 + 1]), 'A part that could not be worked out reads NaN.');
    // Without parts: no part columns at all.
    const plain = decodeResultColumns(resultFile());
    assert.equal(plain.partValues, undefined);
    assert.deepEqual(resultColumnSamples(plain), decodeResultFile(resultFile()).samples);
});
