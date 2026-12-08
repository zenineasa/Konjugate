/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The difference an Undo step keeps in place of two whole documents (src/documentDiff.mjs; docs/proposals/largerProjects.md, recommendation
// 11): over random models (tests/fixtures/randomArrayModels.mjs) changed at random as a whole-document change changes them — entities
// changed, added, removed and reordered, top-level fields changed, added and removed — the document after, taken back by the diff, is the
// document before, field for field and in the same order, and the document before, taken forward, is the one after, again and again;
// the diff holds only what changed; and a change that changes nothing is an empty diff.

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDocumentDiff, diffIsEmpty, documentDiff } from '../src/documentDiff.mjs';
import { packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { randomArrayModel, randomSource } from './fixtures/randomArrayModels.mjs';

const text = (document) => JSON.stringify(document);

// A whole-document change drawn from the seed.
function changed(document, random) {
    const after = structuredClone(document);
    const lists = ['nodes', 'edges', 'sharedParameters', 'relationshipArrays'].filter((key) => Array.isArray(after[key]) && after[key].length);
    for (let count = random.integer(1, 5); count > 0; --count) {
        const key = random.pick(lists);
        const list = after[key];
        switch (random.integer(0, 6)) {
        case 0: if (list.length) random.pick(list).name = `changed ${random.next()}`; break;
        case 1: list.push({ ...structuredClone(random.pick(list)), id: 900000 + random.integer(0, 99999) }); break;
        case 2: if (list.length > 1) list.splice(random.integer(0, list.length - 1), 1); break;
        case 3: if (list.length > 1) list.reverse(); break;
        case 4: after.metadata = { ...after.metadata, note: random.next() }; break;
        case 5: if (after.requires) delete after.requires; else after.requires = ['resets']; break;
        default: after.runConfigurations[0].targetTime = random.number(1, 9); break;
        }
    }
    return after;
}

test('a change taken back and forward by its diff gives each side exactly, again and again', () => {
    for (let seed = 1; seed <= 150; ++seed) {
        const before = packRelationshipArrays(randomArrayModel(seed).arrayed);
        const after = changed(before, randomSource(seed * 7919));
        const diff = documentDiff(before, after);
        const beforeText = text(before);
        const afterText = text(after);
        for (let round = 0; round < 3; ++round) {
            assert.equal(text(applyDocumentDiff(after, diff, 'before')), beforeText, `seed ${seed}: undone, not the document before`);
            assert.equal(text(applyDocumentDiff(before, diff, 'after')), afterText, `seed ${seed}: redone, not the document after`);
        }
        assert.equal(text(before), beforeText, `seed ${seed}: applying changed the document given`);
        assert.equal(diffIsEmpty(diff), beforeText === afterText, `seed ${seed}`);
    }
});

test('the diff holds only what changed: one node of many', () => {
    const before = packRelationshipArrays(randomArrayModel(5).arrayed);
    const after = structuredClone(before);
    after.nodes[2].name = 'Renamed';
    const diff = documentDiff(before, after);
    assert.deepEqual(Object.keys(diff.fields), ['nodes']);
    assert.equal(diff.fields.nodes.entities.length, 1);
    assert.equal(diff.fields.nodes.order, null);
    assert.ok(JSON.stringify(diff).length < JSON.stringify(before).length / 3);
});

test('a change that changes nothing is an empty diff', () => {
    const before = packRelationshipArrays(randomArrayModel(9).arrayed);
    assert.ok(diffIsEmpty(documentDiff(before, structuredClone(before))));
});

test('lists without ids, and with an id twice, are kept whole', () => {
    const before = { format: 'konjugate', tags: ['a', 'b'], edges: [{ id: 1, x: 1 }, { id: 1, x: 2 }] };
    const after = { format: 'konjugate', tags: ['a', 'c'], edges: [{ id: 1, x: 3 }, { id: 1, x: 2 }] };
    const diff = documentDiff(before, after);
    assert.ok(diff.fields.tags.value && diff.fields.edges.value);
    assert.deepEqual(applyDocumentDiff(after, diff, 'before'), before);
    assert.deepEqual(applyDocumentDiff(before, diff, 'after'), after);
});
