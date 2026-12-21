/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An export rounds as the engine does, bit for bit, on every platform: a model whose every derivative is a product with a sum (the Lorenz
// system under Euler, tests/engine/fixtures/multiplyAddRounding.mjs), exported as an FMU (FMI 2.0, driven by the engine's own runFmu,
// which prints every bit; an FMI 3.0 export's model is the same source, checked bit for bit against FMI 2.0's by fmi3ExportFidelity.mjs) and as a C++ program (built with the engine's own flags), each compared with the engine's run of the
// project. The engine's interpreter rounds each operation of an equation on its own; on macOS the engine and the code Konjugate builds
// contract a multiply-add within one expression, so an export writes each equation as KONJUGATE_AS_INTERPRETED (src/codeExport.mjs).
//
// Both roundings, every run:
//   - the export as it is built must match the engine exactly; when it does not, it is built again with each multiply-add rounded once
//     and run, and the failure says whether the difference is that rounding (the fused build matches) or something else;
//   - the sentinel: the same export built with each multiply-add rounded once must differ from the engine. If it matched, the build
//     would not be fusing at all, and the first check would prove nothing about the rounding. It needs clang (this computer's, or
//     Konjugate's own Zig, which the release checks pack on every runner); where none can build it, or the processor has no fused
//     multiply-add, it says so and that half is skipped.
//
// The Lorenz system is chaotic: a difference in the last bit of any step grows to the leading digits within a few seconds, so the C++
// program's 15-digit output shows a difference in rounding as plainly as runFmu's every bit does.
//
//   node tests/engine/multiplyAddRounding.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { runRealEngine } from './fixtures/fmuFidelityFixture.mjs';
import { buildFused, engineContractFlag, lorenz, lorenzDocument, lorenzStateIds, mismatchMessage, root, run } from './fixtures/multiplyAddRounding.mjs';

const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const cxx = process.env.CXX || 'c++';
const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const libraryExtension = process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
const stateNames = ['Lorenz.X', 'Lorenz.Y', 'Lorenz.Z'];
// The C++ program writes 15 significant digits; a difference in rounding has grown far past this by the end (checked by the sentinel).
const programTolerance = 1e-12;

const directory = await mkdtemp(join(tmpdir(), 'konjugateMultiplyAdd-'));
const zigEnvironment = { ZIG_GLOBAL_CACHE_DIR: join(directory, 'zigCache'), ZIG_LOCAL_CACHE_DIR: join(directory, 'zigCache') };
let builds = 0;
try {
    const document = lorenzDocument();
    const engine = await runRealEngine(executable, directory, document, 'lorenz', { targetTime: lorenz.targetTime, globalTimeStep: lorenz.globalTimeStep, outputInterval: lorenz.outputInterval });
    const engineRows = engine.samples.map((sample) => [sample.time, ...lorenzStateIds.map((id) => sample.states.find((state) => state.stateId === id).value)]);
    assert.equal(engineRows.length, Math.round(lorenz.targetTime / lorenz.outputInterval) + 1, 'The engine records every output time.');

    // The first difference between the engine's rows and `rows` ({ name, time, original, export }), or null; `close` compares two values.
    const firstDifference = (rows, close) => {
        for (const engineRow of engineRows) {
            const row = rows.find((candidate) => Math.abs(candidate[0] - engineRow[0]) < 1e-9);
            if (!row) return { name: 'the row', time: engineRow[0], original: 'a row', export: 'none' };
            for (let index = 1; index < engineRow.length; index += 1) {
                if (!close(row[index], engineRow[index])) return { name: stateNames[index - 1], time: engineRow[0], original: engineRow[index], export: row[index] };
            }
        }
        return null;
    };
    const exact = (a, b) => a === b;
    const sameRows = (a, b) => a.length === b.length && a.every((row, index) => row.length === b[index].length && row.every((value, column) => Object.is(value, b[index][column])));
    const toProgramDigits = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= programTolerance * Math.max(1, Math.abs(b));
    const largestGap = (rows) => Math.max(...engineRows.map((engineRow) => {
        const row = rows.find((candidate) => Math.abs(candidate[0] - engineRow[0]) < 1e-9);
        return row ? Math.max(...engineRow.slice(1).map((value, index) => Math.abs(row[index + 1] - value))) : Infinity;
    }));

    // ---- the FMU, through the engine's runFmu (every bit printed) ----------------------------------------------------------------
    const fmuRows = async ({ rounding = 'engine', compiler = null } = {}) => {
        builds += 1;
        const bytes = await generateFmuPackage(document, { modelName: 'Lorenz', engineOptions, rounding, compiler });
        const entries = unzipSync(bytes);
        const binary = Object.keys(entries).find((name) => name.startsWith('binaries/') && name.endsWith(libraryExtension));
        const library = join(directory, `lorenz${builds}${libraryExtension}`);
        await writeFile(library, entries[binary]);
        const configuration = join(directory, `runFmu${builds}.json`);
        const output = join(directory, `runFmu${builds}.csv`);
        await writeFile(configuration, JSON.stringify({ targetTime: lorenz.targetTime, globalTimeStep: lorenz.globalTimeStep, outputInterval: lorenz.outputInterval }));
        const xml = Buffer.from(entries['modelDescription.xml']).toString('utf8');
        const driven = await run(executable, ['runFmu', library, '--state-count', '3', '--configuration', configuration, '--output', output, '--guid', /guid="([^"]+)"/.exec(xml)[1]]);
        assert.equal(driven.code, 0, `runFmu must drive the FMU: ${driven.output}`);
        return (await readFile(output, 'utf8')).trim().split('\n').map((line) => line.split(',').map(Number)).filter((row) => Number.isFinite(row[0]));
    };

    // ---- the C++ program, built with the engine's own flags ----------------------------------------------------------------------
    const programRows = async ({ rounding = 'engine', compiler = null } = {}) => {
        builds += 1;
        const source = join(directory, `lorenz${builds}.cpp`);
        const binary = join(directory, `lorenz${builds}${process.platform === 'win32' ? '.exe' : ''}`);
        const output = join(directory, `lorenz${builds}.csv`);
        await writeFile(source, generateStandaloneProgram(document, 'cpp', { rounding }));
        const flags = ['-std=c++20', '-O1', engineContractFlag, source, '-o', binary];
        const built = compiler ? await run(compiler, ['c++', ...flags], { env: zigEnvironment }) : await run(cxx, flags);
        if (built.code !== 0) throw new Error(`The exported C++ program does not build: ${built.output}`);
        const ran = await run(binary, ['--target-time', String(lorenz.targetTime), '--output', output]);
        assert.equal(ran.code, 0, `The exported C++ program must run: ${ran.output}`);
        return (await readFile(output, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
    };

    // Each export: as built, bit for bit (its rounding named when it is not); then the sentinel, built with each multiply-add rounded once.
    const check = async (what, build, close, shown) => {
        const rows = await build({});
        const first = firstDifference(rows, close);
        if (first) {
            const again = await buildFused((compiler) => build({ rounding: 'fused', compiler }), directory);
            const fused = again.skipped ? { skipped: again.skipped }
                : { matchesEngine: !firstDifference(again.value, close), matchesExport: sameRows(again.value, rows) };
            assert.fail(mismatchMessage(what, first, fused));
        }
        console.log(`✓ ${what}: the engine's numbers ${shown} at ${engineRows.length} times.`);
        const sentinel = await buildFused((compiler) => build({ rounding: 'fused', compiler }), directory);
        if (sentinel.skipped) {
            console.log(`  (${what} with each multiply-add rounded once not built: ${sentinel.skipped})`);
            return;
        }
        assert.ok(firstDifference(sentinel.value, close), `${what} built with each multiply-add rounded once (${sentinel.compiler}) gives the engine's numbers too: the build does not fuse any multiply-add, so the check above does not show that the export keeps the engine's rounding. Is clang still told to contract (src/codeExport.mjs, cppFusedDefinition)?`);
        console.log(`✓ ${what} built with each multiply-add rounded once (${sentinel.compiler}) differs from the engine (by up to ${largestGap(sentinel.value).toPrecision(3)}), as it must.`);
    };

    await check('FMI 2.0 export', (options) => fmuRows(options), exact, 'bit for bit');
    await check('C++ program export', (options) => programRows(options), toProgramDigits, 'to every one of its 15 digits');
    console.log('✓ Multiply-add rounding: the FMU and C++ exports round each equation as the engine does.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
