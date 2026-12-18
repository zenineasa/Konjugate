/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Modbus source (src/modbusSource.mjs) against a simulated device (tests/fixtures/modbusDevice.mjs): modbus-serial's own server,
// written independently of Konjugate's client, behind a proxy that records every function code and misbehaves as real devices do
// (docs/proposals/bacnetAndModbus.md, "How it will be tested"). Each thing found to go wrong with a real device is a test of its own:
// a device that restarts and drops the connection, a request never answered, an exception, "no sensor" as 65535, a float in each word
// order, an address counted from one, a block with an unimplemented register in it, one connection only, forty devices with one much
// slower than the rest. And on a serial line (RTU), against modbus-serial's own RTU server on one of serialport's mock ports: reads and
// polls with the unit address and the CRC, a garbled answer, a device gone silent, a port that is not there. Across them all, the
// devices were sent nothing but the four reads.
//
// Run manually (it needs no engine; scripts/testEngine.mjs runs it with the other long checks):
//   node tests/engine/modbusSource.mjs

import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { followModbus, readModbusRegisters } from '../../src/modbusSource.mjs';
import { startModbusDevice } from '../fixtures/modbusDevice.mjs';
import { startModbusSerialDevice } from '../fixtures/modbusSerialDevice.mjs';
import { modbusCrc } from '../../src/modbusSource.mjs';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function waitUntil(condition, what, timeout = 15000) {
    const started = Date.now();
    while (!condition()) {
        if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${what}.`);
        await pause(10);
    }
}
const header = 'name,kind,address,type,order,bit,scale,offset,invalid,counter,unit';
const map = (...rows) => [header, ...rows].join('\n');

// Every function code any simulated device was sent, over the whole file.
const everyCodeSent = [];
const devices = [];
const serialDevices = [];
async function serialDevice(options) {
    const started = await startModbusSerialDevice(options);
    serialDevices.push(started);
    return started;
}
async function device(options) {
    const started = await startModbusDevice(options);
    devices.push(started);
    return started;
}
// After every test: nothing but the four reads ever reached a device.
after(async () => {
    for (const started of [...devices, ...serialDevices]) everyCodeSent.push(...started.received);
    await Promise.all([...devices, ...serialDevices].map((started) => started.close()));
    if (!devices.length) return;
    assert.ok(everyCodeSent.length > 100, `The devices were asked often enough to mean something: ${everyCodeSent.length} requests.`);
    assert.deepEqual([...new Set(everyCodeSent)].filter((code) => ![1, 2, 3, 4].includes(code)), [], 'Read-only: no function code but the four reads was ever sent.');
    console.log(`Read-only: ${everyCodeSent.length} requests, function codes ${[...new Set(everyCodeSent)].sort().join(', ')}.`);
});

// Follows rows by name; keeps every batch, the notes and the errors.
function follow(target, mapText, names, options = {}) {
    const batches = [];
    const notes = [];
    const errors = [];
    const follower = followModbus({ host: target.host, port: target.port, unitId: target.unitId, timeout: 300, ...(options.device ?? {}) }, {
        map: mapText, signals: names.map((name) => ({ register: name, name, role: 'output', unit: '' })), interval: options.interval ?? 50,
        onObservations: (batch) => batches.push(batch), onNote: (note) => notes.push(note), onError: (error) => errors.push(error)
    });
    return {
        follower, batches, notes, errors,
        readings: (name) => batches.flat().filter((reading) => reading.signal === name)
    };
}

describe('the Modbus source against a simulated device', { concurrency: false }, () => {
    test('Read the registers: every row once, with the number the device returns now and its quality', async () => {
        const target = await device({ holding: { 0: 215, 1: 0b10000, 2: 0x42f6, 3: 0xe979, 10: 65535 }, input: { 0: 1200 }, coils: { 0: 1 }, discrete: { 0: 0, 1: 1 } });
        const answer = await readModbusRegisters(target, map(
            'Supply,holding,0,int16,,,0.1,273.15,,,K', 'Alarm,holding,1,,,4,,,,,', 'Power,holding,2,float32,ABCD,,,,,,kW',
            'Missing,holding,10,uint16,,,,,65535,,', 'Flow,input,0,,,,0.01,,,,L/s', 'Pump,coil,0,,,,,,,,', 'Door,discrete,1,,,,,,,,'
        ));
        const value = (name) => answer.rows.find((row) => row.name === name);
        assert.ok(Math.abs(value('Supply').value - (21.5 + 273.15)) < 1e-9);
        assert.equal(value('Alarm').value, 1);
        assert.ok(Math.abs(value('Power').value - 123.456) < 1e-4);
        assert.deepEqual([value('Missing').value, value('Missing').quality], [65535, 'bad'], '"No sensor" is a reading marked bad.');
        assert.equal(value('Flow').value, 12);
        assert.equal(value('Pump').value, 1);
        assert.equal(value('Door').value, 1);
        await waitUntil(() => target.openNow === 0, 'the connection closed once read');
        assert.equal(target.connections, 1, 'One connection for the whole read.');
    });

    test('a float in the wrong word order, and an address counted from one, show a wrong number at once', async () => {
        const target = await device({ holding: { 0: 0x42f6, 1: 0xe979, 2: 7 } });
        const answer = await readModbusRegisters(target, map('Swapped,holding,0,float32,CDAB,,,,,,', 'Shifted,holding,1,uint16,,,,,,,'));
        assert.ok(Math.abs(answer.rows[0].value - 123.456) > 1, 'The swapped float is far from the true value, so it is seen before mapping.');
        assert.equal(answer.rows[1].value, 0xe979, 'One register off: the number shown is the next register\'s.');
    });

    test('a block with an unimplemented register in it is split, remembered, and only that register is bad', async () => {
        const target = await device({ holding: { 0: 1, 2: 3 } });
        const watched = follow(target, map('A,holding,0,,,,,,,,', 'B,holding,1,,,,,,,,', 'C,holding,2,,,,,,,,'), ['A', 'B', 'C']);
        await waitUntil(() => watched.readings('A').length >= 3 && watched.readings('C').length >= 3, 'three polls');
        const before = target.requests;
        await waitUntil(() => watched.readings('A').length >= 6, 'three more polls');
        await watched.follower.stop();
        assert.equal(watched.readings('B').length, 0, 'The register the device does not have gives no reading.');
        assert.equal(watched.notes.filter((note) => note.includes('B')).length, 1, 'It is said once, not at every poll.');
        // Once split, each poll asks three times (A, B and C alone), never again the block that fails.
        const perPoll = (target.requests - before) / (watched.readings('A').length - 3);
        assert.ok(perPoll <= 3.5, `Three requests a poll after the split: ${perPoll}.`);
    });

    test('a device that restarts: said once, asked again after a growing wait, and answering again is said too', async () => {
        const target = await device({ holding: { 0: 1 } });
        const watched = follow(target, map('A,holding,0,,,,,,,,'), ['A']);
        await waitUntil(() => watched.readings('A').length >= 2, 'the first readings');
        target.limitConnections(0);
        target.dropConnections();
        await pause(1500);
        const during = target.connections;
        target.limitConnections(Infinity);
        await waitUntil(() => watched.notes.some((note) => /again/i.test(note) && !/Asking/.test(note)), 'answering again', 40000);
        const count = watched.readings('A').length;
        await waitUntil(() => watched.readings('A').length > count, 'readings after the restart');
        await watched.follower.stop();
        assert.ok(during <= 3, `Not hammered while it was down: ${during} connections in all.`);
        assert.equal(watched.notes.filter((note) => /Asking again/.test(note)).length, 1, 'The outage is said once.');
        assert.equal(watched.errors.length, 0, 'A device that restarts is not the end of the twin.');
    });

    test('a request never answered: no reading, said once, and the device asked again', async () => {
        const target = await device({ holding: { 0: 5 } });
        const watched = follow(target, map('A,holding,0,,,,,,,,'), ['A']);
        await waitUntil(() => watched.readings('A').length >= 2, 'the first readings');
        target.silence(true);
        await waitUntil(() => watched.notes.some((note) => /did not answer/i.test(note)), 'the timeout said');
        const count = watched.readings('A').length;
        target.silence(false);
        await waitUntil(() => watched.readings('A').length > count, 'readings once it answers', 40000);
        await watched.follower.stop();
        assert.ok(watched.readings('A').every((reading) => Number.isFinite(reading.value)), 'No reading without a value.');
    });

    // pymodbus answers a unit it does not serve with exception 11, as a gateway does whose device is gone or whose unit is wrong
    // (docs/proposals/bacnetAndModbus.md, "How it will be tested", item 7): the device is unreachable, said once in words, not each row.
    test('a gateway that cannot reach its device (exception 10 or 11): the device unreachable, said once, and asked again', async () => {
        const target = await device({ holding: { 0: 5, 1: 6 } });
        target.answerWith(11);
        await assert.rejects(readModbusRegisters({ host: '127.0.0.1', port: target.port, unitId: 1 }, map('A,holding,0,,,,,,,,')), /got no answer from unit 1 behind it \(exception 11\)/);
        const watched = follow(target, map('A,holding,0,,,,,,,,', 'B,holding,1,,,,,,,,'), ['A', 'B']);
        await waitUntil(() => watched.notes.some((note) => /exception 11/.test(note)), 'the gateway said');
        target.answerWith(null);
        await waitUntil(() => watched.readings('A').length >= 1 && watched.readings('B').length >= 1, 'readings once it reaches the device', 40000);
        await watched.follower.stop();
        assert.equal(watched.notes.filter((note) => /exception 11/.test(note)).length, 1, `Said once, for the device: ${watched.notes.join(' | ')}`);
        assert.ok(!watched.notes.some((note) => /could not be read/.test(note)), 'No row is blamed.');
    });

    test('one connection only: never a second, and closed on stop', async () => {
        const target = await device({ holding: { 0: 5, 1: 6 } });
        target.limitConnections(1);
        const watched = follow(target, map('A,holding,0,,,,,,,,', 'B,holding,1,,,,,,,,'), ['A', 'B']);
        await waitUntil(() => watched.readings('A').length >= 20, 'twenty polls');
        assert.equal(target.mostAtOnce, 1);
        assert.equal(target.connections, 1, 'One connection held for the whole run.');
        await watched.follower.stop();
        await waitUntil(() => target.openNow === 0, 'the connection closed');
    });

    test('readings are timed at the middle of their request and answer, in order, one request at a time', async () => {
        const target = await device({ holding: { 0: 5 } });
        target.delay = 100;
        const started = Date.now();
        const watched = follow(target, map('A,holding,0,,,,,,,,'), ['A'], { interval: 50, device: { timeout: 1000 } });
        await waitUntil(() => watched.readings('A').length >= 5, 'five readings');
        await watched.follower.stop();
        const times = watched.readings('A').map((reading) => reading.time + watched.follower.header.epoch / 1000);
        assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]), 'In order.');
        const first = times[0] * 1000 - started;
        assert.ok(first >= 30 && first < 300, `The first reading is timed near the middle of its 100 ms round trip: ${first} ms after starting.`);
    });

    test('a counter that wraps carries on counting', async () => {
        const target = await device({ holding: { 0: 65534 } });
        const watched = follow(target, map('E,holding,0,uint16,,,,,,yes,kWh'), ['E']);
        await waitUntil(() => watched.readings('E').length >= 2, 'readings before the wrap');
        target.set('holding', 0, 3);
        await waitUntil(() => watched.readings('E').some((reading) => reading.value === 65536 + 3), 'the reading after the wrap');
        await watched.follower.stop();
        assert.ok(watched.readings('E').every((reading, index, all) => index === 0 || reading.value >= all[index - 1].value), 'Never a fall.');
    });

    test('forty devices at once, one much slower than the rest, which holds none of them up', async () => {
        const targets = await Promise.all(Array.from({ length: 40 }, (_unused, index) => device({ holding: { 0: index } })));
        targets[0].delay = 400;
        const watches = targets.map((target) => follow(target, map('A,holding,0,,,,,,,,'), ['A'], { interval: 100, device: { timeout: 2000 } }));
        await pause(2000);
        await Promise.all(watches.map((watched) => watched.follower.stop()));
        const counts = watches.map((watched) => watched.readings('A').length);
        assert.ok(counts.slice(1).every((count) => count >= 12), `Every quick device was read about every 100 ms: ${Math.min(...counts.slice(1))} at least.`);
        assert.ok(counts[0] >= 2 && counts[0] < counts[1], `The slow one at its own pace: ${counts[0]}.`);
        assert.ok(watches.every((watched, index) => watched.readings('A').every((reading) => reading.value === index)), 'Each device\'s readings are its own.');
    });

    test('a map naming a row that is not there is refused, in words', async () => {
        const target = await device({ holding: { 0: 1 } });
        const watched = follow(target, map('A,holding,0,,,,,,,,'), ['Gone']);
        await waitUntil(() => watched.errors.length === 1, 'the refusal');
        await watched.follower.stop();
        assert.match(watched.errors[0].message, /Gone/);
    });

    test('a device that is not there is said in words', async () => {
        await assert.rejects(readModbusRegisters({ host: '127.0.0.1', port: 1, timeout: 500 }, map('A,holding,0,,,,,,,,')), /No Modbus device is answering at 127\.0\.0\.1:1/);
    });
});

describe('the Modbus source on a serial line (RTU)', { concurrency: false }, () => {
    test('the CRC is Modbus\'s own: the reference frame\'s check', () => {
        // Read holding registers 0 and 1 of unit 1: 01 03 00 00 00 02, whose CRC is C4 0B (sent 0B C4... low byte first: C4 then 0B).
        assert.equal(modbusCrc(Buffer.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x02])), 0x0bc4);
    });

    test('Read the registers and follow them on a serial line, framed with the unit address and the CRC', async () => {
        const line = await serialDevice({ holding: { 0: 215, 1: 0x42f6, 2: 0xe979 }, coils: { 0: 1 }, unitId: 3, baudRate: 19200 });
        const rtu = { transport: 'rtu', path: line.path, baudRate: 19200, unitId: 3, timeout: 500 };
        const answer = await readModbusRegisters(rtu, map('Supply,holding,0,int16,,,0.1,,,,degC', 'Power,holding,1,float32,ABCD,,,,,,kW', 'Pump,coil,0,,,,,,,,'), { openPort: line.openPort });
        assert.deepEqual(answer.rows.map((row) => row.problem), [null, null, null]);
        assert.ok(Math.abs(answer.rows[0].value - 21.5) < 1e-9);
        assert.ok(Math.abs(answer.rows[1].value - 123.456) < 1e-4);
        assert.equal(answer.rows[2].value, 1);
        const batches = [];
        const notes = [];
        const follower = followModbus(rtu, { map: map('Supply,holding,0,int16,,,0.1,,,,degC'), signals: [{ register: 'Supply', name: 'supply', role: 'output' }], interval: 50, openPort: line.openPort,
            onObservations: (batch) => batches.push(batch), onNote: (note) => notes.push(note), onError: (error) => { throw error; } });
        await waitUntil(() => batches.flat().length >= 3, 'readings on the line');
        line.set('holding', 0, 230);
        await waitUntil(() => batches.flat().some((reading) => Math.abs(reading.value - 23) < 1e-9), 'the new value');
        // A garbled answer: no reading from it, said, and the next poll reads on.
        line.garbleNext();
        const count = batches.flat().length;
        await waitUntil(() => notes.some((note) => /garbled on the line/.test(note)) && batches.flat().length > count + 1, 'reading on after a garbled frame');
        await follower.stop();
        assert.ok(batches.flat().every((reading) => Number.isFinite(reading.value)));
    });

    test('a device on the line that does not answer: said in words that fit a serial line, and asked again', async () => {
        const line = await serialDevice({ holding: { 0: 7 }, unitId: 5 });
        line.silence(true);
        const notes = [];
        const follower = followModbus({ transport: 'rtu', path: line.path, unitId: 5, timeout: 200 }, { map: map('A,holding,0,,,,,,,,'), signals: [{ register: 'A', name: 'a', role: 'output' }], interval: 50, openPort: line.openPort,
            onObservations: () => {}, onNote: (note) => notes.push(note), onError: (error) => { throw error; } });
        await waitUntil(() => notes.some((note) => /speed, parity and unit/.test(note)), 'the silence said');
        line.silence(false);
        await waitUntil(() => notes.some((note) => /answering again/.test(note)), 'answering again', 30000);
        await follower.stop();
    });

    test('a serial port that is not there is said in words', async () => {
        const line = await serialDevice({ holding: { 0: 7 } });
        await assert.rejects(readModbusRegisters({ transport: 'rtu', path: '/dev/nothingHere', timeout: 200 }, map('A,holding,0,,,,,,,,'), { openPort: line.openPort }), /There is no serial port \/dev\/nothingHere/);
    });

    test('frames on the line are three and a half characters apart', async () => {
        const line = await serialDevice({ holding: { 0: 1, 10: 2 }, unitId: 1, baudRate: 9600 });
        const times = [];
        const openPort = async (target) => {
            const port = await line.openPort(target);
            const write = port.port.write.bind(port.port);
            port.port.write = async (buffer) => { times.push(performance.now()); return write(buffer); };
            return port;
        };
        // Two blocks a poll (registers 0 and 10 are not neighbours): two frames back to back.
        await readModbusRegisters({ transport: 'rtu', path: line.path, baudRate: 9600, timeout: 500 }, map('A,holding,0,,,,,,,,', 'B,holding,10,,,,,,,,'), { openPort });
        assert.equal(times.length, 2);
        assert.ok(times[1] - times[0] >= 3.5 * 11 * 1000 / 9600, `${times[1] - times[0]} ms apart at 9600 baud.`);
    });
});

