/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The device demonstrations' simulated devices (src/twinDemoDevices.mjs), read as the twin reads them (src/bacnetSource.mjs,
// src/modbusSource.mjs): the house's controller browsed for its objects, named and with units as the recording has them, its heaters
// as outputs, and followed at 1200× by the demonstration's clock, each reading what the recording held at its time (as a 32 bit float),
// a reading a recorded minute, with the polls paced by the computer's clock rather than the demonstration's; the motor's drive read
// with its register map and followed in real time, the same way. A device stops when asked, and answers no more.
//
// Run manually (it needs no engine; scripts/testEngine.mjs runs it with the other long checks):
//   node tests/engine/twinDemoDevices.mjs

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { browseBacnet, followBacnet } from '../../src/bacnetSource.mjs';
import { readDataLog } from '../../src/dataLog.mjs';
import { followModbus, readModbusRegisters } from '../../src/modbusSource.mjs';
import { startDemoDevice } from '../../src/twinDemoDevices.mjs';
import { twinDemonstrations } from '../../src/twinDemonstrations.mjs';

const examplesDirectory = join(import.meta.dirname, '..', '..', 'examples');
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const recording = async (name) => readDataLog(await readFile(join(examplesDirectory, 'dataSources', name), 'utf8'));
// What the recording held for a signal at a time: its latest value up to then.
function heldAt(log, signal, time) {
    let value;
    for (const observation of log.observations) if (observation.signal === signal && observation.time <= time) value = observation.value;
    return value;
}
const clockOf = (device) => () => device.clock.start + (Date.now() - device.clock.realStart) * device.clock.speed;

test('the house controller is browsed as the recording names it, and followed at 1200× by its clock', async () => {
    const demo = twinDemonstrations.houseBacnet;
    const log = await recording(demo.log);
    const device = await startDemoDevice(demo, { examplesDirectory, speed: 1200 });
    try {
        assert.equal(device.kind, 'bacnet');
        assert.equal(device.interval, 50);
        const browsed = await browseBacnet({ address: device.address, instance: device.instance });
        assert.equal(browsed.device.instance, 1709);
        const byName = new Map(browsed.objects.map((object) => [object.name, object]));
        for (const signal of log.header.signals) {
            assert.ok(byName.has(signal.name), `${signal.name} is among the controller's objects`);
            assert.equal(byName.get(signal.name).unit, signal.unit, `${signal.name} has the recording's unit`);
        }
        assert.match(byName.get('livingRoomHeater').id, /^analogOutput:|^1:/, 'a heater is an output');
        assert.match(byName.get('livingRoomTemperature').id, /^analogInput:|^0:/, 'a temperature is an input');

        const observations = [];
        let polls = 0;
        const follower = followBacnet({ address: device.address, instance: device.instance }, {
            signals: [{ object: byName.get('livingRoomTemperature').id, name: 'livingRoomTemperature', role: 'output', unit: '°C' }],
            interval: device.interval, now: clockOf(device),
            onObservations: (batch) => { polls += 1; observations.push(...batch); },
            onError: (error) => { throw error; }
        });
        await pause(1500);
        follower.stop();
        // A poll every 50 ms of the computer's time: some thirty in a second and a half, not as many as the device would answer.
        assert.ok(polls >= 10 && polls <= 40, `${polls} polls in 1.5 s`);
        // Each reading in the demonstration's time, about a recorded minute apart, the recording's value within a recorded minute or two
        // of it: at 1200× the device plays its recording every 20 ms, 24 recorded seconds, and a reading is timed at the middle of its
        // request and answer, which a busy computer stretches.
        const epochOffset = (log.header.epoch - Math.floor(device.clock.start / 1000) * 1000) / 1000;
        for (const [index, observation] of observations.entries()) {
            const time = observation.time - epochOffset;
            const near = [-120, -60, 0, 60, 120].map((shift) => Math.fround(heldAt(log, 'livingRoomTemperature', time + shift)));
            assert.ok(near.includes(observation.value), `reading ${index} at ${time.toFixed(0)} s is ${observation.value}, the recording held ${near.join(', ')}`);
            if (index) assert.ok(observation.time - observations[index - 1].time > 20 && observation.time - observations[index - 1].time < 400, 'about a recorded minute between readings');
        }
    } finally {
        await device.stop();
    }
    await assert.rejects(browseBacnet({ address: device.address, instance: device.instance }, { timeout: 500 }), 'a stopped controller answers no more');
});

test('the motor drive is read with its register map, and followed in real time', async () => {
    const demo = twinDemonstrations.motorModbus;
    const log = await recording(demo.log);
    const device = await startDemoDevice(demo, { examplesDirectory, speed: 1 });
    try {
        assert.equal(device.kind, 'modbus');
        assert.equal(device.mapName, 'motorDriveRegisters.csv');
        const target = { host: device.host, port: device.port, unitId: device.unitId };
        const read = await readModbusRegisters(target, device.map);
        assert.deepEqual(read.rows.map((row) => [row.name, row.unit, row.problem ?? null]), [['motorVoltage', 'V', null], ['motorSpeed', 'rad/s', null]]);
        assert.equal(read.problems.length, 0);

        const observations = [];
        const follower = followModbus(target, {
            map: device.map, interval: device.interval, now: clockOf(device),
            signals: [{ register: 'motorVoltage', name: 'motorVoltage', role: 'input', unit: 'V' }, { register: 'motorSpeed', name: 'motorSpeed', role: 'output', unit: 'rad/s' }],
            onObservations: (batch) => observations.push(...batch),
            onError: (error) => { throw error; }
        });
        await pause(1000);
        follower.stop();
        const speeds = observations.filter((observation) => observation.signal === 'motorSpeed');
        assert.ok(speeds.length >= 8 && speeds.length <= 25, `${speeds.length} readings of the speed in a second`);
        const recorded = new Set(log.observations.filter((observation) => observation.signal === 'motorSpeed').map((observation) => Math.fround(observation.value)));
        for (const observation of speeds) assert.ok(recorded.has(observation.value), `${observation.value} is one of the recording's speeds`);
    } finally {
        await device.stop();
    }
    await assert.rejects(readModbusRegisters({ host: device.host, port: device.port, unitId: 1 }, device.map), 'a stopped drive answers no more');
});
