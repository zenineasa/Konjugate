/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simulated Modbus RTU device on a serial line, for the tests (docs/proposals/bacnetAndModbus.md, stage 4): modbus-serial's own RTU
// server, written independently of Konjugate's framing, on one of serialport's mock ports, and Konjugate's client on another, the two
// joined so that what one writes the other reads, as two ends of a line. The join records every function code the client sends, and can
// garble a frame or leave a request unanswered, as a noisy or broken line does.
//
//   const device = await startModbusSerialDevice({ holding: { 0: 215 }, unitId: 3, baudRate: 19200 });
//   device.openPort                      hand to readModbusRegisters / followModbus ({ openPort }), with { transport: 'rtu', path: device.path }
//   device.received, device.set(bank, address, value), device.silence(true), device.garbleNext(), await device.close()

import { SerialPortMock } from 'serialport';
import ModbusSerial from 'modbus-serial';

const { ServerSerial } = ModbusSerial;
// serialport's own mock binding (it may carry its own copy of @serialport/binding-mock): both ends on it.
const MockBinding = SerialPortMock.binding;
const unimplemented = () => { throw { modbusErrorCode: 2 }; }; // eslint-disable-line no-throw-literal -- the server reads this shape
let made = 0;

export async function startModbusSerialDevice({ holding = {}, input = {}, coils = {}, discrete = {}, unitId = 1, baudRate = 9600 } = {}) {
    made += 1;
    const serverPath = `/dev/konjugateTestServer${made}`;
    const clientPath = `/dev/konjugateTestClient${made}`;
    MockBinding.createPort(serverPath, { echo: false, record: false });
    MockBinding.createPort(clientPath, { echo: false, record: false });
    const banks = Object.fromEntries(Object.entries({ holding, input, coil: coils, discrete }).map(([bank, values]) => [bank, new Map(Object.entries(values).map(([key, value]) => [Number(key), value]))]));
    const get = (bank) => (address) => (banks[bank].has(address) ? banks[bank].get(address) : unimplemented());
    const server = new ServerSerial({ getHoldingRegister: get('holding'), getInputRegister: get('input'), getCoil: get('coil'), getDiscreteInput: get('discrete') }, { path: serverPath, baudRate, unitID: unitId, binding: MockBinding });
    await new Promise((resolve) => server.on('initialized', resolve));
    const serverBinding = server.getPort().port;
    const state = { received: [], silent: false, garble: false, client: null };
    // What the server answers reaches the client, unless the line is to garble it.
    const serverWrite = serverBinding.write.bind(serverBinding);
    serverBinding.write = async (buffer) => {
        await serverWrite(buffer);
        const frame = Buffer.from(buffer);
        if (state.garble) { state.garble = false; frame[frame.length - 1] ^= 0xff; }
        state.client?.port?.emitData(frame);
    };
    return {
        path: clientPath,
        unitId,
        get received() { return state.received; },
        set(bank, address, value) { banks[bank].set(address, value); },
        silence(on) { state.silent = on; },
        garbleNext() { state.garble = true; },
        // Opens the client's end, joined to the server's: what the client writes reaches the server.
        openPort: async ({ path }) => {
            if (path !== clientPath) throw Object.assign(new Error(`Error: No such file or directory, cannot open ${path}`), { code: 'ENOENT' });
            const port = new SerialPortMock({ path: clientPath, baudRate, autoOpen: false });
            await new Promise((resolve, reject) => port.open((error) => (error ? reject(error) : resolve())));
            const clientWrite = port.port.write.bind(port.port);
            port.port.write = async (buffer) => {
                await clientWrite(buffer);
                state.received.push(buffer[1]);
                if (!state.silent) serverBinding.emitData(Buffer.from(buffer));
            };
            state.client = port;
            return port;
        },
        async close() {
            await new Promise((resolve) => (state.client?.isOpen ? state.client.close(() => resolve()) : resolve()));
            await new Promise((resolve) => server.close(() => resolve()));
        }
    };
}
