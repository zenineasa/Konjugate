/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Konjugate in folders named outside ASCII, as a user name makes them (the temp folder and the app's data are under it): with the
// engine's temp folder, where it builds programs, and the folder installed FMUs are in all named "naïve 中文 Müller", Reference FMUs
// (one reading a file from its own resources) run, and an FMU Konjugate exports builds and runs, each bit for bit as in a plain folder.
// On Windows that name is outside every code page, so a narrow call anywhere on the way (starting the compiler, loading a library, an
// FMU opening its resource) fails it; the engine's code page there is UTF-8 (engine/konjugateEngine.manifest).
//
// Run with Konjugate's own compiler, Zig, the automatic choice (src/konjugateCompiler.mjs; docs/proposals/zigEngine.md, stage 3), which
// must pass; then with each compiler this computer has (on a Mac Xcode's clang++, else c++ on PATH, and on Windows cl.exe too), each
// named with its result: a compiler that cannot build there fails only when chosen in Settings (MinGW-w64's GCC cannot write its
// object file in such a folder: "can't create …\\naïve ?? Müller\\temp\\cc….o: Invalid argument"), so it is reported, not failed.
//
//   node tests/engine/foldersOutsideAscii.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { fmiNodeFromPorts, implementationForFile } from '../../src/nodeProgram.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { engineOptionsFor, installReferenceFmu, referenceCases, referenceHostDocument } from './fixtures/referenceFmuFidelity.mjs';
import { document } from './fixtures/fmuFidelityFixture.mjs';
import { ensureEngineZig } from '../../scripts/engineZig.mjs';

const root = join(import.meta.dirname, '..', '..');
const base = await mkdtemp(join(tmpdir(), 'konjugateFoldersOutsideAscii-'));
// A plain folder and one named outside ASCII for each compiler's run, so none finds what another installed.
let runs = 0;
const foldersFor = () => { runs += 1; return { plain: join(base, `plain${runs}`), odd: join(base, `na\u00efve \u4e2d\u6587 M\u00fcller ${runs}`) }; };

// `work` with the temp folder of this process, and so of the engine it starts, in `folder`.
async function inTemp(folder, work) {
    const temp = join(folder, 'temp');
    await mkdir(temp, { recursive: true });
    const kept = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
    Object.assign(process.env, { TEMP: temp, TMP: temp, TMPDIR: temp });
    try {
        return await work();
    } finally {
        for (const [name, value] of Object.entries(kept)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    }
}

const valuesOf = (run, what) => {
    assert.ok(run.result && !run.error, `${what}: the run failed: ${run.error ?? run.diagnostics ?? 'no result'}`);
    return run.result.samples.flatMap((sample) => [sample.time, ...sample.states.map((state) => state.value)]);
};

async function referenceRun(fmiVersion, testCase, folder) {
    return inTemp(folder, async () => {
        const packages = join(folder, 'packages', fmiVersion);
        await mkdir(packages, { recursive: true });
        const { installed, ports } = await installReferenceFmu(fmiVersion, testCase.name, packages);
        const host = referenceHostDocument({ guid: installed.guid, version: installed.version, ports, values: testCase.values, stepSize: testCase.stepSize });
        const run = await runWithEngine(JSON.stringify(host),
            { targetTime: testCase.stopTime, globalTimeStep: testCase.stepSize, outputInterval: testCase.stepSize, pacing: { mode: 'fastest' } },
            engineOptionsFor(packages));
        return valuesOf(run, `FMI ${fmiVersion} ${testCase.name} in ${folder}`);
    });
}

async function exportedRun(folder) {
    return inTemp(folder, async () => {
        const packages = join(folder, 'packages', 'exported');
        await mkdir(packages, { recursive: true });
        const options = { applicationPath: root, resourcesPath: '', packaged: false };
        const buffer = await generateFmuPackage(document, { modelName: 'Elsewhere', fmiVersion: '2.0', engineOptions: options });
        const installed = await installFmuArchive(buffer, { directory: packages });
        const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
        let next = 100;
        const built = fmiNodeFromPorts({ name: 'Elsewhere', states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => next++ });
        const host = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['fmuStartValues'], edges: [], nodes: [{ id: 1, name: 'Elsewhere', states: built.states, sourceTerms: [], implementation: implementationForFile(built.implementation) }] };
        const run = await runWithEngine(JSON.stringify(host), { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, pacing: { mode: 'fastest' } },
            { ...options, fmuDirectory: packages, disabledFmuKeys: [] });
        return valuesOf(run, `the exported FMU in ${folder}`);
    });
}

// This computer's compilers, as the engine finds them when none is named: on a Mac Xcode's clang++, else c++; on Windows cl.exe too.
function computerCompilers() {
    const found = (command, args) => {
        try {
            return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).find(Boolean)?.trim() || null;
        } catch {
            return null;
        }
    };
    const compilers = [];
    if (process.platform === 'darwin') compilers.push(found('xcrun', ['-find', 'clang++']));
    else compilers.push(found(process.platform === 'win32' ? 'where' : 'which', ['c++']));
    if (process.platform === 'win32') compilers.push(found('where', ['cl.exe']));
    return compilers.filter(Boolean);
}

// Every check, with KONJUGATE_CXX naming `compiler` for the engine and the builds it starts; the values compared, or the error.
async function checkWith(compiler) {
    const kept = process.env.KONJUGATE_CXX;
    process.env.KONJUGATE_CXX = compiler;
    const folders = foldersFor();
    try {
        const lines = [];
        for (const fmiVersion of ['2.0', '3.0']) {
            for (const testCase of referenceCases.cases.filter((entry) => ['Dahlquist', 'BouncingBall', 'Resource'].includes(entry.name))) {
                const plain = await referenceRun(fmiVersion, testCase, folders.plain);
                const odd = await referenceRun(fmiVersion, testCase, folders.odd);
                assert.equal(odd.length, plain.length, `FMI ${fmiVersion} ${testCase.name}: ${odd.length} values in the folder named outside ASCII, ${plain.length} in the plain one.`);
                odd.forEach((value, index) => assert.ok(Object.is(value, plain[index]), `FMI ${fmiVersion} ${testCase.name}: value ${index} is ${value} in the folder named outside ASCII, ${plain[index]} in the plain one.`));
                lines.push(`FMI ${fmiVersion} ${testCase.name}`);
            }
        }
        const plain = await exportedRun(folders.plain);
        const odd = await exportedRun(folders.odd);
        assert.deepEqual(odd, plain, 'The FMU exported, built and run in the folder named outside ASCII ran otherwise than in the plain one.');
        return `${lines.join(', ')} and an FMU Konjugate exports (${odd.length} values)`;
    } finally {
        if (kept === undefined) delete process.env.KONJUGATE_CXX;
        else process.env.KONJUGATE_CXX = kept;
    }
}

try {
    const zig = process.env.KONJUGATE_ZIG || await ensureEngineZig();
    const ran = await checkWith(zig);
    console.log(`✓ Folders named outside ASCII, with Konjugate's compiler (${zig}): ${ran} run bit for bit as in a plain folder.`);
    for (const compiler of computerCompilers()) {
        try {
            await checkWith(compiler);
            console.log(`✓ The same with this computer's ${compiler}.`);
        } catch (error) {
            const reason = String(error?.message ?? error).split(/\r?\n/).find((line) => /can't create|cannot|error/i.test(line)) ?? String(error?.message ?? error).split(/\r?\n/)[0];
            console.log(`ℹ This computer's ${compiler} cannot build in a folder named outside ASCII (only when chosen in Settings): ${reason.trim()}`);
        }
    }
} finally {
    await rm(base, { recursive: true, force: true });
}
