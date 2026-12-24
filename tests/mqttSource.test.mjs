/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Reading an MQTT payload as a reading (src/mqttSource.mjs), and writing what a source sent as a data log that reads back
// (src/dataLogWriter.mjs); the TLS a broker agreed, for the connection's mark (src/connectionSecurity.mjs).

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServer as createTlsServer } from 'node:tls';
import { Aedes } from 'aedes';
import { ensurePushCertificate } from '../src/pushCertificate.mjs';
import { readDataLog } from '../src/dataLog.mjs';
import { DataLogWriter } from '../src/dataLogWriter.mjs';
import { brokerTls, followMqtt, listenToBroker, parseMqttPayload, unreachableBroker } from '../src/mqttSource.mjs';

const arrived = 1793955600; // 2026-11-06T09:00:00Z

test('a payload is a number, or JSON with a value and perhaps its own time and quality', () => {
    assert.deepEqual(parseMqttPayload('301.25', arrived), { value: 301.25, time: arrived, quality: 'good' });
    assert.deepEqual(parseMqttPayload(Buffer.from(' 7 '), arrived), { value: 7, time: arrived, quality: 'good' });
    assert.deepEqual(parseMqttPayload('{"value": 3, "time": 1793955660, "quality": "uncertain"}', arrived), { value: 3, time: 1793955660, quality: 'uncertain' });
    assert.deepEqual(parseMqttPayload('{"v": 3, "t": 1793955660500}', arrived), { value: 3, time: 1793955660.5, quality: 'good' }, 'Milliseconds are told from seconds by their size.');
    assert.deepEqual(parseMqttPayload('{"value": 3, "timestamp": "2026-11-06T09:01:00Z"}', arrived), { value: 3, time: 1793955660, quality: 'good' });
    assert.equal(parseMqttPayload('{"value": 3, "quality": "shaky"}', arrived).quality, 'good', 'An unknown quality is not trusted to mean anything.');
    for (const unusable of ['', 'on', '{"state": 1}', '[1, 2]', 'null', '{"value": "high"}']) assert.equal(parseMqttPayload(unusable, arrived), null, unusable);
});

test('what a source sent is written as a data log that reads back as it was sent', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateWriter-'));
    try {
        const path = join(directory, 'broker.csv');
        const writer = await DataLogWriter.create(path, {
            source: 'MQTT mqtt://lab', epoch: Date.parse('2026-11-06T09:00:00Z'),
            signals: [{ name: 'heaterPower', unit: 'W', role: 'input' }, { name: 'tankTemperature', unit: 'K', role: 'output' }]
        });
        writer.append([{ time: 0, signal: 'heaterPower', value: 1000, quality: 'good' }, { time: 0, signal: 'tankTemperature', value: 293.15, quality: 'good' }]);
        writer.append([{ time: 60.5, signal: 'tankTemperature', value: 293.4, quality: 'bad' }]);
        await writer.close();
        const { header, observations } = readDataLog(await readFile(path, 'utf8'));
        assert.equal(header.epoch, Date.parse('2026-11-06T09:00:00Z'));
        assert.equal(header.source, 'MQTT mqtt://lab');
        assert.deepEqual(header.signals, [{ name: 'heaterPower', unit: 'W', role: 'input' }, { name: 'tankTemperature', unit: 'K', role: 'output' }]);
        assert.deepEqual(observations.map(({ time, signal, value, quality }) => [time, signal, value, quality]), [
            [0, 'heaterPower', 1000, 'good'], [0, 'tankTemperature', 293.15, 'good'], [60.5, 'tankTemperature', 293.4, 'bad']
        ]);
        // A recording is never written over.
        await assert.rejects(DataLogWriter.create(path, { epoch: 0, signals: [{ name: 'x', unit: '', role: 'output' }] }), /EEXIST/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a broker that cannot be reached is said in words, not as the client\'s AggregateError', async () => {
    const refused = Object.assign(new AggregateError([Object.assign(new Error('connect ECONNREFUSED ::1:1883'), { code: 'ECONNREFUSED' }), Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1883'), { code: 'ECONNREFUSED' })]), { code: 'ECONNREFUSED' });
    await assert.rejects(listenToBroker('mqtt://localhost:1883', { connect: async () => { throw refused; } }), { message: 'No MQTT broker is answering at mqtt://localhost:1883. Is the broker running, and is this its address and port?' });
    assert.match(unreachableBroker('mqtt://nowhere.invalid:1883', Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.invalid'), { code: 'ENOTFOUND' })), /no computer called nowhere\.invalid/);
});

test('the TLS a broker agreed is reported, for the connection\'s mark; a plain connection reports none', async () => {
    const client = (stream) => ({ stream, on() {}, async subscribeAsync() {}, async endAsync() {} });
    const tls12 = { getProtocol: () => 'TLSv1.2', getEphemeralKeyInfo: () => ({ type: 'ECDH', name: 'X25519', size: 253 }) };
    assert.deepEqual(brokerTls(client(tls12)), { protocol: 'TLSv1.2', group: 'X25519' });
    assert.deepEqual(brokerTls(client({ getProtocol: () => 'TLSv1.3', getEphemeralKeyInfo: () => ({}) })), { protocol: 'TLSv1.3', group: null });
    assert.equal(brokerTls(client({})), null);
    assert.equal(brokerTls(client({ getProtocol: () => null })), null);

    const heard = [];
    await listenToBroker('mqtts://broker.example.com', { seconds: 0, connect: async () => client(tls12), onTls: (tls) => heard.push(tls) });
    await listenToBroker('mqtt://broker.example.com', { seconds: 0, connect: async () => client({}), onTls: (tls) => heard.push(tls) });
    assert.deepEqual(heard, [{ protocol: 'TLSv1.2', group: 'X25519' }]);

    const followed = [];
    const following = followMqtt('mqtts://broker.example.com', { signals: [{ topic: 'rig/t', name: 't', role: 'output' }], connect: async () => client(tls12), onTls: (tls) => followed.push(tls) });
    await following.ready;
    await following.stop();
    assert.deepEqual(followed, [{ protocol: 'TLSv1.2', group: 'X25519' }]);
});

test('a real broker over TLS 1.2 is reported as TLS 1.2, and one on TLS 1.3 with its key exchange group', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-mqtts-'));
    const tls = await ensurePushCertificate(directory, { addresses: { ips: [], names: [] } });
    const agreed = async (serverOptions) => {
        const broker = await Aedes.createBroker();
        const server = createTlsServer({ cert: tls.certificate, key: tls.key, ...serverOptions }, broker.handle);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            let heard = null;
            await listenToBroker(`mqtts://127.0.0.1:${server.address().port}`, { seconds: 0, options: { ca: tls.certificate }, onTls: (answer) => { heard = answer; } });
            return heard;
        } finally {
            await new Promise((resolve) => server.close(resolve));
            broker.close();
        }
    };
    try {
        assert.equal((await agreed({ maxVersion: 'TLSv1.2' })).protocol, 'TLSv1.2');
        const modern = await agreed({});
        assert.equal(modern.protocol, 'TLSv1.3');
        assert.equal(typeof modern.group, 'string', 'The key exchange group is known on the client side.');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
