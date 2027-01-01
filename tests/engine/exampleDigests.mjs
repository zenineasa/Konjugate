/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Contract: every bundled example gives the same numbers, to the bit, as the engine of the release the digests were recorded
// from (docs/proposals/unifiedEntityEditors.md, Compatibility tests). Each example is validated and run for one fixed span (5 s, its
// global step 0.01 s, a sample every 0.05 s) with its own method: the method, tolerance, steps per global step and Jacobian of its
// active run configuration, Euler node by node when it names none, so a stiff example runs with the method it was written for. The
// times and state values of every sample, as recorded, are hashed in order, and the hash must equal the one in
// expected/exampleDigests.json. A tolerance would let a change in arithmetic through unnoticed; a hash does not.
//
//   node tests/engine/exampleDigests.mjs <konjugateEngine>            compares
//   node tests/engine/exampleDigests.mjs <konjugateEngine> --write    records them all from that engine (a released one)
//   node tests/engine/exampleDigests.mjs <konjugateEngine> --record papers/a.kjt [...] --with "<which engine>"
//                                                                    records those examples only, from that engine (a released one,
//                                                                    or one that can run them, said in --with), as recordedLater
//
// Each digest says which engine it came from: `recordedWith` for all of them, except the examples listed under `recordedLater`, each
// list with the engine it was recorded with (an example the released engine cannot run, added after it). --write records every digest
// from the one engine given, so it leaves no `recordedLater`. A list with a `platform` ("darwin-arm64") holds on that platform only: a
// project that keeps an FMU runs the FMU's own binary for the computer, which differs from one platform to another (or is missing), so
// elsewhere its examples are skipped, said as such.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { forEachResultBatch } from '../../src/engineProtocol.mjs';
import { startEngineRun } from '../../src/engineAdapter.mjs';
import { installProjectAttachments } from '../../src/fmuPackage.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { applyRootPortSignals } from '../../src/components.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { copyrightNotice } from '../../scripts/copyrightNotice.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const expectedPath = fileURLToPath(new URL('./expected/exampleDigests.json', import.meta.url));
const configuration = { targetTime: 5, globalTimeStep: 0.01, outputInterval: 0.05 };

// An example's own method from its active run configuration, added to the fixed span (none for one that names no method).
async function ownMethod(path) {
    const document = JSON.parse((await decodeProjectBundle(await readFile(path))).content);
    const runs = document.runConfigurations ?? [];
    const active = runs.find((run) => run.id === document.activeRunConfigurationId) ?? runs[0] ?? {};
    return Object.fromEntries(['method', 'tolerance', 'stepsPerGlobalStep', 'jacobian'].filter((key) => active[key] !== undefined).map((key) => [key, active[key]]));
}

function execute(executable, args) {
    return new Promise((resolve, reject) => {
        // A Python program finds the SDK as the app gives it (KONJUGATE_PYTHON_SDK names a released one when recording).
        const env = { ...process.env, PYTHONPATH: process.env.KONJUGATE_PYTHON_SDK ?? join(root, 'engine', 'sdk', 'python') };
        const child = spawn(executable, args, { env, stdio: ['ignore', 'ignore', 'ignore'] });
        child.once('error', reject);
        child.once('exit', resolve);
    });
}

async function examples(directory) {
    const found = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) found.push(...await examples(path));
        else if (entry.name.endsWith('.kjt')) found.push(path);
    }
    return found.sort();
}

// A project that carries files (container version 2: an FMU's archive, docs/proposals/fmuImportWorkflow.md stage 8) is run as the app's
// own command line runs it (src/main.mjs runCliMode, docs/engineCli.md): each attachment checked against its SHA-256 as it is read,
// its FMUs installed into a library of the run's own, and the document run through the app's engine adapter, which resolves an FMU node
// for the engine; the engine binary itself reads container version 1 only and knows nothing of FMUs. The same engine, the result file
// it wrote hashed as every other's. null for a project without attachments, which the engine binary runs directly.
async function runWithAttachments(path, configurationFile, outputPath) {
    const bundle = await decodeProjectBundle(await readFile(path));
    if (!bundle.attachments?.length) return null;
    const packages = join(directory, 'packages');
    let execution;
    try {
        const content = (await installProjectAttachments(packages, bundle.content, bundle.attachments)).content;
        const runnable = JSON.stringify(stripEdgeGroups(executionProjectDocument(applyRootPortSignals(JSON.parse(content)))));
        process.env.KONJUGATE_ENGINE_PATH = executable;
        const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: packages, disabledFmuKeys: [] };
        execution = await startEngineRun(runnable, { ...configurationFile, pacing: { mode: 'fastest' } }, options, { retainResult: true });
    } catch (error) {
        // Its FMU has no binary for this computer, say.
        return `does not run alone (${error.message})`;
    }
    if (!execution.available) return 'does not run alone (no engine)';
    try {
        await execution.completion;
        await writeFile(outputPath, await readFile(execution.resultPath));
        return 0;
    } catch {
        return 'does not run alone (the run failed)';
    } finally {
        await execution.cleanup();
    }
}

// The samples' times and values, as IEEE-754 doubles in the order recorded, hashed.
// Read batch by batch through the result's index, never the whole result decoded (docs/proposals/largerProjects.md, recommendation 14):
// each sample's time and states' values, then its states' ids, the bytes the digests were recorded from.
function digest(bytes) {
    const hash = createHash('sha256');
    let ids = null;
    forEachResultBatch(bytes, ({ stateIds, times, values }) => {
        ids ??= Buffer.from(new BigUint64Array(stateIds.map((stateId) => BigInt(stateId))).buffer);
        const width = stateIds.length;
        for (let sample = 0; sample < times.length; sample += 1) {
            const row = new Float64Array(width + 1);
            row[0] = times[sample];
            row.set(values.subarray(sample * width, (sample + 1) * width), 1);
            hash.update(Buffer.from(row.buffer));
            hash.update(ids);
        }
    });
    return hash.digest('hex');
}

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const write = process.argv.includes('--write');
const recordAt = process.argv.indexOf('--record');
const withAt = process.argv.indexOf('--with');
const recording = recordAt === -1 ? null : process.argv.slice(recordAt + 1, withAt > recordAt ? withAt : undefined).filter((arg) => !arg.startsWith('--'));
if (recording && (!recording.length || withAt === -1 || !process.argv[withAt + 1])) {
    throw new Error('--record names the examples to record and --with says which engine records them, as "the engine of Konjugate 3.0.0".');
}
const directory = await mkdtemp(join(tmpdir(), 'konjugateExampleDigests-'));
const digests = {};
try {
    for (const path of await examples(join(root, 'examples'))) {
        const name = relative(join(root, 'examples'), path);
        if (recording && !recording.includes(name)) continue;
        const safe = name.replace(/\W+/g, '_');
        const inputPath = join(directory, `${safe}.kjt`);
        const configurationPath = join(directory, `${safe}.json`);
        const outputPath = join(directory, `${safe}.kjr`);
        const run = { name: safe, ...configuration, ...(await ownMethod(path)) };
        await writeFile(inputPath, await readFile(path));
        await writeFile(configurationPath, JSON.stringify(run));
        const withAttachments = await runWithAttachments(path, run, outputPath);
        const code = withAttachments ?? await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
        // An example that needs a live source (a data log, a broker) does not run alone: that it does not is recorded too.
        digests[name] = code === 0 ? digest(await readFile(outputPath)) : typeof code === 'string' ? code : `does not run alone (exit ${code})`;
    }
    if (recording) {
        const missing = recording.filter((name) => !(name in digests));
        if (missing.length) throw new Error(`No such example: ${missing.join(', ')}.`);
        const expected = JSON.parse(await readFile(expectedPath, 'utf8'));
        // Each named example leaves the list it was recorded with before, and joins one of its own.
        const later = (expected.recordedLater ?? []).map((entry) => ({ ...entry, examples: entry.examples.filter((name) => !recording.includes(name)) }))
            .filter((entry) => entry.examples.length);
        later.push({ recordedWith: process.argv[withAt + 1], examples: recording });
        const merged = { ...expected.digests, ...Object.fromEntries(recording.map((name) => [name, digests[name]])) };
        await writeFile(expectedPath, `${JSON.stringify({
            ...expected, recordedLater: later, digests: Object.fromEntries(Object.keys(merged).sort().map((name) => [name, merged[name]]))
        }, null, 4)}\n`);
        for (const name of recording) console.log(`Recorded ${name}: ${digests[name]}`);
    } else if (write) {
        await writeFile(expectedPath, `${JSON.stringify({
            copyright: copyrightNotice(),
            recordedWith: process.argv[process.argv.indexOf('--write') + 1] ?? 'a released engine',
            configuration,
            ownMethod: true,
            digests
        }, null, 4)}\n`);
        console.log(`Recorded the digests of ${Object.keys(digests).length} examples.`);
    } else {
        const expected = JSON.parse(await readFile(expectedPath, 'utf8'));
        assert.deepEqual(expected.configuration, configuration, 'The digests were recorded with another configuration.');
        assert.equal(expected.ownMethod, true, 'The digests were recorded with every example under Euler, not with its own method.');
        const unrecorded = (expected.recordedLater ?? []).flatMap((entry) => entry.examples).filter((name) => !(name in expected.digests));
        assert.deepEqual(unrecorded, [], 'recordedLater names examples with no digest.');
        // The engine each example's digest came from.
        const recordedWith = (name) => (expected.recordedLater ?? []).find((entry) => entry.examples.includes(name))?.recordedWith ?? expected.recordedWith;
        const here = `${process.platform}-${process.arch}`;
        const elsewhere = new Set((expected.recordedLater ?? []).filter((entry) => entry.platform && entry.platform !== here).flatMap((entry) => entry.examples));
        for (const name of elsewhere) console.log(`Skipped ${name}: its digest was recorded on ${(expected.recordedLater.find((entry) => entry.examples.includes(name))).platform}, where its FMU's binary runs; this is ${here}.`);
        const differing = Object.keys({ ...expected.digests, ...digests }).filter((name) => !elsewhere.has(name) && expected.digests[name] !== digests[name]);
        const unrecordedHere = differing.filter((name) => !(name in expected.digests));
        assert.deepEqual(differing, [], `These examples no longer give the numbers they were recorded with, to the bit: ${differing.map((name) => `${name} (${name in expected.digests ? recordedWith(name) : 'not recorded'})`).join(', ')}${
            unrecordedHere.length ? `. Record a new example from a released engine: node tests/engine/exampleDigests.mjs <released konjugateEngine> --record ${unrecordedHere.join(' ')} --with "the engine of Konjugate <version>"` : ''}`);
        const bySource = new Map();
        const compared = Object.keys(digests).filter((name) => !elsewhere.has(name));
        for (const name of compared) bySource.set(recordedWith(name), (bySource.get(recordedWith(name)) ?? 0) + 1);
        console.log(`Every bundled example compared here (${compared.length} of ${Object.keys(digests).length}) gives the numbers it was recorded with, to the bit: ${[...bySource].map(([source, count]) => `${count} from ${source}`).join('; ')}.`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
