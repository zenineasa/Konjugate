/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with a relationship array runs exactly as the same model with the array expanded into ordinary relationships, bit for bit
// (docs/proposals/largerProjects.md, stage 1, recommendation 5): every sample's time and every state's value the same double, under
// Dormand–Prince with event location and under Euler node by node, for each model of tests/fixtures/relationshipArrayModels.mjs (pulses
// at crossings that add up as kicks, a sparse list of pairs, a pulse strength per member, detached members, pulses on a level, and a
// relationship group of equations). The array model is given to the engine as the app gives it (contentForEngine, src/components.mjs):
// the file as saved, its arrays packed; the expanded one as ordinary relationships. Both are validated as valid first. And the bundled
// Firefly Synchrony example stored as one array runs to the example's own bits.
// Given an engine from before arrays as well (one built from a commit before them: the released 2.x engines refuse the same way, their
// validation's missing-node check and checkRequiredFeatures being the same), that engine refuses the file and never runs it: as invalid,
// for the sentinel's missing node, and, given the file without its sentinel, by name when it compiles the run.
//   node tests/engine/relationshipArrays.mjs <konjugateEngine> [<engine from before arrays>]

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { contentForEngine } from '../../src/components.mjs';
import { issueMessage } from '../../src/engineMessages.mjs';
import { expandRelationshipArrays, packRelationshipArrays, storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import { arrayModels } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const olderEngine = process.argv[3] ?? null;

function execute(args, engine = executable) {
    return new Promise((resolve, reject) => {
        const child = spawn(engine, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateRelationshipArrays-'));
let files = 0;
async function engineFile(content) {
    const path = join(directory, `model${files++}.kjt`);
    await writeFile(path, await encodeProjectFile(contentForEngine(content)));
    return path;
}
async function validate(path) {
    const reportPath = `${path}.report`;
    const { code, diagnostics } = await execute(['validate', path, '--report', reportPath]);
    const report = decodeValidationReport(await readFile(reportPath));
    assert.ok(code === 0 && report.valid, `Not valid: ${diagnostics} ${report.issues.map((issue) => `${issue.code} ${JSON.stringify(issue.arguments ?? [])}`).join('; ')}`);
    return report;
}
async function run(path, configuration) {
    const configurationPath = `${path}.${configuration.name}.json`;
    const outputPath = `${path}.${configuration.name}.kjr`;
    await writeFile(configurationPath, JSON.stringify(configuration));
    const { code, diagnostics } = await execute(['run', path, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
    return decodeResultFile(await readFile(outputPath));
}

// Every sample's time and states as the bytes of their doubles, so -0 and 0, and every last bit, count.
function digest(result) {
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

try {
    for (const { name, arrayed } of arrayModels()) {
        const file = `${JSON.stringify(packRelationshipArrays(arrayed), null, 4)}\n`;
        const expanded = `${JSON.stringify(expandRelationshipArrays(JSON.parse(file)), null, 4)}\n`;
        const arrayPath = await engineFile(file);
        const expandedPath = await engineFile(expanded);
        await validate(arrayPath);
        await validate(expandedPath);
        const [configuration] = arrayed.runConfigurations;
        for (const method of [configuration, { ...configuration, name: 'Euler', method: undefined, tolerance: undefined }]) {
            const settings = { ...method, name: method.name.replace(/\W/g, '') };
            const fromArray = await run(arrayPath, settings);
            const fromExpanded = await run(expandedPath, settings);
            assert.ok(fromArray.samples.length > 10, `${name}: too few samples`);
            assert.equal(digest(fromArray), digest(fromExpanded), `${name}, ${settings.name}: the array's run is not the expanded model's, bit for bit`);
            assert.ok(fromArray.samples.at(-1).states.some((state) => state.value !== fromArray.samples[0].states.find((first) => first.stateId === state.stateId).value), `${name}: nothing moved`);
        }
        console.log(`✓ ${name}: the same bits as its expanded model`);
    }
    // The bundled Firefly Synchrony example, its 45 pulses stored as one array, runs its own configuration to the bits of the example as
    // it ships.
    const { content } = await decodeProjectBundle(await readFile(new URL('../../examples/papers/fireflySynchrony.kjt', import.meta.url)));
    const example = JSON.parse(content);
    const { document } = storeAsRelationshipArray(example, example.edges.map((edge) => edge.id), { id: 90000 });
    const packed = packRelationshipArrays(document);
    assert.equal(packed.edges.length, 1, 'Every pulse of the example is the array\'s.');
    const configuration = example.runConfigurations.find((entry) => entry.id === example.activeRunConfigurationId);
    const fromArray = await run(await engineFile(`${JSON.stringify(packed, null, 4)}\n`), { ...configuration, name: 'example' });
    const fromExample = await run(await engineFile(content), { ...configuration, name: 'example' });
    assert.equal(fromArray.samples.length, fromExample.samples.length);
    assert.equal(digest(fromArray), digest(fromExample), 'The Firefly Synchrony example as one array does not run to the example\'s bits.');
    console.log(`✓ the Firefly Synchrony example as one array: the example's bits, ${fromExample.samples.length} samples`);

    // An array whose definition reads a state its members' nodes do not have cannot be read: validation says so, naming the array.
    const broken = structuredClone(packed);
    broken.relationshipArrays[0].definition.resets[0].stateId = 'target.y';
    const brokenPath = await engineFile(JSON.stringify(broken));
    const brokenReport = `${brokenPath}.report`;
    assert.equal((await execute(['validate', brokenPath, '--report', brokenReport])).code, 2);
    const [issue] = decodeValidationReport(await readFile(brokenReport)).issues;
    assert.equal(issue.code, 'modelCompileFailed');
    assert.equal(issueMessage(issue), 'The relationship array "Pulses" cannot be read.');
    console.log('✓ an array that cannot be read is refused by validation, named');

    if (olderEngine) {
        const path = await engineFile(`${JSON.stringify(packed, null, 4)}\n`);
        const reportPath = `${path}.older.report`;
        const validation = await execute(['validate', path, '--report', reportPath], olderEngine);
        const report = decodeValidationReport(await readFile(reportPath));
        assert.equal(validation.code, 2);
        assert.equal(report.valid, false, 'An engine from before arrays takes the file for valid.');
        assert.ok(report.issues.some((issue) => issue.code === 'edgeSourceMissing' && issue.location.entityId === String(packed.edges[0].id)), 'Its refusal is not the sentinel\'s.');
        const configurationPath = `${path}.older.json`;
        await writeFile(configurationPath, JSON.stringify({ ...configuration, name: 'older' }));
        const ran = await execute(['run', path, '--configuration', configurationPath, '--output', `${path}.older.kjr`], olderEngine);
        assert.notEqual(ran.code, 0, 'An engine from before arrays runs the file.');
        // Without its sentinel, it refuses the array by name when it compiles the run.
        const unguarded = join(directory, 'unguarded.kjt');
        await writeFile(unguarded, await encodeProjectFile(JSON.stringify({ ...packed, edges: [] })));
        const refused = await execute(['run', unguarded, '--configuration', configurationPath, '--output', `${unguarded}.older.kjr`], olderEngine);
        assert.notEqual(refused.code, 0);
        assert.match(refused.diagnostics, /relationshipArrays/, `It does not name the feature: ${refused.diagnostics}`);
        console.log('✓ an engine from before arrays refuses the file, as invalid for its sentinel, and by name without it');
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
console.log('Relationship arrays run as their expanded models, bit for bit.');
