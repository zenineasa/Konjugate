/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addressReach, connectionSecurity, pushClientsSecurity, weakerTls } from '../src/connectionSecurity.mjs';

// docs/proposals/connectionSecurity.md, "The levels": what is protected, by where the other end is.
const where = {
    thisComputer: ['localhost', '127.0.0.1', '[::1]', 'rig.localhost'],
    network: ['192.168.1.20', '10.0.0.5', '172.16.4.1', '169.254.3.3', '100.64.0.9', '[fd12::1]', '[fe80::1]', 'workstation.local', 'plc'],
    internet: ['broker.example.com', '8.8.8.8', '[2001:db8::1]']
};
const level = (options) => connectionSecurity(options).level;
const key = (options) => connectionSecurity(options).key;

describe('connection security', () => {
    test('an address is read for where it is, with or without a scheme, never by looking it up', () => {
        assert.equal(addressReach('192.168.1.20'), 'network');
        assert.equal(addressReach('192.168.1.20:502'), 'network');
        assert.equal(addressReach('fe80::1'), 'network', 'A bare IPv6 address is read whole, not as a host and a port.');
        assert.equal(addressReach('localhost'), 'thisComputer');
        assert.equal(addressReach('opc.tcp://plc.example.com:4840'), 'internet');
        assert.equal(addressReach('mqtt://10.1.2.3:1883'), 'network');
        assert.equal(addressReach('not a host name'), null);
        assert.equal(addressReach(''), null);
    });

    test('nothing on this computer is marked, whatever its protection', () => {
        for (const host of where.thisComputer) {
            assert.equal(level({ kind: 'http', address: `http://${host}:11434` }), null, host);
            assert.equal(level({ kind: 'mqtt', address: `mqtt://${host}:1883` }), null, host);
            assert.equal(level({ kind: 'mqtt', address: `ws://${host}:9001` }), null, host);
            for (const security of ['none', 'sign']) assert.equal(level({ kind: 'opcua', address: `opc.tcp://${host}:4840`, security }), null, host);
            assert.equal(level({ kind: 'mqtt', address: `mqtts://${host}`, tls: { protocol: 'TLSv1.2' } }), null, host);
            assert.equal(level({ kind: 'pushClient', address: host.replace(/^\[|\]$/g, ''), tls: { protocol: 'TLSv1.2' } }), null, host);
        }
    });

    test('unencrypted is red on the person\'s own network and on the internet, each with its sentence', () => {
        for (const host of where.network) {
            for (const options of [{ kind: 'http', address: `http://${host}:11434` }, { kind: 'mqtt', address: `mqtt://${host}:1883` }, { kind: 'mqtt', address: `ws://${host}:9001` }, { kind: 'mqtt', address: `${host}:1883` }, { kind: 'opcua', address: `opc.tcp://${host}:4840`, security: 'none' }]) {
                assert.deepEqual(connectionSecurity(options), { level: 'red', key: 'common.connectionSecurity.unencryptedNetwork', values: {} }, `${options.kind} ${options.address}`);
            }
        }
        for (const host of where.internet) {
            assert.deepEqual(connectionSecurity({ kind: 'http', address: `http://${host}/v1` }), { level: 'red', key: 'settings.assistant.endpointUnencrypted', values: {} }, host);
            assert.equal(key({ kind: 'mqtt', address: `mqtt://${host}` }), 'common.connectionSecurity.unencryptedInternet', host);
            assert.equal(key({ kind: 'mqtt', address: `ws://${host}` }), 'common.connectionSecurity.unencryptedInternet', host);
            assert.equal(key({ kind: 'opcua', address: `opc.tcp://${host}:4840`, security: 'none' }), 'common.connectionSecurity.unencryptedInternet', host);
            assert.equal(level({ kind: 'opcua', address: `opc.tcp://${host}:4840` }), 'red', 'OPC UA with no security chosen is None.');
        }
    });

    test('signed only, TLS 1.2 and TLS 1.3 without the post-quantum key exchange are yellow off this computer', () => {
        for (const host of [...where.network, ...where.internet]) {
            assert.deepEqual(connectionSecurity({ kind: 'opcua', address: `opc.tcp://${host}:4840`, security: 'sign' }), { level: 'yellow', key: 'common.connectionSecurity.signOnly', values: {} }, host);
            assert.deepEqual(connectionSecurity({ kind: 'mqtt', address: `mqtts://${host}:8883`, tls: { protocol: 'TLSv1.2', group: 'X25519' } }), { level: 'yellow', key: 'common.connectionSecurity.olderTls', values: { how: 'tls12' } }, host);
            assert.deepEqual(connectionSecurity({ kind: 'mqtt', address: `wss://${host}`, tls: { protocol: 'TLSv1.3', group: 'X25519' } }), { level: 'yellow', key: 'common.connectionSecurity.olderTls', values: { how: 'classical' } }, host);
            assert.equal(level({ kind: 'http', address: `https://${host}`, tls: { protocol: 'TLSv1.2' } }), 'yellow', host);
            assert.equal(level({ kind: 'pushClient', address: host.replace(/^\[|\]$/g, ''), tls: { protocol: 'TLSv1.2' } }), 'yellow', host);
        }
    });

    test('TLS 1.3 with the post-quantum key exchange, Sign and encrypt, and TLS that cannot be read are unmarked', () => {
        for (const host of [...where.network, ...where.internet]) {
            assert.equal(level({ kind: 'mqtt', address: `mqtts://${host}`, tls: { protocol: 'TLSv1.3', group: 'X25519MLKEM768' } }), null, host);
            assert.equal(level({ kind: 'mqtt', address: `mqtts://${host}`, tls: { protocol: 'TLSv1.3', group: 'SecP256r1MLKEM768' } }), null, host);
            assert.equal(level({ kind: 'mqtt', address: `mqtts://${host}`, tls: { protocol: 'TLSv1.3' } }), null, 'A group that cannot be known is not marked.');
            assert.equal(level({ kind: 'mqtt', address: `mqtts://${host}` }), null, 'Nothing known yet (before a connection) is not marked.');
            assert.equal(level({ kind: 'http', address: `https://${host}` }), null, host);
            assert.equal(level({ kind: 'opcua', address: `opc.tcp://${host}:4840`, security: 'signAndEncrypt' }), null, host);
            assert.equal(level({ kind: 'pushClient', address: host, tls: { protocol: 'TLSv1.3' } }), null, host);
        }
    });

    test('Modbus over the network and BACnet have the plain note, wherever the device is; on this computer or a serial line, none', () => {
        for (const host of ['', ...where.network, ...where.internet]) {
            assert.deepEqual(connectionSecurity({ kind: 'modbus', address: host }), { level: 'note', key: 'common.connectionSecurity.noEncryption', values: { protocol: 'Modbus' } }, host);
            assert.deepEqual(connectionSecurity({ kind: 'bacnet', address: host }), { level: 'note', key: 'common.connectionSecurity.noEncryption', values: { protocol: 'BACnet' } }, host);
        }
        assert.equal(level({ kind: 'modbus', transport: 'rtu', address: '/dev/tty.usbserial' }), null);
        for (const host of [...where.thisComputer, '127.0.0.1:47808']) {
            assert.equal(level({ kind: 'modbus', address: host }), null, host);
            assert.equal(level({ kind: 'bacnet', address: host }), null, host);
        }
    });

    test('an address that cannot be read is not marked', () => {
        assert.equal(level({ kind: 'http', address: 'not a url' }), null);
        assert.equal(level({ kind: 'mqtt', address: '' }), null);
        assert.equal(level({ kind: 'opcua', address: 'opc.tcp://' }), null);
    });

    test('older TLS is told from what was agreed', () => {
        assert.equal(weakerTls({ protocol: 'TLSv1.2' }), 'tls12');
        assert.equal(weakerTls({ protocol: 'TLSv1.1' }), 'tls12');
        assert.equal(weakerTls({ protocol: 'TLSv1.3', group: 'X25519' }), 'classical');
        assert.equal(weakerTls({ protocol: 'TLSv1.3', group: 'prime256v1' }), 'classical');
        assert.equal(weakerTls({ protocol: 'TLSv1.3', group: 'X25519MLKEM768' }), null);
        assert.equal(weakerTls({ protocol: 'TLSv1.3', group: 'X25519Kyber768Draft00' }), null);
        assert.equal(weakerTls({ protocol: 'TLSv1.3' }), null);
        assert.equal(weakerTls(undefined), null);
    });

    test('the push service\'s clients on older encryption are counted and named in one line', () => {
        const clients = [
            { name: 'rig', address: '192.168.1.40', protocol: 'TLSv1.2' },
            { name: 'logger', address: '192.168.1.41', protocol: 'TLSv1.3' },
            { name: 'bench', address: '127.0.0.1', protocol: null },
            { name: 'old', address: '203.0.113.5', protocol: 'TLSv1.2' }
        ];
        assert.deepEqual(pushClientsSecurity(clients), { level: 'yellow', key: 'common.connectionSecurity.pushOlderTls', values: { count: 2, addresses: ['rig (192.168.1.40)', 'old (203.0.113.5)'] } });
        assert.equal(pushClientsSecurity(clients.slice(1, 3)).level, null);
        assert.equal(pushClientsSecurity().level, null);
    });
});
