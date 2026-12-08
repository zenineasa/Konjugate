/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createIdIndex } from '../src/renderer/idIndex.mjs';

const find = (list, id) => list.find((item) => item.id === id);

test('finds what find finds, however the list is changed in place behind it', () => {
    const holder = { list: [{ id: 1 }, { id: 2 }, { id: 3 }] };
    const byId = createIdIndex(() => holder.list);
    const same = (id) => assert.equal(byId(id), find(holder.list, id), `id ${id}`);
    [1, 2, 3, 4].forEach(same);
    holder.list.splice(0, 1); // every place moves
    [1, 2, 3].forEach(same);
    holder.list.push({ id: 7 });
    [2, 3, 7].forEach(same);
    holder.list[0] = { id: 9 }; // an item replaced where it was
    [2, 9, 3].forEach(same);
    holder.list[1].id = 11; // an item's id changed
    [3, 11].forEach(same);
    holder.list = [{ id: 3 }, { id: 5 }]; // the list replaced as a whole
    [3, 5, 7].forEach(same);
    holder.list.length = 0;
    [3, 5].forEach(same);
});

test('gives the first of two items with one id, as find does, and tells numbers from strings', () => {
    const list = [{ id: 1, name: 'first' }, { id: 1, name: 'second' }, { id: '2' }];
    const byId = createIdIndex(() => list);
    assert.equal(byId(1).name, 'first');
    assert.equal(byId(2), undefined);
    assert.equal(byId('2'), list[2]);
});

test('reads the list through once while it is unchanged, not once a lookup', () => {
    const list = Array.from({ length: 1000 }, (_, index) => ({ id: index }));
    let reads = 0;
    const counted = new Proxy(list, { get: (target, key) => { reads += 1; return target[key]; } });
    const byId = createIdIndex(() => counted);
    for (let id = 0; id < 1000; id += 1) assert.equal(byId(id), list[id]);
    // The index built once (an item and the length each place), then one read a lookup; find would read half a million.
    assert.ok(reads <= 3 * list.length + 1, `${reads} reads`);
});
