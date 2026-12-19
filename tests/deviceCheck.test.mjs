/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A BACnet or Modbus device's settings checked before it is reached (src/deviceCheck.mjs): nothing filled in for the person.

import assert from 'node:assert/strict';
import test from 'node:test';
import { bacnetDeviceProblem, modbusDeviceProblem } from '../src/deviceCheck.mjs';

test('a Modbus device needs an address, a port and a unit it can have', () => {
    const tcp = { host: '192.168.1.20', port: 502, unitId: 1 };
    assert.equal(modbusDeviceProblem(tcp), null);
    assert.equal(modbusDeviceProblem({ ...tcp, unitId: 0 }), null, 'Unit 0 is common on TCP.');
    assert.equal(modbusDeviceProblem({ ...tcp, unitId: 255 }), null);
    for (const wrong of [{ host: ' ' }, { host: 'the controller' }, { port: 0 }, { port: 70000 }, { port: null }, { port: Number.NaN }, { unitId: 256 }, { unitId: 1.5 }, { unitId: null }]) {
        assert.equal(typeof modbusDeviceProblem({ ...tcp, ...wrong }), 'string', JSON.stringify(wrong));
    }
    const rtu = { transport: 'rtu', path: '/dev/ttyUSB0', unitId: 1 };
    assert.equal(modbusDeviceProblem(rtu), null);
    assert.equal(typeof modbusDeviceProblem({ ...rtu, unitId: 0 }), 'string', 'Unit 0 on a serial line is the broadcast, which no device answers.');
    assert.equal(typeof modbusDeviceProblem({ ...rtu, unitId: 248 }), 'string');
    assert.equal(typeof modbusDeviceProblem({ ...rtu, path: '' }), 'string');
});

test('a BACnet device needs an address, and an instance, port and route it can have', () => {
    assert.equal(bacnetDeviceProblem({ address: '192.168.1.20' }), null);
    assert.equal(bacnetDeviceProblem({ address: '192.168.1.20:47809', instance: 4194302, network: 5, mac: '12' }), null);
    for (const wrong of [{ address: '' }, { address: 'the controller' }, { address: 'host:0' }, { address: 'host:' }, { address: 'a:1:2' }, { address: 'h', instance: 4194303 }, { address: 'h', instance: -1 }, { address: 'h', instance: Number.NaN }, { address: 'h', network: 0, mac: '1' }, { address: 'h', network: 65535, mac: '1' }, { address: 'h', network: 5, mac: '' }]) {
        assert.equal(typeof bacnetDeviceProblem(wrong), 'string', JSON.stringify(wrong));
    }
});

test('the sources refuse a device that cannot be, in words, before trying it', async () => {
    const { readModbusRegisters } = await import('../src/modbusSource.mjs');
    await assert.rejects(readModbusRegisters({ host: 'localhost', port: 0, unitId: 1 }, 'name,kind,address\nA,holding,0'), /65535/);
    const { browseBacnet, unreachableBacnet } = await import('../src/bacnetSource.mjs');
    await assert.rejects(browseBacnet({ address: 'localhost', instance: 4194303 }, { connect: () => assert.fail('No client is opened for a device that cannot be.') }), /4194302/);
    // A BACnet error in words: an instance the device is not, and an error not named by its number.
    assert.match(unreachableBacnet({ address: '10.0.0.5', instance: 77 }, new Error('BacnetError - Class:1 - Code:31')), /77/);
    assert.match(unreachableBacnet({ address: '10.0.0.5' }, new Error('BacnetError - Class:2 - Code:27')), /read access denied/);
    assert.match(unreachableBacnet({ address: '10.0.0.5' }, new Error('BacnetError - Class:5 - Code:999')), /class 5, code 999/);
    // A name no computer has (.invalid never resolves) is said as such, by its lookup, not after the timeout as a device not answering.
    await assert.rejects(browseBacnet({ address: 'nosuchcontroller.invalid' }), /no computer at nosuchcontroller\.invalid/);
});

test('a computer with nothing on the port is said at once, and a device given with spaces around its address is read as typed without them', async () => {
    const { createSocket } = await import('node:dgram');
    const { createServer } = await import('node:net');
    const { browseBacnet } = await import('../src/bacnetSource.mjs');
    const { readModbusRegisters } = await import('../src/modbusSource.mjs');
    // Ports this computer has just lent and taken back: nothing listens on them.
    const udpPort = await new Promise((resolve) => { const socket = createSocket('udp4'); socket.bind(0, '127.0.0.1', () => { const { port } = socket.address(); socket.close(() => resolve(port)); }); });
    const tcpPort = await new Promise((resolve) => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
    // Windows does not pass "port unreachable" on to Node for UDP (libuv turns it off), so there it is the timeout, said as such.
    const started = Date.now();
    await assert.rejects(browseBacnet({ address: ` 127.0.0.1:${udpPort} ` }, { timeout: 500 }), process.platform === 'win32'
        ? new RegExp(`No BACnet device is answering at 127\\.0\\.0\\.1:${udpPort}\\.`)
        : new RegExp(`The computer at 127\\.0\\.0\\.1:${udpPort} is there, but nothing on it takes BACnet on port ${udpPort}`));
    if (process.platform !== 'win32') assert.ok(Date.now() - started < 400, 'Said before the time a device is given to answer.');
    await assert.rejects(readModbusRegisters({ host: ' localhost ', port: tcpPort, unitId: 1 }, 'name,kind,address\nA,holding,0'), new RegExp(`No Modbus device is answering at localhost:${tcpPort} \\(unit 1\\)`));
});
