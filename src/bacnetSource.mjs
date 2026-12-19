/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A BACnet/IP device as a source for a live twin (docs/proposals/bacnetAndModbus.md, "The BACnet adapter"): Konjugate is a client, as a
// building's own workstation is, reading the device's objects through @bacnet-js/client.
//
//   findBacnetDevices(options)          "Find devices": a Who-Is, and each device that answers with its instance, name, vendor and route
//   browseBacnet(device, options)       the device's description and its objects with name, description, unit, present value
//   followBacnet(device, { signals })   polls the objects chosen as signals (and, when asked, follows a few by change of value) and hands
//                                       on observations, as followOpcUa does
//
// A device is { address: 'host' or 'host:port', network, mac, instance }: on IP, its address (port 47808 unless said); behind a BACnet router
// (most field controllers are on MS/TP, a slow serial network), the router's address with the device's network number and its address
// on that network. A device's instance is used when it is known (found, or typed); else it is asked for through the wildcard instance
// (4194303), which a device of a recent revision answers for itself, and else, as an older device does not (an independently written
// one in the tests did not), by a Who-Is to its address alone. None of this listens on 47808: the answers come back to a port the system
// lends (docs/proposals/bacnetAndModbus.md, "The port").
//
// What a device gives: names, descriptions, units and a quality for every reading (status flags and reliability), but no timestamp:
// a polled reading is timed at the middle of its request and answer. Long answers are split to what the device can send: an object list
// read element by element when it is long or the device cannot segment, a ReadPropertyMultiple split into requests it can answer, and
// one ReadProperty at a time for a device that has no ReadPropertyMultiple.
//
// Finding devices is the one thing that listens on 47808: a device broadcasts its I-Am to the BACnet port, so the client is bound there
// while it finds devices, and says so in words when another program holds the port. Change of value does not need it: a device sends its
// notifications to the address the subscription came from, port and all.
//
// Read-only: only Who-Is, ReadProperty, ReadPropertyMultiple and SubscribeCOV (with its cancellation) are sent from here, and a BBMD is
// only registered with. The simulated devices in the tests record every service they receive, and a test fails on any other
// (tests/engine/bacnetSource.mjs). A subscription is not quite reading: it takes a place in the device's table, which its own BMS
// shares, so it is asked for per device, capped, and cancelled when the twin stops.

import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import net from 'node:net';
import Bacnet from '@bacnet-js/client';
// Imported, not required by path at run time, so that the packaged app's bundle carries them: it leaves no node_modules copy to find.
import libraryApdu from '@bacnet-js/client/dist/lib/apdu.js';
import libraryNpdu from '@bacnet-js/client/dist/lib/npdu.js';
import libraryServices from '@bacnet-js/client/dist/lib/services/index.js';
import { t } from './i18n.mjs';
import { bacnetDeviceProblem, tidyDevice } from './deviceCheck.mjs';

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

// The client, through which only the services below are sent. `port` binds it there (47808 to find devices); else a port the system
// lends.
async function openClient({ timeout = 3000, port = null, broadcastAddress } = {}) {
    const bound = port ?? await freeUdpPort();
    const client = new Client({ port: bound, apduTimeout: timeout, ...(broadcastAddress ? { broadcastAddress } : {}) });
    await new Promise((resolve, reject) => {
        client.once('listening', resolve);
        client.once('error', reject);
    });
    client.on('error', () => {});
    return {
        port: bound,
        readProperty: (target, objectId, id, options) => client.readProperty(target, objectId, id, options),
        readPropertyMultiple: (target, specification) => client.readPropertyMultiple(target, specification),
        whoIs: (receiver, range) => client.whoIs(receiver, range),
        registerForeignDevice: (bbmd, ttl) => client.registerForeignDevice(bbmd, ttl),
        // Unconfirmed notifications only: a confirmed one would need Konjugate to answer each.
        subscribeCov: (target, objectId, processId, cancel, lifetime) => subscribeCov(client, target, objectId, processId, cancel, lifetime),
        onIAm: (listener) => client.on('iAm', listener),
        offIAm: (listener) => client.removeListener('iAm', listener),
        onNotification: (listener) => client.on('covNotifyUnconfirmed', listener),
        close: () => client.close()
    };
}

// SubscribeCOV as the library sends it, but with the network layer's hop count set. @bacnet-js/client 3.3 sends it (and most of its
// confirmed services other than the reads and WriteProperty) with a hop count of 0, which a router rightly discards, so a device behind
// one never heard the subscription. Found against the BACnet Stack's own router (docs/proposals/bacnetAndModbus.md, "How it will be
// tested", item 7); the simulated router in the tests now discards such a message too. Fixed upstream (bacnet-js/client#86, #87, merged
// 1 October 2026) but in no release yet: once one has it, this goes and the library's own subscribeCov is called again.
const fullHopCount = 0xff;
async function subscribeCov(client, receiver, objectId, processId, cancel, lifetime) {
    const invokeId = client._getInvokeId();
    const buffer = client._getApduBuffer(receiver);
    libraryNpdu.encode(buffer, Bacnet.NpduControlPriority.NORMAL_MESSAGE | Bacnet.NpduControlBit.EXPECTING_REPLY, receiver, null, fullHopCount);
    libraryApdu.encodeConfirmedServiceRequest(buffer, Bacnet.PduType.CONFIRMED_REQUEST, Bacnet.ConfirmedServiceChoice.SUBSCRIBE_COV, Bacnet.MaxSegmentsAccepted.SEGMENTS_65, Bacnet.MaxApduLengthAccepted.OCTETS_1476, invokeId, 0, 0);
    libraryServices.SubscribeCov.encode(buffer, processId, objectId, cancel, false, lifetime);
    client.sendBvlc(receiver, buffer);
    await client._requestManager.add(invokeId);
}

// A device as found: its sender, with its route when it answered through a router.
function deviceFrom(sender) {
    const address = String(sender?.forwardedFrom ?? sender?.address ?? '');
    if (Number.isInteger(sender?.net) && sender.net > 0 && sender.net < 65535 && Array.isArray(sender.adr) && sender.adr.length) {
        return { address, network: sender.net, mac: sender.adr.length === 1 ? String(sender.adr[0]) : sender.adr.map((byte) => byte.toString(16).padStart(2, '0')).join(':') };
    }
    return { address };
}
const withPort = (address) => (String(address).includes(':') ? String(address) : `${address}:47808`);

// "Find devices": a Who-Is (to the network, a range of instances when given, or through a BBMD for a network of its own behind an IP
// router), and each device that answers within `seconds`, with its instance, its route and what it says of itself. Sent only when the
// person asks: a broadcast reaches every device on the network. `targets` sends the Who-Is to these addresses instead (the tests).
export async function findBacnetDevices({ seconds = 3, lowLimit, highLimit, bbmd = '', listenPort = 47808, targets = null, broadcastAddress, timeout = 3000, connect = openClient } = {}) {
    bbmd = String(bbmd ?? '').trim();
    let client;
    try {
        client = await connect({ timeout, port: listenPort, broadcastAddress });
    } catch (error) {
        if (/EADDRINUSE|EACCES/.test(`${error?.code ?? ''} ${error?.message ?? ''}`)) throw new Error(t('liveTwin.bacnet.portTaken', { port: String(listenPort) }));
        throw error;
    }
    let renewal = null;
    try {
        const found = new Map();
        client.onIAm((message) => {
            const instance = message.payload?.deviceId;
            if (Number.isInteger(instance) && !found.has(instance)) found.set(instance, { instance, sender: message.header?.sender, vendorId: message.payload.vendorId });
        });
        const range = Number.isInteger(lowLimit) && Number.isInteger(highLimit) ? { lowLimit, highLimit } : {};
        if (bbmd) {
            // Registered as a foreign device, renewed before the registration lapses for as long as Konjugate listens.
            const register = () => client.registerForeignDevice({ address: withPort(bbmd) }, 60);
            try {
                await lookUpName(bbmd);
            } catch {
                throw new Error(t('liveTwin.source.bacnetNoComputer', { address: bbmd }));
            }
            try {
                await register();
            } catch (error) {
                throw new Error(t('liveTwin.bacnet.bbmdRefused', { address: bbmd, reason: String(error?.message ?? error) }));
            }
            renewal = setInterval(() => { register().catch(() => {}); }, 30000);
            client.whoIs({ address: withPort(bbmd), distributeBroadcastToNetwork: true }, range);
        }
        // To every network (65535), so a router passes it on to the controllers behind it; a router does not pass on a local broadcast.
        if (targets) for (const target of targets) client.whoIs({ address: target, net: 0xffff }, range);
        else if (!bbmd) client.whoIs({ net: 0xffff }, range);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
        const devices = [];
        for (const entry of [...found.values()].sort((a, b) => a.instance - b.instance)) {
            const device = deviceFrom(entry.sender);
            let description = null;
            try {
                description = await deviceReader(client, device).describe(entry.instance);
            } catch {
                // A device that answered I-Am but not a read is still listed, by its instance.
            }
            devices.push({ ...device, instance: entry.instance, name: description?.name ?? '', vendor: description?.vendor ?? '' });
        }
        return devices;
    } finally {
        if (renewal) clearInterval(renewal);
        client.close();
    }
}

// A device's name looked up before anything is sent to it: the library sends to a name without saying it has none, so a name no computer
// has would wait out the timeout and be called a device not answering. Looked up, it is said at once that there is no such computer.
async function lookUpName(address) {
    const host = String(address).trim().split(':')[0];
    if (!net.isIP(host)) await dns.lookup(host);
}

// A computer that is there with nothing on the BACnet port answers a datagram with "port unreachable", which a socket of its own,
// connected to that address, is told of; the client's socket, which talks to many, is not, and would wait out the timeout. So beside
// the first request one Who-Is (the eight bytes of the smallest BACnet message, which a device answers with its I-Am) goes to the device
// from such a socket, and `refused` rejects if the computer says nothing takes it. Silence (a device, or a firewall) changes nothing; so
// does Windows, where Node's sockets are not told (libuv turns it off), and such a computer is the timeout, as before.
const whoIsDatagram = Buffer.from([0x81, 0x0a, 0x00, 0x08, 0x01, 0x00, 0x10, 0x08]);
function refusalProbe(address) {
    const [host, port] = String(address).split(':');
    const socket = dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4');
    let closed = false;
    const close = () => { if (!closed) { closed = true; socket.close(); } };
    const refused = new Promise((resolve, reject) => {
        socket.on('error', (error) => {
            close();
            if (error?.code === 'ECONNREFUSED' || error?.code === 'ECONNRESET') reject(Object.assign(new Error(`ECONNREFUSED ${address}`), { code: 'ECONNREFUSED' }));
        });
        socket.on('message', () => {});
        socket.connect(Number(port) || 47808, host, () => socket.send(whoIsDatagram, () => {}));
    });
    refused.catch(() => {});
    return { refused, close };
}
// The device's first request, raced against the computer saying nothing on it takes BACnet.
async function firstAnswer(device, ask) {
    const probe = refusalProbe(device.address);
    try {
        return await Promise.race([ask(), probe.refused]);
    } finally {
        probe.close();
    }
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
    if (error?.code === 'ECONNREFUSED') return t('liveTwin.source.bacnetRefused', { address, port: String(Number(String(device.address).split(':')[1]) || 47808) });
    if (timedOut(error)) return t('liveTwin.source.bacnetNotAnswering', { address });
    // The device answered, with a BACnet error: said in words for the ones a setup meets, by its number for the rest.
    const code = errorCode(error);
    if (code === 31 && Number.isInteger(device.instance)) return t('liveTwin.source.bacnetNoSuchDevice', { address, instance: String(device.instance) });
    const known = { 31: 'unknownObject', 32: 'unknownProperty', 27: 'readDenied', 26: 'password', 3: 'busy', 83: 'communicationDisabled', 29: 'serviceDenied' }[code];
    if (known) return t(`liveTwin.source.bacnetError.${known}`, { address });
    if (Number.isFinite(code)) return t('liveTwin.source.bacnetError.other', { address, code: String(code), errorClass: /Class:(\d+)/.exec(message)?.[1] ?? '?' });
    return t('liveTwin.source.couldNotConnect', { url: address, reason: message });
}

const wildcard = { type: ObjectType.DEVICE, instance: 4194303 };
const firstValue = (values) => values?.[0]?.value;
const failed = (entry) => entry?.value?.[0]?.type === 105;

// A device's session: what it is (its instance, name, the longest answer it takes and whether it segments) and the reads, split to fit.
function deviceReader(client, device, { perRequest = 20 } = {}) {
    const target = bacnetAddress(device);
    // `absent`: properties an object turned out not to have ("objectKey|property"), left out of later requests, since some devices refuse
    // a whole ReadPropertyMultiple for one property they lack rather than answering it with an error inline, as the standard has it.
    const known = { readMultiple: true, perRequest, segmentation: true, maxApdu: 1476, absent: new Set() };
    const readOne = async (objectId, id, options) => client.readProperty(target, objectId, id, options);
    // A Who-Is to the device alone, and the instance in its I-Am, within two seconds; null if it says nothing back to this port.
    const askInstance = () => new Promise((resolve) => {
        const host = String(target.address).split(':')[0];
        const listener = (message) => {
            const sender = message.header?.sender ?? {};
            const from = String(sender.forwardedFrom ?? sender.address ?? '').split(':')[0];
            if (from === host && (!target.net || sender.net === target.net)) { finish(message.payload?.deviceId); }
        };
        const finish = (instance) => { clearTimeout(timer); client.offIAm(listener); resolve(Number.isInteger(instance) ? instance : null); };
        const timer = setTimeout(() => finish(null), 2000);
        client.onIAm(listener);
        client.whoIs(target, {});
    });
    // Properties of objects: [{ objectId, properties: [ids] }] → Map(objectKey → Map(property id → value list, or null when refused)).
    async function readMany(specification) {
        const result = new Map();
        const keep = (objectId, id, values) => {
            if (!result.has(objectKey(objectId))) result.set(objectKey(objectId), new Map());
            result.get(objectKey(objectId)).set(id, values);
        };
        const missing = (objectId, id) => known.absent.has(`${objectKey(objectId)}|${id}`);
        for (const entry of specification) for (const id of entry.properties) if (missing(entry.objectId, id)) keep(entry.objectId, id, null);
        if (known.readMultiple) {
            const flat = specification.flatMap((entry) => entry.properties.filter((id) => !missing(entry.objectId, id)).map((id) => ({ objectId: entry.objectId, id })));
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
                    // Refused whole for a property or an object it lacks: this request read one property at a time, and what is not
                    // there remembered.
                    for (const { objectId, id } of chunk) {
                        try {
                            keep(objectId, id, (await readOne(objectId, id)).values);
                        } catch (single) {
                            if (timedOut(single)) throw single;
                            keep(objectId, id, null);
                            known.absent.add(`${objectKey(objectId)}|${id}`);
                        }
                    }
                    start += chunk.length;
                }
            }
            if (known.readMultiple) return result;
        }
        for (const entry of specification) {
            for (const id of entry.properties.filter((wanted) => !missing(entry.objectId, wanted))) {
                try {
                    keep(entry.objectId, id, (await readOne(entry.objectId, id)).values);
                } catch (error) {
                    if (timedOut(error)) throw error;
                    keep(entry.objectId, id, null);
                    known.absent.add(`${objectKey(entry.objectId)}|${id}`);
                }
            }
        }
        return result;
    }
    return {
        target, known, readOne, readMany,
        // The device itself, through the wildcard instance: its instance, name, vendor, the longest answer it takes and whether it segments.
        // The device itself: its instance, name, vendor, the longest answer it takes and whether it segments. Its instance is the one given
        // (found, or typed); else the device is asked for it through the wildcard instance (4194303), which a device of a recent revision
        // answers for itself; else, as an older device will not, by a Who-Is sent to its address alone.
        async describe(givenInstance = device.instance) {
            const wanted = [property.OBJECT_IDENTIFIER, property.OBJECT_NAME, property.VENDOR_NAME, property.MAX_APDU_LENGTH_ACCEPTED, property.SEGMENTATION_SUPPORTED];
            let deviceId = Number.isInteger(givenInstance) ? { type: ObjectType.DEVICE, instance: givenInstance } : wildcard;
            let values;
            try {
                values = [...(await readMany([{ objectId: deviceId, properties: wanted }])).values()][0] ?? new Map();
            } catch (error) {
                // Refused (an unknown object, as an older device calls the wildcard): asked for its instance instead.
                if (deviceId !== wildcard || timedOut(error)) throw error;
                values = new Map();
            }
            if (deviceId === wildcard && !firstValue(values.get(property.OBJECT_IDENTIFIER))) {
                const instance = await askInstance();
                if (!Number.isInteger(instance)) throw new Error(t('liveTwin.bacnet.noInstance', { address: deviceLabel(device) }));
                deviceId = { type: ObjectType.DEVICE, instance };
                values = [...(await readMany([{ objectId: deviceId, properties: wanted }])).values()][0] ?? new Map();
            }
            const identifier = firstValue(values.get(property.OBJECT_IDENTIFIER));
            const read = async (id) => values.get(id) ?? (await readOne(deviceId, id).then((answer) => answer.values).catch(() => null));
            const description = {
                instance: identifier?.instance ?? (deviceId === wildcard ? null : deviceId.instance),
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
    device = tidyDevice(device);
    const problem = bacnetDeviceProblem(device);
    if (problem) throw new Error(problem);
    const client = await connect({ timeout });
    try {
        const reader = deviceReader(client, device);
        let description;
        let list;
        try {
            await lookUpName(device.address);
            description = await firstAnswer(device, () => reader.describe());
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
// `cov` follows up to `cov.limit` objects (eight by default) by change of value, renewed every half `cov.lifetime` (seconds) and cancelled
// on stop, the rest polled; a followed object is still read on a slow poll (`cov.slowPoll`, a minute), so a sensor that holds still is
// told from one that has stopped. A reading by change of value is timed when it arrives.
export function followBacnet(device, { signals, interval = routed(device) ? 30000 : 10000, timeout = 3000, cov = null, now = () => Date.now(), onHeader = () => {}, onObservations = () => {}, onNote = () => {}, onError = () => {}, connect = openClient }) {
    device = tidyDevice(device);
    const epoch = Math.floor(now() / 1000) * 1000;
    const header = Object.freeze({ version: 1, source: `BACnet ${deviceLabel(device)}`, epoch, signals: Object.freeze(signals.map(({ name, unit = '', role }) => ({ name, unit, role }))) }); // i18n-ignore: a protocol's name and its address
    onHeader(header);
    const followed = signals.map((signal) => ({ signal, objectId: objectIdOf(signal.object) }));
    const wanted = [property.PRESENT_VALUE, property.STATUS_FLAGS, property.RELIABILITY];
    const said = new Map();
    const covLimit = cov ? (cov.limit ?? 8) : 0;
    const lifetime = cov?.lifetime ?? 300;
    const slowPoll = cov?.slowPoll ?? 60000;
    const processId = 1 + ((process.pid * 7919 + Date.now()) % 4194302);
    const subscribed = new Set();
    const refused = new Set();
    let lastSlowPoll = 0;
    let renewal = null;
    let client = null;
    let reader = null;
    let stopped = false;
    let timer = null;
    let running = null;
    let failures = 0;
    let outage = false;
    const reliabilities = new Map();
    // Readings from what was read or notified: Map(objectKey → Map(property → values)), at one time.
    const readingsFrom = (values, time) => {
        const batch = [];
        for (const { signal, objectId } of followed) {
            const of = values.get(objectKey(objectId));
            if (!of) continue;
            const raw = firstValue(of.get(property.PRESENT_VALUE));
            const value = typeof raw === 'number' ? raw : typeof raw === 'boolean' ? (raw ? 1 : 0) : NaN;
            if (!Number.isFinite(value)) continue;
            // A notification carries no reliability: the last one read stands.
            const reliability = of.has(property.RELIABILITY) ? firstValue(of.get(property.RELIABILITY)) : reliabilities.get(objectKey(objectId)) ?? 0;
            reliabilities.set(objectKey(objectId), reliability);
            const state = qualityOf(objectId.type, firstValue(of.get(property.STATUS_FLAGS)), reliability);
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
        return batch;
    };
    const target = bacnetAddress(device);
    const uniqueObjects = [...new Map(followed.map((entry) => [objectKey(entry.objectId), entry.objectId])).values()];
    // Subscriptions, made (or made again) for up to covLimit objects; an object the device refuses is polled, and said once.
    async function subscribe() {
        const wantedObjects = uniqueObjects.filter((objectId) => !refused.has(objectKey(objectId))).slice(0, covLimit);
        for (const objectId of wantedObjects) {
            try {
                await client.subscribeCov(target, objectId, processId, false, lifetime);
                subscribed.add(objectKey(objectId));
            } catch (error) {
                if (timedOut(error)) throw error;
                refused.add(objectKey(objectId));
                subscribed.delete(objectKey(objectId));
                const names = followed.filter((entry) => objectKey(entry.objectId) === objectKey(objectId)).map((entry) => entry.signal.name).join(', ');
                onNote(t('liveTwin.bacnet.covRefused', { name: names, reason: String(error?.message ?? error) }));
            }
        }
    }
    async function openSession() {
        await lookUpName(device.address);
        client = await connect({ timeout });
        reader = deviceReader(client, device);
        await firstAnswer(device, () => reader.describe());
        if (!covLimit) return;
        const session = client;
        client.onNotification((message) => {
            const payload = message.payload;
            if (session !== client || payload?.subscriberProcessId !== processId || !subscribed.has(objectKey(payload.monitoredObjectId ?? {}))) return;
            const values = new Map([[objectKey(payload.monitoredObjectId), new Map((payload.values ?? []).map((entry) => [entry.property?.id, entry.value]))]]);
            const batch = readingsFrom(values, (now() - epoch) / 1000);
            if (batch.length) onObservations(batch, now());
        });
        await subscribe();
        if (uniqueObjects.length > covLimit) onNote(t('liveTwin.bacnet.covCapped', { limit: covLimit, count: uniqueObjects.length }));
        // Renewed at half the lifetime, and no less often than the slow poll: a device that restarts forgets its subscriptions, and only a
        // renewal makes them again, so between restart and renewal its objects are read by the slow poll alone.
        if (!renewal) renewal = setInterval(() => { if (client && !stopped) subscribe().catch(() => {}); }, Math.max(1000, Math.min(lifetime * 500, slowPoll)));
    }
    const schedule = (delay) => { if (!stopped) timer = setTimeout(poll, delay); };
    const poll = () => (running ??= pollOnce().finally(() => { running = null; }));
    async function pollOnce() {
        timer = null;
        if (stopped) return;
        const started = Date.now(); // The wait between polls is the computer's, whatever clock times the readings (a demonstration's runs faster)
        try {
            if (!client) await openSession();
            const slowDue = Date.now() - lastSlowPoll >= slowPoll;
            if (slowDue) lastSlowPoll = Date.now();
            const objects = uniqueObjects.filter((objectId) => slowDue || !subscribed.has(objectKey(objectId)));
            const asked = now();
            const values = objects.length ? await reader.readMany(objects.map((objectId) => ({ objectId, properties: wanted }))) : new Map();
            const time = ((asked + now()) / 2 - epoch) / 1000;
            const batch = readingsFrom(values, time);
            if (outage) onNote(t('liveTwin.bacnet.answeringAgain', { address: deviceLabel(device) }));
            outage = false;
            failures = 0;
            if (batch.length) onObservations(batch, now());
            schedule(Math.max(0, interval - (Date.now() - started)));
        } catch (error) {
            client?.close();
            client = null;
            reader = null;
            subscribed.clear();
            failures += 1;
            const wait = Math.min(60000, Math.max(interval, 1000) * 2 ** Math.min(failures - 1, 3));
            if (!outage) onNote(t('liveTwin.bacnet.notAnswering', { reason: unreachableBacnet(device, error), seconds: String(Math.round(wait / 1000)) }));
            outage = true;
            schedule(wait);
        }
    }
    const problem = bacnetDeviceProblem(device);
    if (problem) {
        queueMicrotask(() => onError(new Error(problem)));
    } else if (followed.some((entry) => !(entry.objectId.type in offeredTypes) || !Number.isInteger(entry.objectId.instance))) {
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
        // Whether an object is followed by change of value now (the tests, and the card).
        subscribedTo: (object) => subscribed.has(String(object)),
        async stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
            if (renewal) clearInterval(renewal);
            await running?.catch(() => {});
            // Subscriptions are cancelled, not left to lapse: their places in the device's table are the building's too.
            for (const key of subscribed) await client?.subscribeCov(target, objectIdOf(key), processId, true, 0).catch(() => {});
            subscribed.clear();
            client?.close();
            client = null;
        }
    };
}
