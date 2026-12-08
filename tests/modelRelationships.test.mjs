/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The model's relationships read through one accessor (src/modelRelationships.mjs; docs/relationshipArrays.md, Reading a model's
// relationships): for every array model, what it reads of the packed model is what the expanded model has (every relationship, the count,
// those touching a node, those between nodes, one by its id), and what it makes is only what a reader asked for.

import assert from 'node:assert/strict';
import test from 'node:test';
import { arrayModels, allToAllFireflies, conductionGroup } from './fixtures/relationshipArrayModels.mjs';
import { canonicalJson, expandRelationshipArrays, heldRelationshipArrays, packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { endNode, memberBatchSize, membersMade, modelRelationships, packedArrays, resetMembersMade } from '../src/modelRelationships.mjs';

// The app's held model (its arrays packed, no sentinel) and the expanded one, of each array model.
const both = (model) => {
    const held = heldRelationshipArrays(packRelationshipArrays(model.arrayed));
    return { held, expanded: expandRelationshipArrays(held) };
};
const sorted = (edges) => edges.map(canonicalJson).sort();

test('every relationship of a packed model, and its count, are the expanded model\'s', () => {
    for (const model of arrayModels()) {
        const { held, expanded } = both(model);
        const view = modelRelationships(held);
        assert.deepEqual(sorted([...view.all()]), sorted(expanded.edges), model.name);
        assert.equal(view.count(), expanded.edges.length, model.name);
        const batched = [...view.batches(7)];
        assert.ok(batched.every((batch, at) => batch.length === 7 || at === batched.length - 1), model.name);
        assert.equal(batched.flat().length, [...view.members()].length, model.name);
    }
});

test('the relationships touching a node, between nodes and crossing out of them are the expanded model\'s', () => {
    for (const model of arrayModels()) {
        const { held, expanded } = both(model);
        const view = modelRelationships(held);
        const ends = (edge) => [endNode(edge.source), endNode(edge.target)];
        for (const node of held.nodes) {
            const expected = expanded.edges.filter((edge) => ends(edge).includes(node.id));
            const got = [...view.own().filter((edge) => ends(edge).includes(node.id)), ...view.touching(node.id)];
            assert.deepEqual(sorted(got), sorted(expected), `${model.name}: node ${node.id}`);
        }
        const chosen = new Set(held.nodes.slice(0, 3).map((node) => node.id));
        const inside = (edge) => ends(edge).every((id) => chosen.has(id));
        const across = (edge) => ends(edge).filter((id) => chosen.has(id)).length === 1;
        assert.deepEqual(sorted([...view.own().filter(inside), ...view.between(chosen)]), sorted(expanded.edges.filter(inside)), model.name);
        assert.deepEqual(sorted([...view.own().filter(across), ...view.crossing(chosen)]), sorted(expanded.edges.filter(across)), model.name);
    }
});

test('a member by its id is the expanded model\'s relationship; a detached one is the model\'s own, and no member', () => {
    for (const model of arrayModels()) {
        const { held, expanded } = both(model);
        const view = modelRelationships(held);
        const own = new Set(view.own().map((edge) => edge.id));
        for (const edge of expanded.edges) {
            if (own.has(edge.id)) assert.equal(view.byId(edge.id), null, `${model.name}: ${edge.id} is its own`);
            else assert.equal(canonicalJson(view.memberEdge(edge.id)), canonicalJson(edge), `${model.name}: ${edge.id}`);
        }
        assert.equal(view.byId(987654321), null);
    }
});

test('one member for each node an array touches, in each role, stands for the array, and says every state it reaches', () => {
    for (const model of arrayModels()) {
        const { held } = both(model);
        const view = modelRelationships(held);
        const roles = (edges) => new Set(edges.flatMap((edge) => [`source:${endNode(edge.source)}`, `target:${endNode(edge.target)}`]));
        for (const record of view.arrays) {
            const members = [...view.members({ record })];
            const ids = new Set(members.map((edge) => edge.id));
            const standing = view.representatives().filter((edge) => ids.has(edge.id));
            assert.deepEqual([...roles(standing)].sort(), [...roles(members)].sort(), model.name);
            assert.ok(standing.length <= 2 * view.nodesOf(record).length, model.name);
        }
    }
});

test('a node marked deleted is in no member, and an array of a group held as its group\'s relationships is read from them', () => {
    const { held, expanded } = both(allToAllFireflies(6));
    const gone = held.nodes[2].id;
    const soft = { ...held, nodes: held.nodes.map((node) => (node.id === gone ? { ...node, deleted: true } : node)) };
    const view = modelRelationships(soft);
    const remaining = expanded.edges.filter((edge) => endNode(edge.source) !== gone && endNode(edge.target) !== gone);
    assert.equal(view.count(), remaining.length);
    assert.deepEqual(view.touching(gone), []);
    assert.equal(view.byId(expanded.edges.find((edge) => endNode(edge.source) === gone).id), null);
    // The conduction group's array, its members among the relationships carrying arrayId: no entry is read, nothing counted twice.
    const group = conductionGroup().arrayed;
    assert.equal(packedArrays(group).length, 0);
    assert.equal(modelRelationships(group).count(), group.edges.length);
});

test('counting, the members touching a node and the representatives of a thousand fireflies\' half a million members make only those', () => {
    // 1,000 nodes all to all as a file holds them, with no relationship ever expanded.
    const count = 1000;
    const nodes = Array.from({ length: count }, (unused, at) => ({ id: at + 1, name: `F${at + 1}`, states: [{ id: 10000 + at, symbol: 'x', initialValue: 0 }] }));
    const record = {
        id: 900000, name: 'Pulses', members: { pattern: 'unorderedPairs', nodes: { list: nodes.map((node) => node.id) } }, memberIds: { first: 1000000, step: 2 },
        definition: { source: { nodeId: 'source', stateId: 'source.x' }, target: { nodeId: 'target', stateId: 'target.x' }, directionality: 'bidirectional', enabled: true, parameters: [] }
    };
    const view = modelRelationships({ nodes, edges: [], relationshipArrays: [record] });
    resetMembersMade();
    assert.equal(view.count(), count * (count - 1) / 2);
    assert.equal(membersMade(), 0, 'Counting made members.');
    assert.equal(view.touching(17).length, count - 1);
    assert.equal(membersMade(), count - 1);
    view.touching(17);
    assert.equal(membersMade(), count - 1, 'The members touching a node were made twice.');
    assert.ok(view.representatives().length <= 2 * count);
    assert.ok(membersMade() < 4 * count);
    // Walked in batches, a reader holds one batch at a time.
    let largest = 0;
    let walked = 0;
    for (const batch of view.batches()) {
        largest = Math.max(largest, batch.length);
        walked += batch.length;
        if (walked > 3 * memberBatchSize) break;
    }
    assert.equal(largest, memberBatchSize);
});
