/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's BACnet and Modbus sources (src/bacnetSource.mjs, src/modbusSource.mjs) against implementations Konjugate did not write,
// over a real network (docs/proposals/bacnetAndModbus.md, "How it will be tested", item 7): the BACnet Stack (its device server, its
// BBMD, its BACnet/IP to MS/TP router with a device behind it on a serial line), BACpypes3, diagslave and pymodbus, started on another
// computer by tests/interop/hostInterop.sh. Each check says what it found; the exit code is the number that failed.
//
//   node tests/interop/interopCheck.mjs ip <host> [--broadcast <subnet's broadcast address>] [--rtu <diagslave port> <pymodbus port>]
//   node tests/interop/interopCheck.mjs routed <host> --broadcast <subnet's broadcast address>
//
// For --rtu, two serial ports on this computer bridged to the host's lines: socat pty,raw,echo=0,link=<port> tcp:<host>:7020 (and 7021).
// Finding devices listens on BACnet's port 47808 here, so nothing else on this computer may hold it.

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import Bacnet from '@bacnet-js/client';
import { browseBacnet, findBacnetDevices, followBacnet } from '../../src/bacnetSource.mjs';
import { followModbus, readModbusRegisters } from '../../src/modbusSource.mjs';

const [mode, host, ...rest] = process.argv.slice(2);
const option = (name, count = 1) => { const at = rest.indexOf(name); return at < 0 ? null : rest.slice(at + 1, at + 1 + count); };
if (!['ip', 'routed'].includes(mode) || !host) {
    console.error('Usage: node tests/interop/interopCheck.mjs ip|routed <host> [--broadcast <address>] [--rtu <diagslave port> <pymodbus port>]');
    process.exit(64);
}
const broadcast = option('--broadcast')?.[0] ?? null;
const rtu = option('--rtu', 2);

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let failed = 0;
async function check(what, run) {
    try {
        const said = await run();
        console.log(`✓ ${what}${said ? `: ${said}` : ''}`);
    } catch (error) {
        failed += 1;
        console.log(`✗ ${what}: ${error.message}`);
    }
}
const expect = (condition, message) => { if (!condition) throw new Error(message); };

// Follows for a while and returns what arrived, and the follower's notes.
async function followFor(start, milliseconds) {
    const readings = [];
    const notes = [];
    const errors = [];
    const follower = start({ onObservations: (batch) => readings.push(...batch), onNote: (note) => notes.push(note), onError: (error) => errors.push(error.message) });
    await pause(milliseconds);
    await follower.stop();
    expect(errors.length === 0, errors.join('; '));
    return { follower, readings, notes, signals: new Set(readings.map((reading) => reading.signal)) };
}

// An operator writing a value (a client of its own: Konjugate never writes), to see the change arrive by change of value.
const Client = Bacnet.default ?? Bacnet;
async function changeArrives(device, instance, route = {}) {
    const operator = new Client({ port: 47903, apduTimeout: 5000 });
    try {
        const arrived = [];
        const follower = followBacnet({ ...device, instance }, {
            signals: [{ object: '2:1', name: 'value', role: 'output', unit: '' }], interval: 600000, cov: { limit: 8, slowPoll: 600000 },
            onObservations: (batch) => arrived.push(...batch.map((reading) => ({ at: Date.now(), value: reading.value }))), onError: () => {}
        });
        for (let waited = 0; !follower.subscribedTo('2:1') && waited < 10000; waited += 100) await pause(100);
        expect(follower.subscribedTo('2:1'), 'not subscribed');
        const delays = [];
        for (const value of [42.5, 17.25]) {
            const at = Date.now();
            await operator.writeProperty({ address: device.address.split(':')[0], ...route }, { type: Bacnet.ObjectType.ANALOG_VALUE, instance: 1 }, Bacnet.PropertyIdentifier.PRESENT_VALUE, [{ type: Bacnet.ApplicationTag.REAL, value }], { priority: 16 });
            for (let waited = 0; !arrived.some((reading) => reading.at >= at && reading.value === value) && waited < 5000; waited += 20) await pause(20);
            const seen = arrived.find((reading) => reading.at >= at && reading.value === value);
            expect(seen, `${value} written, never arrived`);
            delays.push(seen.at - at);
        }
        await follower.stop();
        return `each written value arrived by change of value, after ${delays.join(' and ')} ms`;
    } finally {
        operator.close();
    }
}

if (mode === 'ip') {
    await check('Find devices through a BBMD (the BACnet Stack device)', async () => {
        const found = await findBacnetDevices({ bbmd: host, seconds: 3 });
        expect(found.some((device) => device.instance === 260011), JSON.stringify(found));
        return found.map((device) => `${device.name} (${device.instance}) at ${device.address}`).join(', ');
    });
    if (broadcast) await check(`Find devices by a broadcast to ${broadcast}`, async () => {
        const found = await findBacnetDevices({ broadcastAddress: broadcast, seconds: 3 });
        expect(found.some((device) => device.instance === 260011), JSON.stringify(found));
        return found.map((device) => `${device.name} (${device.instance})`).join(', ');
    });
    await check('Find a device by a Who-Is sent to it (BACpypes3, on port 47809)', async () => {
        const found = await findBacnetDevices({ targets: [`${host}:47809`], seconds: 3 });
        expect(found.some((device) => device.instance === 260012), JSON.stringify(found));
        return found.map((device) => `${device.name} (${device.instance}, ${device.vendor})`).join(', ');
    });
    let stackObjects = [];
    await check('Browse the BACnet Stack device', async () => {
        const browsed = await browseBacnet({ address: host });
        expect(browsed.device.instance === 260011, JSON.stringify(browsed.device));
        stackObjects = browsed.objects.filter((object) => object.numeric);
        expect(stackObjects.length >= 6, `${stackObjects.length} numeric objects`);
        return `${browsed.device.name}: ${browsed.objects.length} objects, answers of ${browsed.device.maxApdu} bytes, segmentation ${browsed.device.segmentation}`;
    });
    await check('Poll the BACnet Stack device', async () => {
        const { signals, readings } = await followFor((handlers) => followBacnet({ address: host, instance: 260011 }, { ...handlers, interval: 1000, signals: stackObjects.map((object) => ({ object: object.id, name: object.id, role: 'output', unit: object.unit })) }), 3500);
        expect(signals.size === stackObjects.length, `${signals.size} of ${stackObjects.length} objects read`);
        return `${readings.length} readings of ${signals.size} objects`;
    });
    await check('Change of value from the BACnet Stack device', () => changeArrives({ address: host }, 260011));
    const air = { 'Supply air temperature': ['°C', 'good'], 'Return air temperature': ['°C', 'bad'], 'Cooling valve position': ['%', 'bad'], 'Supply fan status': ['', 'good'] };
    let airObjects = [];
    await check('Browse the BACpypes3 device: its names and units', async () => {
        const browsed = await browseBacnet({ address: `${host}:47809` });
        airObjects = browsed.objects;
        for (const [name, [unit]] of Object.entries(air)) {
            const object = browsed.objects.find((entry) => entry.name === name);
            expect(object && object.unit === unit, `${name}: ${JSON.stringify(object)}`);
        }
        return browsed.objects.map((object) => `${object.name} ${object.value}${object.unit ? ` ${object.unit}` : ''}`).join(', ');
    });
    await check('Its quality: a faulted sensor and a point out of service are bad, the rest good', async () => {
        const { readings } = await followFor((handlers) => followBacnet({ address: `${host}:47809`, instance: 260012 }, { ...handlers, interval: 1000, signals: airObjects.map((object) => ({ object: object.id, name: object.name, role: 'output', unit: object.unit })) }), 2500);
        for (const [name, [, quality]] of Object.entries(air)) {
            const last = readings.filter((reading) => reading.signal === name).at(-1);
            expect(last?.quality === quality, `${name}: ${JSON.stringify(last)}`);
        }
        return Object.entries(air).map(([name, [, quality]]) => `${name} ${quality}`).join(', ');
    });
    await check('Change of value from BACpypes3: its supply temperature, changing on its own, arrives between polls ten minutes apart', async () => {
        const supply = airObjects.find((object) => object.name === 'Supply air temperature');
        const { follower, readings } = await followFor((handlers) => followBacnet({ address: `${host}:47809`, instance: 260012 }, { ...handlers, interval: 600000, cov: { limit: 8, slowPoll: 600000 }, signals: [{ object: supply.id, name: 'supply', role: 'output', unit: '°C' }] }), 5000);
        expect(readings.length >= 4, `${readings.length} readings in 5 s`);
        return `${readings.length} readings in 5 s; subscribed until stopped: ${!follower.subscribedTo(supply.id) ? 'cancelled on stop' : 'still subscribed'}`;
    });

    const { diagslave, pymodbus } = JSON.parse(execFileSync('python3', ['-I', join(import.meta.dirname, 'modbusValues.py')], { encoding: 'utf8' }));
    const values = async (label, device, { map, expected }) => check(`${label}: every type and word order, as written`, async () => {
        const read = await readModbusRegisters(device, map);
        const wrong = read.rows.filter((row) => (expected[row.name] === null ? row.quality !== 'bad' : row.value === null || Math.abs(row.value - expected[row.name]) > Math.abs(expected[row.name]) * 1e-12));
        expect(!wrong.length && !read.problems.length, wrong.map((row) => `${row.name} read ${row.value} (${row.quality}${row.problem ? `, ${row.problem}` : ''}), not ${expected[row.name]}`).join('; ') || read.problems.map((problem) => problem.message).join('; '));
        const { readings, signals } = await followFor((handlers) => followModbus(device, { ...handlers, map, interval: 500, signals: read.rows.map((row) => ({ register: row.name, name: row.name, role: 'output', unit: '' })) }), 2500);
        // A value the map declares invalid arrives too, as a bad reading.
        expect(signals.size === read.rows.length, `followed ${signals.size} of ${read.rows.length}`);
        return `${read.rows.length} rows, then ${readings.length} readings followed`;
    });
    await values('diagslave over TCP', { host, port: 5020, unitId: 1 }, diagslave);
    await values('pymodbus over TCP', { host, port: 5021, unitId: 1 }, pymodbus);
    const twoAndMissing = 'name,kind,address,type\nu16,holding,9,uint16\nf32,holding,0,float32\nmissing,holding,100,uint16\n';
    await check('pymodbus: a row at an address it does not have is refused alone, and the rest followed', async () => {
        const { signals, notes } = await followFor((handlers) => followModbus({ host, port: 5021, unitId: 1 }, { ...handlers, map: twoAndMissing, interval: 300, signals: ['u16', 'f32', 'missing'].map((name) => ({ register: name, name, role: 'output', unit: '' })) }), 2000);
        expect(signals.has('u16') && signals.has('f32') && !signals.has('missing'), [...signals].join(', '));
        expect(notes.length === 1 && /exception 2/.test(notes[0]), notes.join(' | '));
        return notes[0];
    });
    await check('pymodbus: a unit it does not serve is a gateway\'s exception 11, said in words', async () => {
        const answer = await readModbusRegisters({ host, port: 5021, unitId: 7 }, twoAndMissing).then(() => null, (error) => error.message);
        expect(answer && /exception 11/.test(answer), String(answer));
        return answer;
    });
    if (rtu) {
        const line = (path) => ({ transport: 'rtu', path, baudRate: 19200, dataBits: 8, parity: 'none', stopBits: 1, unitId: 1, timeout: 1000 });
        await values('diagslave over RTU, through this computer\'s serial driver', line(rtu[0]), diagslave);
        await values('pymodbus over RTU, through this computer\'s serial driver', line(rtu[1]), pymodbus);
        await check('diagslave over RTU: a unit not on the line does not answer, said in words that fit a serial line', async () => {
            const answer = await readModbusRegisters({ ...line(rtu[0]), unitId: 7 }, twoAndMissing).then(() => null, (error) => error.message);
            expect(answer && /speed, parity and unit/.test(answer), String(answer));
            return answer;
        });
    }
} else {
    let routedDevice = null;
    await check(`Find a device behind the router by a broadcast to ${broadcast}`, async () => {
        const found = await findBacnetDevices({ broadcastAddress: broadcast, seconds: 4 });
        routedDevice = found.find((device) => device.instance === 260013);
        expect(routedDevice && routedDevice.network === 2 && routedDevice.mac === '5', JSON.stringify(found));
        return `${routedDevice.name} at ${routedDevice.address}, network ${routedDevice.network} address ${routedDevice.mac}`;
    });
    const device = { address: host, network: 2, mac: '5' };
    let objects = [];
    await check('Browse it through the router', async () => {
        const started = Date.now();
        const browsed = await browseBacnet(device);
        objects = browsed.objects.filter((object) => object.numeric);
        expect(browsed.device.instance === 260013 && objects.length >= 6, JSON.stringify(browsed.device));
        return `${browsed.objects.length} objects in ${Date.now() - started} ms`;
    });
    await check('Poll it through the router', async () => {
        const { signals, readings } = await followFor((handlers) => followBacnet({ ...device, instance: 260013 }, { ...handlers, interval: 2000, signals: objects.map((object) => ({ object: object.id, name: object.id, role: 'output', unit: object.unit })) }), 6000);
        expect(signals.size === objects.length, `${signals.size} of ${objects.length} objects read`);
        return `${readings.length} readings of ${signals.size} objects`;
    });
    await check('Change of value through the router (SubscribeCOV with its hop count set)', () => changeArrives(device, 260013, { net: 2, adr: [5] }));
}

console.log(failed ? `${failed} failed` : 'Every check passed.');
process.exit(failed);
