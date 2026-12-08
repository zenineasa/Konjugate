/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A project sent between the app's processes in parts (src/projectTransfer.mjs; docs/proposals/largerProjects.md, recommendation 11): split and
// assembled again it is the same document, its fields in the same order, so written to the same bytes; sent and received through calls as IPC
// makes them, the same; and a file written from it in the compact or the chunked form reads back as it, which is how Save verifies it, while
// a changed item does not.

import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { assembleTransfer, receiveTransfer, sameTransferredDocument, sendTransfer, splitForTransfer, transferSummary } from '../src/projectTransfer.mjs';
import { fireflySynchronyProject } from '../scripts/generateFireflySynchronyExample.mjs';
import { randomArrayModel } from './fixtures/randomArrayModels.mjs';

const text = (document) => `${JSON.stringify(document, null, 4)}\n`;
const documents = () => [
    ['the Firefly example', fireflySynchronyProject({ count: 12 })],
    ['a model with an array', packRelationshipArrays(randomArrayModel(7).arrayed)],
    ['a model without requires or nodes', { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] }]
];

test('split and assembled again, the same document, field for field in the same order', () => {
    for (const [name, document] of documents()) {
        for (const itemsPerPart of [1, 7, 4096]) {
            const { core, parts } = splitForTransfer(document, { itemsPerPart });
            assert.ok(parts.every((part) => part.items.length <= itemsPerPart), name);
            assert.equal(text(assembleTransfer(structuredClone(core), structuredClone(parts))), text(document), `${name}, ${itemsPerPart} a part`);
        }
    }
});

test('sent and received through calls, as IPC copies them, the same document', async () => {
    for (const [name, document] of documents()) {
        // Main's side of saving: begun, put part by part, then assembled.
        const kept = {};
        const token = await sendTransfer(document, {
            itemsPerPart: 5,
            begin: async (core, count) => { Object.assign(kept, { core: structuredClone(core), parts: new Array(count).fill(null) }); return 'token'; },
            put: async (given, index, part) => { assert.equal(given, 'token'); kept.parts[index] = structuredClone(part); }
        });
        assert.equal(token, 'token');
        assert.equal(text(assembleTransfer(kept.core, kept.parts)), text(document), `${name}: saved`);
        // The window's side of opening: the summary, then each part asked for.
        const { core, parts } = splitForTransfer(document, { itemsPerPart: 5 });
        const received = await receiveTransfer(structuredClone(transferSummary({ core, parts })), async (index) => structuredClone(parts[index]));
        assert.equal(text(received), text(document), `${name}: opened`);
    }
});

test('a part for a field the document does not hold as a long array is refused', () => {
    assert.throws(() => assembleTransfer({ nodes: [] }, [{ field: 'metadata', items: [] }]), TypeError);
    assert.throws(() => assembleTransfer({ nodes: {} }, [{ field: 'nodes', items: [] }]), TypeError);
});

test('written in the compact or the chunked form, the file reads back as the document saved; a changed item does not', async () => {
    for (const [name, document] of documents()) {
        for (const formLimits of [{ indented: 10 }, { indented: 10, compact: 10, chunkBytes: 1024 }]) {
            const bundle = await decodeProjectBundle(await encodeProjectFile(document, { formLimits }));
            const read = bundle.form === 3 ? bundle.document : JSON.parse(bundle.content);
            assert.ok(sameTransferredDocument(read, document), `${name}, form ${bundle.form ?? 2}`);
            if (document.nodes.length) {
                const changed = structuredClone(document);
                changed.nodes.at(-1).name += ' changed';
                assert.equal(sameTransferredDocument(read, changed), false, `${name}: a changed node passed`);
            }
            const reordered = Object.fromEntries(Object.entries(document).reverse());
            assert.equal(sameTransferredDocument(read, reordered), false, `${name}: fields in another order passed`);
        }
    }
});
