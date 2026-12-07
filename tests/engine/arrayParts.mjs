/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract (docs/proposals/largerProjects.md, recommendation r6): parts of relationship-array members are recorded on request
// above a threshold of 10,000 parts, and the result's metadata says which arrays' parts were left out.
//   - At or below 10,000 parts: all parts recorded, identical to the expanded model's parts and with no omittedArrayParts.
//   - Above 10,000 parts, recordArrayParts off (default): array members' parts left out, ordinary relationships' and nodes'
//     own parts still recorded, omittedArrayParts names the omitted arrays, and states/samples are bit-identical to the run
//     with parts recorded.
//   - Above 10,000 parts, recordArrayParts on: all parts recorded, matching the expanded model's parts to the bit, no omittedArrayParts.
//   - Readers: this version's readers (decodeResultFile, decodeResultColumns, forEachResultBatch, openIndexedResult,
//     openGrowingResult) and v1.4.15's readers open and play results without parts.
//
//   node tests/engine/arrayParts.mjs <konjugateEngine> [<mainKonjugateEngine>]

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultColumns, decodeResultFile, decodeResultHeaderPayload, decodeResultIndexPayload, forEachResultBatch } from '../../src/engineProtocol.mjs';
import { openGrowingResult } from '../../src/growingResultReader.mjs';
import { openIndexedResult } from '../../src/indexedResultReader.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { expandRelationshipArrays, packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { decodeResultFile as decodeResultV1415 } from '../fixtures/olderVersions/v1.4.15/readers/engineProtocol.mjs';
import { openIndexedResult as openIndexedV1415 } from '../fixtures/olderVersions/v1.4.15/readers/indexedResultReader.mjs';
import { conductionGroup } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const mainExecutable = process.argv[3] ?? null;

function execute(args, engine = executable) {
    return new Promise((resolve, reject) => {
        const child = spawn(engine, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// Builds a lightweight model with one or more equation-array entries across `nodeCount` nodes (ordered pairs),
// optionally adding an ordinary equation relationship and a reset-only array.
function equationArrayModel({
    nodeCount,
    pairCount,
    arrays = [{ id: 90000, name: 'Conduction', pairCount, memberFirst: 100000 }],
    includeOrdinary = false,
    includeResetArray = false
}) {
    const nodes = Array.from({ length: nodeCount }, (_, index) => {
        const id = 100 + 10 * index;
        const stateId = id + 1;
        return {
            id, name: `Body ${index + 1}`, type: 'Body', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [index, 0, 0],
            states: [{ id: stateId, name: 'Temperature', symbol: 'temperature', initialValue: 20 + (index % 5), unit: 'K' }],
            sourceTerms: includeOrdinary && index === 0 ? [{
                id: 50, state: 'temperature', expression: '-0.1\\cdot\\mathrm{temperature}',
                expressionModel: {
                    latex: '-0.1\\cdot\\mathrm{temperature}', output: { stateId },
                    bindings: [{ kind: 'state', nodeId: id, stateId, symbol: 'temperature' }],
                    mathJson: ['Multiply', -0.1, 'temperature']
                },
                parameters: []
            }] : [],
            appearance: { type: 'primitive', shape: 'sphere', color: '#d06040' }
        };
    });
    const maxPairs = Math.max(...arrays.map((entry) => entry.pairCount));
    const allPairs = [];
    for (let i = 0; i < nodeCount && allPairs.length < maxPairs; i += 1) {
        for (let j = 0; j < nodeCount && allPairs.length < maxPairs; j += 1) {
            if (i !== j) allPairs.push([nodes[i].id, nodes[j].id]);
        }
    }
    assert.equal(allPairs.length, maxPairs);
    const equationDefinition = {
        source: { nodeId: 'source', stateId: 'source.temperature' },
        target: { nodeId: 'target', stateId: 'target.temperature' },
        directionality: 'directed',
        enabled: true,
        equation: '0.01\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})',
        equationModel: {
            latex: '0.01\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})',
            output: { role: 'target', stateId: 'target.temperature' },
            bindings: [
                { kind: 'state', role: 'source', nodeId: 'source', stateId: 'source.temperature', symbol: 'sourceTemperature' },
                { kind: 'state', role: 'target', nodeId: 'target', stateId: 'target.temperature', symbol: 'targetTemperature' }
            ],
            mathJson: ['Multiply', 0.01, ['Add', 'sourceTemperature', ['Negate', 'targetTemperature']]]
        },
        parameters: [],
        appearance: { color: '#2fb8a4', offset: 0, waypoints: [] }
    };
    const relationshipArrays = arrays.map((entry) => ({
        id: entry.id,
        name: entry.name,
        members: { pattern: 'pairs', pairs: allPairs.slice(0, entry.pairCount) },
        memberIds: { first: entry.memberFirst, step: 10 },
        definition: structuredClone(equationDefinition)
    }));
    if (includeResetArray) {
        relationshipArrays.push({
            id: 90001,
            name: 'Pulses',
            members: { pattern: 'pairs', pairs: [[nodes[0].id, nodes[1].id]] },
            memberIds: { first: 500000, step: 10 },
            definition: {
                source: { nodeId: 'source', stateId: 'source.temperature' },
                target: { nodeId: 'target', stateId: 'target.temperature' },
                directionality: 'directed',
                enabled: true,
                parameters: [],
                resets: [{
                    id: 'member+1',
                    role: 'target',
                    stateId: 'target.temperature',
                    when: { latex: '\\mathrm{sourceTemperature} > 1000', mathJson: ['Greater', 'sourceTemperature', 1000] },
                    value: { latex: '\\mathrm{targetTemperature}', mathJson: 'targetTemperature' },
                    bindings: [
                        { kind: 'state', role: 'source', nodeId: 'source', stateId: 'source.temperature', symbol: 'sourceTemperature' },
                        { kind: 'state', role: 'target', nodeId: 'target', stateId: 'target.temperature', symbol: 'targetTemperature' }
                    ]
                }],
                appearance: { color: '#d9b43c', offset: 0, waypoints: [] }
            }
        });
    }
    const edges = [{
        id: 999999,
        name: 'Needs a newer Konjugate (2.4 or later): relationship arrays',
        sentinel: 'relationshipArrays',
        source: { nodeId: 0, stateId: 0 },
        target: { nodeId: 0, stateId: 0 }
    }];
    if (includeOrdinary) {
        edges.push({
            id: 888,
            name: 'Ordinary link',
            source: { nodeId: nodes[0].id, stateId: nodes[0].states[0].id },
            target: { nodeId: nodes[1].id, stateId: nodes[1].states[0].id },
            directionality: 'directed',
            enabled: true,
            equation: '0.2\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})',
            equationModel: {
                latex: '0.2\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})',
                output: { role: 'target', stateId: nodes[1].states[0].id },
                bindings: [
                    { kind: 'state', role: 'source', nodeId: nodes[0].id, stateId: nodes[0].states[0].id, symbol: 'sourceTemperature' },
                    { kind: 'state', role: 'target', nodeId: nodes[1].id, stateId: nodes[1].states[0].id, symbol: 'targetTemperature' }
                ],
                mathJson: ['Multiply', 0.2, ['Add', 'sourceTemperature', ['Negate', 'targetTemperature']]]
            },
            parameters: [],
            appearance: { color: '#4080d0', offset: 0, waypoints: [] }
        });
    }
    return {
        format: 'konjugate',
        version: 1,
        requires: ['resets', 'relationshipArrays'],
        metadata: { units: 'SI' },
        runConfigurations: [{ id: 5, name: 'Default', globalTimeStep: 0.05, outputInterval: 0.05 }],
        activeRunConfigurationId: 5,
        nodes,
        edges,
        relationshipArrays,
        subsystems: [],
        edgeGroups: []
    };
}

function stateDigest(result) {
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

function partsDigest(result) {
    const hash = createHash('sha256');
    hash.update(JSON.stringify(result.parts ?? []));
    for (const sample of result.samples) {
        hash.update(new Uint8Array(new Float64Array(sample.parts ?? []).buffer));
    }
    return hash.digest('hex');
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateArrayParts-'));
let counter = 0;
async function runModel(document, config, engine = executable, { decode = true } = {}) {
    const modelPath = join(directory, `model${counter}.kjt`);
    const cfgPath = join(directory, `cfg${counter}.json`);
    const outPath = join(directory, `out${counter}.kjr`);
    counter += 1;
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(cfgPath, JSON.stringify({ name: 'test', ...config }));
    const { code, diagnostics } = await execute(['run', modelPath, '--configuration', cfgPath, '--output', outPath], engine);
    assert.equal(code, 0, `Engine run failed: ${diagnostics}`);
    const bytes = await readFile(outPath);
    return { outPath, bytes, decoded: decode ? decodeResultFile(bytes, { checkpoints: 'all' }) : null };
}

try {
    // 1. Optional byte-for-byte sample-batch / header comparison against main's engine on bundled examples.
    if (mainExecutable) {
        const cfgPath = join(directory, 'main-compare.json');
        await writeFile(cfgPath, JSON.stringify({ name: 'compare', targetTime: 2, globalTimeStep: 0.01, outputInterval: 0.05 }));
        for (const example of ['examples/articulatedRoboticArm.kjt', 'examples/batteryPoweredJoint.kjt', 'examples/papers/fireflySynchrony.kjt']) {
            const outSlim = join(directory, `slim-${counter}.kjr`);
            const outMain = join(directory, `main-${counter}.kjr`);
            counter += 1;
            const resSlim = await execute(['run', example, '--configuration', cfgPath, '--output', outSlim], executable);
            const resMain = await execute(['run', example, '--configuration', cfgPath, '--output', outMain], mainExecutable);
            assert.equal(resSlim.code, 0);
            assert.equal(resMain.code, 0);
            const bytesSlim = await readFile(outSlim);
            const bytesMain = await readFile(outMain);
            const readSections = (bytes) => {
                const headerLength = bytes.readUInt32BE(4);
                const indexLength = bytes.readUInt32BE(bytes.length - 8);
                const indexStart = bytes.length - 8 - indexLength;
                return {
                    header: decodeResultHeaderPayload(bytes.subarray(8, 8 + headerLength)),
                    index: decodeResultIndexPayload(bytes.subarray(indexStart, bytes.length - 8))
                };
            };
            const sectionsSlim = readSections(bytesSlim);
            const sectionsMain = readSections(bytesMain);
            const { execution: _e1, ...metaSlim } = sectionsSlim.header.metadata;
            const { execution: _e2, ...metaMain } = sectionsMain.header.metadata;
            assert.deepEqual(metaSlim, metaMain, `${example}: metadata differs from main`);
            assert.deepEqual(sectionsSlim.header.parts, sectionsMain.header.parts, `${example}: part_table differs`);
            assert.deepEqual(sectionsSlim.header.stateIds, sectionsMain.header.stateIds, `${example}: state_table differs`);
            assert.equal(sectionsSlim.index.batches.length, sectionsMain.index.batches.length);
            for (let i = 0; i < sectionsSlim.index.batches.length; i += 1) {
                const a = sectionsSlim.index.batches[i];
                const b = sectionsMain.index.batches[i];
                assert.ok(bytesSlim.subarray(a.offset, a.offset + 4 + a.length).equals(bytesMain.subarray(b.offset, b.offset + 4 + b.length)),
                    `${example}: SampleBatch ${i} bytes differ from main`);
            }
        }
        console.log('✓ bundled examples match main engine batch bytes and part_table identically');
    }

    // 2. Under and at threshold (<= 10,000 parts): parts recorded identically to expanded model, no omittedArrayParts.
    {
        const { arrayed, flat } = conductionGroup();
        const packed = packRelationshipArrays(arrayed);
        const cfg = { globalTimeStep: 0.01, outputInterval: 0.05, targetTime: 0.5, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } };
        const fromArray = await runModel(packed, cfg);
        const fromExpanded = await runModel(flat, cfg);
        assert.equal(fromArray.decoded.omittedArrayParts, undefined);
        assert.equal(fromArray.decoded.parts.length, 25);
        assert.equal(stateDigest(fromArray.decoded), stateDigest(fromExpanded.decoded));
        assert.equal(partsDigest(fromArray.decoded), partsDigest(fromExpanded.decoded), 'Under threshold: parts differ from expanded model.');

        const atLimit = equationArrayModel({ nodeCount: 101, pairCount: 10000 });
        const atLimitRun = await runModel(atLimit, { globalTimeStep: 0.05, outputInterval: 0.05, targetTime: 0.1 });
        assert.equal(atLimitRun.decoded.omittedArrayParts, undefined, 'At exactly 10,000 parts, nothing should be omitted.');
        assert.equal(atLimitRun.decoded.parts.length, 10000);
        console.log('✓ array models under and at 10,000 parts record all parts identically to expanded model');
    }

    // 3. Over threshold (> 10,000 parts): parts omitted by default, ordinary parts kept, metadata names omitted array,
    //    states/samples bit-identical, and recordArrayParts: true records parts matching expanded model.
    {
        const overWithOrdinary = equationArrayModel({ nodeCount: 101, pairCount: 10001, includeOrdinary: true, includeResetArray: true });
        const expanded = expandRelationshipArrays(structuredClone(overWithOrdinary));
        const cfgBase = { globalTimeStep: 0.05, outputInterval: 0.05, targetTime: 0.1 };

        const omittedRun = await runModel(overWithOrdinary, cfgBase);
        const recordedRun = await runModel(overWithOrdinary, { ...cfgBase, recordArrayParts: true });
        const expandedRun = await runModel(expanded, cfgBase);

        assert.deepEqual(omittedRun.decoded.omittedArrayParts, [{ id: 90000, name: 'Conduction' }],
            'Metadata must list only the array whose parts were omitted (not the reset-only array).');
        assert.equal(omittedRun.decoded.parts.length, 2, 'Ordinary source term + ordinary edge parts must still be recorded.');
        assert.deepEqual(omittedRun.decoded.parts.map((part) => part.sourceId).sort((a, b) => a - b), [50, 888]);
        assert.equal(stateDigest(omittedRun.decoded), stateDigest(recordedRun.decoded), 'States/samples must be bit-identical when array parts are omitted.');
        assert.equal(stateDigest(recordedRun.decoded), stateDigest(expandedRun.decoded));

        assert.equal(recordedRun.decoded.omittedArrayParts, undefined, 'omittedArrayParts must be absent when recordArrayParts is true.');
        assert.equal(recordedRun.decoded.parts.length, 10003);
        assert.equal(partsDigest(recordedRun.decoded), partsDigest(expandedRun.decoded), 'With recordArrayParts: true, parts must match expanded model to the bit.');

        // Model with ONLY an over-threshold array (no ordinary parts at all -> empty part_table, no part_values).
        const onlyArray = equationArrayModel({ nodeCount: 101, pairCount: 10001 });
        const onlyArrayOmitted = await runModel(onlyArray, cfgBase);
        assert.deepEqual(onlyArrayOmitted.decoded.omittedArrayParts, [{ id: 90000, name: 'Conduction' }]);
        assert.equal(onlyArrayOmitted.decoded.parts, undefined, 'Result with no recorded parts omits parts.');
        assert.equal(onlyArrayOmitted.decoded.samples[0].parts, undefined);

        // Growing result (KJR 3) over threshold also omits array parts and records omittedArrayParts.
        const growingOmitted = await runModel(onlyArray, { ...cfgBase, resultVersion: 3 }, executable, { decode: false });
        const growingReader = await openGrowingResult(growingOmitted.outPath);
        try {
            assert.deepEqual(growingReader.metadata.omittedArrayParts, [{ id: 90000, name: 'Conduction' }]);
            assert.equal(growingReader.metadata.parts, undefined);
            const samples = await growingReader.readSamples();
            assert.equal(samples.length, 3);
            assert.equal(samples[0].parts, undefined);
            const series = await growingReader.readSeries([101]);
            assert.equal(series[0].samples.length, 3);
        } finally {
            await growingReader.close();
        }

        // 4. Readers: current readers and v1.4.15 readers open and play the result without parts.
        const columns = decodeResultColumns(onlyArrayOmitted.bytes, { checkpoints: 'all' });
        assert.deepEqual(columns.omittedArrayParts, [{ id: 90000, name: 'Conduction' }]);
        assert.equal(columns.parts, undefined);
        assert.equal(columns.times.length, 3);

        let batchSamples = 0;
        const batchMeta = forEachResultBatch(onlyArrayOmitted.bytes, ({ times, partCount }) => {
            batchSamples += times.length;
            assert.equal(partCount, 0);
        });
        assert.equal(batchSamples, 3);
        assert.deepEqual(batchMeta.omittedArrayParts, [{ id: 90000, name: 'Conduction' }]);

        const indexed = await openIndexedResult(onlyArrayOmitted.outPath);
        try {
            assert.deepEqual(indexed.metadata.omittedArrayParts, [{ id: 90000, name: 'Conduction' }]);
            assert.equal(indexed.metadata.parts, undefined);
            const samples = await indexed.readSamples();
            assert.equal(samples.length, 3);
            const nearest = await indexed.readNearestSample(0.05);
            assert.equal(nearest.time, 0.05);
            const checkpoint = await indexed.readCheckpoint(0.05);
            assert.equal(checkpoint.time, 0.05);
        } finally {
            await indexed.close();
        }

        const v1415Decoded = decodeResultV1415(onlyArrayOmitted.bytes);
        assert.equal(v1415Decoded.samples.length, 3);
        assert.equal(v1415Decoded.checkpoints.length, 3);
        const v1415Indexed = await openIndexedV1415(onlyArrayOmitted.outPath);
        try {
            const samples = await v1415Indexed.readSamples();
            assert.equal(samples.length, 3);
            const nearest = await v1415Indexed.readNearestSample(0.05);
            assert.equal(nearest.time, 0.05);
            assert.equal(v1415Indexed.metadata.checkpoints.length, 3);
        } finally {
            await v1415Indexed.close();
        }
        console.log('✓ over-threshold array omits parts, reports omittedArrayParts, matches states/expanded parts, and plays in current and v1.4.15 readers');

        // 5. Mixed sizes (S1): largest-first eviction keeps smaller arrays under 10,000 parts recorded, matching the expanded model.
        const hugePlusSmall = equationArrayModel({
            nodeCount: 101,
            arrays: [
                { id: 90000, name: 'Huge', pairCount: 10001, memberFirst: 100000 },
                { id: 90002, name: 'Small', pairCount: 12, memberFirst: 700000 }
            ]
        });
        const hugePlusSmallOmitted = await runModel(hugePlusSmall, cfgBase);
        const hugePlusSmallExpanded = await runModel(expandRelationshipArrays(structuredClone(hugePlusSmall)), cfgBase);
        assert.deepEqual(hugePlusSmallOmitted.decoded.omittedArrayParts, [{ id: 90000, name: 'Huge' }]);
        assert.equal(hugePlusSmallOmitted.decoded.parts.length, 12, 'The 12-member array must still be recorded when Huge is left out.');
        const smallIndexesInExpanded = hugePlusSmallOmitted.decoded.parts.map((part) => (
            hugePlusSmallExpanded.decoded.parts.findIndex((candidate) => (
                candidate.sourceId === part.sourceId && candidate.stateId === part.stateId && candidate.negated === part.negated
            ))
        ));
        assert.ok(smallIndexesInExpanded.every((index) => index >= 0));
        for (let s = 0; s < hugePlusSmallOmitted.decoded.samples.length; s += 1) {
            const actual = hugePlusSmallOmitted.decoded.samples[s].parts;
            const expected = smallIndexesInExpanded.map((index) => hugePlusSmallExpanded.decoded.samples[s].parts[index]);
            assert.deepEqual(actual, expected, `Sample ${s}: small array parts must equal the expanded model's parts.`);
        }

        // Deterministic tie-break on equal-sized arrays: id 90000 is dropped before id 90002, leaving 6,000 + 12 <= 10,000 recorded.
        const tiedArrays = equationArrayModel({
            nodeCount: 80,
            arrays: [
                { id: 90002, name: 'Second', pairCount: 6000, memberFirst: 300000 },
                { id: 90000, name: 'First', pairCount: 6000, memberFirst: 100000 },
                { id: 90004, name: 'Tiny', pairCount: 12, memberFirst: 700000 }
            ]
        });
        const tiedOmitted = await runModel(tiedArrays, cfgBase);
        assert.deepEqual(tiedOmitted.decoded.omittedArrayParts, [{ id: 90000, name: 'First' }]);
        assert.equal(tiedOmitted.decoded.parts.length, 6012);
        console.log('✓ largest-first eviction keeps small arrays recorded identically to expanded model, breaking ties by id');

        // 6. Continuation (N4): continuing a run inherits the continued run's array-part setting even if the new config differs.
        const contStartOff = hugePlusSmallOmitted;
        const contEndTryOn = await runModel(hugePlusSmall, {
            ...cfgBase,
            targetTime: 0.2,
            recordArrayParts: true,
            startCheckpoint: contStartOff.decoded.checkpoints.at(-1),
            continuesResult: contStartOff.outPath
        });
        assert.deepEqual(contEndTryOn.decoded.omittedArrayParts, [{ id: 90000, name: 'Huge' }],
            'Continuing an omitted run keeps omitting Huge even when recordArrayParts: true is requested.');
        assert.equal(contEndTryOn.decoded.parts.length, 12);
        assert.ok(contEndTryOn.decoded.samples.every((sample) => sample.parts.length === 12 && sample.parts.every(Number.isFinite)));

        const contStartOn = await runModel(hugePlusSmall, { ...cfgBase, recordArrayParts: true });
        const contEndTryOff = await runModel(hugePlusSmall, {
            ...cfgBase,
            targetTime: 0.2,
            recordArrayParts: false,
            startCheckpoint: contStartOn.decoded.checkpoints.at(-1),
            continuesResult: contStartOn.outPath
        });
        const fullRecorded = await runModel(hugePlusSmall, { ...cfgBase, targetTime: 0.2, recordArrayParts: true });
        assert.equal(contEndTryOff.decoded.omittedArrayParts, undefined,
            'Continuing a recorded run keeps recording all parts even when recordArrayParts: false is passed.');
        assert.equal(contEndTryOff.decoded.parts.length, 10013);
        assert.equal(partsDigest(contEndTryOff.decoded), partsDigest(fullRecorded.decoded));

        // Same continuation check when the continued result is KJR 3 (growing).
        const growingOn = await runModel(hugePlusSmall, { ...cfgBase, recordArrayParts: true, resultVersion: 3 }, executable, { decode: false });
        const growingReaderOn = await openGrowingResult(growingOn.outPath);
        let growingLastCkpt;
        try {
            const checkpoints = [];
            for (const sample of await growingReaderOn.readSamples()) checkpoints.push(await growingReaderOn.readCheckpoint(sample.time));
            growingLastCkpt = checkpoints.at(-1);
        } finally {
            await growingReaderOn.close();
        }
        const continuedFromGrowing = await runModel(hugePlusSmall, {
            ...cfgBase,
            targetTime: 0.2,
            recordArrayParts: false,
            resultVersion: 3,
            startCheckpoint: growingLastCkpt,
            continuesResult: growingOn.outPath
        }, executable, { decode: false });
        const continuedGrowingReader = await openGrowingResult(continuedFromGrowing.outPath);
        try {
            assert.equal(continuedGrowingReader.metadata.omittedArrayParts, undefined);
            assert.equal(continuedGrowingReader.metadata.parts.length, 10013);
            const samples = await continuedGrowingReader.readSamples();
            assert.equal(samples.length, 5);
            assert.ok(samples.every((sample) => sample.parts.length === 10013 && sample.parts.every(Number.isFinite)));
        } finally {
            await continuedGrowingReader.close();
        }
        console.log('✓ continued runs inherit the array-part recording setting of the run they continue');
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
