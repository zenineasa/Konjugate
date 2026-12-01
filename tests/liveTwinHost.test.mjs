/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Playing a finished data log back as if it were arriving (src/liveTwinHost.mjs), with a clock the test moves.

import assert from 'node:assert/strict';
import test from 'node:test';
import { cycleEvent, inputChanges, playRecording, thinned } from '../src/liveTwinHost.mjs';

const log = [
    '# konjugate data log: 1', '# time: seconds since start', '# inputs: u', '# outputs: y', 'time,u [-],y [-]',
    '0,1,10', '60,,11', '120,0,12', '180,,13'
].join('\n') + '\n';

test('a recording arrives at the speed asked for, in time order, and says when it is through', async () => {
    let clock = 0;
    const arrived = [];
    let header = null;
    let ended = false;
    const player = playRecording(log, 60, {
        onHeader: (value) => { header = value; },
        onObservations: (observations) => arrived.push(observations.map((observation) => `${observation.time} ${observation.signal}`)),
        onEnd: () => { ended = true; },
        tickMilliseconds: 1,
        now: () => clock
    });
    assert.deepEqual(header.signals.map((signal) => signal.name), ['u', 'y']);
    assert.deepEqual(arrived, [['0 u', '0 y']], 'At the start only the first row has arrived.');
    clock = 1000; // one wall second is a minute of the log
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(arrived.flat(), ['0 u', '0 y', '60 y']);
    clock = 3000;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(ended, true);
    assert.deepEqual(arrived.flat(), ['0 u', '0 y', '60 y', '120 u', '120 y', '180 y']);
    player.stop();
});

test('as fast as it can go, the whole recording arrives at once', () => {
    const arrived = [];
    let ended = false;
    playRecording(log, Infinity, { onHeader: () => {}, onObservations: (observations) => arrived.push(observations.length), onEnd: () => { ended = true; } });
    assert.deepEqual(arrived, [6]);
    assert.equal(ended, true);
});

test('a series sent to the control room is thinned, its first and last points kept', () => {
    const series = Array.from({ length: 1000 }, (_, index) => ({ time: index, value: index * 2 }));
    const few = thinned(series, 80);
    assert.equal(few.length, 80);
    assert.deepEqual([few[0], few.at(-1)], [series[0], series.at(-1)]);
    assert.equal(thinned(series.slice(0, 5), 80).length, 5, 'A short series is sent whole.');
});

test('an input is sent as its changes: each step\'s first reading', () => {
    const readings = [0, 0, 0, 5, 5, 2, 2, 2].map((value, time) => ({ time, value }));
    assert.deepEqual(inputChanges(readings), [{ time: 0, value: 0 }, { time: 3, value: 5 }, { time: 5, value: 2 }]);
    assert.deepEqual(inputChanges([]), []);
});

test('a move sent to the twin window says what it did about input readings that changed after they were sent', () => {
    const cycle = { index: 2, anchor: 400, now: 1000, jumps: {}, window: {}, forecast: {}, trend: null, trends: {}, wallSeconds: 0, corrections: {}, observed: [], unobserved: [], inputs: { heater: [] }, inferred: {} };
    assert.deepEqual(cycleEvent(cycle, {}).cycle.inputCorrections, [], 'None, when nothing changed.');
    const inputCorrections = [{ signal: 'heater', time: 100, applied: 'rebuilt', from: 0 }];
    assert.deepEqual(cycleEvent({ ...cycle, inputCorrections }, {}).cycle.inputCorrections, inputCorrections);
});

test('a move is sent whole for the signals drawn as strips, and for the others only their readings', () => {
    const rows = [{ time: 10, measured: 1, simulated: 1.1, error: 0.1 }, { time: 20, measured: 2, simulated: 2.2, error: 0.2 }];
    const cycle = { index: 2, anchor: 0, now: 20, jumps: {}, window: { a: rows, b: rows }, forecast: { a: [{ time: 30, value: 3 }], b: [{ time: 30, value: 3 }] }, trend: null, trends: {}, wallSeconds: 0, corrections: {}, observed: [], unobserved: [], inputs: {}, inferred: {} };
    const everything = cycleEvent(cycle, {}).cycle;
    assert.deepEqual([everything.window, everything.forecast], [cycle.window, cycle.forecast], 'With no say, every signal whole.');
    const lean = cycleEvent(cycle, {}, null, new Set(['a'])).cycle;
    assert.deepEqual(lean.window, { a: rows, b: [{ time: 10, measured: 1 }, { time: 20, measured: 2 }] });
    assert.deepEqual(lean.forecast, { a: cycle.forecast.a });
    const none = cycleEvent(cycle, {}, null, new Set()).cycle;
    assert.deepEqual([Object.keys(none.forecast), none.window.a[0]], [[], { time: 10, measured: 1 }], 'On the Overview, readings only.');
});
