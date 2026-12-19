/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A Modbus device as a source for a live twin (docs/proposals/bacnetAndModbus.md, "The Modbus adapter"): Konjugate connects out as a
// client, as the site's own SCADA would, and reads the registers a register map names.
//
//   parseRegisterMap(csv) and the rest of the map's rules: src/registerMap.mjs
//   readModbusRegisters(device, map)          "Read the registers": every row once, with the value the device returns now
//   followModbus(device, { map, signals })    polls the rows chosen as signals and hands on observations, as followOpcUa does
//   requestsPerMinute(map, names, interval)   the traffic a twin will cause, shown before it runs
//
// A device here is { host, port = 502, unitId = 1, timeout = 2000, maxRegisters = 125 } over TCP, or { transport: 'rtu', path, baudRate =
// 9600, dataBits = 8, parity = 'none', stopBits = 1, unitId = 1, timeout = 1000 } on a serial line (RTU): the same reads, framed with a
// unit address and a CRC instead of TCP's header, one request at a time and a silence of three and a half characters between them, as
// the line needs. The serial module (serialport, native) is loaded only when a serial line is used.
//
// What a Modbus device gives, and does not: numbered registers and nothing else. No names, no units, no clock, no list of what it
// has. So the person writes a register map from the maker's manual, each reading is timed by when it was asked for (the middle of
// the request and its answer), and quality is only what a read itself says: an answer is good, a value the map declares invalid is
// bad, and a request that fails or is not answered gives no reading at all, since a reading marked bad must still be a reading
// (docs/connectingADataSource.md).
//
// Read-only, by construction: the client below builds only the four read requests (function codes 1 to 4). There is no code here,
// or in any library this loads, that could write to a device. The simulated devices in the tests record every function code they
// receive, and a test fails on any other (tests/engine/modbusSource.mjs).
//
// Kind to the device and to the site's own system: one connection to a device, held while the twin runs and never a second, since
// many devices accept only one to four and some drop the oldest; one request at a time on it; a block of registers never spans one
// the map does not name, since one unimplemented register fails the whole request on many devices; and a device that does not
// answer is asked again after a growing wait, never in a tight loop.

import net from 'node:net';
import { t } from './i18n.mjs';
import { modbusDeviceProblem, tidyDevice } from './deviceCheck.mjs';
import { decodeRaw, kinds, parseRegisterMap, planBlocks, readingOf, requestsPerMinute, wrapsAt } from './registerMap.mjs';

export { decodeRaw, parseRegisterMap, planBlocks, readingOf, requestsPerMinute } from './registerMap.mjs';

export class ModbusException extends Error {
    constructor(code, functionCode) {
        super(t(`liveTwin.modbus.exception.${[1, 2, 3, 4, 5, 6].includes(code) ? code : 'other'}`, { code: String(code) }));
        this.name = 'ModbusException';
        this.code = code;
        this.functionCode = functionCode;
    }
}

export class ModbusTimeout extends Error {
    constructor(device) {
        super(t('liveTwin.modbus.timeout', { address: deviceLabel(device) }));
        this.name = 'ModbusTimeout';
        this.timeout = true;
    }
}

// How a device is named in messages and recordings: an address, or a serial port with its settings as the trade writes them (9600 8N1).
export function deviceLabel(device) {
    const unit = device.unitId ?? 1;
    if (device.transport === 'rtu') return `${device.path} (unit ${unit}, ${device.baudRate ?? 9600} ${device.dataBits ?? 8}${(device.parity ?? 'none')[0].toUpperCase()}${device.stopBits ?? 1})`; // i18n-ignore: a port and its settings
    return `${device.host}:${device.port ?? 502} (unit ${unit})`; // i18n-ignore: an address
}

// Why a device could not be reached, in words, as the other sources say it.
export function unreachableDevice(device, error) {
    const address = deviceLabel(device);
    // A name with two addresses (localhost: ::1 and 127.0.0.1) fails with each, and Node throws them together with no message of its
    // own: their codes are what say why.
    const message = [error?.code, error?.message ?? error, ...(error?.errors ?? []).map((each) => `${each?.code ?? ''} ${each?.message ?? ''}`)].filter(Boolean).join(' ');
    // A gateway's own answer for the device behind it: no path to that unit (10), or no answer from it (11). pymodbus answers a unit it
    // does not serve with 11, as a gateway does; a site's gateways do it for a wrong unit or a device switched off.
    if (error instanceof ModbusException && (error.code === 10 || error.code === 11)) return t(`liveTwin.source.modbusGateway${error.code}`, { address, unit: String(device.unitId ?? 0) });
    if (device.transport === 'rtu') {
        if (/ENOENT|No such file|not found|cannot open/i.test(message)) return t('liveTwin.source.modbusNoPort', { path: device.path });
        if (/EACCES|Permission denied|Access denied/i.test(message)) return t('liveTwin.source.modbusPortDenied', { path: device.path });
        if (/EBUSY|busy|Cannot lock|in use/i.test(message)) return t('liveTwin.source.modbusPortBusy', { path: device.path });
        if (error?.timeout) return t('liveTwin.source.modbusRtuTimeout', { address });
    }
    if (/ECONNREFUSED|ECONNRESET|EPIPE/i.test(message)) return t('liveTwin.source.modbusNotAnswering', { address });
    if (/ENOTFOUND|EAI_AGAIN/i.test(message)) return t('liveTwin.source.modbusNoComputer', { address });
    if (/ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/i.test(message) || error?.timeout) return t('liveTwin.source.modbusTimeout', { address, unit: String(device.unitId ?? 1) });
    return t('liveTwin.source.couldNotConnect', { url: address, reason: String(error?.message || error?.code || error) });
}

// One Modbus TCP connection to one device: the four read requests and nothing else, one at a time. read() resolves to the registers
// (or bits, as 0 and 1) read, or rejects with a ModbusException, a ModbusTimeout or the socket's own error.
export function openModbusTcp(device, { connectTimeout = device.timeout ?? 2000 } = {}) {
    const { host, port = 502, unitId = 1, timeout = 2000 } = device;
    const socket = net.createConnection({ host, port });
    socket.setNoDelay(true);
    let received = Buffer.alloc(0);
    let pending = null;
    let queue = Promise.resolve();
    let transaction = 0;
    let closed = null;
    const opened = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { socket.destroy(); reject(new ModbusTimeout(device)); }, connectTimeout);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
        socket.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
    opened.catch(() => {});
    const fail = (error) => {
        closed ??= error;
        if (pending) { pending.reject(error); pending = null; }
    };
    socket.on('error', fail);
    socket.on('close', () => fail(closed ?? Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' }))); // i18n-ignore: a socket error's code, said in words by unreachableDevice
    socket.on('data', (chunk) => {
        received = Buffer.concat([received, chunk]);
        while (received.length >= 7) {
            const length = received.readUInt16BE(4);
            if (received.length < 6 + length) return;
            const frame = received.subarray(0, 6 + length);
            received = received.subarray(6 + length);
            if (!pending || frame.readUInt16BE(0) !== pending.transaction) continue;
            const { resolve, reject, functionCode, count, timer } = pending;
            pending = null;
            clearTimeout(timer);
            const code = frame[7];
            if (code === (functionCode | 0x80)) { reject(new ModbusException(frame[8], functionCode)); continue; }
            if (code !== functionCode) { reject(new Error(`Answer to function ${code}, not ${functionCode}`)); continue; } // i18n-ignore: a device's fault, shown as it is
            const data = frame.subarray(9, 9 + frame[8]);
            if (functionCode <= 2) {
                resolve(Array.from({ length: count }, (_unused, index) => (data[index >> 3] >> (index & 7)) & 1));
            } else {
                resolve(Array.from({ length: count }, (_unused, index) => data.readUInt16BE(2 * index)));
            }
        }
    });
    function request(kind, start, count) {
        const functionCode = kinds[kind];
        // Read-only: only the read function codes are built, here and nowhere else.
        if (![1, 2, 3, 4].includes(functionCode)) throw new Error(`Not a read: ${kind}`); // i18n-ignore: cannot happen; a guard
        const run = async () => {
            await opened;
            if (closed) throw closed;
            transaction = (transaction + 1) & 0xffff;
            const frame = Buffer.alloc(12);
            frame.writeUInt16BE(transaction, 0);
            frame.writeUInt16BE(0, 2);
            frame.writeUInt16BE(6, 4);
            frame.writeUInt8(unitId, 6);
            frame.writeUInt8(functionCode, 7);
            frame.writeUInt16BE(start, 8);
            frame.writeUInt16BE(count, 10);
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => { if (pending?.transaction === frame.readUInt16BE(0)) { pending = null; reject(new ModbusTimeout(device)); } }, timeout);
                pending = { transaction: frame.readUInt16BE(0), functionCode, count, resolve, reject, timer };
                socket.write(frame);
            });
        };
        const result = queue.then(run, run);
        queue = result.catch(() => {});
        return result;
    }
    return {
        opened,
        read: request,
        get closed() { return Boolean(closed); },
        close() { closed ??= new Error('closed'); socket.destroy(); } // i18n-ignore: never shown; ends what is pending after stop
    };
}

// A Modbus CRC (CRC-16, polynomial 0xA001 reflected, starting at 0xFFFF), sent low byte first.
export function modbusCrc(bytes) {
    let crc = 0xffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
    return crc;
}

async function openSerialPort({ path, baudRate = 9600, dataBits = 8, parity = 'none', stopBits = 1 }) {
    const { SerialPort } = await import('serialport');
    return new Promise((resolve, reject) => {
        const port = new SerialPort({ path, baudRate, dataBits, parity, stopBits, autoOpen: false });
        port.open((error) => (error ? reject(error) : resolve(port)));
    });
}

// The serial ports this computer has, for the person to choose one: [{ path, manufacturer, serialNumber }].
export async function listSerialPorts() {
    const { SerialPort } = await import('serialport');
    return (await SerialPort.list()).map(({ path, manufacturer = '', serialNumber = '' }) => ({ path, manufacturer, serialNumber }));
}

// One Modbus RTU conversation on a serial line, with the same interface as openModbusTcp: the four reads and nothing else, one at a
// time, three and a half characters of silence between frames. `openPort` opens the port (serialport's own, or the tests').
export function openModbusRtu(device, { openPort = openSerialPort } = {}) {
    const { unitId = 1, timeout = 1000, baudRate = 9600 } = device;
    // Three and a half characters of eleven bits; at least 1.75 ms above 19,200 baud, as the specification sets it.
    const silence = baudRate > 19200 ? 1.75 : (3.5 * 11 * 1000) / baudRate;
    let port = null;
    let received = Buffer.alloc(0);
    let pending = null;
    let queue = Promise.resolve();
    let closed = null;
    let lastFrame = 0;
    const fail = (error) => {
        closed ??= error;
        if (pending) { clearTimeout(pending.timer); pending.reject(error); pending = null; }
    };
    const onData = (chunk) => {
        received = Buffer.concat([received, chunk]);
        if (!pending) { received = Buffer.alloc(0); return; }
        if (received.length < 5) return;
        const exception = (received[1] & 0x80) !== 0;
        const length = exception ? 5 : received[1] <= 4 ? 5 + received[2] : 8;
        if (received.length < length) return;
        const frame = received.subarray(0, length);
        received = Buffer.alloc(0);
        const { resolve, reject, functionCode, count, timer } = pending;
        pending = null;
        clearTimeout(timer);
        lastFrame = Date.now();
        if (frame.readUInt16LE(length - 2) !== modbusCrc(frame.subarray(0, length - 2))) return reject(new Error(t('liveTwin.modbus.badCrc')));
        if (frame[0] !== unitId) return reject(new Error(t('liveTwin.modbus.otherUnit', { unit: String(frame[0]) })));
        if (exception) return reject(new ModbusException(frame[2], functionCode));
        if (frame[1] !== functionCode) return reject(new Error(`Answer to function ${frame[1]}, not ${functionCode}`)); // i18n-ignore: a device's fault, shown as it is
        const data = frame.subarray(3, 3 + frame[2]);
        resolve(functionCode <= 2
            ? Array.from({ length: count }, (_unused, index) => (data[index >> 3] >> (index & 7)) & 1)
            : Array.from({ length: count }, (_unused, index) => data.readUInt16BE(2 * index)));
    };
    const opened = (async () => {
        port = await openPort(device);
        port.on('data', onData);
        port.on('error', fail);
        port.on('close', () => fail(Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' }))); // i18n-ignore: said in words by unreachableDevice
    })();
    opened.catch(() => {});
    function request(kind, start, count) {
        const functionCode = kinds[kind];
        // Read-only: only the read function codes are built, here and nowhere else.
        if (![1, 2, 3, 4].includes(functionCode)) throw new Error(`Not a read: ${kind}`); // i18n-ignore: cannot happen; a guard
        const run = async () => {
            await opened;
            if (closed) throw closed;
            const wait = lastFrame + silence - Date.now();
            if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
            const frame = Buffer.alloc(8);
            frame.writeUInt8(unitId, 0);
            frame.writeUInt8(functionCode, 1);
            frame.writeUInt16BE(start, 2);
            frame.writeUInt16BE(count, 4);
            frame.writeUInt16LE(modbusCrc(frame.subarray(0, 6)), 6);
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => { if (pending?.timer === timer) { pending = null; received = Buffer.alloc(0); lastFrame = Date.now(); reject(new ModbusTimeout(device)); } }, timeout);
                pending = { functionCode, count, resolve, reject, timer };
                received = Buffer.alloc(0);
                port.write(frame);
            });
        };
        const result = queue.then(run, run);
        queue = result.catch(() => {});
        return result;
    }
    return {
        opened,
        read: request,
        get closed() { return Boolean(closed); },
        close() {
            closed ??= new Error('closed'); // i18n-ignore: never shown; ends what is pending after stop
            if (port?.isOpen !== false) port?.close?.(() => {});
        }
    };
}

// The conversation a device needs: TCP, or RTU on a serial line.
const connectTo = (device, options) => (device.transport === 'rtu' ? openModbusRtu(device, options) : openModbusTcp(device));

// Reads blocks of rows: [{ row, raw, time }] for each row read, and [{ row, error }] for each that was not. A block that fails with
// an illegal address (exception 2) is read again row by row, and the rows that fail alone are added to `alone`, so the next poll
// reads them on their own and the rest together again.
async function readBlocks(connection, rows, { maxRegisters, alone, now }) {
    const results = [];
    const failures = [];
    const readBlock = async (block) => {
        const asked = now();
        const values = await connection.read(block.kind, block.start, block.count);
        const time = (asked + now()) / 2;
        for (const row of block.rows) {
            const at = row.address - block.start;
            results.push({ row, raw: decodeRaw(row, values.slice(at, at + row.words)), time });
        }
    };
    for (const block of planBlocks(rows, { maxRegisters, alone })) {
        try {
            await readBlock(block);
        } catch (error) {
            if (error instanceof ModbusException && error.code === 2 && block.rows.length > 1) {
                for (const row of block.rows) {
                    alone.add(row.name);
                    try {
                        await readBlock({ kind: row.kind, start: row.address, count: row.words, rows: [row] });
                    } catch (rowError) {
                        failures.push({ row, error: rowError });
                        if (!(rowError instanceof ModbusException)) throw rowError;
                    }
                }
            } else {
                // A gateway that cannot reach the device: the device is unreachable, not this block's rows.
                if (error instanceof ModbusException && (error.code === 10 || error.code === 11)) throw error;
                for (const row of block.rows) failures.push({ row, error });
                if (!(error instanceof ModbusException)) throw error;
            }
        }
    }
    return { results, failures };
}

// "Read the registers": connects, reads every row of the map once and closes. Returns { rows: [{ name, unit, value, quality, raw,
// problem }], problems, notes }: each row with the number the device returns now, so a wrong address or word order is seen before
// anything is mapped. A device that cannot be reached throws, in words.
// A device's settings as the source reads them: what was left out takes its default, and what was given must be one a device can have.
const checkedDevice = (device) => modbusDeviceProblem({ ...device, port: device.port ?? 502, unitId: device.unitId ?? 1 });

export async function readModbusRegisters(device, mapText, { now = () => Date.now(), maxRegisters = device.maxRegisters ?? 125, openPort } = {}) {
    device = tidyDevice(device);
    const problem = checkedDevice(device);
    if (problem) throw new Error(problem);
    const { rows, problems, notes } = parseRegisterMap(mapText);
    const connection = connectTo(device, openPort ? { openPort } : {});
    try {
        try {
            await connection.opened;
        } catch (error) {
            throw new Error(unreachableDevice(device, error));
        }
        let read;
        try {
            read = await readBlocks(connection, rows, { maxRegisters, alone: new Set(), now });
        } catch (error) {
            throw new Error(unreachableDevice(device, error));
        }
        const byName = new Map(read.results.map((result) => [result.row.name, result]));
        const failed = new Map(read.failures.map((failure) => [failure.row.name, failure.error]));
        return {
            rows: rows.map((row) => {
                const result = byName.get(row.name);
                const reading = result ? readingOf(row, result.raw) : null;
                return {
                    name: row.name, unit: row.unit, line: row.line, kind: row.kind, address: row.address,
                    value: reading?.value ?? null, quality: reading?.quality ?? null, raw: result ? String(result.raw) : null,
                    problem: failed.has(row.name) ? failed.get(row.name).message : null
                };
            }),
            problems, notes
        };
    } finally {
        connection.close();
    }
}

// Follows rows of a register map as signals: [{ register: row name, name, role, unit }]. Polls every `interval` ms (one second by
// default) on one connection; a reading is timed at the middle of its request and answer, counted from when following began. A
// counter that wraps carries on counting. A device that stops answering is said once (`onNote`) and asked again after a growing wait,
// up to half a minute; when it answers again that is said too. onError is called only for a map that cannot be followed at all.
export function followModbus(device, { map, signals, interval = 1000, now = () => Date.now(), onHeader = () => {}, onObservations = () => {}, onNote = () => {}, onError = () => {}, openPort, connect = (target) => connectTo(target, openPort ? { openPort } : {}), maxRegisters = device.maxRegisters ?? 125 }) {
    device = tidyDevice(device);
    const epoch = Math.floor(now() / 1000) * 1000;
    const header = Object.freeze({ version: 1, source: `Modbus ${deviceLabel(device)}`, epoch, signals: Object.freeze(signals.map(({ name, unit = '', role }) => ({ name, unit, role }))) }); // i18n-ignore: a protocol's name and its address
    onHeader(header);
    const parsed = parseRegisterMap(map);
    const rowsByName = new Map(parsed.rows.map((row) => [row.name, row]));
    const followed = signals.map((signal) => ({ signal, row: rowsByName.get(signal.register) }));
    const missing = followed.filter((entry) => !entry.row).map((entry) => entry.signal.register);
    const alone = new Set();
    const wraps = new Map();
    const lastRaw = new Map();
    const refused = new Set();
    let connection = null;
    let stopped = false;
    let timer = null;
    let failures = 0;
    let outage = false;
    const rows = followed.filter((entry) => entry.row).map((entry) => entry.row);
    const signalsOf = new Map();
    for (const entry of followed) if (entry.row) signalsOf.set(entry.row.name, [...(signalsOf.get(entry.row.name) ?? []), entry.signal]);
    let running = null;
    const schedule = (delay) => { if (!stopped) timer = setTimeout(poll, delay); };
    // One poll at a time: a poll asked for while one runs is that one.
    const poll = () => (running ??= pollOnce().finally(() => { running = null; }));
    async function pollOnce() {
        timer = null;
        if (stopped) return;
        const started = Date.now(); // The wait between polls is the computer's, whatever clock times the readings (a demonstration's runs faster)
        try {
            if (!connection || connection.closed) {
                connection = connect(device);
                await connection.opened;
            }
            const { results, failures: rowFailures } = await readBlocks(connection, rows, { maxRegisters, alone, now });
            const batch = [];
            for (const { row, raw, time } of results) {
                if (row.counter && lastRaw.has(row.name) && Number(raw) < Number(lastRaw.get(row.name)) - wrapsAt(row) / 2) wraps.set(row.name, (wraps.get(row.name) ?? 0) + 1);
                lastRaw.set(row.name, raw);
                const reading = readingOf(row, raw, wraps.get(row.name) ?? 0);
                if (!reading) continue;
                for (const signal of signalsOf.get(row.name) ?? []) batch.push({ time: (time - epoch) / 1000, signal: signal.name, value: reading.value, quality: reading.quality, revision: 0 });
            }
            // A row the device refuses is said once, and again only after it has been read in between.
            for (const { row, error } of rowFailures) {
                if (!refused.has(row.name)) onNote(t('liveTwin.modbus.rowFailed', { name: row.name, reason: error.message }));
                refused.add(row.name);
            }
            for (const { row } of results) refused.delete(row.name);
            if (outage) onNote(t('liveTwin.modbus.answeringAgain', { address: deviceLabel(device) }));
            outage = false;
            failures = 0;
            if (batch.length) onObservations(batch.sort((a, b) => a.time - b.time), now());
            schedule(Math.max(0, interval - (Date.now() - started)));
        } catch (error) {
            connection?.close();
            connection = null;
            failures += 1;
            const wait = Math.min(30000, Math.max(interval, 1000) * 2 ** Math.min(failures - 1, 5));
            if (!outage) onNote(t('liveTwin.modbus.notAnswering', { reason: unreachableDevice(device, error), seconds: String(Math.round(wait / 1000)) }));
            outage = true;
            schedule(wait);
        }
    }
    const problem = checkedDevice(device);
    if (problem) {
        queueMicrotask(() => onError(new Error(problem)));
    } else if (missing.length) {
        queueMicrotask(() => onError(new Error(t('liveTwin.modbus.notInMap', { names: missing.join(', ') }))));
    } else {
        schedule(0);
    }
    return {
        header,
        requestsPerMinute: requestsPerMinute(rows, interval, { maxRegisters }),
        // A poll now, rather than at the next interval: resolves once it is done (the tests drive a device step by step with it).
        pollNow() {
            if (timer) clearTimeout(timer);
            timer = null;
            return poll();
        },
        async stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
            connection?.close();
            connection = null;
        }
    };
}
