/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A C++ program's build is kept by its source, its glue and the compiler that built it: the compiler's path, what it says it is
// (`--version`) and its whole argument list (docs/proposals/oneCompilerEveryPlatform.md, recommendation 5). Two stand-in compilers
// that run this computer's real one but say different versions: the program is built with the first, run again with it (kept, no
// compile), then run with the second (built again, beside the first build), and both give the same numbers. Until the key included
// the compiler, the second run reused the first compiler's library.
//
//   node tests/engine/programBuildCache.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');

if (process.platform === 'win32') {
    // The engine starts a compiler with CreateProcess, which runs no script, so a stand-in compiler would have to be a program.
    console.log('  (skipping the program build cache check on Windows: the stand-in compilers are shell scripts)');
    process.exit(0);
}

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

const conduction = await readFile(join(root, 'examples', 'providers', 'conduction.cpp'), 'utf8');
const document = {
    format: 'konjugate', version: 1, metadata: { projectName: 'Build cache' },
    nodes: [
        { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
        { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K' }], sourceTerms: [] }
    ],
    edges: [{
        id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '',
        parameters: [{ id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
        implementation: {
            kind: 'cpp', providerApiVersion: 2, source: conduction,
            bindings: [
                { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 },
                { key: 'conductance', kind: 'parameter', parameterId: 41 }, { key: 'capacity', kind: 'parameter', parameterId: 42 }
            ],
            output: { role: 'target', key: 'warming', stateId: 21 }
        }
    }]
};

const directory = await mkdtemp(join(tmpdir(), 'konjugateProgramBuildCache-'));
try {
    // The real compiler, as the engine would find it: xcrun's clang++ on macOS, c++ elsewhere (or CXX).
    const real = process.env.CXX || (process.platform === 'darwin' ? (await execute('xcrun', ['-find', 'clang++'])).output.trim() : 'c++');
    const compileLog = join(directory, 'compiles.log');
    const standIn = async (name, version) => {
        const path = join(directory, name);
        await writeFile(path, [
            '#!/bin/sh',
            `if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi`,
            `echo "${name}" >> "${compileLog}"`,
            `exec "${real}" "$@"`,
            ''
        ].join('\n'));
        await chmod(path, 0o755);
        return path;
    };
    const first = await standIn('compilerA', 'Stand-in compiler 1.0');
    const second = await standIn('compilerB', 'Stand-in compiler 2.0');

    const projectPath = join(directory, 'model.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify(document)));
    const buildDirectory = join(directory, 'builds');
    const runWith = async (compiler, label) => {
        const configurationPath = join(directory, `${label}.json`);
        const resultPath = join(directory, `${label}.bin`);
        const providers = { executionMode: 'inProcess', buildDirectory, cpp: { sdkPath: join(root, 'engine'), compiler } };
        await writeFile(configurationPath, JSON.stringify({ name: label, targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, execution: { backend: 'serial' }, providers }));
        const result = await execute(executable, ['run', projectPath, '--configuration', configurationPath, '--output', resultPath]);
        assert.equal(result.code, 0, `The run with ${label} must succeed:\n${result.output}`);
        return decodeResultFile(await readFile(resultPath)).samples.map((sample) => sample.states.map((state) => state.value));
    };
    const compiles = async () => (await readFile(compileLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    const builds = async () => (await readdir(buildDirectory)).length;

    const withFirst = await runWith(first, 'first');
    assert.deepEqual(await compiles(), ['compilerA'], 'The first run builds the program once, with the first compiler.');
    assert.equal(await builds(), 1);

    const again = await runWith(first, 'firstAgain');
    assert.deepEqual(await compiles(), ['compilerA'], 'The same compiler, version and flags use the kept build: nothing is compiled.');
    assert.equal(await builds(), 1);
    assert.deepEqual(again, withFirst);

    const withSecond = await runWith(second, 'second');
    assert.deepEqual(await compiles(), ['compilerA', 'compilerB'], 'Another compiler (another version) builds the program again.');
    assert.equal(await builds(), 2, 'Its build is kept beside the first, under a key of its own.');
    assert.deepEqual(withSecond, withFirst, 'Both builds give the same numbers (the same real compiler).');

    console.log('✓ A C++ program\'s build is kept per compiler: the same compiler reuses it, another version builds again beside it.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
