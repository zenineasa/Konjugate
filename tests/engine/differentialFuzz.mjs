/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Differential fuzzing, one of the standing checks (docs/standingChecks.md): random models with a relationship array
// (tests/fixtures/randomArrayModels.mjs, one model per seed), each run two ways that must agree to the bit, the array packed as a file holds it
// and the same model with every member an ordinary relationship:
//   - validated, the same report, issue for issue, in the same words;
//   - run by the engine under the model's own method and under Euler node by node: the same bits in every sample, checkpoint and result
//     header, and, continued from a checkpoint, the uninterrupted run's samples wherever the expanded model's are; and the same samples, bit
//     for bit, as the flat model the array was made from (whose relationships may come in another order: a detached member first);
//   - with --export, exported as C++ (serial) and run: the same CSV, byte for byte, or both refused in the same words; with --python, the
//     Python export too.
// A failing seed's two files are kept (in out/differentialFuzz/seed-<n>, or --keep <directory>) and every failing seed is listed at the end,
// so it can be run again alone: --from <n> --seeds 1. The seeds are fixed by default, so the check is the same at every run; --from random
// starts at a seed drawn from the clock, said first, to explore.
//
//   node tests/engine/differentialFuzz.mjs <konjugateEngine> [--seeds 24] [--from 1|random] [--export] [--python] [--keep <directory>]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { contentForEngine } from '../../src/components.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { expandRelationshipArrays, packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { randomArrayModel } from '../fixtures/randomArrayModels.mjs';
import { assertContinues, assertSameRun, engineRunner, sampleDigest } from './fixtures/sameRun.mjs';

const root = join(import.meta.dirname, '..', '..');
const argv = process.argv.slice(2);
const option = (name, fallback) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : fallback;
};
const executable = argv[0] && !argv[0].startsWith('--') ? argv[0] : join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const seeds = Number(option('--seeds', '24'));
const fromOption = option('--from', '1');
const from = fromOption === 'random' ? Date.now() % 1000000 : Number(fromOption);
const exportCpp = argv.includes('--export') || argv.includes('--python');
const exportPython = argv.includes('--python');
const keep = option('--keep', join(root, 'out', 'differentialFuzz'));
const cxx = process.env.CXX || 'c++';
const python = process.env.PYTHON || 'python3';
assert.ok(Number.isInteger(seeds) && seeds > 0 && Number.isInteger(from), 'Give --seeds a positive whole number and --from a whole number or random.');

function execute(command, args) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }));
        child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateDifferentialFuzz-'));
const engine = engineRunner(executable, directory);
let files = 0;

// The CSV an exported program writes (C++ serial or Python), or the words export refuses it in.
async function exportedRun(document, kind, packed) {
    let source;
    try {
        source = generateStandaloneProgram(stripEdgeGroups(document, { keepArrayIds: packed }), kind, { parallelism: 'serial' });
    } catch (error) {
        return { refused: error.message };
    }
    const base = join(directory, `program${files++}`);
    const output = `${base}.csv`;
    if (kind === 'cpp') {
        await writeFile(`${base}.cpp`, source);
        const compiled = await execute(cxx, ['-std=c++20', '-O1', `${base}.cpp`, '-o', base]);
        assert.equal(compiled.code, 0, `The exported C++ must compile: ${compiled.stderr.slice(0, 2000)}`);
        const ran = await execute(base, ['--output', output]);
        assert.equal(ran.code, 0, `The exported C++ must run: ${ran.stderr.slice(0, 2000)}`);
    } else {
        await writeFile(`${base}.py`, source);
        const ran = await execute(python, [`${base}.py`, '--output', output]);
        assert.equal(ran.code, 0, `The exported Python must run: ${ran.stderr.slice(0, 2000)}`);
    }
    return { csv: await readFile(output, 'utf8') };
}

async function check(model) {
    const packedText = `${JSON.stringify(packRelationshipArrays(model.arrayed), null, 4)}\n`;
    const expandedText = `${JSON.stringify(expandRelationshipArrays(JSON.parse(packedText)), null, 4)}\n`;
    const paths = [];
    for (const text of [packedText, expandedText, `${JSON.stringify(model.flat, null, 4)}\n`]) {
        const path = join(directory, `model${files++}.kjt`);
        await writeFile(path, await encodeProjectFile(contentForEngine(text)));
        paths.push(path);
    }
    const [arrayPath, expandedPath, flatPath] = paths;
    const notes = [];
    const reports = [await engine.validate(arrayPath, { valid: false }), await engine.validate(expandedPath, { valid: false })];
    assert.deepEqual(reports[0].issues, reports[1].issues, 'validation says otherwise of the array than of its expanded model');
    assert.ok(reports[0].valid, `not valid: ${reports[0].issues.map((issue) => issue.code).join(', ')}`);
    const [configuration] = model.arrayed.runConfigurations;
    const methods = [configuration];
    if (configuration.method) methods.push({ ...configuration, name: 'Euler', method: undefined, tolerance: undefined });
    for (const method of methods) {
        const settings = { ...method, name: method.name.replace(/\W/g, '') };
        const fromArray = await engine.run(arrayPath, settings);
        const fromExpanded = await engine.run(expandedPath, settings);
        assert.ok(fromArray.samples.length > 2, 'too few samples');
        assertSameRun(fromArray, fromExpanded, settings.method ?? 'Euler');
        assert.equal(sampleDigest(fromArray), sampleDigest(await engine.run(flatPath, settings)), `${settings.method ?? 'Euler'}: not the flat model's samples, bit for bit`);
        if (fromArray.checkpoints?.length >= 3) {
            const mid = Math.floor(fromArray.checkpoints.length / 2);
            const continued = { ...settings, name: `${settings.name}Continued` };
            const contArray = await engine.run(arrayPath, { ...continued, startCheckpoint: fromArray.checkpoints[mid] });
            const contExpanded = await engine.run(expandedPath, { ...continued, startCheckpoint: fromExpanded.checkpoints[mid] });
            assertSameRun(contArray, contExpanded, `${settings.method ?? 'Euler'}, continued`);
            assertContinues(contArray, fromArray, contExpanded, fromExpanded, fromArray.checkpoints[mid], settings.method ?? 'Euler');
        }
    }
    if (exportCpp) {
        for (const kind of exportPython ? ['cpp', 'python'] : ['cpp']) {
            const document = JSON.parse(packedText);
            const looped = await exportedRun(model.arrayed, kind, true);
            const written = await exportedRun(expandRelationshipArrays(document), kind, false);
            assert.deepEqual(looped, written, `${kind} export: the array's is not the expanded model's`);
            if (looped.refused) notes.push(`${kind} export refused alike: ${looped.refused.slice(0, 120)}`);
        }
    }
    return notes;
}

const failed = [];
try {
    if (fromOption === 'random') console.log(`Starting at seed ${from}.`);
    for (let seed = from; seed < from + seeds; ++seed) {
        const model = randomArrayModel(seed);
        try {
            const notes = await check(model);
            console.log(`✓ ${model.name}${notes.map((note) => `\n  (${note})`).join('')}`);
        } catch (error) {
            const kept = join(keep, `seed-${seed}`);
            await mkdir(kept, { recursive: true });
            await writeFile(join(kept, 'array.kjt'), await encodeProjectFile(`${JSON.stringify(packRelationshipArrays(model.arrayed), null, 4)}\n`));
            await writeFile(join(kept, 'expanded.kjt'), await encodeProjectFile(`${JSON.stringify(model.flat, null, 4)}\n`));
            console.log(`✗ ${model.name}\n  ${error.message.split('\n').join('\n  ')}\n  kept in ${kept}`);
            failed.push(seed);
        }
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
if (failed.length) {
    console.log(`\n${failed.length} of ${seeds} seeds failed: ${failed.join(', ')}. Run one again with --from <seed> --seeds 1.`);
    process.exit(1);
}
console.log(`\nAll ${seeds} seeds, from ${from}: every array the same as its expanded model${exportCpp ? `, in the engine and in ${exportPython ? 'C++ and Python' : 'C++'} export` : ''}.`);
