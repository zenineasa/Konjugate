/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simulated Modbus TCP device for the tests (docs/proposals/bacnetAndModbus.md, "How it will be tested"): modbus-serial's own server,
// written independently of Konjugate's client, behind a small proxy that records every function code it is sent and can misbehave as
// real devices do.
//
//   const device = await startModbusDevice({ holding: { 0: 215 }, input: {}, coils: {}, discrete: {} });
//   device.set('holding', 0, 216)          a register's new value; device.port, device.host
//   device.received                        every function code any client sent, in order: the read-only test reads this
//   device.requests                        how many requests arrived; device.connections and device.mostAtOnce
//   device.limitConnections(1)             refuse a connection beyond this many open at once (closed at once)
//   device.silence(true)                   take requests and answer nothing (a device that has hung)
//   device.answerWith(11)                  answer every read with that exception, as a gateway does whose device is gone (null: stop)
//   device.delay = 200                     answer each request after this many milliseconds
//   device.dropConnections()               close every open connection (a restart)
//   await device.close()
//
// A register with no value set is not implemented: reading it, alone or inside a block, is answered with exception 2.

import net from 'node:net';
import ModbusSerial from 'modbus-serial';

const { ServerTCP } = ModbusSerial;
const unimplemented = () => { throw { modbusErrorCode: 2 }; }; // eslint-disable-line no-throw-literal -- the server reads this shape

export async function startModbusDevice({ holding = {}, input = {}, coils = {}, discrete = {}, unitId = 1 } = {}) {
    const banks = { holding: new Map(Object.entries(holding).map(([key, value]) => [Number(key), value])), input: new Map(Object.entries(input).map(([key, value]) => [Number(key), value])), coil: new Map(Object.entries(coils).map(([key, value]) => [Number(key), value])), discrete: new Map(Object.entries(discrete).map(([key, value]) => [Number(key), value])) };
    let answerWith = null;
    const get = (bank) => (address) => {
        if (answerWith !== null) throw { modbusErrorCode: answerWith }; // eslint-disable-line no-throw-literal -- the server reads this shape
        return banks[bank].has(address) ? banks[bank].get(address) : unimplemented();
    };
    // The server treats port 0 as "the Modbus port, 502", so a free port is found first and handed to it.
    const freePort = await new Promise((resolve) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
    });
    const inner = await new Promise((resolve, reject) => {
        const server = new ServerTCP({ getHoldingRegister: get('holding'), getInputRegister: get('input'), getCoil: get('coil'), getDiscreteInput: get('discrete') }, { host: '127.0.0.1', port: freePort, unitID: unitId });
        server.on('initialized', () => resolve(server));
        server.on('socketError', () => {});
        server.on('serverError', reject);
    });
    const innerPort = inner._server.address().port;
    const state = { received: [], requests: 0, connections: 0, open: new Set(), mostAtOnce: 0, limit: Infinity, silent: false, delay: 0 };
    const proxy = net.createServer((client) => {
        if (state.open.size >= state.limit) { client.destroy(); return; }
        state.connections += 1;
        state.open.add(client);
        state.mostAtOnce = Math.max(state.mostAtOnce, state.open.size);
        const upstream = net.createConnection({ host: '127.0.0.1', port: innerPort });
        let buffer = Buffer.alloc(0);
        client.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 8 && buffer.length >= 6 + buffer.readUInt16BE(4)) {
                const frame = buffer.subarray(0, 6 + buffer.readUInt16BE(4));
                buffer = buffer.subarray(frame.length);
                state.received.push(frame[7]);
                state.requests += 1;
                if (state.silent) continue;
                if (state.delay) setTimeout(() => upstream.write(frame), state.delay);
                else upstream.write(frame);
            }
        });
        upstream.on('data', (chunk) => { if (!client.destroyed) client.write(chunk); });
        const end = () => { state.open.delete(client); client.destroy(); upstream.destroy(); };
        client.on('close', end);
        client.on('error', end);
        upstream.on('error', end);
        upstream.on('close', end);
    });
    await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    return {
        host: '127.0.0.1',
        port: proxy.address().port,
        unitId,
        get received() { return state.received; },
        get requests() { return state.requests; },
        get connections() { return state.connections; },
        get mostAtOnce() { return state.mostAtOnce; },
        get openNow() { return state.open.size; },
        get delay() { return state.delay; },
        set delay(milliseconds) { state.delay = milliseconds; },
        set(bank, address, value) { banks[bank].set(address, value); },
        limitConnections(count) { state.limit = count; },
        silence(on) { state.silent = on; },
        answerWith(code) { answerWith = code; },
        dropConnections() { for (const socket of state.open) socket.destroy(); },
        async close() {
            for (const socket of state.open) socket.destroy();
            await new Promise((resolve) => proxy.close(resolve));
            await new Promise((resolve) => inner.close(resolve));
        }
    };
}
