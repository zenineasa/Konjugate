/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A Modbus register map (docs/proposals/bacnetAndModbus.md, "The register map"): the CSV a person writes from a device's manual, since
// a Modbus device can say nothing about what it has. Pure, with no network, so the twin's window edits and checks a map with the same
// rules src/modbusSource.mjs reads a device by.
//
//   parseRegisterMap(csv)                 { rows, problems, notes }: the rows, and what is wrong or doubtful, line by line
//   decodeRaw(row, registers)             a row's raw value from its registers, in the row's byte and word order
//   readingOf(row, raw, wraps)            { value, quality } after scale, offset, invalid values and a counter's wraps
//   planBlocks(rows, options)             the requests that read the rows: neighbours together, never across a gap
//   requestsPerMinute(rows, interval)     the traffic a twin will cause
//   registerMapColumns, registerKinds, registerTypes, registerOrders: what a map may say, for the editor

import { t } from './i18n.mjs';

export const kinds = Object.freeze({ coil: 1, discrete: 2, holding: 3, input: 4 });
const kindNames = Object.freeze({ coil: 'coil', coils: 'coil', discrete: 'discrete', 'discrete input': 'discrete', 'discrete inputs': 'discrete', holding: 'holding', 'holding register': 'holding', 'holding registers': 'holding', input: 'input', 'input register': 'input', 'input registers': 'input' });
const typeWords = Object.freeze({ uint16: 1, int16: 1, uint32: 2, int32: 2, float32: 2, uint64: 4, int64: 4, float64: 4, bit: 1 });
const orders = Object.freeze(['ABCD', 'CDAB', 'BADC', 'DCBA']);
export const registerMapColumns = ['name', 'kind', 'address', 'type', 'order', 'bit', 'scale', 'offset', 'invalid', 'counter', 'unit'];
const bitKinds = new Set(['coil', 'discrete']);

// The register map: a CSV with a header of the columns above (any order; name, kind and address are required), one signal a row.
// Returns { rows, problems }: a row with a problem is left out, and the problem says the line and what is wrong. `notes` are things
// that are allowed but often a mistake, such as an address that looks counted from one (40001).
export function parseRegisterMap(csv) {
    const lines = String(csv ?? '').replace(/^﻿/, '').split(/\r?\n/);
    const problems = [];
    const notes = [];
    const rows = [];
    let header = null;
    let headerBroken = false;
    const names = new Set();
    lines.forEach((raw, index) => {
        const line = index + 1;
        const text = raw.trim();
        if (!text || text.startsWith('#')) return;
        const cells = text.split(',').map((cell) => cell.trim());
        if (!header) {
            header = cells.map((cell) => cell.toLowerCase());
            const unknown = header.filter((cell) => !registerMapColumns.includes(cell));
            if (unknown.length) problems.push({ line, message: t('liveTwin.modbus.map.unknownColumns', { columns: unknown.join(', '), known: registerMapColumns.join(', ') }) });
            for (const required of ['name', 'kind', 'address']) if (!header.includes(required)) problems.push({ line, message: t('liveTwin.modbus.map.missingColumn', { column: required }) });
            headerBroken = problems.length > 0;
            return;
        }
        if (headerBroken) return;
        const cell = (column) => cells[header.indexOf(column)] ?? '';
        const fail = (key, values = {}) => problems.push({ line, message: t(key, values) });
        const name = cell('name');
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return fail('liveTwin.modbus.map.badName', { name });
        if (names.has(name)) return fail('liveTwin.modbus.map.duplicateName', { name });
        const kind = kindNames[cell('kind').toLowerCase()];
        if (!kind) return fail('liveTwin.modbus.map.badKind', { kind: cell('kind') });
        const address = Number(cell('address'));
        if (!Number.isInteger(address) || address < 0 || address > 65535) return fail('liveTwin.modbus.map.badAddress', { address: cell('address') });
        let type = (cell('type') || (bitKinds.has(kind) ? 'bit' : 'uint16')).toLowerCase();
        if (!(type in typeWords)) return fail('liveTwin.modbus.map.badType', { type: cell('type'), types: Object.keys(typeWords).join(', ') });
        if (bitKinds.has(kind) && type !== 'bit') return fail('liveTwin.modbus.map.bitKind', { kind });
        const bitText = cell('bit');
        let bit = null;
        if (bitText !== '') {
            bit = Number(bitText);
            if (!Number.isInteger(bit) || bit < 0 || bit > 15) return fail('liveTwin.modbus.map.badBit', { bit: bitText });
            if (bitKinds.has(kind)) return fail('liveTwin.modbus.map.bitOnBitKind', { kind });
            type = 'bit';
        } else if (type === 'bit' && !bitKinds.has(kind)) return fail('liveTwin.modbus.map.bitNeedsNumber');
        const order = (cell('order') || 'ABCD').toUpperCase();
        if (!orders.includes(order)) return fail('liveTwin.modbus.map.badOrder', { order: cell('order'), orders: orders.join(', ') });
        const number = (column, fallback) => (cell(column) === '' ? fallback : Number(cell(column)));
        const scale = number('scale', 1);
        const offset = number('offset', 0);
        if (!Number.isFinite(scale) || !Number.isFinite(offset)) return fail('liveTwin.modbus.map.badScale');
        const invalid = [];
        for (const item of cell('invalid').split(/[;\s]+/).filter(Boolean)) {
            const value = /^nan$/i.test(item) ? NaN : Number(item);
            if (!/^nan$/i.test(item) && !Number.isFinite(value)) return fail('liveTwin.modbus.map.badInvalid', { value: item });
            invalid.push(value);
        }
        const counterText = cell('counter').toLowerCase();
        if (!['', 'yes', 'no', 'true', 'false'].includes(counterText)) return fail('liveTwin.modbus.map.badCounter', { value: cell('counter') });
        const counter = counterText === 'yes' || counterText === 'true';
        if (counter && !['uint16', 'uint32', 'uint64'].includes(type)) return fail('liveTwin.modbus.map.counterType');
        const words = typeWords[type];
        if (address + words - 1 > 65535) return fail('liveTwin.modbus.map.badAddress', { address: cell('address') });
        names.add(name);
        // A manual counts holding registers from 40001 and input registers from 30001; a map counts from zero, as the protocol does.
        if ((kind === 'holding' && address >= 40001 && address <= 49999) || (kind === 'input' && address >= 30001 && address <= 39999)) {
            notes.push({ line, message: t('liveTwin.modbus.map.countedFromOne', { address, zeroBased: address - (kind === 'holding' ? 40001 : 30001) }) });
        }
        rows.push(Object.freeze({ line, name, kind, address, type, words, order, bit, scale, offset, invalid: Object.freeze(invalid), counter, unit: cell('unit') }));
    });
    if (!header) problems.push({ line: 1, message: t('liveTwin.modbus.map.empty') });
    return { rows, problems, notes };
}

// The registers of a value, in the order the device sends them, put in the order of the value's bytes, most significant first.
function bytesOf(registers, order) {
    const words = order === 'CDAB' || order === 'DCBA' ? [...registers].reverse() : registers;
    const swap = order === 'BADC' || order === 'DCBA';
    const bytes = new Uint8Array(words.length * 2);
    words.forEach((word, index) => {
        bytes[2 * index] = swap ? word & 0xff : word >> 8;
        bytes[2 * index + 1] = swap ? word >> 8 : word & 0xff;
    });
    return new DataView(bytes.buffer);
}

// A row's raw value from its registers (or its bit), before scale and offset: a number, or a BigInt for 64 bit integers.
export function decodeRaw(row, registers) {
    if (row.type === 'bit') return row.bit === null ? (registers[0] ? 1 : 0) : (registers[0] >> row.bit) & 1;
    const view = bytesOf(registers.slice(0, row.words), row.order);
    switch (row.type) {
        case 'uint16': return view.getUint16(0);
        case 'int16': return view.getInt16(0);
        case 'uint32': return view.getUint32(0);
        case 'int32': return view.getInt32(0);
        case 'float32': return view.getFloat32(0);
        case 'uint64': return view.getBigUint64(0);
        case 'int64': return view.getBigInt64(0);
        case 'float64': return view.getFloat64(0);
        default: throw new Error(`No such type: ${row.type}`); // i18n-ignore: parseRegisterMap admits only the types above
    }
}

const isInvalid = (row, raw) => row.invalid.some((value) => (Number.isNaN(value) ? Number.isNaN(Number(raw)) : Number(raw) === value));
export const wrapsAt = (row) => 2 ** (16 * row.words);

// A reading from a row's raw value: { value, quality }, or null when there is no number to pass on (a float that is NaN or infinite
// and not declared invalid, which is no reading). `wraps` counts the times a counter has wrapped, which the follower keeps.
export function readingOf(row, raw, wraps = 0) {
    const number = Number(raw) + (row.counter ? wraps * wrapsAt(row) : 0);
    const value = number * row.scale + row.offset;
    if (isInvalid(row, raw)) return Number.isFinite(value) ? { value, quality: 'bad' } : null;
    return Number.isFinite(value) ? { value, quality: 'good' } : null;
}

// The requests that read a set of rows: rows of one kind whose registers are next to each other, with no register between them that
// the map does not name, read together up to the protocol's limit or the device's own. `alone` names the rows that must be read on
// their own (a block they were in failed with an illegal address).
export function planBlocks(rows, { maxRegisters = 125, maxBits = 2000, alone = new Set() } = {}) {
    const blocks = [];
    for (const kind of Object.keys(kinds)) {
        const ofKind = rows.filter((row) => row.kind === kind).sort((a, b) => a.address - b.address || a.words - b.words);
        const limit = bitKinds.has(kind) ? maxBits : maxRegisters;
        let block = null;
        for (const row of ofKind) {
            const end = row.address + row.words;
            const joins = block && !alone.has(row.name) && !block.rows.some((member) => alone.has(member.name))
                && row.address <= block.end && Math.max(block.end, end) - block.start <= limit;
            if (joins) {
                block.rows.push(row);
                block.end = Math.max(block.end, end);
            } else {
                block = { kind, start: row.address, end, rows: [row] };
                blocks.push(block);
            }
        }
    }
    return blocks.map((block) => ({ ...block, count: block.end - block.start }));
}

// The requests a minute a twin following these rows makes, at this interval: what the card shows before it runs.
export function requestsPerMinute(rows, interval, options = {}) {
    return Math.round(planBlocks(rows, options).length * 60000 / interval);
}

export const registerKinds = Object.freeze(Object.keys(kinds));
export const registerTypes = Object.freeze(Object.keys(typeWords));
export const registerOrders = orders;

// A map written back as CSV from the editor's cells: a header of every column, then one line a row, no cell with a comma.
export function registerMapCsv(rows) {
    const clean = (value) => String(value ?? '').replace(/[,\r\n]/g, ' ').trim();
    return `${[registerMapColumns.join(','), ...rows.map((row) => registerMapColumns.map((column) => clean(row[column])).join(','))].join('\n')}\n`;
}

// A map's lines as cells, every row kept, good or not, for the editor: [{ name, kind, … }] keyed by column.
export function registerMapCells(csv) {
    const lines = String(csv ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'));
    if (!lines.length) return [];
    const header = lines[0].split(',').map((cell) => cell.trim().toLowerCase());
    return lines.slice(1).map((line) => {
        const cells = line.split(',').map((cell) => cell.trim());
        return Object.fromEntries(registerMapColumns.map((column) => [column, header.includes(column) ? cells[header.indexOf(column)] ?? '' : '']));
    });
}

