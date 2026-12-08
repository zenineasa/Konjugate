/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A relationship array whose definition is a program (docs/relationshipArrays.md, Programs), through the real engine: four bodies conducting
// heat along every ordered pair, each pair's relationship a version 2 program (C++, then Python) with parameters of its own, stored as one
// array. Its program edited as the code editor saves it (the array's definition, for every member: changeArrayDefinition) runs, to the bit,
// as the expanded model with the same edited program in every member; and a program written back from one member's ids
// (withArrayMemberImplementation, what binding a port in the code editor does) is the definition the array had.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/arrayPrograms.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import {
    canonicalJson, changeArrayDefinition, expandRelationshipArrays, fileFormOfHeld, heldRelationshipArrays, packRelationshipArrays, withArrayMemberImplementation
} from '../../src/relationshipArrays.mjs';
import { modelRelationships } from '../../src/modelRelationships.mjs';
import { programArray } from '../fixtures/relationshipArrayModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const providers = { executionMode: 'inProcess', cpp: { sdkPath: join(root, 'engine') }, python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };
const timing = { targetTime: 3, globalTimeStep: 0.01, outputInterval: 0.1 };

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateArrayPrograms-'));
let runs = 0;
async function run(document) {
    const index = runs++;
    const modelPath = join(directory, `model${index}.kjt`);
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({ name: `run${index}`, providers, execution: { backend: 'serial' }, ...timing }));
    const { code, diagnostics } = await execute(['run', modelPath, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
    return decodeResultFile(await readFile(outputPath));
}
const valuesOf = (result) => result.samples.flatMap((sample) => sample.states.map((state) => state.value));
const sameBits = (left, right) => left.length === right.length && left.every((value, index) => Object.is(value, right[index]));

try {
    for (const [kind, file, from, to] of [
        ['cpp', 'conduction.cpp', '/ x[capacity];', '/ (2 * x[capacity]);'],
        ['python', 'conduction.py', '/ x.capacity', '/ (2 * x.capacity)']
    ]) {
        const source = await readFile(join(root, 'examples', 'providers', file), 'utf8');
        const { flat, arrayed, record } = programArray(kind, source);
        assert.equal((record.detached ?? []).length, 0, `${kind}: every pair's program is one array's.`);
        assert.equal(record.definition.implementation.bindings[0].nodeId, 'source', `${kind}: the program's ports are written by role.`);
        const held = heldRelationshipArrays(packRelationshipArrays(arrayed));

        // A port written back from one member's ids is the definition the array had (what binding a port in the code editor writes).
        const view = modelRelationships(held);
        const member = view.memberEdge(view.byId(record.memberIds.first + record.memberIds.step).member.id);
        const rewritten = withArrayMemberImplementation(held, record.id, member.id, member.implementation);
        assert.equal(canonicalJson(rewritten.relationshipArrays[0].definition), canonicalJson(held.relationshipArrays[0].definition), `${kind}: the program written back from a member is not the array's.`);

        // Edited as the code editor saves it: every member's program.
        const edited = source.replace(from, to);
        assert.notEqual(edited, source, `${kind}: the edit did not apply.`);
        const editedHeld = changeArrayDefinition(held, record.id, (definition) => { definition.implementation.source = edited; });
        const editedFlat = structuredClone(flat);
        for (const edge of editedFlat.edges) edge.implementation.source = edited;
        const asArray = await run(fileFormOfHeld(editedHeld));
        const asRelationships = await run(editedFlat);
        assert.ok(sameBits(valuesOf(asArray), valuesOf(asRelationships)), `${kind}: the edited array does not run as its expanded relationships, to the bit.`);
        assert.ok(sameBits(valuesOf(await run(expandRelationshipArrays(editedHeld))), valuesOf(asRelationships)), `${kind}: the array expanded is not the flat model.`);
        // The edit made a difference: the unedited array runs otherwise.
        assert.ok(!sameBits(valuesOf(await run(fileFormOfHeld(held))), valuesOf(asArray)), `${kind}: the edit changed nothing to compare.`);
        console.log(`${kind}: the edited array program runs bit for bit as its expanded relationships (${asArray.samples.length} samples).`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
