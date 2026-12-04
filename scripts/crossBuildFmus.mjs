/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The release's crossBuiltFmus check, its first half (docs/proposals/oneCompilerEveryPlatform.md, "The release check", recommendation 16):
// on one computer, with the pinned Zig, every case below exported as an Every platform FMU with its C++ sources, FMI 2.0 and 3.0, into one
// folder with a manifest. tests/engine/crossBuiltFmus.mjs then runs them on each CI runner against that runner's engine, its own export
// and a build from the sources, and scripts/everyPlatformChecks.mjs gathers what matched.
//
//   node scripts/crossBuildFmus.mjs --out out/crossBuiltFmus [--engine path/to/konjugateEngine]
//
// Zig is taken from KONJUGATE_ZIG, else unpacked from out/packageResources/toolchains (scripts/packToolchains.mjs). The cases are those
// of the FMI compatibility page, the FMU fidelity fixture under Euler, Runge–Kutta 4, Rodas4 and BDF, and the digital PID example (a
// program in the current format).

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { everyPlatformTargets, generateFmuPackage } from '../src/fmiExport.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { stripEdgeGroups } from '../src/edgeGroups.mjs';
import { ensureToolchain } from '../src/packedToolchains.mjs';
import { packedFileName, platformKey, zigPin } from '../src/toolchainPins.mjs';
import { engineOptions, exportDocument, fmiExamples, repositoryRoot } from './fmiExamples.mjs';
import { document as fixtureDocument } from '../tests/engine/fixtures/fmuFidelityFixture.mjs';
import { pid, pidCpp } from '../tests/engine/fixtures/programModels.mjs';

// Each case as the FMI examples are described (fmiExamples.mjs's engineReference reads them): its flattened document with the run
// configuration it is exported under, the run, and the times sampled.
export async function crossBuiltCases() {
    const cases = [];
    for (const example of fmiExamples) {
        cases.push({ name: example.name, document: await exportDocument(example), run: example.run, startTime: example.startTime, stopTime: example.stopTime, stepSize: example.stepSize });
    }
    for (const method of ['nodeByNode', 'rungeKutta4', 'rodas4', 'bdf']) {
        const document = stripEdgeGroups(executionProjectDocument(fixtureDocument));
        document.runConfigurations = [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.2, method }];
        document.activeRunConfigurationId = 900;
        cases.push({ name: `Fixture_${method}`, document, run: { globalTimeStep: 0.1, method }, startTime: 0, stopTime: 2, stepSize: 0.2 });
    }
    const pidDocument = stripEdgeGroups(executionProjectDocument(pid('cpp', pidCpp)));
    pidDocument.runConfigurations = [{ id: 900, globalTimeStep: 0.005, outputInterval: 0.05, method: 'nodeByNode' }];
    pidDocument.activeRunConfigurationId = 900;
    cases.push({ name: 'DigitalPid', document: pidDocument, run: { globalTimeStep: 0.005, method: 'nodeByNode' }, startTime: 0, stopTime: 0.5, stepSize: 0.05 });
    return cases.flatMap((entry) => ['2.0', '3.0'].map((fmiVersion) => ({ ...entry, fmiVersion, file: `${entry.name}-fmi${fmiVersion[0]}.fmu` })));
}

async function findZig(scratch) {
    if (process.env.KONJUGATE_ZIG) return process.env.KONJUGATE_ZIG;
    const resources = join(repositoryRoot, 'out', 'packageResources', 'toolchains');
    const { directory } = await ensureToolchain({ resourcesDirectory: resources, descriptorFile: `${packedFileName(zigPin, platformKey())}.json`, dataDirectory: scratch });
    return join(directory, process.platform === 'win32' ? 'zig.exe' : 'zig');
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const args = process.argv.slice(2);
    const out = resolve(args[args.indexOf('--out') + 1] && args.includes('--out') ? args[args.indexOf('--out') + 1] : join('out', 'crossBuiltFmus'));
    const scratch = await mkdtemp(join(tmpdir(), 'konjugateCrossBuild-'));
    process.exitCode = 1;
    try {
        const zig = await findZig(scratch);
        await mkdir(out, { recursive: true });
        const built = [];
        for (const entry of await crossBuiltCases()) {
            const started = Date.now();
            const fmu = await generateFmuPackage(entry.document, {
                modelName: entry.name, fmiVersion: entry.fmiVersion, includeSources: true, engineOptions, targets: everyPlatformTargets, zig, compiler: zig
            });
            await writeFile(join(out, entry.file), fmu);
            built.push({ name: entry.name, fmiVersion: entry.fmiVersion, file: entry.file });
            console.log(`${entry.file}: ${(fmu.length / 1e6).toFixed(2)} MB, ${((Date.now() - started) / 1000).toFixed(0)} s`);
        }
        await writeFile(join(out, 'manifest.json'), `${JSON.stringify({ zig: zigPin.version, builtOn: platformKey(), targets: everyPlatformTargets.map(({ platform, arch }) => `${platform}-${arch}`), cases: built }, null, 4)}\n`);
        process.exitCode = 0;
    } catch (error) {
        console.error(error.stack ?? error.message);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}
