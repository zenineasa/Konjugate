/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract (docs/proposals/largerProjects.md, recommendations 13 and 14): reading a result in pieces gives what reading it whole gave. Every
// bundled example and every benchmark model that runs alone is run once, and on the same result file:
//   - decoded whole, with every checkpoint, it is what the decoder released in v2.3.5 (kept in tests/fixtures/olderVersions) reads, to
//     the bit, every sample, part, finding, change and checkpoint, the checkpoints' base64 included;
//   - decoded as every caller now decodes it, it is the same with its last checkpoint only, or none;
//   - streamed batch by batch through its index, its samples are the same, value for value;
//   - each checkpoint read alone, nearest its time, is the same checkpoint;
//   - held as typed columns (recommendation 15), its samples are the same, and the example digests' hash of them is the same.
//
//   node tests/engine/resultDecoding.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeResultColumns, decodeResultFile, forEachResultBatch, resultCheckpointNearest, resultColumnSamples } from '../../src/engineProtocol.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import * as released from '../fixtures/olderVersions/v2.3.5/readers/engineProtocol.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
// The example digests' run (tests/engine/exampleDigests.mjs): short, and long enough for many batches and checkpoints.
const configuration = { targetTime: 5, globalTimeStep: 0.01, outputInterval: 0.05 };

async function projects(directory) {
    const found = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) found.push(...await projects(path));
        else if (entry.name.endsWith('.kjt')) found.push(path);
    }
    return found.sort();
}

function execute(executable, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'ignore'] });
        child.on('error', reject);
        child.on('close', resolve);
    });
}

// The samples as decodeResultFile shapes them, rebuilt from the batches streamed.
function streamedSamples(bytes) {
    const samples = [];
    const rest = forEachResultBatch(bytes, ({ stateIds, times, values, partCount, partValues }) => {
        for (let sample = 0; sample < times.length; sample += 1) {
            samples.push({
                time: times[sample],
                states: stateIds.map((stateId, index) => ({ stateId, value: values[sample * stateIds.length + index] })),
                ...(partCount ? { parts: Array.from(partValues.subarray(sample * partCount, (sample + 1) * partCount)) } : {})
            });
        }
    });
    return { samples, rest };
}

const hashOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

// The example digests' hash (tests/engine/exampleDigests.mjs): each sample's time and values as doubles, then its states' ids.
function digestOf(stateIds, rows) {
    const hash = createHash('sha256');
    const ids = Buffer.from(new BigUint64Array(stateIds.map((stateId) => BigInt(stateId))).buffer);
    for (const row of rows) {
        hash.update(Buffer.from(Float64Array.from(row).buffer));
        hash.update(ids);
    }
    return hash.digest('hex');
}
function* streamedRows(bytes) {
    const rows = [];
    forEachResultBatch(bytes, ({ stateIds, times, values }) => {
        for (let sample = 0; sample < times.length; sample += 1) rows.push([times[sample], ...values.subarray(sample * stateIds.length, (sample + 1) * stateIds.length)]);
    });
    yield* rows;
}
function* columnRows(columns) {
    const width = columns.stateIds.length;
    for (let sample = 0; sample < columns.times.length; sample += 1) yield [columns.times[sample], ...columns.values.subarray(sample * width, (sample + 1) * width)];
}

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const directory = await mkdtemp(join(tmpdir(), 'konjugateResultDecoding-'));
let checked = 0;
let checkpointsChecked = 0;
const skipped = [];
try {
    const models = [...await projects(join(root, 'examples')), ...await projects(join(root, 'benchmarks'))];
    for (const path of models) {
        const name = relative(root, path);
        const safe = name.replace(/\W+/g, '_');
        const inputPath = join(directory, `${safe}.kjt`);
        const configurationPath = join(directory, `${safe}.json`);
        const outputPath = join(directory, `${safe}.kjr`);
        await writeFile(inputPath, await readFile(path));
        await writeFile(configurationPath, JSON.stringify({ name: safe, ...configuration }));
        let code = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
        // One the digests' run does not suit (a stiff model under Euler, say) is run as its own active run configuration says, for at most
        // 200 of its output intervals.
        if (code !== 0) {
            const document = JSON.parse(await decodeProjectFile(await readFile(path)));
            const own = (document.runConfigurations ?? []).find((run) => run.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
            if (own?.outputInterval > 0) {
                const { id: _id, name: _name, ...settings } = own;
                const targetTime = Math.min(own.targetTime ?? Infinity, 200 * own.outputInterval);
                await writeFile(configurationPath, JSON.stringify({ name: safe, ...settings, targetTime }));
                code = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
            }
        }
        // A model that needs a live source or keeps an FMU does not run alone.
        if (code !== 0) {
            skipped.push(name);
            continue;
        }
        const bytes = await readFile(outputPath);
        const reference = released.decodeResultFile(bytes);
        const whole = decodeResultFile(bytes, { checkpoints: 'all' });
        assert.equal(hashOf(whole), hashOf(reference), `${name}: decoded whole, it is not what v2.3.5 read.`);
        assert.deepEqual(whole, reference, `${name}: decoded whole, it is not what v2.3.5 read.`);
        const { checkpoints, samples, ...summary } = reference;
        assert.ok(checkpoints.length > 1, `${name} keeps no checkpoints to compare.`);
        assert.deepEqual(decodeResultFile(bytes), { ...reference, checkpoints: checkpoints.slice(-1) }, `${name}: as it is decoded now.`);
        assert.deepEqual(decodeResultFile(bytes, { checkpoints: 'none' }), { ...reference, checkpoints: [] }, `${name}: without checkpoints.`);
        const streamed = streamedSamples(bytes);
        assert.equal(hashOf(streamed.samples), hashOf(samples), `${name}: streamed, its samples are not the same.`);
        assert.deepEqual(streamed.samples, samples, `${name}: streamed, its samples are not the same.`);
        assert.deepEqual(streamed.rest, summary, `${name}: streamed, its details are not the same.`);
        const columns = decodeResultColumns(bytes, { checkpoints: 'all' });
        const { times: _times, values: _values, partValues: _partValues, partsPresent: _partsPresent, stateIds, ...columnRest } = columns;
        assert.deepEqual({ ...columnRest, samples: resultColumnSamples(columns) }, reference, `${name}: held as typed columns, it is not what v2.3.5 read.`);
        assert.equal(digestOf(stateIds, columnRows(columns)), digestOf(stateIds, streamedRows(bytes)), `${name}: its digest from typed columns is not the streamed one.`);
        for (const checkpoint of checkpoints) {
            assert.deepEqual(resultCheckpointNearest(bytes, checkpoint.time), checkpoint, `${name}: the checkpoint at ${checkpoint.time} read alone.`);
        }
        checked += 1;
        checkpointsChecked += checkpoints.length;
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
assert.ok(checked >= 40, `Only ${checked} results were compared.`);
console.log(`✓ result decoding: ${checked} results (${checkpointsChecked} checkpoints) read whole, without checkpoints, streamed, as typed columns and one checkpoint at a time are what v2.3.5 read; ${skipped.length} do not run alone (${skipped.join(', ')})`);
