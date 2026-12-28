/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A Python given by its path (Settings › Providers › Python › Another…) runs a program with its own folder first on PATH, as activating
// its conda or virtual environment would, so a package finds the programs installed beside it (a solver's command line). Through the
// real engine: an environment folder holding a link to this computer's Python and a program `konjugate-path-probe`; a node program gives 1
// when it finds the probe on PATH. With the folder's Python it does; with the interpreter found by name, it does not.
//
// Skipped on Windows, where linking a Python needs privileges. Run: node tests/engine/pythonEnvironmentPath.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', 'konjugateEngine');

if (process.platform === 'win32') {
    console.log('A Python environment\'s folder on PATH: skipped on Windows.');
    process.exit(0);
}

const program = `import shutil

from konjugate.v2 import Node, Output


class Probe(Node):
    found = Output("")

    def evaluate(self, t, x):
        return self.outputs(found=1.0 if shutil.which("konjugate-path-probe") else 0.0)
`;
const document = {
    format: 'konjugate', version: 1,
    nodes: [{ id: 1, name: 'Probe', states: [{ id: 11, name: 'Found', symbol: 'found', initialValue: -1, unit: '', kind: 'update' }], sourceTerms: [],
        implementation: { kind: 'python', providerApiVersion: 2, source: program, bindings: [], outputs: [{ key: 'found', stateId: 11 }] } }],
    edges: []
};

const directory = await mkdtemp(join(tmpdir(), 'konjugatePythonPath-'));
let runs = 0;
async function found(interpreter) {
    const index = runs++;
    const modelPath = join(directory, `model${index}.kjt`);
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({
        name: `run${index}`, targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, execution: { backend: 'serial' },
        providers: { python: { sdkPath: join(root, 'engine', 'sdk', 'python'), ...(interpreter ? { interpreter } : {}) } }
    }));
    const { code, diagnostics } = await new Promise((resolve, reject) => {
        const child = spawn(executable, ['run', modelPath, '--configuration', configurationPath, '--output', outputPath], { stdio: ['ignore', 'ignore', 'pipe'] });
        let text = '';
        child.stderr.on('data', (chunk) => { text += chunk; });
        child.once('error', reject);
        child.once('exit', (exitCode) => resolve({ code: exitCode, diagnostics: text }));
    });
    assert.equal(code, 0, diagnostics);
    const result = decodeResultFile(await readFile(outputPath));
    return result.samples.at(-1).states.find((state) => state.stateId === 11).value;
}

try {
    assert.ok(existsSync(executable), `No engine at ${executable}`);
    const python = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
    const environment = join(directory, 'environment', 'bin');
    await mkdir(environment, { recursive: true });
    await symlink(python, join(environment, 'python3'));
    await writeFile(join(environment, 'konjugate-path-probe'), '#!/bin/sh\nexit 0\n');
    await chmod(join(environment, 'konjugate-path-probe'), 0o755);
    assert.equal(await found(join(environment, 'python3')), 1, 'The program beside the chosen Python is found.');
    assert.equal(await found(null), 0, 'Found by name, the interpreter puts no folder of its own on PATH.');
    console.log('A Python environment\'s folder on PATH: the program beside the chosen Python is found, and not otherwise.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
