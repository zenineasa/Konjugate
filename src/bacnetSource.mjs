/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A BACnet/IP device as a source for a live twin (docs/proposals/bacnetAndModbus.md, "The BACnet adapter"): Konjugate is a client, as a
// building's own workstation is, reading the device's objects through @bacnet-js/client.
//
//   browseBacnet(device, options)       the device's description and its objects with name, description, unit, present value
//   followBacnet(device, { signals })   polls the objects chosen as signals and hands on observations, as followOpcUa does
//
// A device is { address: 'host' or 'host:port', network, mac }: on IP, its address (port 47808 unless said); behind a BACnet router
// (most field controllers are on MS/TP, a slow serial network), the router's address with the device's network number and its address
// on that network. A device is reached through the wildcard instance (4194303), which the standard lets any device answer for itself,
// so no Who-Is is needed and nothing listens on 47808: the answers come back to a port the system lends (docs/proposals/
// bacnetAndModbus.md, "The port").
//
// What a device gives: names, descriptions, units and a quality for every reading (status flags and reliability), but no timestamp:
// a polled reading is timed at the middle of its request and answer. Long answers are split to what the device can send: an object list
// read element by element when it is long or the device cannot segment, a ReadPropertyMultiple split into requests it can answer, and
// one ReadProperty at a time for a device that has no ReadPropertyMultiple.
//
// Read-only: only ReadProperty and ReadPropertyMultiple are sent from here. The simulated devices in the tests record every service they
// receive, and a test fails on any other (tests/engine/bacnetSource.mjs).

import dgram from 'node:dgram';
import Bacnet from '@bacnet-js/client';
import { t } from './i18n.mjs';

const Client = Bacnet.default ?? Bacnet;
const { ObjectType, PropertyIdentifier: property, EngineeringUnits: units, Segmentation } = Bacnet;

// The objects a twin reads: inputs, outputs and values, analog, binary and multi-state. An output or a value holds what a controller
// commands (a valve's position, a fan's speed), which a twin takes as an input.
export const offeredTypes = Object.freeze({
    [ObjectType.ANALOG_INPUT]: 'analogInput', [ObjectType.ANALOG_OUTPUT]: 'analogOutput', [ObjectType.ANALOG_VALUE]: 'analogValue',
    [ObjectType.BINARY_INPUT]: 'binaryInput', [ObjectType.BINARY_OUTPUT]: 'binaryOutput', [ObjectType.BINARY_VALUE]: 'binaryValue',
    [ObjectType.MULTI_STATE_INPUT]: 'multiStateInput', [ObjectType.MULTI_STATE_OUTPUT]: 'multiStateOutput', [ObjectType.MULTI_STATE_VALUE]: 'multiStateValue'
});
const inputTypes = new Set([ObjectType.ANALOG_INPUT, ObjectType.BINARY_INPUT, ObjectType.MULTI_STATE_INPUT]);

// BACnet's engineering units, as numbers, written as Konjugate's unit catalogue reads them (src/units.mjs); one not here is its number.
const unitSymbols = Object.freeze({
    [units.DEGREES_CELSIUS]: '°C', [units.DEGREES_FAHRENHEIT]: '°F', [units.DEGREES_KELVIN]: 'K', [units.DELTA_DEGREES_KELVIN]: 'K', [units.DELTA_DEGREES_FAHRENHEIT]: '°F',
    [units.PERCENT]: '%', [units.PERCENT_RELATIVE_HUMIDITY]: '%', [units.PARTS_PER_MILLION]: 'ppm', [units.NO_UNITS]: '',
    [units.WATTS]: 'W', [units.KILOWATTS]: 'kW', [units.MEGAWATTS]: 'MW', [units.WATT_HOURS]: 'Wh', [units.KILOWATT_HOURS]: 'kWh', [units.MEGAWATT_HOURS]: 'MWh',
    [units.JOULES]: 'J', [units.KILOJOULES]: 'kJ', [units.VOLT_AMPERES]: 'VA', [units.KILOVOLT_AMPERES]: 'kVA', [units.POWER_FACTOR]: '',
    [units.VOLTS]: 'V', [units.KILOVOLTS]: 'kV', [units.AMPERES]: 'A', [units.MILLIAMPERES]: 'mA', [units.HERTZ]: 'Hz',
    [units.PASCALS]: 'Pa', [units.KILOPASCALS]: 'kPa', [units.BARS]: 'bar', [units.POUNDS_FORCE_PER_SQUARE_INCH]: 'psi', [units.INCHES_OF_WATER]: 'inH2O',
    [units.LITERS_PER_SECOND]: 'L/s', [units.LITERS_PER_MINUTE]: 'L/min', [units.LITERS_PER_HOUR]: 'L/h', [units.CUBIC_METERS_PER_SECOND]: 'm^3/s',
    [units.CUBIC_METERS_PER_HOUR]: 'm^3/h', [units.CUBIC_FEET_PER_MINUTE]: 'ft^3/min', [units.KILOGRAMS_PER_SECOND]: 'kg/s', [units.KILOGRAMS_PER_HOUR]: 'kg/h',
    [units.REVOLUTIONS_PER_MINUTE]: 'rpm', [units.METERS_PER_SECOND]: 'm/s', [units.METERS]: 'm', [units.MILLIMETERS]: 'mm', [units.CUBIC_METERS]: 'm^3',
    [units.LITERS]: 'L', [units.KILOGRAMS]: 'kg', [units.SECONDS]: 's', [units.MINUTES]: 'min', [units.HOURS]: 'h', [units.LUXES]: 'lx', [units.DEGREES_ANGULAR]: '°'
});
export const unitSymbol = (code) => (code === undefined || code === null ? '' : code in unitSymbols ? unitSymbols[code] : `BACnet unit ${code}`); // i18n-ignore: a unit the person sets

// A reading's quality from its status flags and reliability (the proposal's "Quality"): the twin leaves out a bad reading, so bad is
// kept for a value that is not the plant's. In alarm is a good reading outside its limits; overridden is the plant's real state on an
// output or a value (good) and no longer the sensor on an input (uncertain); each is said as an event.
export function qualityOf(type, flags, reliability = 0) {
    const flag = (bit) => Boolean(((flags?.value?.[0] ?? 0) >> bit) & 1);
    const state = { inAlarm: flag(0), fault: flag(1), overridden: flag(2), outOfService: flag(3) };
    const quality = state.fault || state.outOfService || (reliability ?? 0) !== 0 ? 'bad' : state.overridden && inputTypes.has(type) ? 'uncertain' : 'good';
    return { quality, ...state };
}

export const objectKey = (objectId) => `${objectId.type}:${objectId.instance}`;
const objectIdOf = (key) => { const [type, instance] = String(key).split(':').map(Number); return { type, instance }; };
export const objectLabel = (objectId) => `${offeredTypes[objectId.type] ?? `type${objectId.type}`} ${objectId.instance}`; // i18n-ignore: BACnet's own object names

// A device as the library addresses it.
export function bacnetAddress({ address, network, mac }) {
    const [host, port] = String(address).trim().split(':');
    const target = { address: port && Number(port) !== 47808 ? `${host}:${Number(port)}` : host };
    if (Number.isInteger(network) && network > 0 && network < 65535 && mac !== undefined && mac !== '') {
        const bytes = String(mac).includes(':') || /^[0-9a-f]{2}(\s|$)/i.test(String(mac)) ? String(mac).split(/[:\s]+/).map((part) => parseInt(part, 16)) : [Number(mac)];
        if (bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) Object.assign(target, { net: network, adr: bytes });
    }
    return target;
}
export const routed = (device) => Number.isInteger(device.network) && device.network > 0 && device.mac !== undefined && device.mac !== '';
export const deviceLabel = (device) => (routed(device) ? `${device.address}, network ${device.network} address ${device.mac}` : String(device.address)); // i18n-ignore: an address

// A port for the client's own socket: the library takes 0 for "the BACnet port, 47808", which this client must not take.
const freeUdpPort = () => new Promise((resolve, reject) => {
    const probe = dgram.createSocket('udp4');
    probe.once('error', reject);
    probe.bind(0, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

// The client, through which only the reads below are sent.
async function openClient({ timeout = 3000 } = {}) {
    const port = await freeUdpPort();
    const client = new Client({ port, apduTimeout: timeout });
    client.on('error', () => {});
    await new Promise((resolve) => { client.once('listening', resolve); setTimeout(resolve, 1000); });
    return {
        readProperty: (target, objectId, id, options) => client.readProperty(target, objectId, id, options),
        readPropertyMultiple: (target, specification) => client.readPropertyMultiple(target, specification),
        close: () => client.close()
    };
}

const errorCode = (error) => Number(/Code:(\d+)/.exec(String(error?.message ?? error))?.[1] ?? NaN);
const timedOut = (error) => /TIMEOUT|timed out/i.test(String(error?.message ?? error));
// The device has no ReadPropertyMultiple (rejected as unrecognized, or refused as a service), or cannot send so long an answer.
const noReadMultiple = (error) => [67, 9, 5, 29].includes(errorCode(error)) || /REJECT|unrecognized/i.test(String(error?.message ?? error));
const tooLong = (error) => [54, 51, 56].includes(errorCode(error)) || /SEGMENTATION|BUFFER_OVERFLOW|ABORT/i.test(String(error?.message ?? error));

// Why a device could not be reached, in words, as the other sources say it.
export function unreachableBacnet(device, error) {
    const address = deviceLabel(device);
    const message = String(error?.message ?? error);
    if (/ENOTFOUND|EAI_AGAIN/i.test(message)) return t('liveTwin.source.bacnetNoComputer', { address });
    if (timedOut(error)) return t('liveTwin.source.bacnetNotAnswering', { address });
    return t('liveTwin.source.couldNotConnect', { url: address, reason: message });
}

const wildcard = { type: ObjectType.DEVICE, instance: 4194303 };
const firstValue = (values) => values?.[0]?.value;
const failed = (entry) => entry?.value?.[0]?.type === 105;

// A device's session: what it is (its instance, name, the longest answer it takes and whether it segments) and the reads, split to fit.
function deviceReader(client, device, { perRequest = 20 } = {}) {
    const target = bacnetAddress(device);
    const known = { readMultiple: true, perRequest, segmentation: true, maxApdu: 1476 };
    const readOne = async (objectId, id, options) => client.readProperty(target, objectId, id, options);
    // Properties of objects: [{ objectId, properties: [ids] }] → Map(objectKey → Map(property id → value list, or null when refused)).
    async function readMany(specification) {
        const result = new Map();
        const keep = (objectId, id, values) => {
            if (!result.has(objectKey(objectId))) result.set(objectKey(objectId), new Map());
            result.get(objectKey(objectId)).set(id, values);
        };
        if (known.readMultiple) {
            const flat = specification.flatMap((entry) => entry.properties.map((id) => ({ objectId: entry.objectId, id })));
            let start = 0;
            while (start < flat.length) {
                const chunk = flat.slice(start, start + known.perRequest);
                const grouped = [];
                for (const { objectId, id } of chunk) {
                    const last = grouped.at(-1);
                    if (last && objectKey(last.objectId) === objectKey(objectId)) last.properties.push({ id });
                    else grouped.push({ objectId, properties: [{ id }] });
                }
                try {
                    const answer = await client.readPropertyMultiple(target, grouped);
                    for (const object of answer.values ?? []) for (const entry of object.values ?? []) keep(object.objectId, entry.id, failed(entry) ? null : entry.value);
                    start += chunk.length;
                } catch (error) {
                    if (timedOut(error)) throw error;
                    if (tooLong(error) && known.perRequest > 1) { known.perRequest = Math.max(1, Math.floor(known.perRequest / 2)); continue; }
                    if (noReadMultiple(error) || tooLong(error)) { known.readMultiple = false; break; }
                    throw error;
                }
            }
            if (known.readMultiple) return result;
        }
        for (const entry of specification) {
            for (const id of entry.properties) {
                try {
                    keep(entry.objectId, id, (await readOne(entry.objectId, id)).values);
                } catch (error) {
                    if (timedOut(error)) throw error;
                    keep(entry.objectId, id, null);
                }
            }
        }
        return result;
    }
    return {
        target, known, readOne, readMany,
        // The device itself, through the wildcard instance: its instance, name, vendor, the longest answer it takes and whether it segments.
        async describe() {
            const wanted = [property.OBJECT_IDENTIFIER, property.OBJECT_NAME, property.VENDOR_NAME, property.MAX_APDU_LENGTH_ACCEPTED, property.SEGMENTATION_SUPPORTED];
            // A device answers for the wildcard under its own identifier: its one answer, whatever it is keyed by.
            const values = [...(await readMany([{ objectId: wildcard, properties: wanted }])).values()][0] ?? new Map();
            const identifier = firstValue(values.get(property.OBJECT_IDENTIFIER));
            const read = async (id) => values.get(id) ?? (await readOne(wildcard, id).then((answer) => answer.values).catch(() => null));
            const description = {
                instance: identifier?.instance ?? null,
                name: String(firstValue(await read(property.OBJECT_NAME)) ?? ''),
                vendor: String(firstValue(await read(property.VENDOR_NAME)) ?? ''),
                maxApdu: Number(firstValue(await read(property.MAX_APDU_LENGTH_ACCEPTED)) ?? 1476),
                segmentation: Number(firstValue(await read(property.SEGMENTATION_SUPPORTED)) ?? Segmentation.SEGMENTED_BOTH) !== Segmentation.NO_SEGMENTATION
            };
            known.maxApdu = description.maxApdu;
            known.segmentation = description.segmentation;
            // About forty bytes an asked-for property in the answer: as many as fit the device's longest answer when it cannot segment.
            if (!description.segmentation) known.perRequest = Math.max(1, Math.min(known.perRequest, Math.floor((known.maxApdu - 20) / 40)));
            return description;
        },
        // The device's object list: whole, or element by element when it is too long for the device to send at once.
        async objectList(instance) {
            const deviceId = { type: ObjectType.DEVICE, instance };
            if (known.segmentation) {
                try {
                    return ((await readOne(deviceId, property.OBJECT_LIST)).values ?? []).map((value) => value.value);
                } catch (error) {
                    if (timedOut(error) || !tooLong(error)) throw error;
                }
            }
            const count = Number(firstValue((await readOne(deviceId, property.OBJECT_LIST, { arrayIndex: 0 })).values) ?? 0);
            const list = [];
            for (let index = 1; index <= count; index += 1) list.push(firstValue((await readOne(deviceId, property.OBJECT_LIST, { arrayIndex: index })).values));
            return list;
        }
    };
}

// The device's objects that a twin can read: [{ id, type, typeName, instance, name, description, unit, value, quality, numeric }], with
// what the device says of itself. A device that cannot be reached throws, in words.
export async function browseBacnet(device, { maxObjects = 500, timeout = 3000, connect = openClient } = {}) {
    const client = await connect({ timeout });
    try {
        const reader = deviceReader(client, device);
        let description;
        let list;
        try {
            description = await reader.describe();
            list = await reader.objectList(description.instance ?? 4194303);
        } catch (error) {
            throw new Error(unreachableBacnet(device, error));
        }
        const objects = list.filter((objectId) => objectId && objectId.type in offeredTypes).slice(0, maxObjects);
        const wanted = [property.OBJECT_NAME, property.DESCRIPTION, property.UNITS, property.PRESENT_VALUE, property.STATUS_FLAGS, property.RELIABILITY];
        const values = await reader.readMany(objects.map((objectId) => ({ objectId, properties: wanted })));
        return {
            device: description,
            objects: objects.map((objectId) => {
                const of = values.get(objectKey(objectId)) ?? new Map();
                const raw = firstValue(of.get(property.PRESENT_VALUE));
                const value = typeof raw === 'number' ? raw : typeof raw === 'boolean' ? (raw ? 1 : 0) : null;
                return {
                    id: objectKey(objectId), type: objectId.type, typeName: offeredTypes[objectId.type], instance: objectId.instance,
                    name: String(firstValue(of.get(property.OBJECT_NAME)) ?? objectLabel(objectId)), description: String(firstValue(of.get(property.DESCRIPTION)) ?? ''),
                    unit: unitSymbol(firstValue(of.get(property.UNITS))), value, numeric: value !== null,
                    quality: qualityOf(objectId.type, firstValue(of.get(property.STATUS_FLAGS)), firstValue(of.get(property.RELIABILITY))).quality
                };
            })
        };
    } finally {
        client.close();
    }
}

// Follows objects as signals: [{ object: 'type:instance', name, role, unit }]. Polls every `interval` ms (ten seconds by default, thirty
// for a routed device on a slow network); a reading is timed at the middle of its request and answer, counted from when following began.
// An object that goes into alarm or is overridden, and comes back, is said (`onNote`); a device that stops answering is said once and
// asked again after a growing wait, up to a minute; when it answers again that is said too.
export function followBacnet(device, { signals, interval = routed(device) ? 30000 : 10000, timeout = 3000, now = () => Date.now(), onHeader = () => {}, onObservations = () => {}, onNote = () => {}, onError = () => {}, connect = openClient }) {
    const epoch = Math.floor(now() / 1000) * 1000;
    const header = Object.freeze({ version: 1, source: `BACnet ${deviceLabel(device)}`, epoch, signals: Object.freeze(signals.map(({ name, unit = '', role }) => ({ name, unit, role }))) }); // i18n-ignore: a protocol's name and its address
    onHeader(header);
    const followed = signals.map((signal) => ({ signal, objectId: objectIdOf(signal.object) }));
    const wanted = [property.PRESENT_VALUE, property.STATUS_FLAGS, property.RELIABILITY];
    const said = new Map();
    let client = null;
    let reader = null;
    let stopped = false;
    let timer = null;
    let running = null;
    let failures = 0;
    let outage = false;
    const schedule = (delay) => { if (!stopped) timer = setTimeout(poll, delay); };
    const poll = () => (running ??= pollOnce().finally(() => { running = null; }));
    async function pollOnce() {
        timer = null;
        if (stopped) return;
        const started = now();
        try {
            if (!client) {
                client = await connect({ timeout });
                reader = deviceReader(client, device);
                await reader.describe();
            }
            const objects = [...new Map(followed.map((entry) => [objectKey(entry.objectId), entry.objectId])).values()];
            const asked = now();
            const values = await reader.readMany(objects.map((objectId) => ({ objectId, properties: wanted })));
            const time = ((asked + now()) / 2 - epoch) / 1000;
            const batch = [];
            for (const { signal, objectId } of followed) {
                const of = values.get(objectKey(objectId));
                const raw = firstValue(of?.get(property.PRESENT_VALUE));
                const value = typeof raw === 'number' ? raw : typeof raw === 'boolean' ? (raw ? 1 : 0) : NaN;
                if (!Number.isFinite(value)) continue;
                const state = qualityOf(objectId.type, firstValue(of.get(property.STATUS_FLAGS)), firstValue(of.get(property.RELIABILITY)));
                // An alarm or an override, said when it starts and when it ends.
                const flags = `${state.inAlarm}|${state.overridden}`;
                if (said.has(signal.name) && said.get(signal.name) !== flags) {
                    const [wasAlarm, wasOverridden] = said.get(signal.name).split('|').map((text) => text === 'true');
                    if (state.inAlarm !== wasAlarm) onNote(t(state.inAlarm ? 'liveTwin.bacnet.inAlarm' : 'liveTwin.bacnet.alarmCleared', { name: signal.name }));
                    if (state.overridden !== wasOverridden) onNote(t(state.overridden ? 'liveTwin.bacnet.overridden' : 'liveTwin.bacnet.overrideCleared', { name: signal.name }));
                } else if (!said.has(signal.name)) {
                    if (state.inAlarm) onNote(t('liveTwin.bacnet.inAlarm', { name: signal.name }));
                    if (state.overridden) onNote(t('liveTwin.bacnet.overridden', { name: signal.name }));
                }
                said.set(signal.name, flags);
                batch.push({ time, signal: signal.name, value: value * (signal.scale ?? 1) + (signal.offset ?? 0), quality: state.quality, revision: 0 });
            }
            if (outage) onNote(t('liveTwin.bacnet.answeringAgain', { address: deviceLabel(device) }));
            outage = false;
            failures = 0;
            if (batch.length) onObservations(batch, now());
            schedule(Math.max(0, interval - (now() - started)));
        } catch (error) {
            client?.close();
            client = null;
            reader = null;
            failures += 1;
            const wait = Math.min(60000, Math.max(interval, 1000) * 2 ** Math.min(failures - 1, 3));
            if (!outage) onNote(t('liveTwin.bacnet.notAnswering', { reason: unreachableBacnet(device, error), seconds: String(Math.round(wait / 1000)) }));
            outage = true;
            schedule(wait);
        }
    }
    if (followed.some((entry) => !(entry.objectId.type in offeredTypes) || !Number.isInteger(entry.objectId.instance))) {
        queueMicrotask(() => onError(new Error(t('liveTwin.bacnet.notAnObject', { names: followed.filter((entry) => !(entry.objectId.type in offeredTypes)).map((entry) => entry.signal.object).join(', ') }))));
    } else {
        schedule(0);
    }
    return {
        header,
        interval,
        pollNow() {
            if (timer) clearTimeout(timer);
            timer = null;
            return poll();
        },
        async stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
            await running?.catch(() => {});
            client?.close();
            client = null;
        }
    };
}
