/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Write it in C++ through the real engine (docs/proposals/oneCompilerEveryPlatform.md, stage 5), for the PID controller example (a node
// program with memory, a clock and a Random stream) and the conduction example (a relationship program):
//   - the C++ version written from the engine's reading of the Python program (src/writeInCpp.mjs) declares exactly what the Python one
//     declares: every port with its kind, key, unit and default, every memory value with its type, unit and start, and the clock;
//   - as written, it builds and runs (outputs zero) and Test's comparison says it does not agree yet;
//   - with its methods written in C++ (the bodies of examples/providers/*.cpp), Test on the same inputs says every output agrees to the
//     bit, and a model whose program is swapped to it (swapToCpp, the Python program kept) gives the Python run's bits.
//
// Run manually (after `npm run build:engine`; Python 3 on the PATH):
//   node tests/engine/writeInCpp.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { describeProgramWithEngine, testProgramWithEngine } from '../../src/engineAdapter.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { compareOutputs, cppVersionOfPython, swapToCpp } from '../../src/writeInCpp.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
process.env.KONJUGATE_ENGINE_PATH = executable;
const options = { applicationPath: root, packaged: false };
const example = (name) => readFile(join(root, 'examples', 'providers', name), 'utf8');
const directory = await mkdtemp(join(tmpdir(), 'konjugateWriteInCpp-'));

// The declarations, without the lines they are on (the two sources differ in layout).
const declarations = (description) => ({
    program: description.program, kind: description.kind,
    inputs: description.inputs.map(({ line, ...port }) => port), outputs: description.outputs.map(({ line, ...port }) => port),
    memory: (description.memory ?? []).map(({ line, ...entry }) => entry), clock: description.clock ? { period: description.clock.period, constant: description.clock.constant } : null
});

// The C++ version with each method's body replaced by the C++ given for it: what a person writes in the editor.
function written(cpp, bodies) {
    let text = cpp;
    for (const [method, body] of Object.entries(bodies)) {
        const start = new RegExp(`(\\n {4}(?:void|double) ${method}\\([^\\n]*\\) (?:const )?override \\{\\n)([\\s\\S]*?)(\\n {4}\\}\\n)`);
        assert.match(text, start, `The C++ version has a ${method}() to write.`);
        text = text.replace(start, (_match, open, _stub, close) => `${open}${body}${close}`);
    }
    return text;
}

// The body of `method` in a C++ example (between its signature line and the closing brace at four spaces).
function bodyOf(cpp, method) {
    const match = new RegExp(`\\n {4}(?:void|double) ${method}\\([^\\n]*\\) (?:const )?override \\{\\n([\\s\\S]*?)\\n {4}\\}\\n`).exec(cpp);
    assert.ok(match, `The example has a ${method}().`);
    return match[1];
}

function engineRun(document) {
    return new Promise(async (resolve, reject) => {
        const index = Math.random().toString(36).slice(2);
        const model = join(directory, `${index}.kjt`);
        const configuration = join(directory, `${index}.json`);
        const output = join(directory, `${index}.kjr`);
        await writeFile(model, await encodeProjectFile(JSON.stringify(document)));
        await writeFile(configuration, JSON.stringify({
            name: index, targetTime: 2, globalTimeStep: 0.01, outputInterval: 0.05, execution: { backend: 'serial' },
            providers: { executionMode: 'inProcess', cpp: { sdkPath: join(root, 'engine') }, python: { sdkPath: join(root, 'engine', 'sdk', 'python') } }
        }));
        const child = spawn(executable, ['run', model, '--configuration', configuration, '--output', output], { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', async (code) => {
            if (code !== 0) { reject(new Error(`The run failed: ${diagnostics}`)); return; }
            resolve(decodeResultFile(await readFile(output)));
        });
    });
}
const valuesOf = (result) => result.samples.flatMap((sample) => sample.states.map((state) => state.value));
const sameBits = (left, right) => left.length === right.length && left.every((value, index) => Object.is(value, right[index]));

// A heater whose power the PID program sets, warming a room that loses heat to 280 K; and two bodies conducting heat (examples' models).
function heatedRoom(implementation) {
    const shared = [['setpoint', 293.15, 'K'], ['kp', 50, 'W/K'], ['ki', 5, 'W/(K*s)'], ['kd', 1, 'W*s/K'], ['maxPower', 2000, 'W'], ['sensorNoise', 0.1, 'K']]
        .map(([symbol, value, unit], index) => ({ id: 500 + index, name: symbol, symbol, value, unit, mode: 'constant' }));
    return {
        format: 'konjugate', version: 1, sharedParameters: shared,
        nodes: [{
            id: 1, name: 'Heater',
            states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K', kind: 'rate' }, { id: 12, name: 'Power', symbol: 'power', initialValue: 0, unit: 'W', kind: 'update' }],
            sourceTerms: [{
                id: 101, state: 'temperature', expression: '(power - 50 (temperature - 280)) / 1000',
                expressionModel: {
                    latex: '', output: { stateId: 11 }, mathJson: ['Divide', ['Add', 'power', ['Negate', ['Multiply', 50, ['Add', 'temperature', -280]]]], 1000],
                    bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'temperature' }, { kind: 'state', nodeId: 1, stateId: 12, symbol: 'power' }]
                }
            }],
            implementation: {
                ...implementation,
                bindings: [{ key: 'measurement', kind: 'state', nodeId: 1, stateId: 11 }, ...shared.map((parameter) => ({ key: parameter.symbol, kind: 'parameter', sharedParameterId: parameter.id }))],
                outputs: [{ key: 'power', stateId: 12 }]
            }
        }],
        edges: []
    };
}
function conduction(implementation) {
    return {
        format: 'konjugate', version: 1,
        nodes: [
            { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
            { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 295, unit: 'K' }], sourceTerms: [] }
        ],
        edges: [{
            id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '',
            parameters: [{ id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
            implementation: {
                ...implementation,
                bindings: [{ key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 }, { key: 'conductance', kind: 'parameter', parameterId: 41 }, { key: 'capacity', kind: 'parameter', parameterId: 42 }],
                output: { role: 'target', key: 'warming', stateId: 21 }
            }
        }]
    };
}

const cases = [
    { name: 'pidController', methods: ['evaluate', 'advance'], inputs: { measurement: 290, setpoint: 293.15, kp: 50, ki: 5, kd: 1, maxPower: 2000, sensorNoise: 0.1 }, steps: 20, model: heatedRoom },
    { name: 'conduction', methods: ['evaluate'], inputs: { hot: 310, cold: 295, conductance: 4, capacity: 2 }, steps: 5, model: conduction }
];

try {
    for (const { name, methods, inputs, steps, model } of cases) {
        const python = await example(`${name}.py`);
        const described = await describeProgramWithEngine({ kind: 'python', source: python }, options);
        assert.ok(described.available && described.ok, `${name}: the engine reads the Python program: ${JSON.stringify(described.problems)}`);
        const draft = cppVersionOfPython(described, python, { title: name });

        // Declared alike.
        const cppDescribed = await describeProgramWithEngine({ kind: 'cpp', source: draft }, options);
        assert.ok(cppDescribed.ok, `${name}: the C++ version builds and is read: ${JSON.stringify(cppDescribed.problems)}`);
        assert.deepEqual(declarations(cppDescribed), declarations(described), `${name}: the C++ version declares what the Python program declares.`);

        // As written: it runs, and does not agree yet.
        const request = { inputs, steps, stepSize: 0 };
        const pythonTest = await testProgramWithEngine({ kind: 'python', source: python, ...request }, options);
        assert.ok(pythonTest.available && pythonTest.trace, `${name}: Test runs the Python program.`);
        const draftTest = await testProgramWithEngine({ kind: 'cpp', source: draft, ...request }, options);
        assert.ok(draftTest.available && draftTest.trace, `${name}: Test runs the C++ version as written: ${JSON.stringify(draftTest.problems)}`);
        assert.equal(compareOutputs(draftTest.trace, pythonTest.trace).agreement, 'differs', `${name}: unwritten, it does not agree.`);

        // Written: every output agrees to the bit, in Test and in a run.
        const exampleCpp = await example(`${name}.cpp`);
        const cpp = written(draft, Object.fromEntries(methods.map((method) => [method, bodyOf(exampleCpp, method)])));
        const writtenTest = await testProgramWithEngine({ kind: 'cpp', source: cpp, ...request }, options);
        const compared = compareOutputs(writtenTest.trace, pythonTest.trace);
        assert.equal(compared.agreement, 'identical', `${name}: written, every output agrees to the bit: ${JSON.stringify(compared.first)}`);

        const pythonImplementation = { kind: 'python', providerApiVersion: 2, source: python };
        const swapped = swapToCpp(pythonImplementation, cpp);
        assert.equal(swapped.previous.at(-1).source, python, `${name}: the Python program is kept.`);
        const [pythonRun, cppRun] = [await engineRun(model(pythonImplementation)), await engineRun(model(swapped))];
        assert.ok(sameBits(valuesOf(cppRun), valuesOf(pythonRun)), `${name}: the model with the C++ program gives the Python run's bits.`);
        console.log(`${name}: the C++ version declares what the Python program does; written, it agrees to the bit over ${compared.steps} Test steps and a ${valuesOf(cppRun).length}-value run.`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
