/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The BACnet source (src/bacnetSource.mjs) against simulated devices (tests/fixtures/bacnetDevice.mjs), one behind a simulated router
// (tests/fixtures/bacnetRouter.mjs), as docs/proposals/bacnetAndModbus.md says it is tested: a device browsed for its objects with their
// names, units and values; a routed device reached by its network and address; a device that cannot segment and takes short answers,
// whose object list is read element by element and whose reads are split; a device with no ReadPropertyMultiple; each status flag and a
// reliability turned into the quality the proposal says, with its event; a device that stops answering; readings timed at the middle of
// their request and answer. Across them all, nothing but ReadProperty and ReadPropertyMultiple reached a device.
//
// Run manually (it needs no engine; scripts/testEngine.mjs runs it with the other long checks):
//   node tests/engine/bacnetSource.mjs

import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { browseBacnet, followBacnet } from '../../src/bacnetSource.mjs';
import { startBacnetDevice } from '../fixtures/bacnetDevice.mjs';
import { startBacnetRouter } from '../fixtures/bacnetRouter.mjs';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function waitUntil(condition, what, timeout = 20000) {
    const started = Date.now();
    while (!condition()) {
        if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${what}.`);
        await pause(10);
    }
}

const everyServiceSent = [];
const devices = [];
const closers = [];
async function device(options) {
    const started = await startBacnetDevice(options);
    devices.push(started);
    return started;
}
after(async () => {
    for (const started of devices) everyServiceSent.push(...started.received);
    await Promise.all([...devices.map((started) => started.close()), ...closers.map((close) => close())]);
    assert.ok(everyServiceSent.length > 50, `The devices were asked often enough to mean something: ${everyServiceSent.length} requests.`);
    assert.deepEqual([...new Set(everyServiceSent)].filter((name) => !['readProperty', 'readPropertyMultiple'].includes(name)), [], 'Read-only: nothing but ReadProperty and ReadPropertyMultiple was sent.');
    console.log(`Read-only: ${everyServiceSent.length} requests, ${[...new Set(everyServiceSent)].join(', ')}.`);
});

const room = [
    { type: 'analogInput', instance: 1, name: 'Supply air temperature', description: 'AHU-1 supply', units: 62, value: 18.5 },
    { type: 'analogOutput', instance: 2, name: 'Chilled water valve', units: 98, value: 35 },
    { type: 'analogValue', instance: 3, name: 'Room setpoint', units: 62, value: 22 },
    { type: 'binaryOutput', instance: 4, name: 'Supply fan', value: 1 },
    { type: 'multiStateValue', instance: 5, name: 'Occupancy mode', value: 2 },
    { type: 'analogInput', instance: 6, name: 'Chiller power', units: 48, value: 41.2 }
];

function follow(target, objects, options = {}) {
    const batches = [];
    const notes = [];
    const errors = [];
    const follower = followBacnet(target, {
        signals: objects.map(([object, name]) => ({ object, name, role: 'output', unit: '' })), interval: options.interval ?? 60, timeout: options.timeout ?? 400,
        onObservations: (batch) => batches.push(batch), onNote: (note) => notes.push(note), onError: (error) => errors.push(error)
    });
    return { follower, batches, notes, errors, readings: (name) => batches.flat().filter((reading) => reading.signal === name) };
}

describe('the BACnet source against simulated devices', { concurrency: false }, () => {
    test('browsing a device by its address: what it says of itself, and its objects with names, units, values and quality', async () => {
        const target = await device({ instance: 1201, name: 'AHU-1 controller', objects: room });
        const answer = await browseBacnet({ address: target.address });
        assert.equal(answer.device.instance, 1201, 'The device\'s own instance, learnt through the wildcard.');
        assert.equal(answer.device.name, 'AHU-1 controller');
        const byName = Object.fromEntries(answer.objects.map((object) => [object.name, object]));
        assert.deepEqual(Object.keys(byName).sort(), room.map((object) => object.name).sort(), 'Every object a twin reads, and not the device object.');
        assert.deepEqual([byName['Supply air temperature'].unit, byName['Supply air temperature'].value, byName['Supply air temperature'].description], ['°C', 18.5, 'AHU-1 supply']);
        assert.equal(byName['Chilled water valve'].unit, '%');
        assert.equal(byName['Chiller power'].unit, 'kW');
        assert.equal(byName['Supply fan'].value, 1, 'A binary object reads as 1 or 0.');
        assert.equal(byName['Occupancy mode'].value, 2, 'A multi-state object reads as its state number.');
        assert.ok(answer.objects.every((object) => object.quality === 'good'));
    });

    test('a device behind a router, on another network, reached by its network and address', async () => {
        const target = await device({ instance: 3003, name: 'VAV-3 (MS/TP)', objects: room.slice(0, 2) });
        const router = await startBacnetRouter({ network: 5, devices: { 3: target } });
        closers.push(router.close);
        const routed = { address: router.address, network: 5, mac: '3' };
        const answer = await browseBacnet(routed);
        assert.equal(answer.device.instance, 3003);
        assert.deepEqual(answer.objects.map((object) => object.name), ['Supply air temperature', 'Chilled water valve']);
        const watched = follow(routed, [['0:1', 'supply']]);
        await waitUntil(() => watched.readings('supply').length >= 3, 'readings through the router');
        await watched.follower.stop();
        assert.ok(router.forwarded > 5, `Every request went through the router: ${router.forwarded}.`);
        const defaults = followBacnet(routed, { signals: [], onError: () => {} });
        await defaults.stop();
        assert.equal(defaults.interval, 30000, 'A routed device on a slow network is read every thirty seconds by default.');
    });

    test('a device that cannot segment and takes short answers: its list read element by element, its reads split to fit', async () => {
        const many = Array.from({ length: 60 }, (_unused, index) => ({ type: 'analogInput', instance: index + 1, name: `Zone ${index + 1} temperature`, units: 62, value: 20 + index / 10 }));
        const target = await device({ instance: 77, segmentation: false, maxApdu: 206, objects: many });
        const answer = await browseBacnet({ address: target.address });
        assert.equal(answer.objects.length, 60, 'Every object found.');
        assert.ok(answer.objects.every((object, index) => Math.abs(object.value - (20 + index / 10)) < 1e-6 && object.name === `Zone ${index + 1} temperature`));
        // The first request asks for the device's own five properties, before its limit is known; every one after fits it: about forty
        // bytes a property in 206.
        const [first, ...rest] = target.readMultipleSizes;
        assert.equal(first, 5);
        assert.ok(rest.length >= 60 * 6 / 4 && rest.every((size) => size <= 4), `Every read after fits a short answer: ${Math.max(...rest)} properties at most, in ${rest.length} requests.`);
    });

    test('a device with no ReadPropertyMultiple is read one property at a time', async () => {
        const target = await device({ instance: 88, readMultiple: false, objects: room.slice(0, 3) });
        const answer = await browseBacnet({ address: target.address });
        assert.deepEqual(answer.objects.map((object) => object.value), [18.5, 35, 22]);
        const watched = follow({ address: target.address }, [['0:1', 'supply'], ['1:2', 'valve']]);
        await waitUntil(() => watched.readings('valve').length >= 2, 'readings one at a time');
        await watched.follower.stop();
        assert.equal(watched.readings('supply')[0].value, 18.5);
    });

    test('status flags and reliability: in alarm is good, overridden is good on an output and uncertain on an input, fault and out of service bad, each said', async () => {
        const target = await device({ instance: 99, objects: room });
        const watched = follow({ address: target.address }, [['0:1', 'supply'], ['1:2', 'valve'], ['0:6', 'power']]);
        await waitUntil(() => watched.readings('supply').length >= 2, 'the first readings');
        const latest = (name) => watched.readings(name).at(-1);
        const after = async (change, check, what) => {
            change();
            const count = watched.readings('supply').length;
            await waitUntil(() => watched.readings('supply').length >= count + 2 && check(), what);
        };
        await after(() => target.set('analogInput:1', { statusFlags: { inAlarm: true }, value: 31 }), () => latest('supply').value === 31, 'the alarm');
        assert.equal(latest('supply').quality, 'good', 'In alarm is a good reading outside its limits.');
        await after(() => target.set('analogOutput:2', { statusFlags: { overridden: true }, value: 100 }), () => latest('valve').value === 100, 'the valve put in hand');
        assert.equal(latest('valve').quality, 'good', 'An overridden output is what the plant is doing.');
        await after(() => target.set('analogInput:1', { statusFlags: { inAlarm: false, overridden: true } }), () => latest('supply').quality === 'uncertain', 'the input overridden');
        await after(() => target.set('analogInput:6', { statusFlags: { fault: true } }), () => latest('power').quality === 'bad', 'the fault');
        await after(() => target.set('analogInput:6', { statusFlags: { fault: false, outOfService: true } }), () => latest('power').quality === 'bad', 'out of service');
        await after(() => target.set('analogInput:6', { statusFlags: { outOfService: false }, reliability: 7 }), () => latest('power').quality === 'bad', 'an unreliable reading');
        await after(() => target.set('analogInput:6', { reliability: 0 }), () => latest('power').quality === 'good', 'reliable again');
        await watched.follower.stop();
        const said = (pattern) => watched.notes.filter((note) => pattern.test(note)).length;
        assert.equal(said(/supply is in alarm/), 1, 'The alarm is said once.');
        assert.equal(said(/supply is out of alarm/), 1, 'And its end.');
        assert.equal(said(/valve is overridden/), 1, 'The valve put in hand is said.');
        assert.ok(watched.batches.flat().every((reading) => Number.isFinite(reading.value)), 'A bad reading still has its value.');
    });

    test('a device that stops answering: said once, asked again after a growing wait, and answering again is said too', async () => {
        const target = await device({ instance: 55, objects: room.slice(0, 1) });
        const watched = follow({ address: target.address }, [['0:1', 'supply']], { timeout: 300 });
        await waitUntil(() => watched.readings('supply').length >= 2, 'the first readings');
        target.silence(true);
        await waitUntil(() => watched.notes.some((note) => /No BACnet device is answering/.test(note)), 'the outage said');
        const during = target.received.length;
        await pause(1500);
        assert.ok(target.received.length - during <= 6, `Not hammered while it was silent: ${target.received.length - during} requests in 1.5 s.`);
        target.silence(false);
        await waitUntil(() => watched.notes.some((note) => /answering again/.test(note)), 'answering again', 30000);
        await watched.follower.stop();
        assert.equal(watched.notes.filter((note) => /Asking again/.test(note)).length, 1, 'The outage is said once.');
    });

    test('readings are timed at the middle of their request and answer', async () => {
        const target = await device({ instance: 66, objects: room.slice(0, 1) });
        target.delay = 120;
        const started = Date.now();
        const watched = follow({ address: target.address }, [['0:1', 'supply']], { interval: 50, timeout: 2000 });
        await waitUntil(() => watched.readings('supply').length >= 3, 'three readings');
        await watched.follower.stop();
        const times = watched.readings('supply').map((reading) => reading.time * 1000 + watched.follower.header.epoch - started);
        assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]), 'In order.');
        assert.ok(times[0] > 100, `The first reading is timed after its device was described and asked, near the middle of its round trip: ${times[0]} ms.`);
    });

    test('a device that is not there is said in words', async () => {
        await assert.rejects(browseBacnet({ address: '127.0.0.1:9' }, { timeout: 400 }), /No BACnet device is answering at 127\.0\.0\.1:9/);
    });

    test('an object that is not one a twin reads is refused, in words', async () => {
        const errors = [];
        const follower = followBacnet({ address: '127.0.0.1:9' }, { signals: [{ object: '8:1', name: 'device', role: 'output' }], onError: (error) => errors.push(error) });
        await waitUntil(() => errors.length === 1, 'the refusal');
        await follower.stop();
        assert.match(errors[0].message, /8:1/);
    });
});
