/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Byte-identical round trips, one of the standing checks (docs/standingChecks.md), over the random models of the differential fuzzing
// (tests/fixtures/randomArrayModels.mjs, seeds 1 to 60) besides the repository's own files (tests/projectRoundTrip.test.mjs):
//   - a model without an array is written as today's file: packing it changes nothing;
//   - the array as the app holds it, packed, unpacked and packed again: the same text;
//   - written and read again by the project file layer, in each of the three forms (today's, compact, chunked): the same document, and
//     written again from what was read, the same bytes; the browser codec writes the same bytes as Node's and reads the same document;
//   - stored back as separate relationships, the flat model it was made from, field for field (a detached member may come first, which
//     changes no number: tests/engine/differentialFuzz.mjs runs the flat model too); stored as an array again, the same array; and from
//     then on the same text at every turn: nothing the person did not ask for changes.

import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeProjectContent, encodeProjectContent } from '../src/browserProjectCodec.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { chunkedModelRequirement } from '../src/projectFileForms.mjs';
import { canonicalJson, packRelationshipArrays, storeAsRelationshipArray, storeAsSeparateRelationships, unpackRelationshipArrays } from '../src/relationshipArrays.mjs';
import { randomArrayModel } from './fixtures/randomArrayModels.mjs';

const seeds = Array.from({ length: 60 }, (unused, index) => index + 1);
const fileText = (document) => `${JSON.stringify(document, null, 4)}\n`;
const forms = {
    today: null,
    compact: { indented: 100 },
    chunked: { indented: 100, compact: 100, chunkBytes: 2048 }
};
// The document a form gives back: a chunked one says chunkedModel only in the file, never to the app.
const asRead = (content) => {
    const document = typeof content === 'string' ? JSON.parse(content) : content;
    if (Array.isArray(document.requires)) document.requires = document.requires.filter((entry) => entry !== chunkedModelRequirement);
    return document;
};

test('a model without an array is today\'s file: packing changes nothing', () => {
    for (const seed of seeds) {
        const { flat } = randomArrayModel(seed);
        assert.equal(fileText(packRelationshipArrays(flat)), fileText(flat), `seed ${seed}`);
    }
});

test('an array packed, unpacked and packed again is the same text', () => {
    for (const seed of seeds) {
        const packed = fileText(packRelationshipArrays(randomArrayModel(seed).arrayed));
        assert.equal(fileText(packRelationshipArrays(unpackRelationshipArrays(JSON.parse(packed)))), packed, `seed ${seed}`);
    }
});

test('written and read in each form, Node and browser: the same document, and written again, the same bytes', async () => {
    for (const seed of seeds.slice(0, 20)) {
        const text = fileText(packRelationshipArrays(randomArrayModel(seed).arrayed));
        for (const [form, formLimits] of Object.entries(forms)) {
            const label = `seed ${seed}, ${form}`;
            const bytes = await encodeProjectFile(text, { formLimits });
            // In today's form the browser's gzip header says another compression level (CompressionStream's), so its bytes differ there.
            const browserBytes = Buffer.from(await encodeProjectContent(text, { formLimits }));
            if (form === 'today') assert.equal((await decodeProjectBundle(browserBytes)).content, text, `${label}: the browser codec writes another text`);
            else assert.ok(browserBytes.equals(bytes), `${label}: the browser codec writes other bytes`);
            const { content } = await decodeProjectBundle(bytes);
            const { content: browserContent } = await decodeProjectContent(bytes);
            if (form === 'today') assert.equal(content, text, `${label}: not the text written`);
            assert.deepEqual(asRead(content), JSON.parse(text), `${label}: not the document written`);
            assert.deepEqual(asRead(browserContent), JSON.parse(text), `${label}: the browser codec reads another document`);
            assert.ok((await encodeProjectFile(form === 'today' ? content : asRead(content), { formLimits })).equals(bytes), `${label}: written again, other bytes`);
        }
    }
});

test('stored back as separate relationships, the flat model; stored as an array again, the same array, and the same text from then on', () => {
    // The same relationships, field for field, whatever the order they come in and their fields' order (a detached member comes first).
    const relationships = (document) => document.edges.map((edge) => canonicalJson(edge)).sort();
    for (const seed of seeds) {
        const { flat, arrayed, record } = randomArrayModel(seed);
        const separate = packRelationshipArrays(storeAsSeparateRelationships(arrayed, record.id));
        assert.deepEqual(relationships(separate), relationships(flat), `seed ${seed}: separate relationships are not the flat model's`);
        assert.equal(canonicalJson({ ...separate, edges: [] }), canonicalJson({ ...flat, edges: [] }), `seed ${seed}: the rest of the model changed`);
        const again = storeAsRelationshipArray(separate, separate.edges.map((edge) => edge.id), { id: record.id, name: record.name }).document;
        assert.equal(fileText(packRelationshipArrays(again)), fileText(packRelationshipArrays(arrayed)), `seed ${seed}: stored again, another array`);
        const separateAgain = packRelationshipArrays(storeAsSeparateRelationships(again, record.id));
        assert.equal(fileText(separateAgain), fileText(separate), `seed ${seed}: stored back a second time, other text`);
    }
});
