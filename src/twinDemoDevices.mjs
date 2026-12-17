/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The live twin's device demonstrations (docs/proposals/bacnetAndModbus.md, "What it would show"): a simulated device on this computer,
// started by the app, serving a demonstration's recording through BACnet or Modbus, so a person follows a device with the real steps
// (browse the objects, or read the registers with a register map; map; the control room) and no hardware.
//
//   startDemoDevice(demo, { examplesDirectory, speed })   { kind, device…, clock, interval, stop() }
//
// A device keeps no time for a reading, and Konjugate times each when it asks. A day of the house in real time would take a day, so a
// demonstration has a clock of its own: the device plays its recording at the demonstration's pace (1200 times for the house), and the
// twin times its readings by the same clock (`clock`: the recording's epoch, the instant the device started and its speed), which the
// twin says among its events. The motor plays in real time, so its clock is the computer's. Only demonstrations have such a clock.
//
// The house: a controller (@bacnet-js/device, a device model of its own) whose objects are the recording's signals, named as the
// recording names them, the rooms' temperatures and the weather as analog inputs and the heaters as analog outputs. The motor: a drive
// read over Modbus TCP, a small server here answering the four reads, its voltage a holding register and its speed an input register,
// each a 32 bit float, with the register map that describes them (examples/dataSources/motorDriveRegisters.csv). Both listen on this
// computer only.

import dgram from 'node:dgram';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { join } from 'node:path';
import { BDAnalogInput, BDAnalogOutput, BDDevice } from '@bacnet-js/device';
import Bacnet from '@bacnet-js/client';
import { readDataLog } from './dataLog.mjs';

const { EngineeringUnits: units } = Bacnet;

// A recording as each signal's values in time order: what the device serves at a time is each signal's latest value up to then.
function playback(log) {
    const series = new Map(log.header.signals.map((signal) => [signal.name, []]));
    for (const observation of log.observations) series.get(observation.signal)?.push([observation.time, observation.value]);
    const end = Math.max(...log.observations.map((observation) => observation.time));
    return {
        end,
        at(time) {
            const values = {};
            for (const [name, points] of series) {
                let value = points[0]?.[1];
                for (const [when, reading] of points) { if (when > time) break; value = reading; }
                values[name] = value;
            }
            return values;
        }
    };
}

const freeUdpPort = () => new Promise((resolve, reject) => {
    const probe = dgram.createSocket('udp4');
    probe.once('error', reject);
    probe.bind(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

// The demonstration's clock: its recording's time runs from the device's start at `speed` times the computer's.
function demoClock(log, speed) {
    const realStart = Date.now();
    return { start: log.header.epoch, realStart, speed, now: () => log.header.epoch + (Date.now() - realStart) * speed };
}

const unitCode = { '°C': units.DEGREES_CELSIUS, W: units.WATTS, V: units.VOLTS, 'rad/s': units.RADIANS_PER_SECOND ?? units.NO_UNITS };

async function startHouseController(log, speed) {
    const port = await freeUdpPort();
    const device = new BDDevice(1709, { name: 'House controller (simulated)', port, interface: '127.0.0.1', broadcastAddress: '127.255.255.255', apduTimeout: 3000 }); // i18n-ignore: a simulated device's own name, as it reports it
    await new Promise((resolve, reject) => { device.once('listening', resolve); device.once('error', reject); });
    const clock = demoClock(log, speed);
    const play = playback(log);
    const first = play.at(0);
    const objects = new Map(log.header.signals.map((signal) => {
        // A heater is what the controller commands: an output. The rest are measured: inputs.
        const Kind = /Heater$/.test(signal.name) ? BDAnalogOutput : BDAnalogInput;
        const object = device.addObject(new Kind({ name: signal.name, unit: unitCode[signal.unit] ?? units.NO_UNITS, presentValue: first[signal.name] ?? 0, minPresentValue: -1e6, maxPresentValue: 1e6 }));
        return [signal.name, object];
    }));
    const timer = setInterval(() => {
        const values = play.at(Math.min(play.end, (clock.now() - clock.start) / 1000));
        for (const [name, object] of objects) {
            if (values[name] !== undefined && object.presentValue.getValue() !== values[name]) object.presentValue.setValue(values[name]).catch(() => {});
        }
    }, 20);
    return {
        kind: 'bacnet', address: `127.0.0.1:${port}`, instance: 1709,
        clock: { start: clock.start, realStart: clock.realStart, speed },
        // A reading a minute in the recording: one a poll.
        interval: Math.max(20, Math.round(60000 / speed)),
        stop: async () => { clearInterval(timer); device.destroy(); }
    };
}

// A Modbus TCP server for the demonstration: the four reads answered from its registers, an illegal function for anything else.
function startDriveServer(registers) {
    const server = net.createServer((socket) => {
        let buffer = Buffer.alloc(0);
        socket.on('error', () => {});
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 8 && buffer.length >= 6 + buffer.readUInt16BE(4)) {
                const frame = buffer.subarray(0, 6 + buffer.readUInt16BE(4));
                buffer = buffer.subarray(frame.length);
                const functionCode = frame[7];
                const bank = { 3: 'holding', 4: 'input' }[functionCode];
                const start = frame.readUInt16BE(8);
                const count = frame.readUInt16BE(10);
                const words = bank ? Array.from({ length: count }, (_unused, index) => registers[bank].get(start + index)) : [];
                const exception = !bank ? 1 : words.some((word) => word === undefined) ? 2 : 0;
                const body = exception ? Buffer.from([functionCode | 0x80, exception]) : Buffer.concat([Buffer.from([functionCode, 2 * count]), Buffer.from(words.flatMap((word) => [word >> 8, word & 0xff]))]);
                const header = Buffer.alloc(7);
                frame.copy(header, 0, 0, 4);
                header.writeUInt16BE(body.length + 1, 4);
                header.writeUInt8(frame[6], 6);
                socket.write(Buffer.concat([header, body]));
            }
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startMotorDrive(log, speed, map) {
    const registers = { holding: new Map(), input: new Map() };
    const float = (value) => { const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, value); return [view.getUint16(0), view.getUint16(2)]; };
    const place = { motorVoltage: ['holding', 0], motorSpeed: ['input', 0] };
    const clock = demoClock(log, speed);
    const play = playback(log);
    const serve = () => {
        const values = play.at(Math.min(play.end, (clock.now() - clock.start) / 1000));
        for (const [name, [bank, address]] of Object.entries(place)) {
            if (values[name] === undefined) continue;
            const [high, low] = float(values[name]);
            registers[bank].set(address, high);
            registers[bank].set(address + 1, low);
        }
    };
    serve();
    const timer = setInterval(serve, 10);
    const server = await startDriveServer(registers);
    return {
        kind: 'modbus', host: '127.0.0.1', port: server.address().port, unitId: 1, map, mapName: 'motorDriveRegisters.csv',
        clock: { start: clock.start, realStart: clock.realStart, speed },
        // The recording's pace, a reading every 50 ms.
        interval: Math.max(20, Math.round(50 / speed)),
        stop: async () => { clearInterval(timer); await new Promise((resolve) => server.close(() => resolve())); }
    };
}

export async function startDemoDevice(demo, { examplesDirectory, speed }) {
    const log = readDataLog(await readFile(join(examplesDirectory, 'dataSources', demo.log), 'utf8'));
    if (demo.device === 'bacnet') return startHouseController(log, speed);
    if (demo.device === 'modbus') return startMotorDrive(log, speed, await readFile(join(examplesDirectory, 'dataSources', demo.registerMap), 'utf8'));
    throw new Error(`No simulated device for ${demo.device}`); // i18n-ignore: cannot happen; the table names only these
}
