/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The three file forms (docs/proposals/largerProjects.md, recommendation 9):
//   - Form 1: today's indented JSON, byte for byte whenever it fits in one JS string;
//   - Form 2: compact JSON in one gzip member when indented text would not fit, opened by released readers;
//   - Form 3: chunked behind requires: ["chunkedModel"], the sentinel and a zero byte that stops released readers,
//     written and read in Node (src/projectFile.mjs) and the browser codec (src/browserProjectCodec.mjs), cross-opening with
//     identical documents and writing identical bytes under Node's CompressionStream (Chrome's deflate bytes are checked in stage 4's Chrome task),
//     encryption unchanged (no per-chunk header fields), no new container version, and bit-identical simulation runs across all three forms.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, scryptSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BrowserProjectFileError, decodeProjectContent, encodeProjectContent } from '../src/browserProjectCodec.mjs';
import { contentForEngine } from '../src/components.mjs';
import { stripEdgeGroups } from '../src/edgeGroups.mjs';
import { resolveEnginePath, runWithEngine } from '../src/engineAdapter.mjs';
import { englishText } from '../src/i18n.mjs';
import { ProjectFileError, decodeProjectBundle, decodeProjectFile, encodeProjectFile, inspectProjectFile, sha256Hex } from '../src/projectFile.mjs';
import { chunkedModelRequirement, chunkedModelSentinelName, chunkItemCount, encodeModelSection, requireAppBundleContent } from '../src/projectFileForms.mjs';
import { sentinelEdge, unknownProjectRequirement } from '../src/projectRequirements.mjs';
import { packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import * as v1ReleasedProjectFile from './fixtures/olderVersions/v1.4.15/readers/projectFile.mjs';
import * as v2ReleasedProjectFile from './fixtures/olderVersions/v2.3.5/readers/projectFile.mjs';
import { hydrateProjectDocument as openInV1 } from './fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs';
import { hydrateProjectDocument as openInV2 } from './fixtures/olderVersions/v2.3.5/readers/projectDocument.mjs';
import { allToAllFireflies } from './fixtures/relationshipArrayModels.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const fireflyPath = join(root, 'examples', 'papers', 'fireflySynchrony.kjt');
const thermalPath = join(root, 'examples', 'thermalManagement.kjt');
const testScryptCost = 2 ** 14;

function containerParts(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const headerLength = buffer.readUInt32BE(6);
    const header = JSON.parse(buffer.subarray(10, 10 + headerLength).toString('utf8'));
    const payload = buffer.subarray(10 + headerLength);
    return { version: buffer[4], flags: buffer[5], header, payload };
}

function modelLimitsFor(document, chunkSize = 4) {
    const indented = `${JSON.stringify(document, null, 4)}\n`;
    const compact = JSON.stringify(document);
    assert.ok(compact.length < indented.length, 'Expected compact JSON to be shorter than indented JSON.');
    return {
        indented,
        compact,
        form2Limits: { indented: compact.length + 10, compact: compact.length + 10 },
        form3Limits: { indented: 100, compact: 100, chunkSize }
    };
}

function resultDigest(result) {
    const hash = createHash('sha256');
    for (const sample of result.samples) {
        hash.update(new Uint8Array(new Float64Array([sample.time]).buffer));
        for (const state of sample.states) {
            hash.update(String(state.stateId));
            hash.update(new Uint8Array(new Float64Array([state.value]).buffer));
        }
    }
    return hash.digest('hex');
}

test('forms 2 and 3 cross-open with identical documents in Node and browser, and write identical bytes under Node\'s CompressionStream', async () => {
    const fireflyDoc = JSON.parse(await decodeProjectFile(await readFile(fireflyPath)));
    const { indented, compact, form2Limits, form3Limits } = modelLimitsFor(fireflyDoc, 4);

    // Form 2: from both indented text and document object.
    const nodeForm2FromText = await encodeProjectFile(indented, { formLimits: form2Limits });
    const nodeForm2FromDoc = await encodeProjectFile(fireflyDoc, { formLimits: form2Limits });
    const browserForm2FromText = await encodeProjectContent(indented, { formLimits: form2Limits });
    const browserForm2FromDoc = await encodeProjectContent(fireflyDoc, { formLimits: form2Limits });

    assert.ok(nodeForm2FromText.equals(nodeForm2FromDoc));
    assert.ok(Buffer.from(browserForm2FromText).equals(nodeForm2FromText), 'Node and browser must write identical bytes for form 2 under Node CompressionStream.');
    assert.ok(Buffer.from(browserForm2FromDoc).equals(nodeForm2FromDoc), 'Node and browser must write identical bytes for form 2 from object under Node CompressionStream.');

    const form2Parts = containerParts(nodeForm2FromText);
    assert.equal(form2Parts.version, 1);
    assert.equal(form2Parts.header.modelChunks, undefined);
    assert.equal(form2Parts.header.modelPreludeLength, undefined);
    assert.equal(gunzipSync(form2Parts.payload).toString('utf8'), compact);

    const nodeDecoded2 = await decodeProjectBundle(nodeForm2FromText);
    const browserDecoded2 = await decodeProjectContent(browserForm2FromText);
    assert.deepEqual(JSON.parse(nodeDecoded2.content), fireflyDoc);
    assert.deepEqual(JSON.parse(browserDecoded2.content), fireflyDoc);

    // Form 3: chunked across core, multiple node chunks (10 nodes / 4 = 3 chunks) and multiple edge chunks (45 edges / 4 = 12 chunks).
    const nodeForm3FromText = await encodeProjectFile(indented, { formLimits: form3Limits });
    const nodeForm3FromDoc = await encodeProjectFile(fireflyDoc, { formLimits: form3Limits });
    const browserForm3FromText = await encodeProjectContent(indented, { formLimits: form3Limits });
    const browserForm3FromDoc = await encodeProjectContent(fireflyDoc, { formLimits: form3Limits });

    assert.ok(nodeForm3FromText.equals(nodeForm3FromDoc));
    assert.ok(Buffer.from(browserForm3FromText).equals(nodeForm3FromText), 'Node and browser must write identical bytes for form 3 under Node CompressionStream.');
    assert.ok(Buffer.from(browserForm3FromDoc).equals(nodeForm3FromDoc), 'Node and browser must write identical bytes for form 3 from object under Node CompressionStream.');

    const form3Parts = containerParts(nodeForm3FromText);
    assert.equal(form3Parts.version, 1, 'No new container version for form 3.');
    assert.equal(form3Parts.header.modelChunks.length, 1 + Math.ceil(fireflyDoc.nodes.length / 4) + Math.ceil(fireflyDoc.edges.length / 4));
    assert.equal(form3Parts.header.modelChunks[0].kind, 'core');
    assert.equal(form3Parts.payload[form3Parts.header.modelPreludeLength], 0, 'Zero byte must immediately follow the minimal prelude.');

    const nodeDecoded3 = await decodeProjectBundle(nodeForm3FromText);
    const browserDecoded3 = await decodeProjectContent(browserForm3FromText);
    assert.equal(nodeDecoded3.form, 3);
    assert.equal(browserDecoded3.form, 3);
    assert.deepEqual(nodeDecoded3.document, fireflyDoc);
    assert.deepEqual(browserDecoded3.document, fireflyDoc);
    assert.deepEqual(JSON.parse(nodeDecoded3.content), fireflyDoc);
    assert.deepEqual(JSON.parse(browserDecoded3.content), fireflyDoc);
    assert.equal(await decodeProjectFile(nodeForm3FromText), compact);

    // Re-saving a decoded form 3 document without forced limits writes form 1 byte-for-byte.
    const form1Plain = await encodeProjectFile(indented);
    const form1Resaved = await encodeProjectFile(nodeDecoded3.document);
    assert.ok(form1Resaved.equals(form1Plain));
});

test('the browser codec writes the same gzip header on every system: Chromium on Linux says 3 for its system, the file says 19 as on a Mac', async (context) => {
    // CompressionStream as Chromium and Node on Linux run it: the gzip header's operating-system byte (the tenth) is 3.
    const NativeCompressionStream = globalThis.CompressionStream;
    globalThis.CompressionStream = class extends TransformStream {
        constructor(format) {
            const native = new NativeCompressionStream(format);
            let first = true;
            const linux = new TransformStream({ transform(chunk, controller) { if (first && chunk.length > 9) chunk[9] = 3; first = false; controller.enqueue(chunk); } });
            super();
            return { writable: native.writable, readable: native.readable.pipeThrough(linux) };
        }
    };
    context.after(() => { globalThis.CompressionStream = NativeCompressionStream; });
    const document = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes: [], edges: [] };
    const formLimits = { indented: 10, compact: 100000, chunkSize: 3 };
    const nodeBytes = await encodeProjectFile(document, { formLimits });
    const browserBytes = await encodeProjectContent(document, { formLimits });
    assert.ok(Buffer.from(browserBytes).equals(nodeBytes), 'The browser codec wrote other bytes than Node under a Linux CompressionStream.');
});

test('form 3 preserves relationship arrays, attachments (version 2) and embedded results identically across Node and browser, leaving chunkedModel out of decoded requires', async () => {
    const { arrayed } = allToAllFireflies();
    const packed = packRelationshipArrays(arrayed);
    const attachment = Buffer.from('PK fake fmu bytes for form 3');
    const result = Buffer.from([0x4b, 0x4a, 0x52, 0x02, 1, 2, 3, 4]);
    const formLimits = { indented: 100, compact: 100, chunkSize: 3 };

    const nodeBytes = await encodeProjectFile(packed, {
        formLimits, result, attachments: [{ kind: 'fmu', name: 'probe.fmu', buffer: attachment }]
    });
    const browserBytes = await encodeProjectContent(packed, {
        formLimits, result, attachments: [{ kind: 'fmu', name: 'probe.fmu', buffer: attachment }]
    });
    assert.ok(Buffer.from(browserBytes).equals(nodeBytes));
    assert.equal(nodeBytes[4], 2, 'Container version 2 only because of attachments.');

    const nodeDecoded = await decodeProjectBundle(nodeBytes);
    const browserDecoded = await decodeProjectContent(browserBytes);
    assert.deepEqual(nodeDecoded.document, packed);
    assert.deepEqual(browserDecoded.document, packed);
    assert.equal(nodeDecoded.document.requires.includes(chunkedModelRequirement), false);
    assert.equal(browserDecoded.document.requires.includes(chunkedModelRequirement), false);
    assert.deepEqual(nodeDecoded.result, result);
    assert.deepEqual(Buffer.from(browserDecoded.result), result);
    assert.deepEqual(nodeDecoded.attachments[0].buffer, attachment);
    assert.deepEqual(Buffer.from(browserDecoded.attachments[0].buffer), attachment);
});

test('Node and browser codecs cross-open all three forms (with and without attachments)', async () => {
    const thermalDoc = JSON.parse(await decodeProjectFile(await readFile(thermalPath)));
    const { indented, form2Limits, form3Limits } = modelLimitsFor(thermalDoc, 2);
    const attachment = Buffer.from('PK cross-codec attachment');

    for (const [label, formLimits] of [['form 1', null], ['form 2', form2Limits], ['form 3', form3Limits]]) {
        const options = {
            ...(formLimits ? { formLimits } : {}),
            attachments: [{ kind: 'fmu', name: 'cross.fmu', buffer: attachment }]
        };
        const fromNode = await encodeProjectFile(indented, options);
        const fromBrowser = await encodeProjectContent(indented, options);

        const browserReadsNode = await decodeProjectContent(new Uint8Array(fromNode));
        const nodeReadsBrowser = await decodeProjectBundle(Buffer.from(fromBrowser));

        assert.deepEqual(JSON.parse(browserReadsNode.content), thermalDoc, `${label}: browser failed to read Node`);
        assert.deepEqual(JSON.parse(nodeReadsBrowser.content), thermalDoc, `${label}: Node failed to read browser`);
        assert.deepEqual(Buffer.from(browserReadsNode.attachments[0].buffer), attachment, `${label}: browser attachment mismatch`);
        assert.deepEqual(nodeReadsBrowser.attachments[0].buffer, attachment, `${label}: Node attachment mismatch`);
    }
});

test('released v1.4.15 and v2.3.5 readers open form 2 and refuse form 3 at the minimal core, naming the sentinel and loading nothing', async () => {
    const fireflyDoc = JSON.parse(await decodeProjectFile(await readFile(fireflyPath)));
    const { form2Limits, form3Limits } = modelLimitsFor(fireflyDoc, 4);

    const form2Bytes = await encodeProjectFile(fireflyDoc, { formLimits: form2Limits });
    for (const reader of [v1ReleasedProjectFile, v2ReleasedProjectFile]) {
        const form2Text = await reader.decodeProjectFile(form2Bytes);
        const v1Model = openInV1(JSON.parse(form2Text));
        const v2Model = openInV2(JSON.parse(form2Text));
        assert.equal(v1Model.nodes.length, fireflyDoc.nodes.length);
        assert.equal(v1Model.relationships.length, fireflyDoc.edges.length);
        assert.equal(v2Model.nodes.length, fireflyDoc.nodes.length);
        assert.equal(v2Model.relationships.length, fireflyDoc.edges.length);
    }

    const form3Bytes = await encodeProjectFile(fireflyDoc, { formLimits: form3Limits });
    // In Node, gunzip stops at the zero byte and returns only the minimal sentinel document.
    const { header, payload } = containerParts(form3Bytes);
    const modelSection = payload.subarray(0, header.modelPayloadLength);
    const gunzipped = JSON.parse(gunzipSync(modelSection).toString('utf8'));
    assert.deepEqual(gunzipped, {
        format: 'konjugate',
        version: 1,
        requires: [chunkedModelRequirement],
        nodes: [],
        edges: [sentinelEdge({ id: 1, name: chunkedModelSentinelName, requirement: chunkedModelRequirement })]
    });

    for (const reader of [v1ReleasedProjectFile, v2ReleasedProjectFile]) {
        const releasedText = await reader.decodeProjectFile(form3Bytes);
        const releasedDoc = JSON.parse(releasedText);
        assert.equal(releasedDoc.nodes.length, 0);
        assert.equal(releasedDoc.edges.length, 1);
        assert.equal(unknownProjectRequirement(releasedDoc), null, 'This version knows chunkedModel.');
        assert.throws(() => openInV1(releasedDoc), { message: `Edge “${chunkedModelSentinelName}” references a missing node.` });
        assert.throws(() => openInV2(releasedDoc), { message: `The relationship “${chunkedModelSentinelName}” references a missing node.` });
    }
});

test('encrypted form 3 header reveals no per-chunk fields, round-trips across Node and browser, fails on a changed byte, and is refused by name after the password', async (t) => {
    globalThis.window = {
        scrypt: {
            scrypt: async (password, salt, cost, blockSize, parallelization, length) =>
                new Uint8Array(scryptSync(password, salt, length, { N: cost, r: blockSize, p: parallelization, maxmem: 256 * 1024 * 1024 }))
        }
    };
    t.after(() => { delete globalThis.window; });
    const fireflyDoc = JSON.parse(await decodeProjectFile(await readFile(fireflyPath)));
    const { form3Limits } = modelLimitsFor(fireflyDoc, 4);
    const password = 'correct horse battery staple';
    const publicNotice = 'Ask the lab for the key.';
    const result = Buffer.from('encrypted result bytes');

    const form1Encrypted = await encodeProjectFile(fireflyDoc, { password, scryptCost: testScryptCost, publicNotice, result });
    const nodeEncrypted = await encodeProjectFile(fireflyDoc, {
        formLimits: form3Limits, password, scryptCost: testScryptCost, publicNotice, result
    });
    const browserEncrypted = await encodeProjectContent(fireflyDoc, {
        formLimits: form3Limits, password, scryptCost: testScryptCost, publicNotice, result
    });

    // B1: encrypted form-3 readable header carries no more fields than today's encrypted files.
    const form1HeaderKeys = Object.keys(containerParts(form1Encrypted).header).sort();
    for (const encryptedBytes of [nodeEncrypted, browserEncrypted]) {
        const { header } = containerParts(encryptedBytes);
        assert.equal(header.modelChunks, undefined);
        assert.equal(header.modelPreludeLength, undefined);
        assert.deepEqual(Object.keys(header).sort(), form1HeaderKeys);
    }

    assert.equal(inspectProjectFile(nodeEncrypted).encrypted, true);
    assert.equal(inspectProjectFile(nodeEncrypted).publicNotice, publicNotice);

    // Cross-open encrypted form 3 both ways.
    const nodeOpened = await decodeProjectBundle(nodeEncrypted, { password });
    const browserOpened = await decodeProjectContent(browserEncrypted, { password });
    const nodeOpenedBrowser = await decodeProjectBundle(Buffer.from(browserEncrypted), { password });
    const browserOpenedNode = await decodeProjectContent(new Uint8Array(nodeEncrypted), { password });
    for (const decoded of [nodeOpened, browserOpened, nodeOpenedBrowser, browserOpenedNode]) {
        assert.equal(decoded.form, 3);
        assert.deepEqual(decoded.document, fireflyDoc);
        assert.deepEqual(Buffer.from(decoded.result), result);
    }

    // Missing or wrong password.
    await assert.rejects(decodeProjectBundle(nodeEncrypted), (error) => error.code === 'PASSWORD_REQUIRED');
    await assert.rejects(decodeProjectBundle(nodeEncrypted, { password: 'wrong' }), (error) => error.code === 'DECRYPTION_FAILED');
    await assert.rejects(decodeProjectContent(browserEncrypted, { password: 'wrong' }), (error) => error.code === 'DECRYPTION_FAILED');

    // Changed byte in encrypted payload or near the encrypted chunk table fails authentication.
    const tamperedEncrypted = Buffer.from(nodeEncrypted);
    tamperedEncrypted[tamperedEncrypted.length - 1] ^= 1;
    await assert.rejects(decodeProjectBundle(tamperedEncrypted, { password }), (error) => error.code === 'DECRYPTION_FAILED');
    const tamperedChunkArea = Buffer.from(nodeEncrypted);
    const headerLen = tamperedChunkArea.readUInt32BE(6);
    tamperedChunkArea[10 + headerLen + 4] ^= 1;
    await assert.rejects(decodeProjectBundle(tamperedChunkArea, { password }), (error) => error.code === 'DECRYPTION_FAILED');
    const tamperedBrowser = new Uint8Array(browserEncrypted);
    tamperedBrowser[tamperedBrowser.length - 1] ^= 1;
    await assert.rejects(decodeProjectContent(tamperedBrowser, { password }), (error) => error.code === 'DECRYPTION_FAILED');

    // Unencrypted form 3 rejects damage in the zero byte, prelude, or any chunk.
    const plainForm3 = await encodeProjectFile(fireflyDoc, { formLimits: form3Limits });
    const { header } = containerParts(plainForm3);
    const payloadOffset = 10 + plainForm3.readUInt32BE(6);

    const badZero = Buffer.from(plainForm3);
    badZero[payloadOffset + header.modelPreludeLength] = 1;
    await assert.rejects(decodeProjectBundle(badZero), (error) => error.code === 'CORRUPT_PAYLOAD');
    await assert.rejects(decodeProjectContent(new Uint8Array(badZero)), (error) => error.code === 'CORRUPT_PAYLOAD');

    const badChunk = Buffer.from(plainForm3);
    badChunk[payloadOffset + header.modelPreludeLength + 2] ^= 0xff;
    await assert.rejects(decodeProjectBundle(badChunk), (error) => error.code === 'CORRUPT_PAYLOAD');
    await assert.rejects(decodeProjectContent(new Uint8Array(badChunk)), (error) => error.code === 'CORRUPT_PAYLOAD');

    const badPrelude = Buffer.from(plainForm3);
    badPrelude[payloadOffset + header.modelPreludeLength - 2] ^= 0xff;
    await assert.rejects(decodeProjectBundle(badPrelude), (error) => error.code === 'CORRUPT_PAYLOAD');

    // Both v1.4.15 and v2.3.5 released readers ask for the password, decrypt, stop at the zero byte, and refuse by sentinel name.
    for (const reader of [v1ReleasedProjectFile, v2ReleasedProjectFile]) {
        await assert.rejects(reader.decodeProjectFile(nodeEncrypted), (error) => error.code === 'PASSWORD_REQUIRED');
        const releasedDoc = JSON.parse(await reader.decodeProjectFile(nodeEncrypted, { password }));
        assert.throws(() => openInV1(releasedDoc), { message: `Edge “${chunkedModelSentinelName}” references a missing node.` });
        assert.throws(() => openInV2(releasedDoc), { message: `The relationship “${chunkedModelSentinelName}” references a missing node.` });
    }
});

test('run results are bit-identical for models saved in forms 1, 2 and 3 and reopened', async (t) => {
    const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
    const executable = await resolveEnginePath(engineOptions);
    if (!executable) {
        t.skip('No konjugateEngine binary available (set KONJUGATE_ENGINE_PATH).');
        return;
    }

    for (const modelPath of [fireflyPath, thermalPath]) {
        const originalDoc = JSON.parse(await decodeProjectFile(await readFile(modelPath)));
        const { indented, form2Limits, form3Limits } = modelLimitsFor(originalDoc, 3);
        const configuration = (originalDoc.runConfigurations ?? []).find((entry) => entry.id === originalDoc.activeRunConfigurationId)
            ?? originalDoc.runConfigurations?.[0]
            ?? { id: 1, name: 'Default', globalTimeStep: 0.01, outputInterval: 0.05 };

        const forms = [
            ['form 1 (Node)', await encodeProjectFile(indented)],
            ['form 2 (Node)', await encodeProjectFile(originalDoc, { formLimits: form2Limits })],
            ['form 3 (Node)', await encodeProjectFile(originalDoc, { formLimits: form3Limits })],
            ['form 2 (Browser)', await encodeProjectContent(indented, { formLimits: form2Limits })],
            ['form 3 (Browser)', await encodeProjectContent(originalDoc, { formLimits: form3Limits })]
        ];

        let baselineDigest = null;
        for (const [label, encoded] of forms) {
            const decoded = label.includes('Browser')
                ? await decodeProjectContent(encoded)
                : await decodeProjectBundle(encoded);
            const doc = decoded.document ?? JSON.parse(decoded.content);
            const runnable = JSON.stringify(stripEdgeGroups(executionProjectDocument(JSON.parse(contentForEngine(JSON.stringify(doc))))));
            const { available, result } = await runWithEngine(runnable, { ...configuration, targetTime: 2, pacing: { mode: 'fastest' } }, engineOptions);
            assert.equal(available, true);
            assert.ok(result.samples.length > 5, `${label}: expected simulation samples`);
            const digest = resultDigest(result);
            baselineDigest ??= digest;
            assert.equal(digest, baselineDigest, `${modelPath} (${label}) run result differed from form 1.`);
        }
    }
});

test('chunked header rejects tampering with chunk metadata or mismatched sha256', async () => {
    const fireflyDoc = JSON.parse(await decodeProjectFile(await readFile(fireflyPath)));
    const { form3Limits } = modelLimitsFor(fireflyDoc, 4);
    const encoded = await encodeProjectFile(fireflyDoc, { formLimits: form3Limits });
    const headerLength = encoded.readUInt32BE(6);
    const header = JSON.parse(encoded.subarray(10, 10 + headerLength).toString('utf8'));
    const payload = encoded.subarray(10 + headerLength);

    const badShaHeader = { ...header, modelChunks: header.modelChunks.map((chunk, i) => (i === 1 ? { ...chunk, sha256: sha256Hex(Buffer.from('wrong')) } : chunk)) };
    const rewrite = (newHeader) => {
        const headerBytes = Buffer.from(JSON.stringify(newHeader), 'utf8');
        const prefix = Buffer.alloc(10);
        prefix.write('KJTF');
        prefix[4] = 1;
        prefix[5] = 1;
        prefix.writeUInt32BE(headerBytes.length, 6);
        return Buffer.concat([prefix, headerBytes, payload]);
    };
    await assert.rejects(decodeProjectBundle(rewrite(badShaHeader)), (error) => error.code === 'CORRUPT_PAYLOAD');
    const missingCoreHeader = { ...header, modelChunks: header.modelChunks.slice(1) };
    await assert.rejects(decodeProjectBundle(rewrite(missingCoreHeader)), (error) => error.code === 'CORRUPT_PAYLOAD');
});

test('app open paths refuse form 3 with chunkedNotSupported (never too large or damaged), and production string saves stay form 1', async () => {
    const fireflyDoc = JSON.parse(await decodeProjectFile(await readFile(fireflyPath)));
    const { indented, form3Limits } = modelLimitsFor(fireflyDoc, 4);

    // S1: string input with production limits always writes form 1.
    const prodBytes = await encodeProjectFile(indented);
    const prodParts = containerParts(prodBytes);
    assert.equal(prodParts.header.modelChunks, undefined);
    assert.equal(prodParts.header.modelPreludeLength, undefined);

    // S2: form 3 decoded through the codec succeeds, while app open paths refuse it clearly.
    const form3Bytes = await encodeProjectFile(fireflyDoc, { formLimits: form3Limits });
    const bundle = await decodeProjectBundle(form3Bytes);
    assert.equal(bundle.form, 3);
    assert.throws(
        () => requireAppBundleContent(bundle, (key, values, code) => new ProjectFileError(key, values, code)),
        (error) => error.code === 'CHUNKED_NOT_SUPPORTED' && error.key === 'projectFile.chunkedNotSupported'
            && /chunked/i.test(error.message) && !/too large|damaged/i.test(error.message)
    );
    const browserBundle = await decodeProjectContent(new Uint8Array(form3Bytes));
    assert.throws(
        () => requireAppBundleContent(browserBundle, (key, values, code) => new BrowserProjectFileError(key, values, code)),
        (error) => error.code === 'CHUNKED_NOT_SUPPORTED' && error.key === 'projectFile.chunkedNotSupported'
    );
});

test('guarded stringify, byte-sized chunking, and chunked top-level arrays work without raw RangeError or TypeError', async () => {
    // S3a: byte-sized chunking splits two large nodes (300 chars each, chunkBytes 400, chunkTextLimit 450) deterministically into separate chunks.
    const bigNodeA = { id: 1, name: 'A', blob: 'a'.repeat(280) };
    const bigNodeB = { id: 2, name: 'B', blob: 'b'.repeat(280) };
    const sizedDoc = { format: 'konjugate', version: 1, nodes: [bigNodeA, bigNodeB], edges: [] };
    const sizedLimits = { indented: 100, compact: 100, chunkBytes: 400, chunkTextLimit: 450 };
    const sizedNode = await encodeProjectFile(sizedDoc, { formLimits: sizedLimits });
    const sizedBrowser = await encodeProjectContent(sizedDoc, { formLimits: sizedLimits });
    assert.equal(containerParts(sizedNode).header.modelChunks.filter((c) => c.kind === 'nodes').length, 2);
    assert.deepEqual((await decodeProjectBundle(sizedNode)).document, sizedDoc);
    assert.deepEqual((await decodeProjectContent(sizedBrowser)).document, sizedDoc);

    // S3b: single node or core exceeding chunkTextLimit refuses with projectFile.tooLargeToSave (never raw RangeError).
    const oversizeNodeDoc = { format: 'konjugate', version: 1, nodes: [{ id: 1, blob: 'x'.repeat(500) }], edges: [] };
    await assert.rejects(
        encodeProjectFile(oversizeNodeDoc, { formLimits: sizedLimits }),
        (error) => error instanceof ProjectFileError && error.code === 'TOO_LARGE' && error.key === 'projectFile.tooLargeToSave'
    );
    await assert.rejects(
        encodeProjectContent(oversizeNodeDoc, { formLimits: sizedLimits }),
        (error) => error instanceof BrowserProjectFileError && error.code === 'TOO_LARGE' && error.key === 'projectFile.tooLargeToSave'
    );
    const oversizeCoreDoc = { format: 'konjugate', version: 1, nodes: [], edges: [], note: 'y'.repeat(500) };
    await assert.rejects(
        encodeProjectFile(oversizeCoreDoc, { formLimits: sizedLimits }),
        (error) => error instanceof ProjectFileError && error.code === 'TOO_LARGE' && error.key === 'projectFile.tooLargeToSave'
    );

    // S3c: unstringifiable core/chunk fields (BigInt -> TypeError from JSON.stringify) never escape raw.
    const badCoreDoc = { format: 'konjugate', version: 1, nodes: [], edges: [], bad: 1n };
    await assert.rejects(
        encodeProjectFile(badCoreDoc, { formLimits: sizedLimits }),
        (error) => error instanceof ProjectFileError && error.code === 'CORRUPT_PAYLOAD'
    );
    await assert.rejects(
        encodeProjectContent(badCoreDoc, { formLimits: sizedLimits }),
        (error) => error instanceof BrowserProjectFileError && error.code === 'CORRUPT_PAYLOAD'
    );

    // S3d: relationshipArrays, subsystemDefinitions, and resultComponents are chunked too and round-trip identically.
    const richDoc = {
        format: 'konjugate',
        version: 1,
        nodes: [{ id: 1 }, { id: 2 }],
        edges: [{ id: 3 }, { id: 4 }],
        relationshipArrays: [{ id: 10 }, { id: 11 }],
        subsystemDefinitions: [{ id: 20 }, { id: 21 }],
        resultComponents: [{ id: 30 }, { id: 31 }]
    };
    const richLimits = { indented: 50, compact: 50, chunkSize: 1 };
    const richNode = await encodeProjectFile(richDoc, { formLimits: richLimits });
    const richBrowser = await encodeProjectContent(richDoc, { formLimits: richLimits });
    const kinds = containerParts(richNode).header.modelChunks.map((entry) => entry.kind);
    assert.deepEqual(kinds, [
        'core',
        'nodes', 'nodes',
        'edges', 'edges',
        'relationshipArrays', 'relationshipArrays',
        'subsystemDefinitions', 'subsystemDefinitions',
        'resultComponents', 'resultComponents'
    ]);
    assert.deepEqual((await decodeProjectBundle(richNode)).document, richDoc);
    assert.deepEqual((await decodeProjectContent(richBrowser)).document, richDoc);
});

test('a model past the 64 KiB unencrypted header fails save with tooLargeToSave (never headerDamaged), and succeeds when encrypted', async (t) => {
    globalThis.window = {
        scrypt: {
            scrypt: async (password, salt, cost, blockSize, parallelization, length) =>
                new Uint8Array(scryptSync(password, salt, length, { N: cost, r: blockSize, p: parallelization, maxmem: 256 * 1024 * 1024 }))
        }
    };
    t.after(() => { delete globalThis.window; });
    const manyEdgesDoc = {
        format: 'konjugate',
        version: 1,
        nodes: [{ id: 1 }],
        edges: Array.from({ length: 650 }, (_, index) => ({ id: index + 2 }))
    };
    const limits = { indented: 100, compact: 100, chunkSize: 1 };

    await assert.rejects(
        encodeProjectFile(manyEdgesDoc, { formLimits: limits }),
        (error) => error instanceof ProjectFileError && error.code === 'TOO_LARGE' && error.key === 'projectFile.tooLargeToSave'
            && error.values.nodes === 1 && error.values.relationships === 650
    );
    await assert.rejects(
        encodeProjectContent(manyEdgesDoc, { formLimits: limits }),
        (error) => error instanceof BrowserProjectFileError && error.code === 'TOO_LARGE' && error.key === 'projectFile.tooLargeToSave'
            && error.values.nodes === 1 && error.values.relationships === 650
    );

    // With a password, the chunk table moves inside the encrypted plaintext, so the cleartext header stays small and saves cleanly.
    const encrypted = await encodeProjectFile(manyEdgesDoc, { formLimits: limits, password: 'pw', scryptCost: testScryptCost });
    assert.deepEqual((await decodeProjectBundle(encrypted, { password: 'pw' })).document, manyEdgesDoc);
});

test('an unknown chunk kind declared in the prelude requires is refused by name, never as damaged', async () => {
    const prelude = gzipSync(Buffer.from(JSON.stringify({
        format: 'konjugate',
        version: 1,
        requires: [chunkedModelRequirement, 'futureChunkField'],
        nodes: [],
        edges: [sentinelEdge({ id: 1, name: chunkedModelSentinelName, requirement: chunkedModelRequirement })]
    })), { level: 6 });
    const core = gzipSync(Buffer.from(JSON.stringify({ format: 'konjugate', version: 1, nodes: [], edges: [] })), { level: 6 });
    const futureChunk = gzipSync(Buffer.from(JSON.stringify([{ id: 1 }])), { level: 6 });
    const modelPayload = Buffer.concat([prelude, Buffer.from([0]), core, futureChunk]);
    const header = Buffer.from(JSON.stringify({
        compression: 'gzip',
        modelPayloadLength: modelPayload.length,
        resultPayloadLength: 0,
        modelPreludeLength: prelude.length,
        modelChunks: [
            { kind: 'core', length: core.length, sha256: sha256Hex(core) },
            { kind: 'futureChunkField', length: futureChunk.length, sha256: sha256Hex(futureChunk) }
        ]
    }), 'utf8');
    const prefix = Buffer.alloc(10);
    prefix.write('KJTF');
    prefix[4] = 1;
    prefix[5] = 1;
    prefix.writeUInt32BE(header.length, 6);
    const bytes = Buffer.concat([prefix, header, modelPayload]);

    const expectedMessage = englishText('projectFile.document.unknownRequirement', { feature: 'futureChunkField' });
    await assert.rejects(
        decodeProjectBundle(bytes),
        (error) => error.key === 'projectFile.document.unknownRequirement' && error.message === expectedMessage
    );
    await assert.rejects(
        decodeProjectContent(new Uint8Array(bytes)),
        (error) => error.key === 'projectFile.document.unknownRequirement' && error.message === expectedMessage
    );
});

test('benchmarks/largeModels/step.mjs save deep-compares the reopened document on a small model', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'konjugate-step-'));
    const stepScript = join(root, 'benchmarks', 'largeModels', 'step.mjs');
    const exec = promisify(execFile);
    try {
        await exec(process.execPath, [stepScript, 'make', 'allToAllArray', '12', '1', dir]);
        const { stdout: openOut } = await exec(process.execPath, [stepScript, 'open', dir]);
        assert.equal(JSON.parse(openOut).relationships, 66);
        const { stdout: saveOut } = await exec(process.execPath, [stepScript, 'save', dir]);
        assert.ok(JSON.parse(saveOut).fileBytes > 0);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('encodeEngineInput writes uncompressed modelChunks from formLimits or pre-chunked payloads', async () => {
    const { encodeEngineInput } = await import('../src/projectFile.mjs');
    const model = {
        format: 'konjugate',
        version: 1,
        nodes: [
            { id: 1, name: 'A', states: [] },
            { id: 2, name: 'B', states: [] }
        ],
        edges: []
    };
    const chunked = await encodeEngineInput(model, { formLimits: { indented: 60, compact: 60, chunkBytes: 128, chunkSize: 1 } });
    assert.equal(chunked[5] & 1, 0);
    const headerLength = chunked.readUInt32BE(6);
    const header = JSON.parse(chunked.subarray(10, 10 + headerLength).toString('utf8'));
    assert.equal(header.compression, 'none');
    assert.equal(header.modelPreludeLength, undefined);
    assert.deepEqual(header.modelChunks.map((entry) => entry.kind), ['core', 'nodes', 'nodes']);
    let cursor = 10 + headerLength;
    const decodedCore = JSON.parse(chunked.subarray(cursor, cursor + header.modelChunks[0].length).toString('utf8'));
    assert.deepEqual(decodedCore.nodes, []);
    cursor += header.modelChunks[0].length;
    const nodeChunk1 = JSON.parse(chunked.subarray(cursor, cursor + header.modelChunks[1].length).toString('utf8'));
    assert.deepEqual(nodeChunk1, [model.nodes[0]]);

    const preChunked = await encodeEngineInput({
        core: { format: 'konjugate', version: 1, nodes: [], edges: [] },
        chunks: [{ kind: 'nodes', json: JSON.stringify(model.nodes) }]
    });
    const preHeaderLength = preChunked.readUInt32BE(6);
    const preHeader = JSON.parse(preChunked.subarray(10, 10 + preHeaderLength).toString('utf8'));
    assert.equal(preHeader.compression, 'none');
    assert.deepEqual(preHeader.modelChunks.map((entry) => entry.kind), ['core', 'nodes']);
});

test('a model handed over in chunks is counted from its chunks: arrays as they are, and JSON text or bytes by their top-level items', async () => {
    assert.equal(chunkItemCount('[]'), 0);
    assert.equal(chunkItemCount(' [ ] '), 0);
    assert.equal(chunkItemCount('[{"name":"a, [b]","list":[1,2,{"c":"\\""}]},{}]'), 2);
    assert.equal(chunkItemCount(new TextEncoder().encode('[1,"]",3]')), 3);
    assert.equal(chunkItemCount([{}, {}, {}, {}]), 4);
    const createError = (key) => new Error(key);
    const { counts, form } = await encodeModelSection({
        core: { format: 'konjugate', version: 1, nodes: [{ id: 1 }], edges: [] },
        chunks: [
            { kind: 'nodes', json: '[{"id":2,"name":"a,b"},{"id":3}]' },
            { kind: 'nodes', bytes: new TextEncoder().encode('[{"id":4}]') },
            { kind: 'edges', json: '[{"id":10},{"id":11},{"id":12}]' },
            { kind: 'relationshipArrays', json: '[{"id":20}]' }
        ]
    }, { compressed: false, createError });
    assert.equal(form, 3);
    assert.deepEqual(counts, { nodes: 4, relationships: 3 });
});
