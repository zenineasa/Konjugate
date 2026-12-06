/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with a relationship array runs exactly as the same model with the array expanded into ordinary relationships, bit for bit
// (docs/proposals/largerProjects.md, stage 1, recommendation 5): every sample's time and every state's value the same double, under
// Dormand–Prince with event location and under Euler node by node, for each model of tests/fixtures/relationshipArrayModels.mjs (pulses
// at crossings that add up as kicks, a sparse list of pairs, a pulse strength per member, detached members, pulses on a level, and a
// relationship group of equations). The array model is given to the engine as the app gives it (contentForEngine, src/components.mjs):
// the file as saved, its arrays packed; the expanded one as ordinary relationships. Both are validated as valid first. And the bundled
// Firefly Synchrony example stored as one array runs to the example's own bits.
//   node tests/engine/relationshipArrays.mjs <konjugateEngine>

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
import { expandRelationshipArrays, packRelationshipArrays, storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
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

} finally {
    await rm(directory, { recursive: true, force: true });
}
console.log('Relationship arrays run as their expanded models, bit for bit.');
