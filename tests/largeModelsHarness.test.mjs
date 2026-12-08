/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The large-model harness (benchmarks/largeModels, docs/proposals/largerProjects.md, stage 0) at sizes small enough for every test run:
// each step runs in a process of its own and reports its time and peak memory, the engine's apart; a step over the memory budget is
// skipped and said so, never run.

import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { largeModel } from '../benchmarks/largeModels/models.mjs';
import { expandRelationshipArrays, packRelationshipArrays, storeAsRelationshipArray } from '../src/relationshipArrays.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const engine = join(root, 'out', 'engine', 'konjugateEngine');

test('the large models hold what they say: every pair of fireflies, and relationships that all differ', () => {
    const fireflies = largeModel('allToAll', 12, { periods: 2 });
    assert.equal(fireflies.nodes, 12);
    assert.equal(fireflies.relationships, 66);
    assert.equal(fireflies.run.method, 'dormandPrince54');
    assert.ok(Math.abs(fireflies.run.targetTime - 2 * Math.log(2)) < 1e-6, 'Two periods of ln 2.');
    const network = largeModel('distinct', 400);
    assert.equal(network.nodes, 100);
    assert.ok(network.relationships > 300 && network.relationships < 500, `${network.relationships} relationships`);
    const conductances = new Set(network.document.edges.map((edge) => JSON.stringify(edge.equationModel?.mathJson ?? edge.equation)));
    assert.ok(conductances.size > network.relationships / 4, 'Its relationships do not differ.');
});

test('the network as one relationship array is the all-to-all network with its pulses stored as one array, byte for byte', () => {
    for (const size of [3, 12, 25]) {
        const flat = largeModel('allToAll', size, { periods: 2 });
        const arrayed = largeModel('allToAllArray', size, { periods: 2 });
        assert.equal(arrayed.relationships, flat.relationships);
        const stored = packRelationshipArrays(storeAsRelationshipArray(flat.document, flat.document.edges.map((edge) => edge.id), { id: 99 }).document);
        assert.equal(JSON.stringify(arrayed.document), JSON.stringify(stored), `${size} fireflies`);
        assert.deepEqual(JSON.parse(JSON.stringify(expandRelationshipArrays(arrayed.document))), JSON.parse(JSON.stringify(flat.document)));
    }
});

test('the harness measures every step in a process of its own, and skips what is over its budget', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLargeModelsTest-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const output = join(directory, 'results.json');
    const run = (args) => promisify(execFile)(process.execPath, [join(root, 'benchmarks', 'largeModels', 'harness.mjs'), '--minimum-free', '0', '--output', output, ...args], { maxBuffer: 4 * 1024 * 1024 });
    await run(['--family', 'allToAll', '--sizes', '6']);
    const { rows, stopped } = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(stopped, null);
    assert.deepEqual(rows.map((row) => row.step), ['make', 'open', 'save', 'validate', 'run', 'decode-last', 'decode-all', 'decode-stream', 'decode-columns']);
    for (const row of rows.filter((entry) => !entry.skipped)) {
        assert.ok(Number.isFinite(row.milliseconds) && row.residentBytes > 0, `${row.step} was not measured.`);
        assert.equal(row.relationships, 15);
    }
    if (existsSync(engine)) {
        const ran = rows.find((row) => row.step === 'run');
        assert.equal(ran.code, 0, ran.diagnostics);
        assert.ok(ran.resultBytes > 0);
        if (process.platform === 'darwin' || process.platform === 'linux') assert.ok(ran.engineResidentBytes > 0, 'The engine\'s own memory was not read.');
        const decoded = Object.fromEntries(rows.filter((row) => row.step.startsWith('decode')).map((row) => [row.step, row]));
        assert.equal(decoded['decode-last'].checkpoints, 1);
        assert.ok(decoded['decode-all'].checkpoints > 1);
        assert.equal(decoded['decode-stream'].samples, decoded['decode-all'].samples);
        assert.equal(decoded['decode-columns'].samples, decoded['decode-all'].samples);
        assert.equal(decoded['decode-columns'].checkpoints, 1);
    }
    // A budget no step fits: only the model is made, and every other step says why it did not run.
    await run(['--family', 'distinct', '--sizes', '200', '--budget-mb', '201']);
    const tight = JSON.parse(await readFile(output, 'utf8')).rows;
    assert.equal(tight[0].step, 'make');
    for (const row of tight.slice(1)) {
        assert.match(row.skipped ?? '', row.step.startsWith('decode') ? /no result to read/ : /over the budget/, JSON.stringify(row));
    }
});

test('the app-open step of a relationship array is budgeted by its members, and skipped with its estimate when over', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLargeArray-'));
    const output = join(directory, 'results.json');
    try {
        await promisify(execFile)(process.execPath, [join(root, 'benchmarks', 'largeModels', 'harness.mjs'), '--minimum-free', '0', '--output', output,
            '--family', 'allToAllArray', '--sizes', '1000', '--steps', 'make,app-open', '--budget-mb', '201'], { maxBuffer: 4 * 1024 * 1024 });
        const rows = JSON.parse(await readFile(output, 'utf8')).rows;
        const appOpen = rows.find((row) => row.step === 'app-open');
        // 200 MB and 100 bytes for each of its 499,500 members: an estimate, not NaN, over a budget of 201 MB.
        assert.match(appOpen.skipped ?? '', /^estimated 248 MB, over the budget$/, JSON.stringify(appOpen));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
