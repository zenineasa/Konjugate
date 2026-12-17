/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Modbus source's map, decoding and request planning (src/modbusSource.mjs, docs/proposals/bacnetAndModbus.md), without a
// device: tests/engine/modbusSource.mjs reads a simulated one.

import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeRaw, parseRegisterMap, planBlocks, readingOf, requestsPerMinute } from '../src/modbusSource.mjs';

const map = (rows) => parseRegisterMap(`name,kind,address,type,order,bit,scale,offset,invalid,counter,unit\n${rows.join('\n')}`);

test('a register map is read row by row, its problems said by line and the rest kept', () => {
    const { rows, problems, notes } = map([
        'SupplyTemperature,holding,0,int16,,,0.1,,32767,,degC',
        'Power,input,10,float32,CDAB,,,,NaN,,kW',
        'Energy,holding,20,uint32,,,,,,yes,kWh',
        'Running,coil,3,,,,,,,,',
        'Alarm,holding,1,,,4,,,,,',
        '2bad,holding,0,,,,,,,,',
        'Power,holding,30,,,,,,,,',
        'Flow,register,0,,,,,,,,',
        'Speed,holding,40001,,,,,,,,rpm'
    ]);
    assert.deepEqual(rows.map((row) => row.name), ['SupplyTemperature', 'Power', 'Energy', 'Running', 'Alarm', 'Speed']);
    assert.deepEqual(problems.map((problem) => problem.line), [7, 8, 9]);
    assert.equal(rows.find((row) => row.name === 'Alarm').type, 'bit', 'A bit of a register is a bit.');
    assert.equal(rows.find((row) => row.name === 'Running').type, 'bit', 'A coil is a bit without saying so.');
    assert.deepEqual(rows.find((row) => row.name === 'Power').invalid.map(String), ['NaN']);
    assert.equal(rows.find((row) => row.name === 'Energy').counter, true);
    // 40001 is allowed, but looks counted from one, as manuals count: said, with the address it may be.
    assert.equal(notes.length, 1);
    assert.match(notes[0].message, /40001[\s\S]* 0\b/);
});

test('a header without the columns it needs, or with columns not known, is a problem and no row is read', () => {
    assert.equal(parseRegisterMap('name,address\nA,0').rows.length, 0);
    assert.equal(parseRegisterMap('name,address\nA,0').problems.length, 1);
    assert.equal(parseRegisterMap('name,kind,address,colour\nA,holding,0,red').rows.length, 0);
    assert.equal(parseRegisterMap('').problems.length, 1);
    assert.equal(parseRegisterMap('# a comment\n\nname,kind,address\nA,holding,0\n').rows.length, 1, 'Comments and blank lines are skipped.');
});

test('a value that spans registers is read in each of the four byte and word orders', () => {
    // 123.456 as a 32 bit float: 0x42F6E979.
    const orders = { ABCD: [0x42f6, 0xe979], CDAB: [0xe979, 0x42f6], BADC: [0xf642, 0x79e9], DCBA: [0x79e9, 0xf642] };
    for (const [order, registers] of Object.entries(orders)) {
        const [row] = map([`Value,holding,0,float32,${order},,,,,,`]).rows;
        assert.ok(Math.abs(decodeRaw(row, registers) - 123.456) < 1e-4, order);
    }
    const [unsigned] = map(['Value,holding,0,uint32,CDAB,,,,,,']).rows;
    assert.equal(decodeRaw(unsigned, [0x0001, 0x0002]), 0x00020001);
    const [signed] = map(['Value,holding,0,int16,,,,,,,']).rows;
    assert.equal(decodeRaw(signed, [0xffff]), -1);
    const [wide] = map(['Value,holding,0,uint64,,,,,,,']).rows;
    assert.equal(decodeRaw(wide, [0, 0, 1, 2]), 0x00010002n);
    const [double] = map(['Value,input,0,float64,DCBA,,,,,,']).rows;
    const bytes = new DataView(new ArrayBuffer(8));
    bytes.setFloat64(0, Math.PI);
    const words = [0, 1, 2, 3].map((index) => bytes.getUint16(2 * index));
    const swapped = words.reverse().map((word) => ((word & 0xff) << 8) | (word >> 8));
    assert.equal(decodeRaw(double, swapped), Math.PI);
});

test('a bit of a status register, a coil, and a value declared invalid', () => {
    const [bit] = map(['Alarm,holding,0,,,4,,,,,']).rows;
    assert.equal(decodeRaw(bit, [0b10000]), 1);
    assert.equal(decodeRaw(bit, [0b01111]), 0);
    const [coil] = map(['Running,coil,0,,,,,,,,']).rows;
    assert.equal(decodeRaw(coil, [1]), 1);
    const [temperature] = map(['T,holding,0,int16,,,0.1,273.15,32767 -32768,,K']).rows;
    assert.deepEqual(readingOf(temperature, 215), { value: 21.5 + 273.15, quality: 'good' });
    // "No sensor", as many devices send it: a reading, marked bad, never left out silently or passed on as good.
    assert.equal(readingOf(temperature, 32767).quality, 'bad');
    const [power] = map(['P,input,0,float32,,,,,NaN,,kW']).rows;
    assert.equal(readingOf(power, NaN), null, 'A NaN declared invalid is no reading: a bad reading must still have a value.');
    const [undeclared] = map(['P,input,0,float32,,,,,,,kW']).rows;
    assert.equal(readingOf(undeclared, Infinity), null);
});

test('a counter that wraps carries on counting', () => {
    const [energy] = map(['E,holding,0,uint16,,,1,,,yes,kWh']).rows;
    assert.equal(readingOf(energy, 10, 1).value, 65536 + 10);
});

test('requests read the named registers next to each other together, never across a gap, within the limits', () => {
    const { rows } = map([
        'A,holding,0,,,,,,,,', 'B,holding,1,float32,,,,,,,', 'C,holding,3,,,,,,,,',
        'D,holding,10,,,,,,,,',
        'E,input,0,,,,,,,,', 'F,coil,0,,,,,,,,', 'G,coil,1,,,,,,,,',
        'H,holding,1,,,0,,,,,'
    ]);
    const blocks = planBlocks(rows);
    const shape = (block) => `${block.kind} ${block.start}+${block.count}: ${block.rows.map((row) => row.name).join('')}`;
    // H is a bit of register 1, inside B's registers: read with them, not again.
    assert.deepEqual(blocks.map(shape), ['coil 0+2: FG', 'discrete', 'holding 0+4: AHBC', 'holding 10+1: D', 'input 0+1: E'].filter((text) => text !== 'discrete'));
    // A device that takes fewer registers at a time.
    assert.deepEqual(planBlocks(rows, { maxRegisters: 2 }).filter((block) => block.kind === 'holding').map(shape), ['holding 0+2: AH', 'holding 1+2: B', 'holding 3+1: C', 'holding 10+1: D']);
    // A row a failed block named is read alone from then on.
    assert.deepEqual(planBlocks(rows, { alone: new Set(['B']) }).filter((block) => block.kind === 'holding').map(shape), ['holding 0+2: AH', 'holding 1+2: B', 'holding 3+1: C', 'holding 10+1: D']);
    assert.equal(requestsPerMinute(rows, 1000), 4 * 60);
    assert.equal(requestsPerMinute(rows, 10000), 4 * 6);
});
