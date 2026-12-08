/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The web edition's kept project in slices (src/projectKeeping.mjs; docs/proposals/largerProjects.md, recommendation 11), with a Map standing
// for IndexedDB as the shim uses it: kept and read back, a project is the same document, field for field in the same order, and the file
// made from it is the bytes Save writes; a change to one node writes one slice and the core, and the slice it replaced goes; the same project
// kept again writes no slice; a fingerprint tells a changed project from an unchanged one, and the model's fingerprint ignores what the file
// holds besides the model; a record whose slice is missing reads as damaged.

import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeProjectContent } from '../src/browserProjectCodec.mjs';
import { packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { keepingPlan, keptDocument, projectSlices, sliceKey } from '../src/projectKeeping.mjs';
import { largeModel } from '../benchmarks/largeModels/models.mjs';
import { randomArrayModel } from './fixtures/randomArrayModels.mjs';

const fileText = (document) => `${JSON.stringify(document, null, 4)}\n`;

// IndexedDB's store as the shim writes it: the record under `current`, each slice's text under its key.
function keep(store, document, options) {
    const plan = keepingPlan(projectSlices(document, options), (store.get('current')?.slices ?? []).map((slice) => slice.key));
    for (const { key, text } of plan.put) store.set(key, text);
    store.set('current', plan.record);
    for (const key of plan.remove) store.delete(key);
    return plan;
}
const read = (store) => keptDocument(store.get('current'), (key) => store.get(key) ?? null);

test('kept and read back, the same document, and the file made from it the bytes Save writes', async () => {
    for (let seed = 1; seed <= 30; ++seed) {
        const document = packRelationshipArrays(randomArrayModel(seed).arrayed);
        const store = new Map();
        keep(store, document, { itemsPerSlice: 3 });
        const back = await read(store);
        assert.equal(fileText(back), fileText(document), `seed ${seed}`);
        assert.ok(Buffer.from(await encodeProjectContent(fileText(back))).equals(Buffer.from(await encodeProjectContent(fileText(document)))), `seed ${seed}: other bytes`);
    }
});

test('a change to one node writes one slice and the core; the slice it replaced goes; the same project writes nothing', async () => {
    const { document } = largeModel('distinct', 5000);
    const store = new Map();
    const first = keep(store, document);
    const slices = store.get('current').slices.length;
    assert.equal(first.put.length, slices);
    const changed = structuredClone(document);
    changed.nodes[700].name = 'Renamed';
    const second = keep(store, changed);
    assert.equal(second.put.length, 1, 'more than the changed slice was written');
    assert.equal(second.remove.length, 1, 'the replaced slice was kept');
    assert.equal(store.size, slices + 1, 'slices no longer used are left behind');
    assert.equal(keep(store, changed).put.length, 0, 'the same project wrote a slice');
    assert.equal(fileText(await read(store)), fileText(changed));
});

test('fingerprints tell a changed project, and the model\'s ignore what the file holds besides the model', () => {
    const document = packRelationshipArrays(randomArrayModel(3).arrayed);
    const base = projectSlices(document);
    assert.equal(projectSlices(structuredClone(document)).fingerprint, base.fingerprint);
    const renamed = structuredClone(document);
    renamed.nodes[0].name = 'Renamed';
    assert.notEqual(projectSlices(renamed).fingerprint, base.fingerprint);
    assert.notEqual(projectSlices(renamed).modelFingerprint, base.modelFingerprint);
    const owned = { ...structuredClone(document), ownership: { owner: 'Someone' }, addonData: { a: 1 } };
    assert.notEqual(projectSlices(owned).fingerprint, base.fingerprint);
    assert.equal(projectSlices(owned).modelFingerprint, base.modelFingerprint);
    assert.notEqual(sliceKey('[1]'), sliceKey('[2]'));
});

test('a record whose slice is missing reads as damaged', async () => {
    const store = new Map();
    keep(store, packRelationshipArrays(randomArrayModel(4).arrayed), { itemsPerSlice: 2 });
    store.delete(store.get('current').slices[1].key);
    assert.equal(await read(store), null);
});
