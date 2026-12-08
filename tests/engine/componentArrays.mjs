/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Instances of a component holding a relationship array (docs/relationshipArrays.md, Arrays in components) validate and run exactly as the
// same model with every array expanded into ordinary relationships: the same validation report, issue for issue, and every sample's time
// and every state's value the same double, under the model's own method and under Euler. For each model of
// tests/fixtures/relationshipArrayModels.mjs, its nodes are made a subsystem, saved as a component file, placed into a new project and
// placed again beside it; the project is given to the engine as the app gives it (executionProjectDocument and contentForEngine), its
// arrays packed, and expanded as ordinary relationships.
//   node tests/engine/componentArrays.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { componentDocumentOf, contentForEngine, migrateLegacySubsystems, placeAnotherInstance, placeComponent, syncDefinitions } from '../../src/components.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { expandRelationshipArrays, heldRelationshipArrays, packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { arrayModels } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateComponentArrays-'));
let files = 0;
async function engineFile(document) {
    const path = join(directory, `model${files++}.kjt`);
    await writeFile(path, await encodeProjectFile(contentForEngine(JSON.stringify(executionProjectDocument(document)))));
    return path;
}
async function validate(path) {
    const reportPath = `${path}.report`;
    const { code, diagnostics } = await execute(['validate', path, '--report', reportPath]);
    const report = decodeValidationReport(await readFile(reportPath));
    assert.ok(code === 0 && report.valid, `Not valid: ${diagnostics} ${report.issues.map((issue) => issue.code).join('; ')}`);
    return report;
}
async function run(path, configuration) {
    const configurationPath = `${path}.${configuration.name}.json`;
    const outputPath = `${path}.${configuration.name}.kjr`;
    await writeFile(configurationPath, JSON.stringify(configuration));
    const { code, diagnostics } = await execute(['run', path, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
    return decodeResultFile(await readFile(outputPath), { checkpoints: 'all' });
}

// Every sample's time and states as the bytes of their doubles, every checkpoint but its id, and the result's header but its timings.
// Every sample, checkpoint and the header but for its execution. An array whose one-ended conditions share a switching function node by
// node (recommendation 20, the execution's evaluatedSwitchingFunctions) keeps the solver's switching state once per node, so without
// `solverState` a checkpoint's solver state is left out: every other part of it, and of the run, is compared.
const sharing = (result) => result.execution?.evaluatedSwitchingFunctions !== undefined;
function digest(result, solverState = true) {
    const hash = createHash('sha256');
    for (const sample of result.samples) {
        hash.update(new Uint8Array(new Float64Array([sample.time]).buffer));
        for (const state of sample.states) {
            hash.update(String(state.stateId));
            hash.update(new Uint8Array(new Float64Array([state.value]).buffer));
        }
    }
    hash.update(JSON.stringify((result.checkpoints ?? []).map(({ uuid: unusedId, solver, ...checkpoint }) => ({
        ...checkpoint, solver: solverState ? solver : { kind: solver.kind, version: solver.version }
    }))));
    const { samples: unusedSamples, checkpoints: unusedCheckpoints, execution: unusedExecution, ...header } = result;
    hash.update(JSON.stringify(header));
    return hash.digest('hex');
}

// The model's nodes as a component file: its arrays packed, with the requirement and the sentinel a component file has.
function componentFile(model) {
    const document = heldRelationshipArrays(packRelationshipArrays(model.arrayed));
    document.subsystems = [{ id: 9_000_000, name: 'Swarm', parentSubsystemId: null, position: [0, 0, 0] }];
    document.nodes.forEach((node) => { node.subsystemId = 9_000_000; });
    migrateLegacySubsystems(document);
    return JSON.parse(JSON.stringify(componentDocumentOf(document, 9_000_000)));
}

// The first instance's first node moved out to the top level, as the canvas moves it (its keys taken off), and the instances synced: its
// array's members at the node cross the boundary as an entry of the model's own (packed), in the packed model, or as the relationships
// they are, in the expanded one.
function firstNodeMovedOut(document) {
    const next = structuredClone(document);
    const instance = next.subsystems.find((subsystem) => subsystem.definitionId != null);
    const node = next.nodes.find((candidate) => candidate.subsystemId === instance.id);
    node.subsystemId = null;
    const strip = (value) => {
        if (Array.isArray(value)) value.forEach(strip);
        else if (value && typeof value === 'object') { delete value.definitionKey; Object.values(value).forEach(strip); }
    };
    strip(node);
    syncDefinitions(next, { preferredSubsystemId: instance.id });
    return next;
}

// The model's nodes as a component, placed into a new project and placed again: two instances, each holding its own array.
function twoInstances(model) {
    const held = heldRelationshipArrays(packRelationshipArrays(model.arrayed));
    const document = structuredClone(held);
    document.subsystems = [{ id: 9_000_000, name: 'Swarm', parentSubsystemId: null, position: [0, 0, 0] }];
    document.nodes.forEach((node) => { node.subsystemId = 9_000_000; });
    migrateLegacySubsystems(document);
    const file = JSON.parse(JSON.stringify(componentDocumentOf(document, 9_000_000)));
    const project = { format: 'konjugate', version: 1, metadata: structuredClone(held.metadata), runConfigurations: structuredClone(held.runConfigurations), activeRunConfigurationId: held.activeRunConfigurationId, nodes: [], edges: [] };
    const placed = placeComponent(project, file);
    return placeAnotherInstance(placed.document, placed.subsystemId).document;
}

try {
    for (const model of arrayModels()) {
        const packed = twoInstances(model);
        assert.equal(packed.relationshipArrays.length, 2 * model.arrayed.relationshipArrays.length, `${model.name}: each instance holds its arrays packed`);
        const expanded = expandRelationshipArrays(packed);
        const arrayPath = await engineFile(packed);
        const expandedPath = await engineFile(expanded);
        const arrayReport = await validate(arrayPath);
        const expandedReport = await validate(expandedPath);
        assert.deepEqual(arrayReport.issues, expandedReport.issues, `${model.name}: validation says otherwise of the instances than of their expanded relationships`);
        const [configuration] = packed.runConfigurations;
        for (const method of [configuration, { ...configuration, name: 'Euler', method: undefined, tolerance: undefined }]) {
            const settings = { ...method, name: method.name.replace(/\W/g, '') };
            const fromArray = await run(arrayPath, settings);
            const fromExpanded = await run(expandedPath, settings);
            assert.ok(fromArray.samples.length > 10, `${model.name}: too few samples`);
            assert.equal(digest(fromArray, !sharing(fromArray)), digest(fromExpanded, !sharing(fromArray)), `${model.name}, ${settings.name}: the instances' run is not their expanded relationships', bit for bit`);
        }
        console.log(`✓ ${model.name}: two instances, the same report and bits as their expanded relationships`);
        // The component file opened and run on its own (its sentinel at a node it has, at a state none has), and a node moved out of the
        // first instance (its members there an entry of the model's own, listed by pair): each as its expanded relationships, bit for bit.
        // (That the move makes the same relationships as moving the node in the expanded model is tests/componentArrays.test.mjs; the
        // members crossing come after the instance's entry, so the sum at a node is taken in another order than before the move.)
        const file = componentFile(model);
        const moved = firstNodeMovedOut(packed);
        for (const [what, document, flat] of [['the component file alone', file, expandRelationshipArrays(heldRelationshipArrays(file))], ['a node moved out', moved, expandRelationshipArrays(moved)]]) {
            const packedPath = await engineFile(document);
            const flatPath = await engineFile(flat);
            assert.deepEqual((await validate(packedPath)).issues, (await validate(flatPath)).issues, `${model.name}, ${what}: validation differs`);
            const settings = { ...configuration, name: configuration.name.replace(/\W/g, '') };
            const fromPacked = await run(packedPath, settings);
            assert.equal(digest(fromPacked, !sharing(fromPacked)), digest(await run(flatPath, settings), !sharing(fromPacked)), `${model.name}, ${what}: the run is not the expanded relationships', bit for bit`);
            console.log(`✓ ${model.name}: ${what}, the same report and bits as its expanded relationships`);
        }
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
