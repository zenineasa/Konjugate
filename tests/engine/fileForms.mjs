/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { startEngineRun, validateWithEngine } from '../../src/engineAdapter.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';
import { chunkedModelRequirement, chunkedModelSentinelName } from '../../src/projectFileForms.mjs';
import { sentinelEdge } from '../../src/projectRequirements.mjs';
import { decodeInspectionReport, decodeValidationReport } from '../../src/reportProtocol.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function sha256Hex(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function doubleBits(value) {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, false);
    return view.getBigUint64(0, false);
}

function runCli(args, environment = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { env: { ...process.env, ...environment }, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, stdout, stderr }));
    });
}

function buildContainer({ flags = 1, header, modelPayload }) {
    const headerBuffer = Buffer.from(JSON.stringify(header), 'utf8');
    const prefix = Buffer.alloc(10);
    prefix.write('KJTF');
    prefix[4] = 1;
    prefix[5] = flags;
    prefix.writeUInt32BE(headerBuffer.length, 6);
    return Buffer.concat([prefix, headerBuffer, modelPayload]);
}

function sampleModel() {
    return {
        format: 'konjugate',
        version: 1,
        activeRunConfigurationId: 90,
        runConfigurations: [
            { id: 90, name: 'Default', targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 }
        ],
        sharedParameters: [
            { id: 80, name: 'Ambient', symbol: 'ambient', value: 20, mode: 'constant' }
        ],
        nodes: [
            {
                id: 1,
                name: 'Tank A',
                numerics: { integration: 'explicit', substepsPerGlobalStep: 2 },
                states: [{ id: 11, name: 'Level', symbol: 'level', initialValue: 10 }],
                sourceTerms: [{
                    id: 12,
                    state: 'level',
                    expression: '-k * level',
                    expressionModel: {
                        latex: '-k \\cdot \\mathrm{level}',
                        output: { stateId: 11 },
                        mathJson: ['Multiply', -1, 'k', 'level'],
                        bindings: [
                            { kind: 'parameter', parameterId: 13, symbol: 'k' },
                            { kind: 'state', nodeId: 1, stateId: 11, symbol: 'level' }
                        ]
                    },
                    parameters: [{ id: 13, name: 'Drain', symbol: 'k', value: 0.25, mode: 'constant' }]
                }]
            },
            {
                id: 2,
                name: 'Tank B',
                numerics: { integration: 'semiImplicit', substepsPerGlobalStep: 1 },
                states: [{ id: 21, name: 'Level', symbol: 'level', initialValue: 2 }],
                sourceTerms: []
            }
        ],
        edges: [
            {
                id: 30,
                name: 'Transfer',
                source: { nodeId: 1, stateId: 11 },
                target: { nodeId: 2, stateId: 21 },
                directionality: 'directed',
                equation: 'k * (a - b)',
                equationModel: {
                    latex: 'k \\cdot (a - b)',
                    mathJson: ['Multiply', 'k', ['Add', 'a', ['Negate', 'b']]],
                    bindings: [
                        { kind: 'parameter', parameterId: 31, symbol: 'k' },
                        { kind: 'state', nodeId: 1, stateId: 11, symbol: 'a' },
                        { kind: 'state', nodeId: 2, stateId: 21, symbol: 'b' }
                    ],
                    output: { role: 'target', stateId: 21 }
                },
                parameters: [{ id: 31, name: 'Conductance', symbol: 'k', value: 0.15, mode: 'constant' }]
            }
        ]
    };
}

function buildPreChunked(model) {
    const core = { ...model, nodes: [], edges: [] };
    return {
        core,
        chunks: [
            { kind: 'nodes', json: JSON.stringify([model.nodes[0]]) },
            { kind: 'nodes', json: JSON.stringify([model.nodes[1]]) },
            { kind: 'edges', json: JSON.stringify(model.edges) }
        ]
    };
}

const form2Limits = { indented: 80, compact: 1000000 };
const form3Limits = { indented: 80, compact: 80, chunkBytes: 256, chunkSize: 1 };

const directory = await mkdtemp(join(tmpdir(), 'konjugate-engine-forms-'));
try {
    const model = sampleModel();
    const runConfig = { name: 'Run', targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 };
    const configPath = join(directory, 'runConfig.json');
    await writeFile(configPath, JSON.stringify(runConfig), 'utf8');

    const encodedVariants = {
        form1: await encodeProjectFile(model),
        form2: await encodeProjectFile(model, { formLimits: form2Limits }),
        form3: await encodeProjectFile(model, { formLimits: form3Limits }),
        form3Encrypted: await encodeProjectFile(model, { formLimits: form3Limits, password: 'correct horse battery staple', scryptCost: 2 ** 14 }),
        protocolChunked: await encodeEngineInput(model, { formLimits: form3Limits }),
        protocolPreChunked: await encodeEngineInput(buildPreChunked(model))
    };

    const form3Header = JSON.parse(encodedVariants.form3.subarray(10, 10 + encodedVariants.form3.readUInt32BE(6)).toString('utf8'));
    assert.ok(Array.isArray(form3Header.modelChunks) && form3Header.modelChunks.length >= 4);
    assert.equal(encodedVariants.protocolChunked[5] & 1, 0);
    const protoHeader = JSON.parse(encodedVariants.protocolChunked.subarray(10, 10 + encodedVariants.protocolChunked.readUInt32BE(6)).toString('utf8'));
    assert.equal(protoHeader.compression, 'none');
    assert.ok(Array.isArray(protoHeader.modelChunks) && protoHeader.modelChunks.length >= 4);
    assert.equal(protoHeader.modelPreludeLength, undefined);

    const reports = {};
    const results = {};
    for (const [name, buffer] of Object.entries(encodedVariants)) {
        const inputPath = join(directory, `${name}.kjt`);
        const inspectPath = join(directory, `${name}-inspect.json`);
        const reportPath = join(directory, `${name}-validation.bin`);
        const outputPath = join(directory, `${name}-result.bin`);
        await writeFile(inputPath, buffer);

        const inspectRun = await runCli(['inspect', inputPath, '--report', inspectPath]);
        assert.equal(inspectRun.code, 0, `${name} inspect failed: ${inspectRun.stderr}`);
        const inspected = decodeInspectionReport(await readFile(inspectPath));
        assert.equal(inspected.encrypted, name === 'form3Encrypted');

        const env = name === 'form3Encrypted' ? { KONJUGATE_PASSWORD: 'correct horse battery staple' } : {};
        const validateRun = await runCli(['validate', inputPath, '--report', reportPath], env);
        assert.equal(validateRun.code, 0, `${name} validate failed: ${validateRun.stderr}`);
        reports[name] = await readFile(reportPath);

        const simRun = await runCli(['run', inputPath, '--configuration', configPath, '--output', outputPath], env);
        assert.equal(simRun.code, 0, `${name} run failed: ${simRun.stderr}`);
        results[name] = decodeResultFile(await readFile(outputPath));
    }

    // Identical validation reports and bit-identical simulation results across all forms.
    const baselineReport = decodeValidationReport(reports.form1);
    assert.equal(baselineReport.valid, true);
    assert.deepEqual(baselineReport.summary, { nodes: 2, edges: 1 });
    assert.ok(results.form1.samples.length > 1);
    assert.equal(results.form1.states.length, 2);
    const baselineSamples = results.form1.samples.map((s) => ({
        time: doubleBits(s.time),
        states: s.states.map((st) => ({ stateId: st.stateId, value: doubleBits(st.value) }))
    }));
    const baselineFinals = results.form1.states.map((st) => ({ stateId: st.stateId, value: doubleBits(st.value) }));

    for (const name of Object.keys(encodedVariants)) {
        assert.deepEqual(reports[name], reports.form1, `${name} validation report bytes differ from form 1`);
        assert.deepEqual(
            results[name].samples.map((s) => ({
                time: doubleBits(s.time),
                states: s.states.map((st) => ({ stateId: st.stateId, value: doubleBits(st.value) }))
            })),
            baselineSamples,
            `${name} run samples differ from form 1`
        );
        assert.deepEqual(
            results[name].states.map((st) => ({ stateId: st.stateId, value: doubleBits(st.value) })),
            baselineFinals,
            `${name} final states differ from form 1`
        );
    }

    // Also verify invalid/warning validation equality across Form 1 and Form 3.
    const brokenModel = structuredClone(model);
    brokenModel.edges[0].target.nodeId = 9999;
    brokenModel.edges.push({
        id: 35,
        name: 'StatelessEdge',
        source: { nodeId: 1, stateId: 11 },
        target: { nodeId: 99, stateId: '' },
        parameters: []
    });
    brokenModel.nodes.push({ id: 99, name: 'Stateless', states: [] });
    const brokenF1Path = join(directory, 'broken-f1.kjt');
    const brokenF3Path = join(directory, 'broken-f3.kjt');
    const brokenR1Path = join(directory, 'broken-r1.bin');
    const brokenR3Path = join(directory, 'broken-r3.bin');
    await writeFile(brokenF1Path, await encodeProjectFile(brokenModel));
    await writeFile(brokenF3Path, await encodeProjectFile(brokenModel, { formLimits: form3Limits }));
    assert.equal((await runCli(['validate', brokenF1Path, '--report', brokenR1Path])).code, 2);
    assert.equal((await runCli(['validate', brokenF3Path, '--report', brokenR3Path])).code, 2);
    assert.deepEqual(await readFile(brokenR3Path), await readFile(brokenR1Path), 'Invalid model report bytes differ between form 1 and form 3');

    // EngineAdapter + EngineSession with chunked protocol input (formLimits and pre-chunked).
    process.env.KONJUGATE_ENGINE_PATH = executable;
    const engineOptions = { applicationPath: dirname(dirname(dirname(executable))), resourcesPath: '', packaged: false, formLimits: form3Limits };
    const modelJson = JSON.stringify(model);
    const adapterValidation = await validateWithEngine(modelJson, engineOptions);
    assert.equal(adapterValidation.available, true);
    assert.equal(adapterValidation.report.valid, true);
    assert.deepEqual(adapterValidation.report.summary, { nodes: 2, edges: 1 });

    const adapterRun = await startEngineRun(modelJson, runConfig, engineOptions);
    const finished = await adapterRun.completion;
    assert.equal(finished.lifecycle, 'completed');
    assert.deepEqual(
        finished.states.map((st) => ({ stateId: st.stateId, value: doubleBits(st.value) })),
        baselineFinals
    );

    const session = await EngineSession.start(modelJson, { globalTimeStep: 0.1, outputInterval: 0.1 }, engineOptions);
    try {
        const adv = await session.advanceTo(1.0);
        assert.equal(adv.samples.length, baselineSamples.length - 1);
        const lastSample = adv.samples[adv.samples.length - 1];
        assert.deepEqual(
            lastSample.values.map((v) => doubleBits(v)),
            baselineFinals.map((st) => st.value)
        );
    } finally {
        await session.close();
    }

    // Encrypted form 3: missing password, wrong password, and flipped byte must all fail cleanly.
    const encryptedPath = join(directory, 'form3Encrypted.kjt');
    assert.equal((await runCli(['validate', encryptedPath, '--report', join(directory, 'no-pw.bin')], { KONJUGATE_PASSWORD: '' })).code, 4);
    assert.equal((await runCli(['validate', encryptedPath, '--report', join(directory, 'bad-pw.bin')], { KONJUGATE_PASSWORD: 'wrong' })).code, 4);
    const tamperedEncrypted = Buffer.from(encodedVariants.form3Encrypted);
    tamperedEncrypted[tamperedEncrypted.length - 20] ^= 0x01;
    const tamperedEncPath = join(directory, 'tampered-enc.kjt');
    await writeFile(tamperedEncPath, tamperedEncrypted);
    assert.equal((await runCli(['validate', tamperedEncPath, '--report', join(directory, 'tamp-enc.bin')], { KONJUGATE_PASSWORD: 'correct horse battery staple' })).code, 4);

    // Unknown chunk kind without requirement, unknown prelude requirement, and damaged chunk SHA-256.
    const preludeKnown = gzipSync(Buffer.from(JSON.stringify({
        format: 'konjugate',
        version: 1,
        requires: [chunkedModelRequirement],
        nodes: [],
        edges: [sentinelEdge({ id: 1, name: chunkedModelSentinelName, requirement: chunkedModelRequirement })]
    })), { level: 6 });
    const coreChunk = gzipSync(Buffer.from(JSON.stringify({ format: 'konjugate', version: 1, nodes: [], edges: [] })), { level: 6 });
    const unknownChunk = gzipSync(Buffer.from(JSON.stringify([{ id: 1 }])), { level: 6 });
    const badKindPath = join(directory, 'unknown-kind.kjt');
    await writeFile(badKindPath, buildContainer({
        header: {
            compression: 'gzip',
            modelPayloadLength: preludeKnown.length + 1 + coreChunk.length + unknownChunk.length,
            resultPayloadLength: 0,
            modelPreludeLength: preludeKnown.length,
            modelChunks: [
                { kind: 'core', length: coreChunk.length, sha256: sha256Hex(coreChunk) },
                { kind: 'futureChunkField', length: unknownChunk.length, sha256: sha256Hex(unknownChunk) }
            ]
        },
        modelPayload: Buffer.concat([preludeKnown, Buffer.from([0]), coreChunk, unknownChunk])
    }));
    const badKindRes = await runCli(['validate', badKindPath, '--report', join(directory, 'bad-kind.bin')]);
    assert.equal(badKindRes.code, 3);
    assert.match(badKindRes.stderr, /futureChunkField/);

    const preludeFuture = gzipSync(Buffer.from(JSON.stringify({
        format: 'konjugate',
        version: 1,
        requires: [chunkedModelRequirement, 'futureChunkRequirement'],
        nodes: [],
        edges: [sentinelEdge({ id: 1, name: chunkedModelSentinelName, requirement: chunkedModelRequirement })]
    })), { level: 6 });
    const futureReqPath = join(directory, 'future-req.kjt');
    await writeFile(futureReqPath, buildContainer({
        header: {
            compression: 'gzip',
            modelPayloadLength: preludeFuture.length + 1 + coreChunk.length,
            resultPayloadLength: 0,
            modelPreludeLength: preludeFuture.length,
            modelChunks: [{ kind: 'core', length: coreChunk.length, sha256: sha256Hex(coreChunk) }]
        },
        modelPayload: Buffer.concat([preludeFuture, Buffer.from([0]), coreChunk])
    }));
    const futureReqRes = await runCli(['validate', futureReqPath, '--report', join(directory, 'future-req.bin')]);
    assert.equal(futureReqRes.code, 3);
    assert.match(futureReqRes.stderr, /UNKNOWN_REQUIREMENT:.*futureChunkRequirement/);

    // Flipped byte inside unencrypted form 3 chunk fails SHA-256 verification.
    const tamperedUnenc = Buffer.from(encodedVariants.form3);
    tamperedUnenc[tamperedUnenc.length - 5] ^= 0xff;
    const tamperedUnencPath = join(directory, 'tampered-f3.kjt');
    await writeFile(tamperedUnencPath, tamperedUnenc);
    assert.equal((await runCli(['validate', tamperedUnencPath, '--report', join(directory, 'tamp-f3.bin')])).code, 3);

    // Running a chunked model: a requirement the engine meets while preparing the document (rootPortSignals, applied by the engine
    // itself since docs/proposals/engineCommandLine.md, stage 2) runs; a requirement no version of it knows is still refused.
    const appReqModel = structuredClone(model);
    appReqModel.requires = ['rootPortSignals'];
    const appReqPath = join(directory, 'app-req-f3.kjt');
    await writeFile(appReqPath, await encodeProjectFile(appReqModel, { formLimits: form3Limits }));
    const appReqRun = await runCli(['run', appReqPath, '--configuration', configPath, '--output', join(directory, 'app-req-out.bin')]);
    assert.equal(appReqRun.code, 0, appReqRun.stderr);
    const unknownReqModel = structuredClone(model);
    unknownReqModel.requires = ['futureModelRequirement'];
    const unknownReqPath = join(directory, 'unknown-req-f3.kjt');
    await writeFile(unknownReqPath, await encodeProjectFile(unknownReqModel, { formLimits: form3Limits }));
    const unknownReqRun = await runCli(['run', unknownReqPath, '--configuration', configPath, '--output', join(directory, 'unknown-req-out.bin')]);
    assert.equal(unknownReqRun.code, 5);
    assert.match(unknownReqRun.stderr, /futureModelRequirement/);

    console.log('Engine file-forms contract checks passed.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
