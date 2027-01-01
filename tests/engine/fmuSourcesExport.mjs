/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// An FMU exported with its C++ sources (docs/proposals/oneCompilerEveryPlatform.md, Part C1, recommendation 14), in FMI 2.0 and 3.0:
// sources/ holds the generated model, the glue, the one Konjugate header they include, a build description and a README, and an FMI 2.0
// description lists them; with its binaries taken out, the FMU is installed and built from those sources as Konjugate builds any FMU
// that carries them (src/fmuBuilds.mjs, the engine's buildFmuSources), and the library built gives the shipped binary's numbers, every
// output at every step, to the bit, checked with FMPy. The models: the fidelity fixture under Euler, node by node and under BDF, and the
// digital PID example, a program in the current format.
//
//   node tests/engine/fmuSourcesExport.mjs [path/to/konjugateEngine]
//   KONJUGATE_CXX=<path to zig> node tests/engine/fmuSourcesExport.mjs   (built with Konjugate's own compiler, Zig)

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { buildInstalledFmu } from '../../src/fmuBuilds.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { document as fixtureDocument, fmpyPlatforms, globalTimeStep } from './fixtures/fmuFidelityFixture.mjs';
import { pid, pidCpp } from './fixtures/programModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const builder = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const python = process.env.PYTHON || 'python3';
const execute = (command, args) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
});

// KONJUGATE_CXX names a C++ compiler to build with instead, its C driver found as the app finds it (Konjugate's own Zig, say).
const compiler = await findCCompiler(process.env.KONJUGATE_CXX ? { cxxOverride: process.env.KONJUGATE_CXX } : {});
if (compiler.message) {
    console.log(`  (skipping building an exported FMU from its sources: no C compiler here -- ${compiler.message})`);
    process.exit(0);
}
if ((await execute(python, ['-c', 'import fmpy'])).code !== 0) {
    console.log('  (skipping building an exported FMU from its sources: fmpy not importable -- pip install fmpy)');
    process.exit(0);
}

// The shipped FMU and the same FMU with the library built from its sources in place of its binary, simulated with FMPy: whether every
// output at every step has the same bits.
const compare = `
import json, sys
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description
shipped, rebuilt, stop, step = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
names = [v.name for v in read_model_description(shipped).modelVariables if v.causality == 'output']
a = simulate_fmu(shipped, stop_time=stop, output_interval=step, output=names)
b = simulate_fmu(rebuilt, stop_time=stop, output_interval=step, output=names)
print(json.dumps({'outputs': len(names), 'rows': len(a), 'identical': all(a[n].tobytes() == b[n].tobytes() for n in ['time', *names])}))
`;

const packages = await mkdtemp(join(tmpdir(), 'konjugateFmuSourcesExport-'));
try {
    await writeFile(join(packages, 'compare.py'), compare);
    const fixture = (method) => ({ ...fixtureDocument, runConfigurations: [{ id: 900, globalTimeStep, outputInterval: globalTimeStep, ...(method ? { method } : {}) }], activeRunConfigurationId: 900 });
    const pidModel = pid('cpp', pidCpp);
    const models = [
        ['the fidelity fixture, Euler, node by node', fixture(), 1.2, globalTimeStep],
        ['the fidelity fixture, BDF', fixture('bdf'), 1.2, globalTimeStep],
        ['the digital PID example (a program in the current format)', pidModel, 0.5, pidModel.runConfigurations[0].outputInterval]
    ];
    let version = 0;
    for (const [label, model, stop, step] of models) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const what = `${label}, FMI ${fmiVersion}`;
            const archive = await generateFmuPackage(model, {
                modelName: 'WithSources', fmiVersion, includeSources: true, engineOptions: { applicationPath: root, resourcesPath: '', packaged: false }
            });
            const entries = unzipSync(new Uint8Array(archive));
            const glue = fmiVersion === '3.0' ? 'fmi3Glue.cpp' : 'fmiGlue.cpp';
            for (const file of ['buildDescription.xml', 'model.cpp', glue, 'konjugate/simulationModel.hpp', 'README.txt']) {
                assert.ok(entries[`sources/${file}`], `${what}: sources/${file} is missing.`);
            }
            assert.ok(!Object.keys(entries).some((name) => /^sources\/.*(binaries|darwin|linux|win)/.test(name)), `${what}: sources/ names no platform.`);
            if (fmiVersion === '2.0') {
                assert.match(strFromU8(entries['modelDescription.xml']), /<SourceFiles>\s*<File name="model\.cpp"\/>\s*<File name="fmiGlue\.cpp"\/>\s*<\/SourceFiles>/, `${what}: the description lists the sources.`);
            }
            // Its binaries taken out: built from its sources as any FMU that carries them, with this computer's compiler or Zig.
            const stripped = Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).filter(([name]) => !name.startsWith('binaries/')))));
            const installed = await installFmuArchive(stripped, { directory: packages, version: `1.0.${version++}` });
            const built = await buildInstalledFmu({ fmuDirectory: packages, guid: installed.guid, version: installed.version, engine: builder, sdkPath: join(root, 'engine'), compiler, confirm: async () => true });
            assert.equal(built.status, 'built', `${what}: ${built.message ?? built.status}\n${built.log ?? ''}`);
            const library = new Uint8Array(await readFile(built.libraryPath));
            const rebuilt = Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, name.startsWith('binaries/') && !name.endsWith('/') ? library : bytes]))));
            const shippedPath = join(packages, 'shipped.fmu');
            const rebuiltPath = join(packages, 'rebuilt.fmu');
            await writeFile(shippedPath, archive);
            await writeFile(rebuiltPath, rebuilt);
            const outcome = await execute(python, [join(packages, 'compare.py'), shippedPath, rebuiltPath, String(stop), String(step)]);
            assert.equal(outcome.code, 0, `${what}: FMPy could not run the two:\n${outcome.stderr}`);
            const { outputs, rows, identical } = JSON.parse(outcome.stdout.trim().split('\n').at(-1));
            assert.ok(identical, `${what}: built from its sources with ${compiler.banner}, the library does not give the shipped binary's numbers.`);
            console.log(`✓ ${what}: built from its sources with ${compiler.banner.split('\n')[0]}, ${outputs} outputs at ${rows} steps equal the shipped binary's to the bit.`);
        }
    }
} finally {
    await rm(packages, { recursive: true, force: true });
}
