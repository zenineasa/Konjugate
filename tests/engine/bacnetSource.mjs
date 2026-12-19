/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The BACnet source (src/bacnetSource.mjs) against simulated devices (tests/fixtures/bacnetDevice.mjs), one behind a simulated router
// (tests/fixtures/bacnetRouter.mjs), as docs/proposals/bacnetAndModbus.md says it is tested: a device browsed for its objects with their
// names, units and values; a routed device reached by its network and address; a device that cannot segment and takes short answers,
// whose object list is read element by element and whose reads are split; a device with no ReadPropertyMultiple; each status flag and a
// reliability turned into the quality the proposal says, with its event; a device that stops answering; readings timed at the middle of
// their request and answer; finding devices, on IP and behind a router, within a range of instances, through a BBMD, and the BACnet port
// held by another program; change of value capped, renewed, made again after a restart, cancelled on stop, and refused by a device
// that has none. Across them all, nothing but Who-Is, ReadProperty, ReadPropertyMultiple and SubscribeCOV reached a device. And the same
// path, found, browsed, polled and followed by change of value, against a device Konjugate did not write (@bacnet-js/device), so a mistake
// made alike in the source and in the simulated device above does not pass unseen.
//
// Run manually (it needs no engine; scripts/testEngine.mjs runs it with the other long checks):
//   node tests/engine/bacnetSource.mjs

import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import dgram from 'node:dgram';
import { browseBacnet, findBacnetDevices, followBacnet } from '../../src/bacnetSource.mjs';
import { freeUdpPort, startBacnetDevice } from '../fixtures/bacnetDevice.mjs';
import { startBacnetBbmd } from '../fixtures/bacnetBbmd.mjs';
import { BDAnalogInput, BDAnalogOutput, BDBinaryValue, BDDevice, BDMultiStateValue } from '@bacnet-js/device';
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
    if (!devices.length) return;
    assert.ok(everyServiceSent.length > 50, `The devices were asked often enough to mean something: ${everyServiceSent.length} requests.`);
    assert.deepEqual([...new Set(everyServiceSent)].filter((name) => !['readProperty', 'readPropertyMultiple', 'whoIs', 'subscribeCov'].includes(name)), [], 'Read-only: nothing but Who-Is, ReadProperty, ReadPropertyMultiple and SubscribeCOV was sent.');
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

    test('finding devices: on IP and behind a router, each with its instance, name and route; a range of instances finds only those', async () => {
        const listenPort = await freeUdpPort();
        const listener = `127.0.0.1:${listenPort}`;
        const first = await device({ instance: 101, name: 'AHU-1', objects: room.slice(0, 1), iAmTo: listener });
        const second = await device({ instance: 202, name: 'Chiller plant', objects: room.slice(0, 1), iAmTo: listener });
        // Behind a router: its I-Am goes to the router, which stamps its network and address on it.
        const routedDevice = await device({ instance: 303, name: 'VAV-3', objects: room.slice(0, 1) });
        const viaRouter = await startBacnetRouter({ network: 7, devices: { 4: routedDevice } });
        closers.push(viaRouter.close);
        routedDevice.iAmTo = viaRouter.address;
        const found = await findBacnetDevices({ seconds: 1, listenPort, targets: [first.address, second.address, viaRouter.address], timeout: 1000 });
        assert.deepEqual(found.map((entry) => [entry.instance, entry.name]), [[101, 'AHU-1'], [202, 'Chiller plant'], [303, 'VAV-3']]);
        const routedEntry = found.find((entry) => entry.instance === 303);
        assert.deepEqual([routedEntry.address, routedEntry.network, routedEntry.mac], [viaRouter.address, 7, '4'], 'The routed device is found with its network and its address on it.');
        const inRange = await findBacnetDevices({ seconds: 1, listenPort, targets: [first.address, second.address, viaRouter.address], lowLimit: 150, highLimit: 400, timeout: 1000 });
        assert.deepEqual(inRange.map((entry) => entry.instance), [202, 303], 'Only the devices in the range answer.');
        // A device found is a device to browse.
        assert.equal((await browseBacnet(routedEntry)).device.name, 'VAV-3');
    });

    test('the BACnet port held by another program is said, in words, with what to do', async () => {
        const holder = dgram.createSocket('udp4');
        await new Promise((resolve) => holder.bind(0, resolve));
        try {
            await assert.rejects(findBacnetDevices({ seconds: 1, listenPort: holder.address().port }), /Another program on this computer holds the BACnet port/);
        } finally {
            holder.close();
        }
    });

    test('through a BBMD: registered as a foreign device, the Who-Is distributed, and the devices behind it found', async () => {
        const listenPort = await freeUdpPort();
        const behind = [await device({ instance: 401, name: 'Boiler house', objects: room.slice(0, 1) }), await device({ instance: 402, name: 'Pump room', objects: room.slice(0, 1) })];
        const bbmd = await startBacnetBbmd({ devices: behind });
        closers.push(bbmd.close);
        // The devices broadcast their I-Am on their own network, which the BBMD hears.
        for (const started of behind) started.iAmTo = bbmd.address;
        const found = await findBacnetDevices({ seconds: 1, listenPort, bbmd: bbmd.address, timeout: 1000 });
        assert.equal(bbmd.registrations.length, 1, 'Konjugate registered once as a foreign device.');
        assert.equal(bbmd.registrations[0].ttl, 60);
        assert.deepEqual(found.map((entry) => [entry.instance, entry.name]), [[401, 'Boiler house'], [402, 'Pump room']]);
    });

    test('change of value: capped, renewed before it lapses, made again after a restart, and cancelled on stop', async () => {
        const many = Array.from({ length: 10 }, (_unused, index) => ({ type: 'analogInput', instance: index + 1, name: `Zone ${index + 1}`, units: 62, value: 20 }));
        const target = await device({ instance: 501, objects: many });
        const batches = [];
        const notes = [];
        const follower = followBacnet({ address: target.address }, {
            signals: many.map((object) => ({ object: `0:${object.instance}`, name: `zone${object.instance}`, role: 'output', unit: '°C' })),
            interval: 600000, timeout: 1000, cov: { limit: 8, lifetime: 2, slowPoll: 600000 },
            onObservations: (batch) => batches.push(batch), onNote: (note) => notes.push(note), onError: (error) => { throw error; }
        });
        const readings = (name) => batches.flat().filter((reading) => reading.signal === name);
        await waitUntil(() => target.subscriptions.length === 8, 'eight subscriptions');
        assert.ok(notes.some((note) => /8 of the 10 objects are followed by change of value/.test(note)), 'The cap is said.');
        assert.ok(follower.subscribedTo('0:1') && !follower.subscribedTo('0:10'));
        // A change arrives at once, between polls ten minutes apart.
        target.set('analogInput:1', { value: 23.5 });
        await waitUntil(() => readings('zone1').some((reading) => reading.value === 23.5), 'the change of value');
        // Lifetimes of two seconds: still subscribed after three, so renewed.
        await pause(3000);
        assert.equal(target.subscriptions.length, 8, 'Renewed before each subscription lapsed.');
        target.set('analogInput:2', { value: 24 });
        await waitUntil(() => readings('zone2').some((reading) => reading.value === 24), 'a change after renewing');
        // A restart forgets every subscription; the next renewal makes them again.
        target.restart();
        await waitUntil(() => target.subscriptions.length === 8, 'subscriptions made again after a restart', 5000);
        await follower.stop();
        assert.equal(target.subscriptions.length, 0, 'Every subscription cancelled on stop.');
    });

    // A router discards a message whose hop count has run out. @bacnet-js/client 3.3 sends SubscribeCOV with a hop count of 0, so a
    // device behind a router never heard it, which the BACnet Stack's own router showed (docs/proposals/bacnetAndModbus.md, "How it
    // will be tested", item 7); the simulated router discards such a message as it does.
    test('change of value through a router: subscribed, a change arriving, and cancelled on stop, none of it discarded', async () => {
        const target = await device({ instance: 3004, name: 'VAV-4 (MS/TP)', objects: room.slice(0, 2) });
        const router = await startBacnetRouter({ network: 5, devices: { 4: target } });
        closers.push(router.close);
        const batches = [];
        const follower = followBacnet({ address: router.address, network: 5, mac: '4' }, {
            signals: [{ object: '0:1', name: 'supply', role: 'output', unit: '°C' }], interval: 600000, timeout: 1000, cov: { limit: 8, slowPoll: 600000 },
            onObservations: (batch) => batches.push(batch), onError: (error) => { throw error; }
        });
        await waitUntil(() => target.subscriptions.length === 1, 'the subscription through the router');
        assert.ok(follower.subscribedTo('0:1'));
        target.set('analogInput:1', { value: 21.25 });
        await waitUntil(() => batches.flat().some((reading) => reading.signal === 'supply' && reading.value === 21.25), 'the change through the router');
        await follower.stop();
        assert.equal(target.subscriptions.length, 0, 'Cancelled through the router on stop.');
        assert.equal(router.discarded, 0, 'Nothing sent with its hop count run out.');
    });

    test('a device that has no change of value is polled, and that is said', async () => {
        const target = await device({ instance: 502, cov: false, objects: room.slice(0, 1) });
        const notes = [];
        const batches = [];
        const follower = followBacnet({ address: target.address }, {
            signals: [{ object: '0:1', name: 'supply', role: 'output' }], interval: 80, timeout: 1000, cov: { limit: 8 },
            onObservations: (batch) => batches.push(batch), onNote: (note) => notes.push(note), onError: (error) => { throw error; }
        });
        await waitUntil(() => batches.flat().length >= 3, 'polled readings');
        await follower.stop();
        assert.ok(notes.some((note) => /would not send supply by change of value/.test(note)), notes.join(' | '));
    });

    test('a device that is not there is said in words', async () => {
        // This computer, with nothing on the port: it says so, and so is Konjugate at once, without the timeout (not on Windows, which does
        // not pass "port unreachable" on to Node for UDP: there it is the timeout).
        await assert.rejects(browseBacnet({ address: '127.0.0.1:9' }, { timeout: 400 }), process.platform === 'win32' ? /No BACnet device is answering at 127\.0\.0\.1:9/ : /The computer at 127\.0\.0\.1:9 is there, but nothing on it takes BACnet on port 9/);
        // A computer that says nothing back (here, a socket that takes the datagrams and never answers): the timeout, said as such.
        const silent = dgram.createSocket('udp4');
        await new Promise((resolve) => silent.bind(0, '127.0.0.1', resolve));
        try {
            await assert.rejects(browseBacnet({ address: `127.0.0.1:${silent.address().port}` }, { timeout: 400 }), /No BACnet device is answering at 127\.0\.0\.1:\d+/);
        } finally {
            silent.close();
        }
    });

    test('an object that is not one a twin reads is refused, in words', async () => {
        const errors = [];
        const follower = followBacnet({ address: '127.0.0.1:9' }, { signals: [{ object: '8:1', name: 'device', role: 'output' }], onError: (error) => errors.push(error) });
        await waitUntil(() => errors.length === 1, 'the refusal');
        await follower.stop();
        assert.match(errors[0].message, /8:1/);
    });
});

// A device written apart from Konjugate and from the fixture above: @bacnet-js/device models a device's objects, its Who-Is, its reads
// and its change-of-value subscriptions itself.
describe('the BACnet source against @bacnet-js/device', { concurrency: false }, () => {
    let device;
    let supply;
    let valve;
    // Destroyed whether the test passed or not: an open device keeps the file from ending.
    after(() => device?.destroy());

    test('found, browsed with names, units and values, polled, and followed by change of value until stopped', async () => {
        const port = await freeUdpPort();
        device = new BDDevice(4401, { name: 'Library AHU', port, interface: '127.0.0.1', broadcastAddress: '127.0.0.255', apduTimeout: 2000 });
        await new Promise((resolve) => device.once('listening', resolve));
        supply = device.addObject(new BDAnalogInput({ name: 'Supply air temperature', unit: 62, presentValue: 18.5, minPresentValue: -50, maxPresentValue: 100, covIncrement: 0.1 }));
        valve = device.addObject(new BDAnalogOutput({ name: 'Chilled water valve', unit: 98, presentValue: 35, minPresentValue: 0, maxPresentValue: 100, covIncrement: 1 }));
        device.addObject(new BDBinaryValue({ name: 'Supply fan', writable: false, presentValue: 1 }));
        device.addObject(new BDMultiStateValue({ name: 'Occupancy mode', presentValue: 2, states: ['Unoccupied', 'Standby', 'Occupied'] }));
        const address = `127.0.0.1:${port}`;

        const listenPort = await freeUdpPort();
        const found = await findBacnetDevices({ seconds: 1, listenPort, targets: [address], timeout: 2000 });
        assert.deepEqual(found.map((entry) => [entry.instance, entry.name, entry.address]), [[4401, 'Library AHU', address]]);

        const browsed = await browseBacnet({ address });
        const byName = Object.fromEntries(browsed.objects.map((object) => [object.name, object]));
        assert.deepEqual([byName['Supply air temperature'].unit, byName['Supply air temperature'].value], ['°C', 18.5]);
        assert.deepEqual([byName['Chilled water valve'].unit, byName['Chilled water valve'].value], ['%', 35]);
        assert.equal(byName['Supply fan'].value, 1);
        assert.equal(byName['Occupancy mode'].value, 2);

        const batches = [];
        const follower = followBacnet({ address }, {
            signals: [{ object: byName['Supply air temperature'].id, name: 'supply', role: 'output' }, { object: byName['Chilled water valve'].id, name: 'valve', role: 'input' }],
            interval: 600000, timeout: 2000, cov: { limit: 8, lifetime: 60, slowPoll: 600000 },
            onObservations: (batch) => batches.push(batch), onError: (error) => { throw error; }
        });
        const readings = (name) => batches.flat().filter((reading) => reading.signal === name);
        await waitUntil(() => follower.subscribedTo(byName['Supply air temperature'].id) && follower.subscribedTo(byName['Chilled water valve'].id), 'both subscribed');
        await waitUntil(() => readings('supply').length >= 1, 'the first reading');
        // A change beyond the object's own increment, sent by the device, between polls ten minutes apart.
        await supply.presentValue.setValue(21.25);
        await waitUntil(() => readings('supply').some((reading) => reading.value === 21.25), 'the change of value from the device');
        await valve.presentValue.setValue(80);
        await waitUntil(() => readings('valve').some((reading) => reading.value === 80), 'the valve\'s change');
        await follower.stop();
        // Cancelled: a change after stopping reaches nobody.
        const count = batches.flat().length;
        await supply.presentValue.setValue(25);
        await pause(300);
        assert.equal(batches.flat().length, count, 'Nothing arrives after the twin stops.');
    });
});

