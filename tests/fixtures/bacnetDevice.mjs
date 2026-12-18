/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simulated BACnet/IP device for the tests (docs/proposals/bacnetAndModbus.md, "How it will be tested"): a @bacnet-js/client instance
// answering ReadProperty and ReadPropertyMultiple from a table of objects, as a controller does, and recording every service it is
// sent. It can misbehave as real devices do: refuse ReadPropertyMultiple, refuse an answer longer than it can send in one piece (no
// segmentation), go silent, answer slowly, and put an object in alarm, fault, out of service or overridden.
//
//   const device = await startBacnetDevice({ instance: 1201, objects: [{ type: 'analogInput', instance: 1, name, units, value }] });
//   device.address                     '127.0.0.1:<port>', as the client names it
//   device.set('analogInput:1', { value, statusFlags: { inAlarm, fault, overridden, outOfService }, reliability })
//   device.received                    every confirmed and unconfirmed service it was sent, by name, in order
//   device.largestReadMultiple         the most properties asked for in one ReadPropertyMultiple; readMultipleSizes, each one's
//   device.silence(true), device.delay = 200, await device.close()
//   device.subscriptions               the change-of-value subscriptions it holds now; device.restart() forgets them, as a restart does
//
// It answers Who-Is with I-Am (to `iAmTo` when given, as a device broadcasts it to the BACnet port, else to whoever asked), within an
// instance range, and takes change-of-value subscriptions up to `covPlaces` (its table, shared with every client), each lapsing after its
// lifetime, sending an unconfirmed notification to each subscriber when a subscribed object's value or flags change.
//
// The library skips a request whose sender is "127.0.0.1" exactly, its own broadcast; a client on another port is "127.0.0.1:<port>"
// and is answered.

import dgram from 'node:dgram';
import Bacnet from '@bacnet-js/client';
// Imported, not required by a path built at run time: the packaged app's interaction-test build bundles this fixture with the runner,
// and leaves no node_modules copy of the library to find (a required path crashed that build at start, on every platform).
import apdu from '@bacnet-js/client/dist/lib/apdu.js';
import npdu from '@bacnet-js/client/dist/lib/npdu.js';
import libraryServices from '@bacnet-js/client/dist/lib/services/index.js';

const { ApplicationTag: tag, ErrorClass, ErrorCode, ObjectType, PropertyIdentifier: property, ConfirmedServiceChoice: service, Segmentation } = Bacnet;
const Client = Bacnet.default ?? Bacnet;
// The library receives change-of-value notifications but has no call to send one: a device's is built from its own encoders.
const { CovNotify } = libraryServices;
const { PduType, UnconfirmedServiceChoice } = Bacnet;

export const freeUdpPort = () => new Promise((resolve) => {
    const probe = dgram.createSocket('udp4');
    probe.bind(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

const typeNumber = (type) => (typeof type === 'number' ? type : ObjectType[type.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()]);
const keyOf = (objectId) => `${objectId.type}:${objectId.instance}`;
const isBinary = (type) => [ObjectType.BINARY_INPUT, ObjectType.BINARY_OUTPUT, ObjectType.BINARY_VALUE].includes(type);
const isMultiState = (type) => [ObjectType.MULTI_STATE_INPUT, ObjectType.MULTI_STATE_OUTPUT, ObjectType.MULTI_STATE_VALUE].includes(type);

export async function startBacnetDevice({ instance = 1201, name = 'Simulated controller', vendorId = 999, maxApdu = 1476, segmentation = true, readMultiple = true, objects = [], iAmTo = null, cov = true, covPlaces = 16 } = {}) {
    const port = await freeUdpPort();
    const client = new Client({ port, interface: '127.0.0.1', broadcastAddress: '127.0.0.255', apduTimeout: 2000 });
    const table = new Map(objects.map((object) => {
        const type = typeNumber(object.type);
        return [`${type}:${object.instance}`, { type, instance: object.instance, name: object.name, description: object.description ?? '', units: object.units ?? 95, value: object.value ?? 0, statusFlags: { inAlarm: false, fault: false, overridden: false, outOfService: false }, reliability: 0 }];
    }));
    const state = { received: [], silent: false, delay: 0, largestReadMultiple: 0, readMultipleSizes: [], subscriptions: [], notified: 0, iAmTo };
    // Every service any client sends, decoded or not, by its name.
    const original = client._processServiceRequest.bind(client);
    client._processServiceRequest = (serviceMap, content, ...rest) => {
        state.received.push(serviceMap[content.service] ?? `service ${content.service}`);
        return original(serviceMap, content, ...rest);
    };
    const deviceId = { type: ObjectType.DEVICE, instance };
    const valueOf = (objectId, id, index) => {
        if (objectId.type === ObjectType.DEVICE) {
            const list = [deviceId, ...[...table.values()].map((object) => ({ type: object.type, instance: object.instance }))];
            switch (id) {
                case property.OBJECT_IDENTIFIER: return [{ type: tag.OBJECTIDENTIFIER, value: deviceId }];
                case property.OBJECT_NAME: return [{ type: tag.CHARACTER_STRING, value: name }];
                case property.OBJECT_TYPE: return [{ type: tag.ENUMERATED, value: ObjectType.DEVICE }];
                case property.VENDOR_IDENTIFIER: return [{ type: tag.UNSIGNED_INTEGER, value: vendorId }];
                case property.VENDOR_NAME: return [{ type: tag.CHARACTER_STRING, value: 'Konjugate tests' }];
                case property.MAX_APDU_LENGTH_ACCEPTED: return [{ type: tag.UNSIGNED_INTEGER, value: maxApdu }];
                case property.SEGMENTATION_SUPPORTED: return [{ type: tag.ENUMERATED, value: segmentation ? Segmentation.SEGMENTED_BOTH : Segmentation.NO_SEGMENTATION }];
                case property.OBJECT_LIST:
                    if (index === 0) return [{ type: tag.UNSIGNED_INTEGER, value: list.length }];
                    if (index !== undefined && index !== 0xffffffff) return index <= list.length ? [{ type: tag.OBJECTIDENTIFIER, value: list[index - 1] }] : null;
                    return list.map((value) => ({ type: tag.OBJECTIDENTIFIER, value }));
                default: return null;
            }
        }
        const object = table.get(keyOf(objectId));
        if (!object) return null;
        const flags = object.statusFlags;
        switch (id) {
            case property.OBJECT_IDENTIFIER: return [{ type: tag.OBJECTIDENTIFIER, value: { type: object.type, instance: object.instance } }];
            case property.OBJECT_NAME: return [{ type: tag.CHARACTER_STRING, value: object.name }];
            case property.OBJECT_TYPE: return [{ type: tag.ENUMERATED, value: object.type }];
            case property.DESCRIPTION: return [{ type: tag.CHARACTER_STRING, value: object.description }];
            case property.UNITS: return isBinary(object.type) || isMultiState(object.type) ? null : [{ type: tag.ENUMERATED, value: object.units }];
            case property.PRESENT_VALUE:
                return isBinary(object.type) ? [{ type: tag.ENUMERATED, value: object.value ? 1 : 0 }] : isMultiState(object.type) ? [{ type: tag.UNSIGNED_INTEGER, value: object.value }] : [{ type: tag.REAL, value: object.value }];
            case property.STATUS_FLAGS: return [{ type: tag.BIT_STRING, value: { bitsUsed: 4, value: [(flags.inAlarm ? 1 : 0) | (flags.fault ? 2 : 0) | (flags.overridden ? 4 : 0) | (flags.outOfService ? 8 : 0)] } }];
            case property.RELIABILITY: return [{ type: tag.ENUMERATED, value: object.reliability }];
            default: return null;
        }
    };
    const answer = (respond) => {
        if (state.silent) return;
        if (state.delay) setTimeout(respond, state.delay);
        else respond();
    };
    // Roughly what an answer takes on the wire: a long one is refused by a device that cannot split it into segments.
    const tooLong = (values) => !segmentation && values.reduce((total, value) => total + (value.type === tag.CHARACTER_STRING ? String(value.value.value ?? value.value).length + 4 : 8), 12) > maxApdu;
    client.on('readProperty', (request) => answer(() => {
        const { objectId, property: { id, index } } = request.payload;
        const known = objectId.type === ObjectType.DEVICE && (objectId.instance === instance || objectId.instance === 4194303) ? deviceId : objectId;
        const values = valueOf(known, id, index);
        if (!values) return client.errorResponse(request.header.sender, service.READ_PROPERTY, request.invokeId, ErrorClass.PROPERTY, ErrorCode.UNKNOWN_PROPERTY);
        if (tooLong(values)) return client.errorResponse(request.header.sender, service.READ_PROPERTY, request.invokeId, ErrorClass.SERVICES, ErrorCode.ABORT_SEGMENTATION_NOT_SUPPORTED);
        client.readPropertyResponse(request.header.sender, request.invokeId, known, request.payload.property, values);
    }));
    client.on('whoIs', (request) => answer(() => {
        const { lowLimit, highLimit } = request.payload ?? {};
        if (Number.isInteger(lowLimit) && Number.isInteger(highLimit) && (instance < lowLimit || instance > highLimit)) return;
        client.iAmResponse(state.iAmTo ? { address: state.iAmTo } : request.header.sender, instance, segmentation ? Segmentation.SEGMENTED_BOTH : Segmentation.NO_SEGMENTATION, vendorId);
    }));
    const lapse = () => { const now = Date.now(); state.subscriptions = state.subscriptions.filter((entry) => entry.until > now); };
    client.on('subscribeCov', (request) => answer(() => {
        lapse();
        const { subscriberProcessId, monitoredObjectId, lifetime, cancellationRequest } = request.payload;
        const same = (entry) => entry.processId === subscriberProcessId && keyOf(entry.objectId) === keyOf(monitoredObjectId) && entry.subscriber.address === request.header.sender.address;
        if (!cov) return client.errorResponse(request.header.sender, service.SUBSCRIBE_COV, request.invokeId, ErrorClass.SERVICES, ErrorCode.SERVICE_REQUEST_DENIED);
        if (cancellationRequest || lifetime === undefined) {
            state.subscriptions = state.subscriptions.filter((entry) => !same(entry));
            return client.simpleAckResponse(request.header.sender, service.SUBSCRIBE_COV, request.invokeId);
        }
        if (!table.has(keyOf(monitoredObjectId))) return client.errorResponse(request.header.sender, service.SUBSCRIBE_COV, request.invokeId, ErrorClass.OBJECT, ErrorCode.UNKNOWN_OBJECT);
        const existing = state.subscriptions.find(same);
        if (!existing && state.subscriptions.length >= covPlaces) return client.errorResponse(request.header.sender, service.SUBSCRIBE_COV, request.invokeId, ErrorClass.RESOURCES, ErrorCode.NO_SPACE_TO_ADD_LIST_ELEMENT ?? 19);
        const until = Date.now() + (lifetime || 3600) * 1000;
        if (existing) existing.until = until;
        else state.subscriptions.push({ processId: subscriberProcessId, objectId: monitoredObjectId, subscriber: request.header.sender, until });
        client.simpleAckResponse(request.header.sender, service.SUBSCRIBE_COV, request.invokeId);
    }));
    const notify = (objectKey) => {
        lapse();
        for (const entry of state.subscriptions.filter((subscription) => keyOf(subscription.objectId) === objectKey)) {
            const buffer = client._getApduBuffer(entry.subscriber);
            npdu.encode(buffer, 0, entry.subscriber, null, 0xff, 0, 0);
            apdu.encodeUnconfirmedServiceRequest(buffer, PduType.UNCONFIRMED_REQUEST, UnconfirmedServiceChoice.UNCONFIRMED_COV_NOTIFICATION);
            CovNotify.encode(buffer, entry.processId, instance, entry.objectId, Math.max(0, Math.round((entry.until - Date.now()) / 1000)), [
                { property: { id: property.PRESENT_VALUE }, value: valueOf(entry.objectId, property.PRESENT_VALUE) },
                { property: { id: property.STATUS_FLAGS }, value: valueOf(entry.objectId, property.STATUS_FLAGS) }
            ]);
            client.sendBvlc(entry.subscriber, buffer);
            state.notified += 1;
        }
    };
    client.on('readPropertyMultiple', (request) => answer(() => {
        if (!readMultiple) return client.errorResponse(request.header.sender, service.READ_PROPERTY_MULTIPLE, request.invokeId, ErrorClass.SERVICES, ErrorCode.REJECT_UNRECOGNIZED_SERVICE);
        const asked = request.payload.properties;
        const size = asked.reduce((total, entry) => total + entry.properties.length, 0);
        state.largestReadMultiple = Math.max(state.largestReadMultiple, size);
        state.readMultipleSizes.push(size);
        const values = asked.map((entry) => {
            const known = entry.objectId.type === ObjectType.DEVICE && entry.objectId.instance === 4194303 ? deviceId : entry.objectId;
            return {
                objectId: known,
                values: entry.properties.map((wanted) => {
                    const value = valueOf(known, wanted.id, wanted.index);
                    return { property: { id: wanted.id, index: wanted.index ?? 0xffffffff }, value: value ?? [{ value: { type: 'BacnetError', errorClass: ErrorClass.PROPERTY, errorCode: ErrorCode.UNKNOWN_PROPERTY } }] };
                })
            };
        });
        if (tooLong(values.flatMap((entry) => entry.values.flatMap((value) => value.value)))) {
            return client.errorResponse(request.header.sender, service.READ_PROPERTY_MULTIPLE, request.invokeId, ErrorClass.SERVICES, ErrorCode.ABORT_SEGMENTATION_NOT_SUPPORTED);
        }
        client.readPropertyMultipleResponse(request.header.sender, request.invokeId, values);
    }));
    await new Promise((resolve) => { client.once('listening', resolve); });
    return {
        address: `127.0.0.1:${port}`,
        instance,
        get received() { return state.received; },
        get largestReadMultiple() { return state.largestReadMultiple; },
        get readMultipleSizes() { return state.readMultipleSizes; },
        get subscriptions() { lapse(); return state.subscriptions.map((entry) => ({ ...entry })); },
        get notified() { return state.notified; },
        get iAmTo() { return state.iAmTo; },
        set iAmTo(address) { state.iAmTo = address; },
        restart() { state.subscriptions = []; },
        get delay() { return state.delay; },
        set delay(milliseconds) { state.delay = milliseconds; },
        silence(on) { state.silent = on; },
        set(key, change) {
            const [type, number] = key.split(':');
            const object = table.get(`${typeNumber(type)}:${number}`);
            if ('value' in change) object.value = change.value;
            if (change.statusFlags) object.statusFlags = { ...object.statusFlags, ...change.statusFlags };
            if ('reliability' in change) object.reliability = change.reliability;
            notify(`${object.type}:${object.instance}`);
        },
        async close() { client.close(); }
    };
}
