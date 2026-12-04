/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A relative tolerance tighter than 1e-14 (tightestRelativeTolerance, engine/include/wholeModelIntegration.hpp) asks for more digits
// than the engine's 64-bit numbers hold. It is accepted, but said, where the tolerance chooses the steps (Adaptive and Stiff with their
// error control on, and BDF): validation gives each such run configuration the warning relativeToleranceTooTight, the model staying
// valid, and a run says it on its standard error, which is what the command line shows, and still runs. 1e-14 itself is not warned
// of, nor a tolerance a method does not use.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

const message = 'The relative tolerance is tighter than 1e-14, which asks for more digits than 64-bit numbers hold: the run takes more steps '
    + 'for no better answer, or may stop because its step becomes too small. Use 1e-14 or looser.';

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// x'' = -x, from x = 1 at rest.
const state = (stateId, symbol) => ({ kind: 'state', nodeId: 1, stateId, symbol });
const configuration = (id, name, settings) => ({ id, name, globalTimeStep: 0.1, outputInterval: 0.1, targetTime: 2, ...settings });
const configurations = [
    configuration(101, 'Adaptive at 1e-15', { method: 'tsit5', tolerance: { relative: 1e-15 } }),
    configuration(102, 'Adaptive at 1e-14', { method: 'tsit5', tolerance: { relative: 1e-14 } }),
    configuration(103, 'Stiff at 1e-15', { method: 'rodas5p', tolerance: { relative: 1e-15 } }),
    configuration(104, 'BDF at 1e-16', { method: 'bdf', tolerance: { relative: 1e-16 } }),
    configuration(105, 'Node by node at 1e-15', { tolerance: { relative: 1e-15 } }),
    configuration(106, 'Tsit5 at fixed steps at 1e-15', { method: 'tsit5', stepsPerGlobalStep: 4, tolerance: { relative: 1e-15 } })
];
const warned = new Set([101, 103, 104]);
const document = {
    format: 'konjugate', version: 1,
    nodes: [{
        id: 1, name: 'Oscillator', numerics: { substepsPerGlobalStep: 1 },
        states: [{ id: 11, name: 'Position', symbol: 'x', initialValue: 1 }, { id: 12, name: 'Speed', symbol: 'v', initialValue: 0 }],
        sourceTerms: [
            { id: 21, state: 'x', expression: 'v', expressionModel: { latex: 'v', bindings: [state(12, 'v')], output: { stateId: 11 }, mathJson: 'v' } },
            { id: 22, state: 'v', expression: '-x', expressionModel: { latex: '-x', bindings: [state(11, 'x')], output: { stateId: 12 }, mathJson: ['Negate', 'x'] } }
        ]
    }],
    edges: [],
    runConfigurations: configurations,
    activeRunConfigurationId: 101
};

const directory = await mkdtemp(join(tmpdir(), 'konjugateToleranceBeyondPrecision-'));
try {
    const modelPath = join(directory, 'model.kjt');
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));

    // Validation: a warning for each run configuration whose tolerance chooses its steps and is tighter than 1e-14; the model valid.
    const reportPath = join(directory, 'validate.bin');
    const validation = await execute(['validate', modelPath, '--report', reportPath]);
    assert.equal(validation.code, 0, `validate failed: ${validation.diagnostics}`);
    const report = decodeValidationReport(await readFile(reportPath));
    assert.equal(report.valid, true, 'A tolerance tighter than 1e-14 is warned of, never refused.');
    const issues = report.issues.filter((issue) => issue.code === 'relativeToleranceTooTight');
    assert.deepEqual(issues.map((issue) => Number(issue.location.entityId)).sort(), [...warned].sort(),
        `Warned of: ${JSON.stringify(issues.map((issue) => issue.location))}`);
    for (const issue of issues) {
        assert.equal(issue.severity, 'warning');
        assert.equal(issue.message, message);
        assert.equal(issue.location.kind, 'runConfiguration');
    }
    console.log(`✓ Validation warns of the run configurations tighter than 1e-14 whose tolerance chooses the steps (${[...warned].join(', ')}), and the model stays valid.`);

    // The command line: a run says it on its standard error, once, and runs; 1e-14 and a tolerance its method does not use say nothing.
    for (const { id, name, ...settings } of configurations) {
        const configurationPath = join(directory, `run${id}.json`);
        await writeFile(configurationPath, JSON.stringify({ name, ...settings }));
        const run = await execute(['run', modelPath, '--configuration', configurationPath, '--output', join(directory, `run${id}.kjr`)]);
        assert.equal(run.code, 0, `${name}: the run failed: ${run.diagnostics}`);
        const lines = run.diagnostics.split('\n').filter((line) => line === `warning: ${message}`);
        assert.equal(lines.length, warned.has(id) ? 1 : 0, `${name}: standard error was ${JSON.stringify(run.diagnostics)}`);
    }
    console.log('✓ A run tighter than 1e-14 says so on the command line and still runs; 1e-14, node by node and fixed steps say nothing.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
