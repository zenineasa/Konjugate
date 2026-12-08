/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the canvas and the editor show a relationship array (src/relationshipArrayView.mjs) and the packed model the app holds
// (src/relationshipArrays.mjs, heldRelationshipArrays and the changes made to it): docs/relationshipArrays.md.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    arrayMemberAt, arrayMembers, detachArrayMember, fileFormOfHeld, heldRelationshipArrays, memberCount, packRelationshipArrays,
    separateHeldArray, setArrayMemberParameter, storeHeldAsArray, unpackRelationshipArrays, relationshipsAlike
} from '../src/relationshipArrays.mjs';
import { bothWays, findMembers, memberName, memberTable, nodesNamed, parseMemberQuery, pickMember, rowsTouching } from '../src/relationshipArrayView.mjs';
import { allToAllFireflies, conductionGroup, perMemberFireflies, sparseFireflies } from './fixtures/relationshipArrayModels.mjs';

const fileOf = (model) => packRelationshipArrays(model.arrayed);

test('a member is named by its nodes, both ways for pairs once and a two-way relationship, one way otherwise', () => {
    const names = new Map([[1, 'Firefly 17'], [2, 'Firefly 42']]);
    const nodeName = (id) => names.get(id);
    const unordered = { members: { pattern: 'unorderedPairs', nodes: { list: [1, 2] } }, definition: {} };
    const ordered = { members: { pattern: 'orderedPairs', nodes: { list: [1, 2] } }, definition: { directionality: 'directed' } };
    assert.equal(memberName(unordered, { source: 1, target: 2 }, nodeName), 'Firefly 17 ↔ Firefly 42');
    assert.equal(memberName(ordered, { source: 2, target: 1 }, nodeName), 'Firefly 42 → Firefly 17');
    assert.equal(bothWays({ ...ordered, definition: { directionality: 'bidirectional' } }), true);
});

test('"Find a member" reads a member\'s number, a node, or two nodes however they are joined', () => {
    assert.deepEqual(parseMemberQuery('#8231'), { number: 8231 });
    assert.deepEqual(parseMemberQuery('member 8,231'), { number: 8231 });
    assert.deepEqual(parseMemberQuery('8,231'), { number: 8231 });
    assert.deepEqual(parseMemberQuery('42'), { number: 42, nodes: ['42'] });
    assert.deepEqual(parseMemberQuery('17 ↔ 42'), { nodes: ['17', '42'] });
    assert.deepEqual(parseMemberQuery('Firefly 17 → Firefly 42'), { nodes: ['Firefly 17', 'Firefly 42'] });
    assert.deepEqual(parseMemberQuery('17 - 42'), { nodes: ['17', '42'] });
    assert.deepEqual(parseMemberQuery('17 42'), { nodes: ['17', '42'] });
    assert.deepEqual(parseMemberQuery('Firefly 3'), { nodes: ['Firefly 3'] });
    assert.equal(parseMemberQuery('   '), null);
    assert.deepEqual(nodesNamed(['Firefly 17', 'Firefly 170', 'firefly 17x'], '17'), [0]);
    assert.deepEqual(nodesNamed(['Firefly 17', 'Firefly 170'], 'FIREFLY 170'), [1]);
});

test('finding members by number, by a node and by two nodes, either way round for an array that acts both ways', () => {
    const model = allToAllFireflies(6);
    const file = fileOf(model);
    const record = file.relationshipArrays[0];
    const nodeIds = file.nodes.map((node) => node.id);
    const names = file.nodes.map((node) => node.name);
    const table = memberTable(record, nodeIds);
    assert.equal(table.size, 15);
    const between = findMembers(table, parseMemberQuery('Firefly 5 ↔ Firefly 2'), names, { twoWay: bothWays(record) });
    assert.equal(between.length, 1);
    assert.deepEqual([names[table.source[between[0]]], names[table.target[between[0]]]], ['Firefly 2', 'Firefly 5']);
    assert.equal(findMembers(table, parseMemberQuery('Firefly 5 → Firefly 2'), names, { twoWay: false }).length, 0);
    assert.equal(findMembers(table, parseMemberQuery('Firefly 3'), names).length, 5);
    assert.deepEqual(findMembers(table, parseMemberQuery('#4'), names), [3]);
    assert.equal(rowsTouching(table, 0).length, 5);
});

test('member k as its place in the pattern gives what walking the pattern gives, for every pattern, holes included', () => {
    for (const model of [allToAllFireflies(7), conductionGroup(), sparseFireflies()]) {
        const record = structuredClone(fileOf(model).relationshipArrays[0]);
        if (record.members.pattern !== 'pairs') record.members.nodes.list[2] = null;
        const walked = new Map([...arrayMembers(record)].map((member) => [member.index, member]));
        for (let index = 0; index < memberCount(record.members); ++index) {
            assert.deepEqual(arrayMemberAt(record, index), walked.get(index) ?? null, `${model.name}, member ${index}`);
        }
    }
});

test('the member under the pointer is the nearest segment within the threshold, a hidden end never; fast at half a million members', () => {
    const table = { size: 2, index: new Uint32Array([0, 1]), source: new Uint32Array([0, 0]), target: new Uint32Array([1, 2]) };
    const screen = new Float32Array([0, 0, 100, 0, 0, 100]);
    assert.equal(pickMember(table, screen, new Uint8Array([1, 1, 1]), 50, 3), 0);
    assert.equal(pickMember(table, screen, new Uint8Array([1, 1, 1]), 2, 60), 1);
    assert.equal(pickMember(table, screen, new Uint8Array([1, 1, 1]), 50, 30), -1);
    assert.equal(pickMember(table, screen, new Uint8Array([1, 0, 1]), 50, 3), -1);
    // 1,000 nodes on a circle, every pair: 499,500 members.
    const n = 1000;
    const list = Array.from({ length: n }, (_, at) => at + 1);
    const record = { members: { pattern: 'unorderedPairs', nodes: { list } }, memberIds: { first: 100000, step: 1 }, definition: {} };
    const started = performance.now();
    const big = memberTable(record, list);
    const tableMs = performance.now() - started;
    assert.equal(big.size, 499500);
    const points = new Float32Array(2 * n);
    for (let at = 0; at < n; ++at) { points[2 * at] = 500 + 400 * Math.cos(2 * Math.PI * at / n); points[2 * at + 1] = 500 + 400 * Math.sin(2 * Math.PI * at / n); }
    const shown = new Uint8Array(n).fill(1);
    const pickStarted = performance.now();
    const row = pickMember(big, points, shown, 500 + 400 * Math.cos(0.001), 500 + 400 * Math.sin(0.001), 4);
    const pickMs = performance.now() - pickStarted;
    assert.ok(row >= 0, 'a member next to two neighbours on the circle');
    assert.ok(tableMs < 1500 && pickMs < 500, `table ${tableMs.toFixed(0)} ms, pick ${pickMs.toFixed(0)} ms`);
});

test('the held model saves byte for byte as the file it was read from, and back to the unpacked form', () => {
    for (const model of [allToAllFireflies(5), perMemberFireflies(), conductionGroup(), sparseFireflies()]) {
        const file = fileOf(model);
        const held = heldRelationshipArrays(file);
        assert.ok(!held.edges.some((edge) => edge.sentinel !== undefined), 'held without the sentinel');
        assert.equal(JSON.stringify(fileFormOfHeld(held)), JSON.stringify(file), model.name);
        assert.equal(JSON.stringify(heldRelationshipArrays(unpackRelationshipArrays(file)).relationshipArrays), JSON.stringify(held.relationshipArrays));
    }
});

test('detaching a member and changing one\'s own value write what saving the unpacked model so changed writes', () => {
    const file = fileOf(perMemberFireflies());
    const held = heldRelationshipArrays(file);
    const record = held.relationshipArrays[0];
    const [first, second] = [...arrayMembers(record)];
    // Detached: an ordinary relationship as the array gives it, listed in `detached`, its column values null.
    const detached = detachArrayMember(held, record.id, second.id);
    const unpacked = unpackRelationshipArrays(file);
    const edge = unpacked.edges.find((entry) => entry.id === second.id);
    const { arrayId: unusedArrayId, ...ordinary } = edge;
    assert.deepEqual(detached.edges.at(-1), ordinary);
    assert.deepEqual(detached.relationshipArrays[0].detached, [second.id]);
    assert.equal(Object.values(detached.relationshipArrays[0].perMember.parameters)[0][second.index], null);
    // The original is untouched: undoing is putting it back.
    assert.equal(JSON.stringify(fileFormOfHeld(held)), JSON.stringify(file));
    // A value of its own: the column's place, as packing the unpacked model with that value changed writes it.
    const symbol = Object.keys(record.perMember.parameters)[0];
    const changed = setArrayMemberParameter(held, record.id, first.id, symbol, 0.5);
    const edited = structuredClone(unpacked);
    edited.edges.find((entry) => entry.id === first.id).parameters.find((parameter) => parameter.symbol === symbol).value = 0.5;
    assert.equal(JSON.stringify(fileFormOfHeld(changed)), JSON.stringify(packRelationshipArrays(edited)));
    // An array with one value for all gets a column when one member's value changes.
    const uniform = heldRelationshipArrays(fileOf(allToAllFireflies(4)));
    const uniformRecord = uniform.relationshipArrays[0];
    const parameter = uniformRecord.definition.parameters[0];
    const member = [...arrayMembers(uniformRecord)][2];
    const withColumn = setArrayMemberParameter(uniform, uniformRecord.id, member.id, parameter.symbol, 0.25);
    const expected = unpackRelationshipArrays(fileFormOfHeld(uniform));
    expected.edges.find((entry) => entry.id === member.id).parameters.find((entry) => entry.symbol === parameter.symbol).value = 0.25;
    assert.equal(JSON.stringify(fileFormOfHeld(withColumn)), JSON.stringify(packRelationshipArrays(expected)));
});

test('storing back as separate relationships and storing relationships as an array, held, give the stage-1 files', () => {
    const file = fileOf(allToAllFireflies(5));
    const held = heldRelationshipArrays(file);
    const separate = separateHeldArray(held, held.relationshipArrays[0].id);
    assert.equal(JSON.stringify(fileFormOfHeld(separate)), JSON.stringify(allToAllFireflies(5).flat));
    const alike = relationshipsAlike(separate, separate.edges.at(-1).id);
    const { document } = storeHeldAsArray(separate, alike, { id: held.relationshipArrays[0].id });
    assert.equal(document.relationshipArrays.length, 1);
    assert.ok(!document.edges.some((edge) => alike.includes(edge.id)), 'the members are taken out of the relationships');
});

test('a member\'s number is found by the word for a member in the person\'s language as well as in English', () => {
    assert.deepEqual(parseMemberQuery('Mitglied 8.231', { words: ['Mitglied'] }), { number: 8231 });
    assert.deepEqual(parseMemberQuery('member 12', { words: ['Mitglied'] }), { number: 12 });
    assert.deepEqual(parseMemberQuery('第 12', { words: ['第'] }), { number: 12 });
    // Without the word, a word and a number name a node.
    assert.deepEqual(parseMemberQuery('Mitglied 12'), { nodes: ['Mitglied 12'] });
});

test('of two members as near the pointer, the one nearer the eye is picked, and a member half behind the eye by its part in front', () => {
    // Three nodes on a line on the screen: members 0–1 and 0–2 overlap from node 0 to node 1.
    const table = { size: 2, index: Uint32Array.from([0, 1]), source: Uint32Array.from([0, 0]), target: Uint32Array.from([1, 2]) };
    const screen = Float32Array.from([0, 0, 100, 0, 200, 0]);
    const shown = Uint8Array.from([1, 1, 1]);
    assert.equal(pickMember(table, screen, shown, 50, 1, 6, { depth: Float32Array.from([0.5, 0.2, 0.9]) }), 0, 'Not the member nearer the eye.');
    assert.equal(pickMember(table, screen, shown, 50, 1, 6, { depth: Float32Array.from([0.5, 0.9, 0.2]) }), 1, 'Not the member nearer the eye.');
    // Node 2 behind the eye: member 0–2 is picked along its part in front (to x 60), not dropped, and not beyond it.
    const behind = Uint8Array.from([1, 1, 2]);
    const clipped = (row) => (row === 0 ? [0, 10, 60, 10] : null);
    const onlyFar = { size: 1, index: Uint32Array.from([1]), source: Uint32Array.from([0]), target: Uint32Array.from([2]) };
    assert.equal(pickMember(onlyFar, screen, behind, 30, 10, 6, { clipped }), 0);
    assert.equal(pickMember(onlyFar, screen, behind, 150, 10, 6, { clipped }), -1);
});
