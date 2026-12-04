/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's Python through the real engine (docs/proposals/oneCompilerEveryPlatform.md, stage 6):
//   - the pinned python-build-standalone archive for this computer matches its SHA-256, and the trim leaves what programs and pip
//     need (ssl, sqlite3, venv, ensurepip, ...) and removes Tcl/Tk, IDLE, the tests and, on Linux, _dbm;
//   - Konjugate's environment is made from it, and a program importing NumPy is refused by the engine with "No module named 'numpy'",
//     which the app reads as the module to offer to install;
//   - after NumPy is installed into the environment by the app's own path (pip from PyPI), the same program runs with the environment's
//     interpreter and gives the bits of the equation it replaces.
//
// Needs the network (the archive, unless KONJUGATE_PYTHON_HOME names an unpacked python/ folder, and NumPy from PyPI). Run manually
// (after `npm run build:engine`):
//   node tests/engine/konjugatePython.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import {
    createKonjugatePython, missingModuleOf, missingModules, pythonArchiveUrl, pythonExecutableIn, pythonPins, pythonPlatformKey,
    pythonTrimCheckScript, trimPython
} from '../../src/pythonToolchain.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const run = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'konjugatePython-'));

async function sha256(path) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex');
}

// The pinned Python, unpacked and trimmed in `directory`.
async function pinnedPython() {
    const key = pythonPlatformKey();
    const unpacked = join(directory, 'unpacked');
    await mkdir(unpacked, { recursive: true });
    if (process.env.KONJUGATE_PYTHON_HOME) {
        await cp(process.env.KONJUGATE_PYTHON_HOME, join(unpacked, 'python'), { recursive: true, verbatimSymlinks: true });
    } else {
        assert.ok(pythonPins[key], `No Python is pinned for ${key}.`);
        const archive = join(directory, 'python.tar.gz');
        const response = await fetch(pythonArchiveUrl(key));
        assert.ok(response.ok, `Downloading the pinned Python: ${response.status}`);
        await writeFile(archive, Buffer.from(await response.arrayBuffer()));
        assert.equal(await sha256(archive), pythonPins[key].sha256, 'The archive must match its pinned SHA-256.');
        await run('tar', ['-xzf', archive, '-C', unpacked]);
    }
    const python = join(unpacked, 'python');
    const removed = await trimPython(python, key);
    assert.ok(removed.some((path) => /tkinter/.test(path)), `The trim must remove tkinter: ${removed.join(', ')}`);
    const { stdout } = await run(pythonExecutableIn(python), ['-I', '-c', pythonTrimCheckScript]);
    const check = JSON.parse(stdout.trim());
    assert.deepEqual([check.missing, check.present], [[], []], `After the trim: ${stdout}`);
    assert.match(check.version, /^3\.14\./);
    return python;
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
    const python = await pinnedPython();
    const konjugate = createKonjugatePython({ directory: join(directory, 'data'), shipped: { available: () => true, ensure: async () => python } });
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
    console.log(`Konjugate's Python: ${interpreter}, NumPy ${installed.installed.find((entry) => entry.name.toLowerCase() === 'numpy').version}: runs and matches the equation.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
