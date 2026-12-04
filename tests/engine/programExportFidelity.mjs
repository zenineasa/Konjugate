/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Code export of programs in the current format (version 2 of the program SDK), each in C++ and in Python, exported, compiled or run,
// and compared with the engine's run of the same model at every digit each export writes: conduction written as a program, with a room
// in °C (its input converted at the port, as the engine converts it); the digital PID example (a node's program with a clock, a random
// sensor and an Update); a thermostat that latches (memory advanced after every substep, two a step); and a two-way relationship whose
// program remembers and sets itself up in initialize() (one instance for both ends); the last three also under Runge–Kutta 4 (two
// internal steps a global step), Adaptive, Stiff and BDF, where a program is evaluated at every stage and advanced after every step the
// method accepts; and a decay whose program refuses a negative amount, under Adaptive, which rejects the steps it refuses.
//
//   node tests/engine/programExportFidelity.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decaying, document, example, fouled, latched, methods, pid, pidCpp } from './fixtures/programModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', 'konjugateEngine');
const execute = (command, args) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let diagnostics = '';
    child.stderr.on('data', (chunk) => { diagnostics += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, diagnostics }));
});
const providers = { cpp: { sdkPath: join(root, 'engine') }, python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };
const runConfiguration = (model) => model.runConfigurations.find((item) => item.id === model.activeRunConfigurationId);

// The engine's run of `model` and its export's, every state at every sample, compared at the digits the export writes.
async function compare(model, kind, label) {
    const { globalTimeStep, outputInterval, method, tolerance, stepsPerGlobalStep } = runConfiguration(model);
    const time = model.exportDefaultTargetTime;
    const modelPath = join(directory, 'model.kjt');
    const configurationPath = join(directory, 'run.json');
    const resultPath = join(directory, 'run.kjr');
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(model)));
    await writeFile(configurationPath, JSON.stringify({ name: 'run', targetTime: time, globalTimeStep, outputInterval, execution: { backend: 'serial' }, providers,
        ...(method ? { method } : {}), ...(tolerance ? { tolerance } : {}), ...(stepsPerGlobalStep ? { stepsPerGlobalStep } : {}) }));
    const engineRun = await execute(executable, ['run', modelPath, '--configuration', configurationPath, '--output', resultPath]);
    assert.equal(engineRun.code, 0, `${label}: the engine must run: ${engineRun.diagnostics}`);
    const engine = decodeResultFile(await readFile(resultPath)).samples.map((sample) => sample.states.map((state) => state.value));
    const csvPath = join(directory, `${kind}.csv`);
    if (kind === 'cpp') {
        const sourcePath = join(directory, 'exported.cpp');
        const binaryPath = join(directory, 'exported');
        await writeFile(sourcePath, generateStandaloneProgram(model, 'cpp'));
        const compiled = await execute(process.env.CXX || 'c++', ['-std=c++20', '-O2', sourcePath, '-o', binaryPath]);
        assert.equal(compiled.code, 0, `${label}: the export must compile: ${compiled.diagnostics}`);
        const ran = await execute(binaryPath, ['--target-time', String(time), '--output', csvPath]);
        assert.equal(ran.code, 0, `${label}: the export must run: ${ran.diagnostics}`);
    } else {
        const sourcePath = join(directory, 'exported.py');
        await writeFile(sourcePath, generateStandaloneProgram(model, 'python'));
        const ran = await execute(process.env.PYTHON || 'python3', [sourcePath, '--target-time', String(time), '--output', csvPath]);
        assert.equal(ran.code, 0, `${label}: the export must run: ${ran.diagnostics}`);
    }
    const rows = (await readFile(csvPath, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number).slice(1));
    assert.equal(rows.length, engine.length, `${label}: as many samples as the engine.`);
    // The C++ export writes 15 significant digits, the Python export 10: each is compared at the digits it writes. Under Stiff and BDF
    // the Jacobian is a finite difference, which turns the last-bit difference between an exported equation and the engine's into a
    // difference in its entries and so in the steps the error control takes: there the two agree within the tolerance's reach, as in
    // tests/engine/codeExportFidelity.mjs.
    const digits = method === 'rodas4' || method === 'rodas5p' || method === 'bdf' ? 1e-6 : kind === 'cpp' ? 1e-14 : 1e-9;
    rows.forEach((row, index) => row.forEach((value, state) => assert.ok(Math.abs(value - engine[index][state]) <= digits * Math.abs(engine[index][state]),
        `${label}: sample ${index}, state ${state} is ${value}, the engine ${engine[index][state]}.`)));
    return engine;
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateProgramExport-'));
try {
    for (const [roomUnit, roomInitial] of [['K', 295], ['degC', 21.85]]) {
        for (const [kind, file] of [['cpp', 'conduction.cpp'], ['python', 'conduction.py']]) {
            await compare(document(kind, await example(file), roomUnit, roomInitial), kind, `conduction, ${kind}, room in ${roomUnit}`);
        }
    }
    for (const kind of ['cpp', 'python']) {
        const heated = await compare(pid(kind, kind === 'cpp' ? pidCpp : await example('pidController.py')), kind, `PID, ${kind}`);
        assert.ok(heated.at(-1)[0] > heated[0][0] + 0.5 && heated.at(-1)[1] > 0, `PID, ${kind}: the heater must warm the room.`);
        const latch = await compare(latched(kind), kind, `thermostat, ${kind}`);
        assert.ok(latch.some((sample) => sample[1] === 2000) && latch.slice(-60).some((sample) => sample[1] === 0), `thermostat, ${kind}: the heater must switch.`);
        const fouledRun = await compare(fouled(kind), kind, `fouling, ${kind}`);
        assert.ok(Math.abs(fouledRun.at(-1)[0] - fouledRun.at(-1)[1]) < Math.abs(310 - 295), `fouling, ${kind}: the two ends must approach.`);
        for (const settings of methods) {
            const under = (model) => ({ ...model, runConfigurations: [{ ...runConfiguration(model), ...settings }] });
            await compare(under(pid(kind, kind === 'cpp' ? pidCpp : await example('pidController.py'))), kind, `PID, ${kind}, ${settings.method}`);
            await compare(under(latched(kind)), kind, `thermostat, ${kind}, ${settings.method}`);
            await compare(under(fouled(kind)), kind, `fouling, ${kind}, ${settings.method}`);
        }
        await compare(decaying(kind), kind, `refusing decay, ${kind}, dormandPrince54`);
    }
    console.log('Programs in the current format export to C++ and Python with the engine\'s numbers: memory, clocks, Updates and initialize() included.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
