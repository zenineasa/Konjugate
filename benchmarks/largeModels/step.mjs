/* Copyright © 2026 Zenin Easa Panthakkalakath */

// One step of the large-model harness (benchmarks/largeModels/harness.mjs), alone in its own process so its peak memory is its own; prints
// one line of JSON: the step's own time (what it sets up first is not timed) and the most memory the process held, and for an engine
// step the engine process's own.
//
//   node benchmarks/largeModels/step.mjs make <family> <size> <periods> <directory>
//   node benchmarks/largeModels/step.mjs open|save <directory>
//   node benchmarks/largeModels/step.mjs validate|run <directory> <konjugateEngine>
//   node benchmarks/largeModels/step.mjs decode <directory> last|all|stream|columns
//   node benchmarks/largeModels/step.mjs app-open <directory> <nodes> array|none
//   node benchmarks/largeModels/step.mjs app <directory> <nodes> array|none [edit,save,run]

import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { decodeResultColumns, decodeResultFile, forEachResultBatch } from '../../src/engineProtocol.mjs';
import { decodeProjectBundle, encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';
import { largeModel } from './models.mjs';
import { arrayMembers, fileFormOfHeld, heldRelationshipArrays } from '../../src/relationshipArrays.mjs';

const [step, ...rest] = process.argv.slice(2);
const timed = async (task) => {
    const started = performance.now();
    const value = await task();
    return { value, milliseconds: Math.round(performance.now() - started) };
};
const residentBytes = () => process.resourceUsage().maxRSS * 1024;

// The engine run as the app runs it, its own time and peak memory read by the system's time command where there is one.
function engine(executable, args) {
    const timing = process.platform === 'darwin' ? ['-l'] : process.platform === 'linux' ? ['-v'] : null;
    const [command, commandArgs] = timing ? ['/usr/bin/time', [...timing, executable, ...args]] : [executable, args];
    return new Promise((resolve, reject) => {
        const started = performance.now();
        const child = spawn(command, commandArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
        let errors = '';
        child.stderr.on('data', (chunk) => { errors += chunk; });
        child.on('error', reject);
        child.on('close', (code) => {
            const darwin = /(\d+)\s+maximum resident set size/.exec(errors);
            const linux = /Maximum resident set size \(kbytes\):\s*(\d+)/.exec(errors);
            resolve({
                code, milliseconds: Math.round(performance.now() - started),
                engineResidentBytes: darwin ? Number(darwin[1]) : linux ? Number(linux[1]) * 1024 : null,
                diagnostics: errors.split('\n').filter((line) => /[A-Z_]{4,}:/.test(line)).join(' ').slice(0, 300)
            });
        });
    });
}

async function opened(directory) {
    return decodeProjectBundle(await readFile(join(directory, 'model.kjt')));
}

let report;
if (step === 'make') {
    const [family, size, periods, directory] = rest;
    const made = await timed(async () => {
        const { document, run, nodes, relationships } = largeModel(family, Number(size), { periods: Number(periods) });
        // As the app saves a project: form 1 (indented by four, gzip level 9) when it fits, else compact or chunked (recommendation 9).
        let textBytes = null;
        let input = document;
        try {
            const text = `${JSON.stringify(document, null, 4)}\n`;
            textBytes = Buffer.byteLength(text);
            input = text;
        } catch (error) {
            if (error?.code !== 'ERR_STRING_TOO_LONG' && !(error instanceof RangeError)) throw error;
        }
        const file = await encodeProjectFile(input);
        await writeFile(join(directory, 'model.kjt'), file);
        await writeFile(join(directory, 'run.json'), JSON.stringify(run));
        return { nodes, relationships, ...(textBytes !== null ? { textBytes } : {}), fileBytes: file.length };
    });
    report = { ...made.value, milliseconds: made.milliseconds };
} else if (step === 'open') {
    // As the app opens one: the file decoded in the main process, its JSON checked there and parsed again by the window.
    const [directory] = rest;
    // A model with relationship arrays is held packed, as the window holds it (docs/relationshipArrays.md, How the app holds it).
    const done = await timed(async () => {
        const bundle = await opened(directory);
        let document;
        if (bundle.document) {
            document = bundle.document;
        } else {
            JSON.parse(bundle.content);
            document = JSON.parse(bundle.content);
        }
        // The model's relationships: its own, and its arrays' members, counted without making them.
        const held = heldRelationshipArrays(document);
        let members = 0;
        for (const record of held.relationshipArrays ?? []) {
            const detached = new Set(record.detached ?? []);
            for (const member of arrayMembers(record)) if (!detached.has(member.id)) members += 1;
        }
        return held.edges.length + members;
    });
    report = { relationships: done.value, milliseconds: done.milliseconds };
} else if (step === 'save') {
    // As the app saves one: form 1, 2 or 3 depending on size, read back and compared.
    // A model with relationship arrays is held packed, as the window holds it, and written with its sentinel as Save writes it.
    const [directory] = rest;
    const initial = await opened(directory);
    const read = initial.document ?? JSON.parse(initial.content);
    const document = heldRelationshipArrays(read);
    const done = await timed(async () => {
        const packed = fileFormOfHeld(document);
        const file = await encodeProjectFile(packed);
        const reopened = await decodeProjectBundle(file);
        const actual = reopened.document ?? JSON.parse(reopened.content);
        if (!isDeepStrictEqual(actual, packed)) throw new Error('The saved project did not read back.');
        return file.length;
    });
    report = { fileBytes: done.value, milliseconds: done.milliseconds };
} else if (step === 'app-open' || step === 'app') {
    // The model opened in the app itself, off the screen (docs/drivingTheApp.md): from the file handed to the app as the system hands it
    // one, to its nodes and its arrays drawn; the window's renderer's peak memory (benchmarks/largeModels/appOpen.mjs measures both).
    // The app step goes on in the same window: an edit and its validation, Save, a run (appOpen.mjs, KONJUGATE_LARGE_MODEL_ACTIONS).
    const [directory, nodes, arrays = 'array', actions = 'edit,save,run'] = rest;
    const root = join(import.meta.dirname, '..', '..');
    const output = await new Promise((resolve, reject) => {
        const child = spawn(process.env.KONJUGATE_NODE ?? 'node', [join(root, 'scripts', 'exploreApp.mjs'), join(import.meta.dirname, 'appOpen.mjs'), '--out', join(directory, 'appOpen'), '--minutes', step === 'app' ? '60' : '10', ...(process.env.KONJUGATE_LARGE_MODEL_GPU ? ['--gpu'] : [])], {
            cwd: root, env: { ...process.env, KONJUGATE_LARGE_MODEL: join(directory, 'model.kjt'), KONJUGATE_LARGE_MODEL_NODES: String(nodes), ...(arrays === 'none' ? { KONJUGATE_LARGE_MODEL_MEMBERS: '0' } : {}),
                ...(step === 'app' ? { KONJUGATE_LARGE_MODEL_ACTIONS: actions, KONJUGATE_LARGE_MODEL_RUN_TIME: process.env.KONJUGATE_LARGE_MODEL_RUN_TIME ?? '0.1' } : {}) }, stdio: ['ignore', 'pipe', 'pipe']
        });
        let text = '';
        child.stdout.on('data', (chunk) => { text += chunk; });
        child.stderr.on('data', (chunk) => { text += chunk; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, text }));
    });
    const measured = output.text.split('\n').map((line) => /\{"appOpen".*\}/.exec(line)?.[0]).filter(Boolean).at(-1);
    report = measured ? JSON.parse(measured).appOpen : { code: output.code || 1, diagnostics: output.text.split('\n').slice(-5).join(' ').slice(0, 300) };
} else if (step === 'validate' || step === 'run') {
    // As the app hands a model to its engine (src/engineAdapter.mjs): compact JSON, as it is (encodeEngineInput).
    const [directory, executable] = rest;
    const bundle = await opened(directory);
    const content = bundle.content ?? JSON.stringify(bundle.document);
    const prepared = await timed(async () => writeFile(join(directory, 'input.kjt'), await encodeEngineInput(content)));
    const args = step === 'validate'
        ? ['validate', join(directory, 'input.kjt'), '--report', join(directory, 'validation.bin')]
        : ['run', join(directory, 'input.kjt'), '--configuration', join(directory, 'run.json'), '--output', join(directory, 'result.kjr')];
    const outcome = await engine(executable, args);
    const resultBytes = step === 'run' && outcome.code === 0 ? (await readFile(join(directory, 'result.kjr'))).length : undefined;
    report = { inputMilliseconds: prepared.milliseconds, ...outcome, ...(resultBytes !== undefined ? { resultBytes } : {}) };
} else if (step === 'decode') {
    // As the app and its tests read a result: decoded with its last checkpoint (every caller's default), with all of them, streamed, or
    // held as typed columns with its last checkpoint (recommendation 15).
    const [directory, mode] = rest;
    const bytes = await readFile(join(directory, 'result.kjr'));
    // What is held: the heap and the typed arrays' memory beside it, each counted after a collection.
    const heldNow = () => { globalThis.gc?.(); globalThis.gc?.(); const usage = process.memoryUsage(); return usage.heapUsed + usage.arrayBuffers; };
    const before = heldNow();
    let held = null;
    const done = await timed(async () => {
        if (mode === 'stream') {
            let samples = 0;
            forEachResultBatch(bytes, ({ times }) => { samples += times.length; });
            return samples;
        }
        if (mode === 'columns') {
            held = decodeResultColumns(bytes);
            return held.times.length;
        }
        held = decodeResultFile(bytes, { checkpoints: mode });
        return held.samples.length;
    });
    report = { samples: done.value, checkpoints: held?.checkpoints.length ?? 0, heapBytes: heldNow() - before, milliseconds: done.milliseconds };
} else {
    throw new Error(`Unknown step ${step}.`);
}
console.log(JSON.stringify({ step, ...report, residentBytes: residentBytes() }));
