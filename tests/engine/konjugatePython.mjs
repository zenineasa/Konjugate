/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's Python through the real engine (docs/proposals/oneCompilerEveryPlatform.md, stage 6):
//   - the pinned python-build-standalone archive for this computer, packed by the release's own packer (scripts/packToolchains.mjs) and
//     made ready as the app does (src/packedToolchains.mjs, ensureToolchain), runs; the trim left what programs and pip need (ssl,
//     sqlite3, venv, ensurepip, ...) and removed Tcl/Tk, IDLE, the tests and _dbm; once used, it is still found whole the next time;
//   - Konjugate's environment is made from it, and a program importing NumPy is refused by the engine with "No module named 'numpy'",
//     which the app reads as the module to offer to install;
//   - after NumPy is installed into the environment by the app's own path (pip from PyPI), the same program runs with the environment's
//     interpreter and gives the bits of the equation it replaces.
//
// Needs the network (the upstream archive, unless KONJUGATE_PYTHON_ARCHIVE names it already downloaded, and NumPy from PyPI). Run
// manually (after `npm run build:engine`):
//   node tests/engine/konjugatePython.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { packPinnedToolchain } from '../../scripts/packToolchains.mjs';
import { createPackedToolchain } from '../../src/appToolchains.mjs';
import { createKonjugatePython, missingModuleOf, missingModules, pythonExecutableIn, pythonTrimCheckScript, shippedPython } from '../../src/pythonToolchain.mjs';
import { platformKey, pythonPin } from '../../src/toolchainPins.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const run = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'konjugatePython-'));

let unpackedNow = null;
// The pinned Python packed as a release packs it, in `directory`/resources, and the app's way of making it ready.
async function packedPython() {
    const key = platformKey();
    assert.ok(pythonPin.sources[key], `No Python is pinned for ${key}.`);
    const resources = join(directory, 'toolchains');
    await packPinnedToolchain(pythonPin, key, { out: resources, cache: join(directory, 'cache'), from: process.env.KONJUGATE_PYTHON_ARCHIVE ?? null, log: () => {} });
    // As the app makes it (src/appToolchains.mjs), noting whether each call unpacked it.
    const create = (options) => createPackedToolchain({ ...options, onProgress: (progress) => { if (progress.phase === 'unpacking') unpackedNow = true; options.onProgress(progress); } });
    return shippedPython({ resourcesDirectory: resources, dataDirectory: join(directory, 'data'), env: {}, platformKey: key, create });
}

const numpyConduction = `from konjugate.v2 import Input, Output, Parameter, Relationship
import numpy as np


class Conduction(Relationship):
    hot = Input("K")
    cold = Input("K")
    conductance = Parameter("W/K")
    capacity = Parameter("J/K")
    warming = Output("K/s")

    def evaluate(self, t, x):
        return float(np.float64(x.conductance) * (x.hot - x.cold) / x.capacity)
`;

function conduction(implementation) {
    const edge = {
        id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '',
        parameters: [
            { id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' },
            { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }
        ]
    };
    if (implementation) {
        edge.implementation = {
            ...implementation,
            bindings: [
                { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 },
                { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 },
                { key: 'conductance', kind: 'parameter', parameterId: 41 },
                { key: 'capacity', kind: 'parameter', parameterId: 42 }
            ],
            output: { role: 'target', key: 'warming', stateId: 21 }
        };
    } else {
        edge.equation = '\\frac{conductance (hot - cold)}{capacity}';
        edge.equationModel = {
            latex: edge.equation, output: { role: 'target', stateId: 21 },
            mathJson: ['Divide', ['Multiply', 'conductance', ['Add', 'hot', ['Negate', 'cold']]], 'capacity'],
            bindings: [
                { kind: 'state', role: 'source', nodeId: 1, stateId: 11, symbol: 'hot' },
                { kind: 'state', role: 'target', nodeId: 2, stateId: 21, symbol: 'cold' },
                { kind: 'parameter', parameterId: 41, symbol: 'conductance' },
                { kind: 'parameter', parameterId: 42, symbol: 'capacity' }
            ]
        };
    }
    return {
        format: 'konjugate', version: 1,
        nodes: [
            { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
            { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 295, unit: 'K' }], sourceTerms: [] }
        ],
        edges: [edge]
    };
}

let runs = 0;
async function attempt(document, interpreter) {
    const index = runs++;
    const modelPath = join(directory, `model${index}.kjt`);
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({
        name: `run${index}`, targetTime: 4, globalTimeStep: 0.01, outputInterval: 0.1, execution: { backend: 'serial' },
        providers: { python: { sdkPath: join(root, 'engine', 'sdk', 'python'), ...(interpreter ? { interpreter } : {}) } }
    }));
    const { code, diagnostics } = await new Promise((resolve, reject) => {
        const child = spawn(executable, ['run', modelPath, '--configuration', configurationPath, '--output', outputPath], { stdio: ['ignore', 'ignore', 'pipe'] });
        let text = '';
        child.stderr.on('data', (chunk) => { text += chunk; });
        child.once('error', reject);
        child.once('exit', (exitCode) => resolve({ code: exitCode, diagnostics: text }));
    });
    return { code, diagnostics, result: code === 0 ? decodeResultFile(await readFile(outputPath)) : null };
}
const valuesOf = (result) => result.samples.flatMap((sample) => sample.states.map((state) => state.value));

try {
    assert.ok(existsSync(executable), `No engine at ${executable}`);
    const shipped = await packedPython();
    assert.ok(shipped.available(), 'The packed Python is found where the app looks for it.');
    unpackedNow = false;
    const python = await shipped.ensure();
    assert.equal(unpackedNow, true);
    const { stdout } = await run(pythonExecutableIn(python), ['-I', '-c', pythonTrimCheckScript]);
    const check = JSON.parse(stdout.trim());
    assert.deepEqual([check.missing, check.present], [[], []], `After the trim: ${stdout}`);
    assert.match(check.version, /^3\.14\./);
    const konjugate = createKonjugatePython({ directory: join(directory, 'data', 'python'), shipped });
    const interpreter = await konjugate.prepare();
    assert.ok(await konjugate.ready(), 'Konjugate\'s environment must be ready once prepared.');
    assert.deepEqual((await missingModules(interpreter, numpyConduction)).missing, ['numpy']);

    const program = { kind: 'python', providerApiVersion: 2, source: numpyConduction };
    const refused = await attempt(conduction(program), interpreter);
    assert.notEqual(refused.code, 0, 'Without NumPy the run must stop.');
    assert.equal(missingModuleOf(refused.diagnostics), 'numpy', `The engine's message must name the module: ${refused.diagnostics}`);

    const installed = await konjugate.install({ packages: ['numpy'] });
    assert.ok(installed.ok, `pip install numpy: ${installed.message}`);
    assert.ok(installed.installed.some((entry) => entry.name.toLowerCase() === 'numpy' && entry.version), JSON.stringify(installed));
    assert.ok((await konjugate.installed()).some((entry) => entry.name.toLowerCase() === 'numpy'));

    const equation = await attempt(conduction(null));
    assert.equal(equation.code, 0, equation.diagnostics);
    const withNumpy = await attempt(conduction(program), interpreter);
    assert.equal(withNumpy.code, 0, `With NumPy installed the run must succeed: ${withNumpy.diagnostics}`);
    const [left, right] = [valuesOf(withNumpy.result), valuesOf(equation.result)];
    assert.ok(left.length === right.length && left.every((value, index) => Object.is(value, right[index])),
        'The program with NumPy must give the equation\'s bits.');
    // Used (programs run, NumPy installed into the environment beside it), the unpacked Python is still found whole and not unpacked again.
    unpackedNow = false;
    assert.equal(await shipped.ensure(), python);
    assert.equal(unpackedNow, false, 'The second time, nothing is unpacked again.');
    console.log(`Konjugate's Python: ${interpreter}, NumPy ${installed.installed.find((entry) => entry.name.toLowerCase() === 'numpy').version}: runs and matches the equation.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
