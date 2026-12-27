/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Fitted parts lowered in the page (src/fittedLowering.mjs, docs/proposals/fittedParts.md, stage 5) against the engine's own lowering
// (engine/src/fittedParts.cpp): each model is run by the engine with its parts in use as their fitted versions, and again as the page
// writes it, ordinary equations with no program left; the two give the same numbers, to the bit, under node by node, Adaptive and Stiff.
// The models cover a node program reading another node's state (a rate, a value into an Update state, in other units than its port's,
// and in the older format), one reading its own state, a node program reading a shared parameter and a value of its own, an own part and a
// relationship written as programs, and a node program with two outputs. Then code export: the C++ written for a model
// with fitted parts gives the engine's numbers; a Python program with a fitted version is written as its equations in C++ code and an
// FMU's source, where it could not be written live; and a fitted version that stops the run outside its range is refused by name.
//
//   node tests/engine/fittedLowering.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { fittedForExport, lowerFittedParts } from '../../src/fittedLowering.mjs';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { generateFmiModel } from '../../src/fmiCodeGen.mjs';

const root = join(import.meta.dirname, '..', '..');
const providers = { executionMode: 'inProcess', python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };
const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const cxx = process.env.CXX || 'c++';

function execute(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let diagnostics = '';
        child.stdout.on('data', (chunk) => { diagnostics += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
const fitted = (inputs, outputs, extra = {}) => ({ use: 'fitted', inputs, outputs, ...extra });
const equation = (key, mathJson, unit = '') => ({ key, unit, equation: { latex: '', mathJson } });
const program = (inputs, outputs, body) => `from konjugate.v2 import Input, Node, Output


class Part(Node):
${inputs.map(([key, unit]) => `    ${key} = Input("${unit}")`).join('\n')}
${outputs.map(([key, unit]) => `    ${key} = Output("${unit}")`).join('\n')}

    def evaluate(self, t, x):
        return self.outputs(${body})
`;
const relationshipProgram = (inputs, output, body) => `from konjugate.v2 import Input, Output, Parameter, Relationship


class Part(Relationship):
${inputs.map(([key, unit, parameter]) => `    ${key} = ${parameter ? 'Parameter' : 'Input'}("${unit}")`).join('\n')}
    ${output} = Output("")

    def evaluate(self, t, x):
        return ${body}
`;
const olderProgram = `from konjugate import NodeProvider, NodeProviderDescription, ScalarPort


class OlderPart(NodeProvider):
    def describe(self):
        return NodeProviderDescription("olderPart", "Older part", [ScalarPort("u", "u", "")], [ScalarPort("y", "y", "")])

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient("y", 2 * inputs["u"] + 0.5)

    def checkpoint(self):
        return b""

    def restore(self, payload):
        pass
`;
const model = (nodes, edges = [], extra = {}) => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['fittedParts'], nodes, edges, ...extra });
// A source whose state grows at 1 per second (in `unit`), for a part to read.
const source = (unit = '') => ({ id: 1, name: 'Source', position: [0, 0, 0], appearance, states: [{ id: 10, name: 'R', symbol: 'r', initialValue: 0.5, unit, kind: 'rate' }],
    sourceTerms: [{ id: 101, state: 'r', expression: '1', expressionModel: { latex: '1', output: { stateId: 10 }, mathJson: unit === 'min' ? 1 / 60 : 1, bindings: [] } }] });

// A node program reading another node's state: a rate, a value into an Update state, or (older format) setting a value; `units` puts the
// source in minutes and the port in seconds, and the output in other units than its state's.
function remotePart(kind, { units = false } = {}) {
    const update = kind !== 'rate';
    const part = { id: 2, name: 'Part', position: [1, 0, 0], appearance, states: [{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: units ? 'm' : '', kind: update ? 'update' : 'rate' }], sourceTerms: [] };
    part.implementation = {
        kind: 'python', providerApiVersion: kind === 'older' ? 1 : 2, source: kind === 'older' ? olderProgram : program([['u', units ? 's' : '']], [['y', units ? 'mm' : '']], 'y=2 * x.u + 0.5'),
        bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }],
        outputs: [{ key: 'y', stateId: 20, ...(kind === 'older' ? { setsValue: true } : {}) }],
        fitted: fitted([{ key: 'u', unit: units ? 's' : '', minimum: 0, maximum: 1000 }], [equation('y', ['Add', ['Multiply', 2, 'u'], 0.5], units ? (update ? 'mm' : 'mm/s') : '')])
    };
    return model([source(units ? 'min' : ''), part]);
}

// A node whose program reads its own state (dy/dt = -0.5 y + 1).
function ownState() {
    const node = { id: 2, name: 'Part', position: [0, 0, 0], appearance, states: [{ id: 20, name: 'Y', symbol: 'y', initialValue: 2, unit: '', kind: 'rate' }], sourceTerms: [] };
    node.implementation = { kind: 'python', providerApiVersion: 2, source: program([['u', '']], [['y', '']], 'y=-0.5 * x.u + 1'), bindings: [{ key: 'u', kind: 'state', nodeId: 2, stateId: 20 }],
        outputs: [{ key: 'y', stateId: 20 }], fitted: fitted([{ key: 'u', minimum: -10, maximum: 10 }], [equation('y', ['Add', ['Multiply', -0.5, 'u'], 1])]) };
    return model([node]);
}

// A node program reading a shared parameter (in other units than its port's), its own state and a value of its own (in millimetres).
function sharedParameter() {
    const node = { id: 2, name: 'Heater', position: [0, 0, 0], appearance, states: [{ id: 20, name: 'T', symbol: 'temperature', initialValue: 1, unit: '', kind: 'rate' }], sourceTerms: [] };
    node.implementation = { kind: 'python', providerApiVersion: 2, source: program([['gain', 'kW'], ['y', ''], ['c', 'm']], [['rate', '']], 'rate=x.gain - x.y + x.c'),
        bindings: [{ key: 'gain', kind: 'parameter', sharedParameterId: 7 }, { key: 'y', kind: 'state', nodeId: 2, stateId: 20 }, { key: 'c', kind: 'value', value: 30, unit: 'mm' }],
        outputs: [{ key: 'rate', stateId: 20 }],
        fitted: fitted([{ key: 'gain', unit: 'kW', minimum: 0, maximum: 10 }, { key: 'y', unit: '', minimum: -100, maximum: 100 }, { key: 'c', unit: 'm', value: 0.03 }],
            [equation('rate', ['Add', 'gain', ['Negate', 'y'], 'c'])]) };
    return model([node], [], { sharedParameters: [{ id: 7, name: 'Gain', symbol: 'gain', value: 1500, unit: 'W', mode: 'constant' }] });
}

// Two tanks: an own part written as a program (dy/dt = -k y) and a relationship written as a program (a flow 0.3 (a - b)), each with
// the empty equation model the app keeps beside a program.
function termAndEdge() {
    const tank = (id, initialValue) => ({ id, name: `Tank ${id}`, position: [id, 0, 0], appearance, states: [{ id: id * 10, name: 'Level', symbol: 'level', initialValue, unit: '', kind: 'rate' }], sourceTerms: [] });
    const first = tank(1, 4);
    const second = tank(2, 1);
    first.sourceTerms.push({ id: 11, state: 'level', parameters: [{ id: 12, name: 'k', symbol: 'k', value: 0.2, unit: '', mode: 'constant' }],
        expression: '', expressionModel: { latex: '', output: { stateId: 10 }, bindings: [], mathJson: null },
        implementation: { kind: 'python', providerApiVersion: 2, source: relationshipProgram([['y', ''], ['k', '', true]], 'rate', '-x.k * x.y'),
            bindings: [{ key: 'y', kind: 'state', stateId: 10 }, { key: 'k', kind: 'parameter', parameterId: 12 }],
            output: { key: 'rate', stateId: 10 }, fitted: fitted([{ key: 'y', minimum: 0, maximum: 10 }, { key: 'k', minimum: 0, maximum: 1 }], [equation('rate', ['Negate', ['Multiply', 'k', 'y']])]) } });
    const edge = { id: 30, name: 'Pipe', directionality: 'directed', source: { nodeId: 1, stateId: 10 }, target: { nodeId: 2, stateId: 20 }, parameters: [],
        equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 20 }, bindings: [], mathJson: null },
        implementation: { kind: 'python', providerApiVersion: 2, source: relationshipProgram([['a', ''], ['b', '']], 'flow', '0.3 * (x.a - x.b)'),
            bindings: [{ key: 'a', kind: 'state', role: 'source', nodeId: 1, stateId: 10 }, { key: 'b', kind: 'state', role: 'target', nodeId: 2, stateId: 20 }],
            output: { key: 'flow', role: 'target', stateId: 20 },
            fitted: fitted([{ key: 'a', minimum: 0, maximum: 10 }, { key: 'b', minimum: 0, maximum: 10 }], [equation('flow', ['Multiply', 0.3, ['Add', 'a', ['Negate', 'b']]])]) } };
    return model([first, second], [edge]);
}

// A node program with two outputs reading another node's state: a rate and a value into an Update state.
function twoOutputs() {
    const document = remotePart('rate');
    const part = document.nodes[1];
    part.states.push({ id: 21, name: 'Level', symbol: 'level', initialValue: 0, unit: '', kind: 'update' });
    part.implementation.outputs = [{ key: 'rate', stateId: 20 }, { key: 'level', stateId: 21 }];
    part.implementation.fitted.outputs = [equation('rate', ['Multiply', 0.5, 'u']), equation('level', ['Power', 'u', 2])];
    return document;
}

// A node program with a second output that is the first's standard deviation (a tally's error): fitted, it weighted the fit and has no
// equation of its own, so the fitted version leaves its state as it is.
function deviationOutput() {
    const document = remotePart('update');
    const part = document.nodes[1];
    part.states.push({ id: 21, name: 'Deviation', symbol: 'deviation', initialValue: 7, unit: '', kind: 'update' });
    part.implementation.outputs = [{ key: 'y', stateId: 20 }, { key: 'ySd', stateId: 21 }];
    part.implementation.fitted.outputs = [{ ...equation('y', ['Add', ['Multiply', 2, 'u'], 0.5]), standardDeviation: 'ySd' }];
    return document;
}

// An FMU node the host has not resolved (as the web edition has none), setting an Update from another node's state: run, lowered and
// exported only as its fitted version, a co-simulation step, which sets nothing at the start.
// With a `transform` (docs/proposals/ssp.md, stage 2), the FMU's port receives factor x the bound value + offset, and the fitted version,
// sampled at the port, reads that.
function fmuPart(transform = null) {
    const document = remotePart('update');
    const part = document.nodes[1];
    const { fitted: fit } = part.implementation;
    const bindings = part.implementation.bindings.map((binding) => (transform ? { ...binding, transform } : binding));
    part.implementation = { kind: 'fmi', fmuId: '{lowering-test}', fmuVersion: '1', fmuSha256: 'ab'.repeat(32), bindings, outputs: [{ key: 'y', stateId: 20, setsValue: true }], fitted: fit };
    return document;
}

const cases = [
    ['a node program giving a rate from another node', () => remotePart('rate')],
    ['a node program setting an Update from another node', () => remotePart('update')],
    ['a node program in other units', () => remotePart('rate', { units: true })],
    ['a node program setting an Update in other units', () => remotePart('update', { units: true })],
    ['an older-format node program', () => remotePart('older'), { nodeByNodeOnly: true }],
    ['a node program reading its own state', ownState],
    ['a node program reading a shared parameter', sharedParameter],
    ['an own part and a relationship', termAndEdge],
    ['a node program with two outputs', twoOutputs],
    ['a node program with a deviation output', deviationOutput],
    ['an FMU node', fmuPart],
    ['an FMU node with a transform', () => fmuPart({ factor: 3, offset: -1 })]
];

const methods = [
    ['node by node', {}],
    ['Adaptive', { method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } }],
    ['Stiff', { method: 'rodas5p', tolerance: { relative: 1e-9, absolute: 1e-12 } }]
];

const directory = await mkdtemp(join(tmpdir(), 'konjugateFittedLowering-'));
let runCount = 0;
const targetTime = 5;
const globalTimeStep = 0.25;
async function run(document, method = {}) {
    runCount += 1;
    const inputPath = join(directory, `model${runCount}.kjt`);
    const outputPath = join(directory, `model${runCount}.kjr`);
    const configurationPath = join(directory, `model${runCount}.json`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({ name: 'fitted', targetTime, globalTimeStep, outputInterval: globalTimeStep, providers, execution: { backend: 'serial' }, ...method }));
    const outcome = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
    if (outcome.code !== 0) {
        const reportPath = join(directory, `model${runCount}.report`);
        await execute(executable, ['validate', inputPath, '--report', reportPath]);
        const report = await readFile(reportPath).then(decodeValidationReport, () => null);
        assert.fail(`${outcome.diagnostics} ${JSON.stringify((report?.findings ?? report?.issues ?? []).filter((finding) => finding.severity === 'error' || finding.severity === 1))}`);
    }
    return decodeResultFile(await readFile(outputPath));
}
const stateIds = (document) => document.nodes.flatMap((node) => node.states.map((state) => state.id));
const series = (result, stateId) => result.samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);

try {
    let compared = 0;
    for (const [methodName, method] of methods) {
        for (const [name, build, { nodeByNodeOnly = false } = {}] of cases) {
            if (nodeByNodeOnly && methodName !== 'node by node') continue;
            const document = build();
            const lowered = lowerFittedParts(document);
            assert.ok(lowered.parts.length > 0, `${name}: something is lowered.`);
            const text = JSON.stringify(lowered.document);
            assert.ok(!text.includes('"implementation"') && !text.includes('fittedParts'), `${name}: no program and no requirement are left.`);
            // A node program reading another node is, in both, a relationship of the node with itself, which only an export reads.
            if ((lowered.document.edges ?? []).some((edge) => String(edge.source.nodeId) === String(edge.target.nodeId))) continue;
            const engine = await run(document, method);
            const page = await run(lowered.document, method);
            for (const stateId of stateIds(document)) {
                assert.deepEqual(series(page, stateId), series(engine, stateId), `${methodName}, ${name}: state ${stateId} lowered in the page is not the engine's, to the bit.`);
                compared += series(engine, stateId).length;
            }
        }
    }
    // The FMU's fitted Update keeps its initial value at the start, as the FMU resolved into an older-format program does.
    assert.equal(series(await run(fmuPart()), 20)[0], 0);
    assert.equal(series(await run(remotePart('update')), 20)[0], 1.5, 'A program in the current format sets it at the start.');
    assert.deepEqual(lowerFittedParts(fmuPart()).starts, []);
    // The deviation output's state is left as it is, at its initial value, while the output it weighted is fitted.
    const withDeviation = await run(deviationOutput());
    assert.ok(series(withDeviation, 21).every((value) => value === 7), 'The deviation is not set by the fitted version.');
    assert.equal(series(withDeviation, 20).at(-1), 2 * series(withDeviation, 10).at(-1) + 0.5);
    // y = 2 (3u - 1) + 0.5 = 3 (2u + 0.5) - 3 with the transform.
    const [plain, withTransform] = [series(await run(fmuPart()), 20), series(await run(fmuPart({ factor: 3, offset: -1 })), 20)];
    for (let index = 1; index < plain.length; index += 1) assert.ok(Math.abs(withTransform[index] - (3 * plain[index] - 3)) <= 1e-12 * Math.max(1, Math.abs(withTransform[index])), `The transform at sample ${index}.`);
    // A transform that maps values one by one is refused, by the page and by the engine.
    assert.throws(() => lowerFittedParts(fmuPart({ map: [[0, 1]] })), /maps values one by one/);
    await assert.rejects(run(fmuPart({ map: [[0, 1]] })), /maps values one by one/);
    assert.deepEqual(JSON.stringify(lowerFittedParts(remotePart('rate')).document.nodes[0]), JSON.stringify(remotePart('rate').nodes[0]), 'A node that is not lowered is left as it is.');
    const untouched = { ...remotePart('rate') };
    untouched.nodes[1].implementation.fitted.use = 'live';
    assert.equal(lowerFittedParts(untouched).document, untouched, 'A model with no part in use as its fitted version is the same object.');

    // Code export: the C++ written for each model gives the engine's numbers, and a Python program is written as its fitted equations.
    let exported = 0;
    let refusedAsEquations = 0;
    for (const [name, build, { nodeByNodeOnly = false } = {}] of cases) for (const [methodName, method] of methods) {
        if (nodeByNodeOnly && methodName !== 'node by node') continue;
        for (const use of methodName === 'node by node' ? ['fitted', 'live'] : ['fitted']) {
            const document = build();
            // Live, a Python program cannot be written in C++: its fitted version is, and the export says so.
            for (const node of document.nodes) {
                if (node.implementation?.fitted) node.implementation.fitted.use = use;
                for (const term of node.sourceTerms) if (term.implementation?.fitted) term.implementation.fitted.use = use;
            }
            for (const edge of document.edges) if (edge.implementation?.fitted) edge.implementation.fitted.use = use;
            document.runConfigurations = [{ id: 900, globalTimeStep, outputInterval: globalTimeStep, ...method }];
            document.activeRunConfigurationId = 900;
            document.exportDefaultTargetTime = targetTime;
            const { parts } = fittedForExport(document, 'cpp');
            assert.ok(parts.length > 0 && parts.every((part) => part.cannotWrite === (use === 'live')), `${name}, ${use}: the export says which parts it wrote fitted, and why.`);
            const base = join(directory, `exported${exported}`);
            exported += 1;
            let source;
            try {
                source = generateStandaloneProgram(document, 'cpp');
            } catch (error) {
                // Updates worked out once per step are written under node by node only, whatever sets them: the same refusal as for the
                // equations written by hand.
                if (error.key !== 'codeExport.oncePerStepOnlyEuler') throw error;
                assert.throws(() => generateStandaloneProgram({ ...lowerFittedParts(document).document, runConfigurations: document.runConfigurations }, 'cpp'), /once per step/);
                refusedAsEquations += 1;
                continue;
            }
            await writeFile(`${base}.cpp`, source);
            const compile = await execute(cxx, ['-std=c++20', '-O2', `${base}.cpp`, '-o', base]);
            assert.equal(compile.code, 0, `${methodName}, ${name}: the exported C++ compiles. ${compile.diagnostics}`);
            const ran = await execute(base, ['--target-time', String(targetTime), '--output', `${base}.csv`]);
            assert.equal(ran.code, 0, `${name}: the exported C++ runs. ${ran.diagnostics}`);
            const rows = (await readFile(`${base}.csv`, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
            const asFitted = build();
            const engine = await run(asFitted, method);
            const ids = stateIds(asFitted);
            for (const sample of engine.samples) {
                const row = rows.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
                assert.ok(row, `${name}: the export wrote a row at ${sample.time} s.`);
                ids.forEach((stateId, index) => {
                    const expected = sample.states.find((state) => state.stateId === stateId).value;
                    assert.ok(Math.abs(row[index + 1] - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
                        `${methodName}, ${name}, ${use}: the exported C++ gives ${row[index + 1]} for state ${stateId} at ${sample.time} s, the engine ${expected}.`);
                });
            }
        }
    }
    // Python code: a fitted node program's Update set at the start as in C++, and every later value the engine's.
    const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    for (const build of [() => remotePart('update'), () => remotePart('update', { units: true }), twoOutputs, sharedParameter]) {
        const document = build();
        document.runConfigurations = [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }];
        document.activeRunConfigurationId = 900;
        document.exportDefaultTargetTime = targetTime;
        const base = join(directory, `python${exported}`);
        exported += 1;
        await writeFile(`${base}.py`, generateStandaloneProgram(document, 'python'));
        const ran = await execute(python, [`${base}.py`, '--target-time', String(targetTime), '--output', `${base}.csv`]);
        assert.equal(ran.code, 0, `The exported Python runs. ${ran.diagnostics}`);
        const rows = (await readFile(`${base}.csv`, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
        const engine = await run(build());
        for (const sample of engine.samples) {
            const row = rows.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
            stateIds(document).forEach((stateId, index) => {
                const expected = sample.states.find((state) => state.stateId === stateId).value;
                assert.ok(Math.abs(row[index + 1] - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `The exported Python (its rows written to 10 digits) gives ${row[index + 1]} for state ${stateId} at ${sample.time} s, the engine ${expected}.`);
            });
        }
    }
    // An FMU's source carries a Python program's fitted equations, where it could not carry the program.
    const forFmu = remotePart('rate');
    forFmu.nodes[1].implementation.fitted.use = 'live';
    forFmu.runConfigurations = [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }];
    forFmu.activeRunConfigurationId = 900;
    const fmuSource = generateFmiModel(forFmu).source;
    assert.ok(fmuSource.length > 0 && !fmuSource.includes('class Part'), 'An FMU is written with the fitted version of a Python program, not the program.');
    const updating = remotePart('update');
    Object.assign(updating, { runConfigurations: forFmu.runConfigurations, activeRunConfigurationId: 900 });
    assert.match(generateFmiModel(updating).source, /Fitted node programs' values into their Update states at the start/, 'An FMU sets a fitted node program\'s Update at its start.');
    // Live with no fitted version, the Python program is still refused by name.
    delete forFmu.nodes[1].implementation.fitted;
    assert.throws(() => generateStandaloneProgram(forFmu, 'cpp'), /is a Python program/);
    // A fitted version that stops the run outside its range is refused by name: an export does not check ranges.
    const stopping = remotePart('rate');
    stopping.nodes[1].implementation.fitted.outsideRange = 'stop';
    stopping.runConfigurations = [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }];
    stopping.activeRunConfigurationId = 900;
    assert.throws(() => generateStandaloneProgram(stopping, 'cpp'), /Part/);

    console.log(`Fitted parts lowered in the page: ${compared} samples the engine's to the bit under node by node, Adaptive and Stiff; ${exported} C++ and Python exports with fitted parts give the engine's numbers (${refusedAsEquations} refused as their equations are, Updates once per step under a whole-model method); a Python program is written fitted where it cannot be written live; a fitted version that stops outside its range is refused.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
