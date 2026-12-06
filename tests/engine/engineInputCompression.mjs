/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract (docs/proposals/largerProjects.md, recommendation 2): the engine gives the same answers whether the app hands it its input
// gzipped, as every project file is, or as it is, as the app now writes it for the engine alone (encodeEngineInput). Every bundled
// example and benchmark model is validated and run both ways, from the same text: the two validation reports are the same bytes, and
// the two results the same to the bit, every sample, part, finding, change and checkpoint, but for what differs between any two runs
// of one file (each checkpoint's uuid and the time the run took).
//
//   node tests/engine/engineInputCompression.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeProjectFile, encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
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
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, diagnostics }));
    });
}

// A result without what differs between two runs of the same file.
function comparable(result) {
    const { execution, checkpoints, ...rest } = result;
    const timeless = (value) => (Array.isArray(value) ? value.map(timeless) : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).filter(([key]) => !key.endsWith('Nanoseconds')).map(([key, item]) => [key, timeless(item)])) : value);
    return { ...rest, execution: timeless(execution), checkpoints: checkpoints.map(({ uuid, ...checkpoint }) => checkpoint) };
}

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const directory = await mkdtemp(join(tmpdir(), 'konjugateEngineInput-'));
let validated = 0;
let ran = 0;
const notRun = [];
try {
    for (const path of [...await projects(join(root, 'examples')), ...await projects(join(root, 'benchmarks'))]) {
        const name = relative(root, path);
        const safe = name.replace(/\W+/g, '_');
        const content = await decodeProjectFile(await readFile(path));
        const inputs = { gzip: await encodeProjectFile(content), stored: await encodeEngineInput(content) };
        assert.equal(inputs.stored[5] & 1, 0, `${name}: the engine's input is still gzipped.`);
        const reports = {};
        const results = {};
        await writeFile(join(directory, `${safe}.json`), JSON.stringify({ name: safe, ...configuration }));
        for (const [form, bytes] of Object.entries(inputs)) {
            const input = join(directory, `${safe}.${form}.kjt`);
            await writeFile(input, bytes);
            const validation = await execute(executable, ['validate', input, '--report', join(directory, `${safe}.${form}.report`)]);
            assert.ok([0, 2].includes(validation.code), `${name} (${form}): validation stopped: ${validation.diagnostics}`);
            reports[form] = { code: validation.code, bytes: await readFile(join(directory, `${safe}.${form}.report`)) };
            const run = await execute(executable, ['run', input, '--configuration', join(directory, `${safe}.json`), '--output', join(directory, `${safe}.${form}.kjr`)]);
            results[form] = run.code === 0 ? comparable(decodeResultFile(await readFile(join(directory, `${safe}.${form}.kjr`)), { checkpoints: 'all' })) : { code: run.code, diagnostics: run.diagnostics };
        }
        assert.equal(reports.stored.code, reports.gzip.code, `${name}: validation ends differently.`);
        assert.ok(reports.stored.bytes.equals(reports.gzip.bytes), `${name}: the validation reports differ.`);
        validated += 1;
        assert.deepEqual(results.stored, results.gzip, `${name}: the runs differ.`);
        if (results.gzip.code === undefined) ran += 1;
        else notRun.push(name);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
assert.ok(validated >= 70 && ran >= 55, `Only ${validated} validated and ${ran} run.`);
console.log(`✓ engine input: ${validated} models validated to the same report and ${ran} run to the same result to the bit, whether handed to the engine gzipped or as it is; ${notRun.length} stop the same way both ways (${notRun.join(', ')})`);
