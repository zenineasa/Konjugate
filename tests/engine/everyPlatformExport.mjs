/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An Every platform FMU export (docs/proposals/oneCompilerEveryPlatform.md, Part C2, recommendations 15 and 20): one model with a program,
// as FMI 2.0 and 3.0 with its sources, built by Konjugate's own compiler for Windows and Linux on x86-64 and arm64 and for macOS (one
// universal binary in FMI 2.0's darwin64), merged into one FMU. Each binary is for the processor its folder says, the licences Zig's
// runtime needs are in documentation/licenses/ once, the sources are there, and this computer's binary gives the engine's numbers to the
// bit (FMI 2.0, through the engine's runFmu). The other platforms' binaries are checked where they run: the release's crossBuiltFmus check.
//
//   node tests/engine/everyPlatformExport.mjs [path/to/konjugateEngine]
//
// Zig is taken from KONJUGATE_ZIG, else unpacked from out/packageResources/toolchains; with neither the check says why and is skipped.
// The first export builds each platform's runtime once (a few minutes); later ones take seconds.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { describeFmu, everyPlatformTargets, generateFmuPackage } from '../../src/fmiExport.mjs';
import { binaryArchitectures } from '../../src/fmiBinary.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { ensureToolchain } from '../../src/packedToolchains.mjs';
import { packedFileName, platformKey, zigPin } from '../../src/toolchainPins.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const directory = await mkdtemp(join(tmpdir(), 'konjugateEveryPlatform-'));
process.env.ZIG_GLOBAL_CACHE_DIR ||= join(tmpdir(), 'konjugateEveryPlatformZigCache');
process.env.ZIG_LOCAL_CACHE_DIR ||= process.env.ZIG_GLOBAL_CACHE_DIR;

function execute(command, args) {
    return new Promise((resolve) => {
        let output = '';
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', (error) => resolve({ code: null, output: output + String(error.message) }));
        child.once('close', (code) => resolve({ code, output }));
    });
}

async function findZig() {
    if (process.env.KONJUGATE_ZIG) return process.env.KONJUGATE_ZIG;
    const resources = join(root, 'out', 'packageResources', 'toolchains');
    const descriptorFile = `${packedFileName(zigPin, platformKey())}.json`;
    if (!existsSync(join(resources, descriptorFile))) return null;
    const { directory: zig } = await ensureToolchain({ resourcesDirectory: resources, descriptorFile, dataDirectory: join(directory, 'data') });
    return join(zig, process.platform === 'win32' ? 'zig.exe' : 'zig');
}

try {
    const zig = await findZig();
    if (!zig) {
        console.log('  (skipping the Every platform export check: set KONJUGATE_ZIG or pack the toolchain with npm run package:toolchains)');
        process.exit(0);
    }
    const program = await readFile(join(root, 'examples', 'providers', 'conduction.cpp'), 'utf8');
    const model = {
        format: 'konjugate', version: 1, metadata: { projectName: 'Conduction' },
        nodes: [
            { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
            { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K' }], sourceTerms: [] }
        ],
        edges: [{
            id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'bidirectional', equation: '',
            parameters: [{ id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
            implementation: {
                kind: 'cpp', providerApiVersion: 2, source: program,
                bindings: [{ key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 }, { key: 'conductance', kind: 'parameter', parameterId: 41 }, { key: 'capacity', kind: 'parameter', parameterId: 42 }],
                output: { role: 'target', key: 'warming', stateId: 21 }
            }
        }],
        runConfigurations: [{ id: 900, globalTimeStep: 0.01, outputInterval: 0.01 }],
        activeRunConfigurationId: 900
    };
    const flat = stripEdgeGroups(executionProjectDocument(model));
    const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
    const expectedFolders = {
        // FMI 2.0's Macs: one universal binary under darwin64 (FMPy's folder), and the Apple silicon one again under aarch64-darwin (fmusim's).
        '2.0': { win64: 'x86_64', 'aarch64-windows': 'aarch64', linux64: 'x86_64', 'aarch64-linux': 'aarch64', 'aarch64-darwin': 'aarch64', darwin64: 'universal' },
        '3.0': { 'x86_64-windows': 'x86_64', 'aarch64-windows': 'aarch64', 'x86_64-linux': 'x86_64', 'aarch64-linux': 'aarch64', 'x86_64-darwin': 'x86_64', 'aarch64-darwin': 'aarch64' }
    };
    const built = {};
    for (const fmiVersion of ['2.0', '3.0']) {
        const steps = [];
        const fmu = unzipSync(new Uint8Array(await generateFmuPackage(flat, {
            modelName: 'Conduction', fmiVersion, includeSources: true, targets: everyPlatformTargets, zig, engineOptions, onProgress: ({ step }) => steps.push(step)
        })));
        built[fmiVersion] = fmu;
        assert.deepEqual(steps, [1, 2, 3, 4, 5, 6], 'Each platform is said as it is built.');
        const binaries = Object.keys(fmu).filter((path) => path.startsWith('binaries/'));
        const folders = Object.fromEntries(binaries.map((path) => {
            const architectures = binaryArchitectures(fmu[path]);
            return [path.split('/')[1], architectures.length > 1 ? 'universal' : architectures[0]];
        }));
        assert.deepEqual(folders, expectedFolders[fmiVersion], `FMI ${fmiVersion}: each binary under its folder, for its processor.`);
        assert.deepEqual(Object.keys(fmu).filter((path) => path.startsWith('documentation/licenses/')).sort(),
            ['README.txt', 'mingwW64.txt', 'musl.txt', 'zig.txt'].map((file) => `documentation/licenses/${file}`), 'Zig\'s notices once, mingw-w64\'s from the Windows binaries.');
        assert.ok(fmu['sources/model.cpp'] && fmu['sources/buildDescription.xml'], 'Its sources are kept.');
    }
    // This computer's binary against the engine's own run of the model, every value's bits.
    const projectPath = join(directory, 'model.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify(model)));
    const configuration = join(directory, 'run.json');
    await writeFile(configuration, JSON.stringify({ targetTime: 10, globalTimeStep: 0.01, outputInterval: 0.01, providers: { executionMode: 'inProcess', buildDirectory: join(directory, 'builds'), cpp: { sdkPath: join(root, 'engine') } } }));
    const engineRun = await execute(executable, ['run', projectPath, '--configuration', configuration, '--output', join(directory, 'engine.bin')]);
    assert.equal(engineRun.code, 0, engineRun.output);
    const engineRows = decodeResultFile(await readFile(join(directory, 'engine.bin'))).samples.filter((sample) => sample.time > 0).map((sample) => sample.states.map((state) => state.value));
    const folder = { darwin: 'darwin64', linux: process.arch === 'arm64' ? 'aarch64-linux' : 'linux64', win32: process.arch === 'arm64' ? 'aarch64-windows' : 'win64' }[process.platform];
    const extension = { darwin: '.dylib', linux: '.so', win32: '.dll' }[process.platform];
    const library = join(directory, `Conduction${extension}`);
    await writeFile(library, built['2.0'][`binaries/${folder}/Conduction${extension}`]);
    const runFmuConfiguration = join(directory, 'runFmu.json');
    await writeFile(runFmuConfiguration, JSON.stringify({ targetTime: 10, globalTimeStep: 0.01, outputInterval: 0.01 }));
    const guid = /guid="([^"]+)"/.exec(describeFmu(flat, 'Conduction', { fmiVersion: '2.0', includeSources: true }).xml)[1];
    const fmuRun = await execute(executable, ['runFmu', library, '--state-count', '2', '--configuration', runFmuConfiguration, '--output', join(directory, 'fmu.csv'), '--guid', guid]);
    assert.equal(fmuRun.code, 0, fmuRun.output);
    const fmuRows = (await readFile(join(directory, 'fmu.csv'), 'utf8')).trim().split('\n').map((line) => line.split(',').slice(1).map(Number)).slice(1);
    const differing = fmuRows.flatMap((row, index) => row.filter((value, column) => !Object.is(value, engineRows[index]?.[column]))).length;
    const exact = process.platform === 'darwin';
    if (exact) assert.equal(differing, 0, 'This computer\'s binary of the Every platform FMU gives the engine\'s numbers to the bit.');
    console.log(`✓ Every platform export: FMI 2.0 and 3.0 each with six builds (macOS universal in FMI 2.0), Zig's notices and the sources; this computer's binary ${differing ? `differs from the engine in ${differing} values` : 'matches the engine to the bit'} (${fmuRows.length} steps).`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
