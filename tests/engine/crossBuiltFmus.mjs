/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The release's crossBuiltFmus check, on one runner (docs/proposals/oneCompilerEveryPlatform.md, "The release check", recommendation 16):
// each Every platform FMU scripts/crossBuildFmus.mjs built on another computer is simulated with FMPy on this one, its binary for this
// platform, and compared, every output at every communication point, with (1) this runner's engine running the same model, (2) this
// runner's own export of it, built by this computer's compiler, and (3) the same FMU built here from the sources it carries. A case
// matches when the cross-built binary gives the engine's numbers to the bit wherever this runner's own export does, and within a relative
// 1e-6 (the Stiff checks' tolerance) where it does not; every difference is reported with its size. It only reports: the
// release does not wait on it, and scripts/everyPlatformChecks.mjs gathers the five runners' reports into what the export dialog says.
//
//   node tests/engine/crossBuiltFmus.mjs <folder of scripts/crossBuildFmus.mjs> [path/to/konjugateEngine] [--report <file.json>]

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { buildInstalledFmu } from '../../src/fmuBuilds.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { platformKey } from '../../src/toolchainPins.mjs';
import { crossBuiltCases } from '../../scripts/crossBuildFmus.mjs';
import { engineOptions, engineReference } from '../../scripts/fmiExamples.mjs';
import { fmpyPlatforms } from './fixtures/fmuFidelityFixture.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const positional = args.filter((arg, index) => !arg.startsWith('--') && !(index > 0 && args[index - 1].startsWith('--')));
const folder = resolve(positional[0] ?? join('out', 'crossBuiltFmus'));
const root = join(import.meta.dirname, '..', '..');
const executable = positional[1] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const reportPath = option('--report');
const python = process.env.PYTHON || 'python3';

function execute(command, commandArgs) {
    return new Promise((done) => {
        let stdout = '';
        let stderr = '';
        const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', (error) => done({ code: null, stdout, stderr: stderr + String(error.message) }));
        child.once('close', (code) => done({ code, stdout, stderr }));
    });
}

// FMPy simulates one FMU and prints its outputs' rows, every number as an exact hexadecimal float.
const simulate = `
import json, sys
${fmpyPlatforms}
from fmpy import simulate_fmu
path, stop, step, names = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), json.loads(sys.argv[4])
result = simulate_fmu(path, stop_time=stop, output_interval=step, output=names)
print(json.dumps([[float(row[name]).hex() for name in ['time', *names]] for row in result]))
`;

// Every output at every communication point, its bits; the time column only to 1e-9 (FMPy adds up the steps, the reference rounds its
// times), as the FMU fidelity checks compare.
const compare = (rows, reference) => {
    let differing = 0;
    let largest = 0;
    let sameTimes = rows.length === reference.length;
    rows.forEach((row, index) => {
        const expectedTime = reference[index]?.[0];
        if (!(Math.abs(row[0] - expectedTime) <= 1e-9 * Math.max(1, Math.abs(expectedTime)))) sameTimes = false;
        row.slice(1).forEach((value, column) => {
            const expected = reference[index]?.[column + 1];
            if (Object.is(value, expected)) return;
            differing += 1;
            largest = Math.max(largest, Math.abs(value - expected) / Math.max(Math.abs(expected), 1e-300));
        });
    });
    return { values: rows.length * Math.max(0, (rows[0]?.length ?? 1) - 1), differing, largestRelative: largest, sameLength: sameTimes };
};

const work = await mkdtemp(join(tmpdir(), 'konjugateCrossBuiltChecks-'));
const report = { platform: platformKey(), cases: [], verdict: 'notRun' };
try {
    if (!existsSync(join(folder, 'manifest.json'))) throw new Error(`${folder} has no manifest.json: build the FMUs first (scripts/crossBuildFmus.mjs).`);
    if ((await execute(python, ['-c', 'import fmpy'])).code !== 0) {
        report.skipped = 'fmpy is not importable (pip install fmpy)';
    } else {
        await writeFile(join(work, 'simulate.py'), simulate);
        const run = async (path, entry, names) => {
            const outcome = await execute(python, [join(work, 'simulate.py'), path, String(entry.stopTime), String(entry.stepSize), JSON.stringify(names)]);
            if (outcome.code !== 0) throw new Error(`FMPy could not run ${path}:\n${outcome.stderr.slice(-2000)}`);
            return JSON.parse(outcome.stdout.trim().split('\n').at(-1)).map((row) => row.map((hex) => (hex.startsWith('-') ? -parseHex(hex.slice(1)) : parseHex(hex))));
        };
        const compiler = await findCCompiler();
        let version = 0;
        for (const entry of await crossBuiltCases()) {
            const caseReport = { name: entry.name, fmiVersion: entry.fmiVersion };
            try {
                const engine = await engineReference(entry, work, executable, entry.document);
                const crossPath = join(folder, entry.file);
                const cross = await run(crossPath, entry, engine.names);
                caseReport.vsEngine = compare(cross, engine.rows);
                // This runner's own export, by this computer's compiler.
                const nativePath = join(work, `native-${entry.file}`);
                await writeFile(nativePath, await generateFmuPackage(entry.document, { modelName: entry.name, fmiVersion: entry.fmiVersion, engineOptions }));
                const native = await run(nativePath, entry, engine.names);
                caseReport.vsNative = compare(cross, native);
                caseReport.nativeVsEngine = compare(native, engine.rows);
                // The cross-built FMU built again here from the sources it carries, in place of its binaries.
                if (compiler.message) {
                    caseReport.rebuilt = { skipped: compiler.message };
                } else {
                    const entries = unzipSync(new Uint8Array(await readFile(crossPath)));
                    const stripped = Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).filter(([name]) => !name.startsWith('binaries/')))));
                    const installed = await installFmuArchive(stripped, { directory: join(work, 'packages'), version: `1.0.${version++}` });
                    const built = await buildInstalledFmu({ fmuDirectory: join(work, 'packages'), guid: installed.guid, version: installed.version, engine: executable, sdkPath: join(root, 'engine'), compiler, confirm: async () => true });
                    if (built.status !== 'built') {
                        caseReport.rebuilt = { failed: `${built.message ?? built.status}` };
                    } else {
                        const library = new Uint8Array(await readFile(built.libraryPath));
                        const rebuiltPath = join(work, `rebuilt-${entry.file}`);
                        await writeFile(rebuiltPath, Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, name.startsWith('binaries/') && !name.endsWith('/') ? library : bytes])))));
                        caseReport.rebuilt = { compiler: compiler.banner.split('\n')[0], vsEngine: compare(await run(rebuiltPath, entry, engine.names), engine.rows) };
                    }
                }
                // Bit for bit where this runner's own export already gives the engine's numbers to the bit; else within the Stiff checks' 1e-6.
                const { differing, largestRelative, sameLength } = caseReport.vsEngine;
                caseReport.matched = sameLength && (caseReport.nativeVsEngine.differing === 0 ? differing === 0 : largestRelative <= 1e-6);
            } catch (error) {
                caseReport.error = String(error.message ?? error).slice(0, 2000);
                caseReport.matched = false;
            }
            report.cases.push(caseReport);
            const shown = caseReport.error ? `error: ${caseReport.error.split('\n')[0]}`
                : `vs engine ${caseReport.vsEngine.differing}/${caseReport.vsEngine.values} differ (≤ ${caseReport.vsEngine.largestRelative.toExponential(2)}), vs this runner's export ${caseReport.vsNative.differing} differ, rebuilt ${caseReport.rebuilt.vsEngine ? `${caseReport.rebuilt.vsEngine.differing} differ` : caseReport.rebuilt.skipped ?? caseReport.rebuilt.failed}`;
            console.log(`${caseReport.matched ? '✓' : '✗'} ${entry.file} on ${report.platform}: ${shown}`);
        }
        report.verdict = report.cases.every((entry) => entry.matched) ? 'matched' : 'differs';
        report.largestRelative = Math.max(0, ...report.cases.map((entry) => entry.vsEngine?.largestRelative ?? 0));
    }
} catch (error) {
    report.error = String(error.message ?? error);
    console.error(report.error);
} finally {
    if (reportPath) await writeFile(reportPath, `${JSON.stringify(report, null, 4)}\n`);
    await rm(work, { recursive: true, force: true });
}
console.log(`Cross-built FMUs on ${report.platform}: ${report.verdict}${report.skipped ? ` (${report.skipped})` : ''}.`);

// A C99 hexadecimal float ("0x1.8p+1", "inf", "nan") as Python's float.hex writes it, to the exact double.
function parseHex(text) {
    if (text === 'inf') return Infinity;
    if (text === 'nan') return Number.NaN;
    const match = /^0x([01])\.?([0-9a-f]*)p([+-]\d+)$/.exec(text);
    if (!match) return Number(text);
    const [, lead, fraction, exponent] = match;
    const mantissa = Number(BigInt(`0x${lead}${fraction || '0'}`));
    const shift = Number(exponent) - 4 * (fraction || '0').length;
    // In two steps, so a shift beyond a double's range (a subnormal) does not overflow 2 ** shift on the way.
    return mantissa * 2 ** Math.trunc(shift / 2) * 2 ** (shift - Math.trunc(shift / 2));
}
