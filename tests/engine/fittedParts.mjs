/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Fitted parts in the engine (docs/proposals/fittedParts.md, stage 1): a part whose fitted version is in use is read as its equations.
// Each kind of part is run live and fitted, its fit the very function the program computes, so the two runs must agree: a node program in
// the current format giving a rate, or a value into an Update state, reading another node's state; one reading its own state; one in the
// older format setting a value; a node's own part and a relationship written as programs; and a fitted part in other units than what it
// is bound to; and a node program with two outputs. A fitted part gives, to the bit, what the same equations written as an own part or a
// relationship give; a plugin's node program the host has not resolved runs as its fitted version. Under node by node, Adaptive and Stiff. Then the range: Warn gives one finding an excursion, Stop and Refuse stop
// the run naming the input. Then validation: a fitted version's use, outsideRange, ranges, ports and equations are checked, and a file
// whose fitted parts are in use without saying it requires "fittedParts" is warned and run as it says.
//
//   node tests/engine/fittedParts.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { fittedFingerprint, fittedOutOfDate, fittedSource } from '../../src/fittedParts.mjs';

const root = join(import.meta.dirname, '..', '..');
const providers = { executionMode: 'inProcess', python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };
const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let diagnostics = '';
        child.stdout.on('data', (chunk) => { diagnostics += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
const affine = ['Add', ['Multiply', 2, 'u'], 0.5];

const currentProgram = (body) => `from konjugate.v2 import Input, Node, Output


class Part(Node):
    u = Input("")
    y = Output("")

    def evaluate(self, t, x):
        return self.outputs(y=${body})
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
const termProgram = `from konjugate.v2 import Input, Output, Parameter, Relationship


class Decay(Relationship):
    y = Input("")
    k = Parameter("")
    rate = Output("")

    def evaluate(self, t, x):
        return -x.k * x.y
`;
const edgeProgram = `from konjugate.v2 import Input, Output, Relationship


class Flow(Relationship):
    a = Input("")
    b = Input("")
    flow = Output("")

    def evaluate(self, t, x):
        return 0.3 * (x.a - x.b)
`;

const fitted = (use, inputs, outputs, extra = {}) => ({ use, inputs, outputs, ...extra });
const equation = (key, mathJson, unit = '') => ({ key, unit, equation: { latex: '', mathJson } });

// A source whose state is the time (dr/dt = 1), and a part reading it.
function sourceAndPart({ kind, use, outsideRange, range = [0, 100], partUnit = '', sourceUnit = '' }) {
    const source = { id: 1, name: 'Source', position: [0, 0, 0], appearance, states: [{ id: 10, name: 'R', symbol: 'r', initialValue: 0, unit: sourceUnit, kind: 'rate' }],
        sourceTerms: [{ id: 101, state: 'r', expression: '1', expressionModel: { latex: '1', output: { stateId: 10 }, mathJson: sourceUnit === 'min' ? 1 / 60 : 1, bindings: [] } }] };
    const update = kind === 'update' || kind === 'older';
    const part = { id: 2, name: 'Part', position: [1, 0, 0], appearance, states: [{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: update ? 'update' : 'rate' }], sourceTerms: [] };
    part.implementation = {
        kind: 'python', providerApiVersion: kind === 'older' ? 1 : 2, source: kind === 'older' ? olderProgram : currentProgram('2 * x.u + 0.5'),
        bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }],
        outputs: [{ key: 'y', stateId: 20, ...(kind === 'older' ? { setsValue: true } : {}) }],
        fitted: fitted(use, [{ key: 'u', unit: partUnit, minimum: range[0], maximum: range[1] }], [equation('y', affine)], outsideRange ? { outsideRange } : {})
    };
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['fittedParts'], nodes: [source, part], edges: [] };
}

// A node whose program reads its own state (dy/dt = -0.5 y + 1); and, for comparison, the same equation as an own part.
function ownState(use, asOwnPart = false) {
    const state = { id: 20, name: 'Y', symbol: 'y', initialValue: 2, unit: '', kind: 'rate' };
    const mathJson = ['Add', ['Multiply', -0.5, 'u'], 1];
    const node = { id: 2, name: 'Part', position: [0, 0, 0], appearance, states: [state], sourceTerms: [] };
    if (asOwnPart) {
        node.sourceTerms.push({ id: 3, state: 'y', expression: '-0.5 y + 1', expressionModel: { latex: '-0.5u+1', output: { stateId: 20 }, mathJson, bindings: [{ kind: 'state', symbol: 'u', stateId: 20 }] }, parameters: [] });
    } else {
        node.implementation = { kind: 'python', providerApiVersion: 2, source: currentProgram('-0.5 * x.u + 1'), bindings: [{ key: 'u', kind: 'state', nodeId: 2, stateId: 20 }],
            outputs: [{ key: 'y', stateId: 20 }], fitted: fitted(use, [{ key: 'u', minimum: -10, maximum: 10 }], [equation('y', mathJson)]) };
    }
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['fittedParts'], nodes: [node], edges: [] };
}

// Two tanks: an own part written as a program (dy/dt = -k y) and a relationship written as a program (a flow 0.3 (a - b)).
function termAndEdge(use) {
    if (use === 'equations') return termAndEdgeAsEquations();
    const tank = (id, initialValue) => ({ id, name: `Tank ${id}`, position: [id, 0, 0], appearance, states: [{ id: id * 10, name: 'Level', symbol: 'level', initialValue, unit: '', kind: 'rate' }], sourceTerms: [] });
    const first = tank(1, 4);
    const second = tank(2, 1);
    first.sourceTerms.push({ id: 11, state: 'level', parameters: [{ id: 12, name: 'k', symbol: 'k', value: 0.2, unit: '', mode: 'constant' }],
        implementation: { kind: 'python', providerApiVersion: 2, source: termProgram, bindings: [{ key: 'y', kind: 'state', stateId: 10 }, { key: 'k', kind: 'parameter', parameterId: 12 }],
            output: { key: 'rate', stateId: 10 }, fitted: fitted(use, [{ key: 'y', minimum: 0, maximum: 10 }, { key: 'k', minimum: 0, maximum: 1 }], [equation('rate', ['Negate', ['Multiply', 'k', 'y']])]) } });
    const edge = { id: 30, name: 'Pipe', directionality: 'directed', source: { nodeId: 1, stateId: 10 }, target: { nodeId: 2, stateId: 20 }, parameters: [],
        implementation: { kind: 'python', providerApiVersion: 2, source: edgeProgram,
            bindings: [{ key: 'a', kind: 'state', role: 'source', nodeId: 1, stateId: 10 }, { key: 'b', kind: 'state', role: 'target', nodeId: 2, stateId: 20 }],
            output: { key: 'flow', role: 'target', stateId: 20 },
            fitted: fitted(use, [{ key: 'a', minimum: 0, maximum: 10 }, { key: 'b', minimum: 0, maximum: 10 }], [equation('flow', ['Multiply', 0.3, ['Add', 'a', ['Negate', 'b']]])]) } };
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['fittedParts'], nodes: [first, second], edges: [edge] };
}

// The same two tanks with the fitted equations written as an ordinary own part and relationship.
function termAndEdgeAsEquations() {
    const model = termAndEdge('fitted');
    const [first] = model.nodes;
    const term = first.sourceTerms[0];
    delete term.implementation;
    term.expression = '-k y';
    term.expressionModel = { latex: '-ky', output: { stateId: 10 }, mathJson: ['Negate', ['Multiply', 'k', 'y']],
        bindings: [{ kind: 'state', symbol: 'y', stateId: 10 }, { kind: 'parameter', symbol: 'k', parameterId: 12 }] };
    const edge = model.edges[0];
    delete edge.implementation;
    edge.equationModel = { latex: '0.3(a-b)', output: { role: 'target', stateId: 20 }, mathJson: ['Multiply', 0.3, ['Add', 'a', ['Negate', 'b']]],
        bindings: [{ kind: 'state', symbol: 'a', role: 'source', nodeId: 1, stateId: 10 }, { kind: 'state', symbol: 'b', role: 'target', nodeId: 2, stateId: 20 }] };
    model.requires = [];
    return model;
}

// A node program with two outputs reading another node's state: a rate and a value into an Update state.
const twoOutputProgram = `from konjugate.v2 import Input, Node, Output


class Pair(Node):
    u = Input("")
    rate = Output("")
    level = Output("")

    def evaluate(self, t, x):
        return self.outputs(rate=0.5 * x.u, level=x.u * x.u)
`;
function twoOutputs(use) {
    const model = sourceAndPart({ kind: 'rate', use });
    const part = model.nodes[1];
    part.states.push({ id: 21, name: 'Level', symbol: 'level', initialValue: 0, unit: '', kind: 'update' });
    part.implementation.source = twoOutputProgram;
    part.implementation.outputs = [{ key: 'rate', stateId: 20 }, { key: 'level', stateId: 21 }];
    part.implementation.fitted.outputs = [equation('rate', ['Multiply', 0.5, 'u']), equation('level', ['Power', 'u', 2])];
    return model;
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateFittedParts-'));
let runCount = 0;
async function run(model, method = {}, targetTime = 5) {
    runCount += 1;
    const inputPath = join(directory, `model${runCount}.kjt`);
    const outputPath = join(directory, `model${runCount}.kjr`);
    const configurationPath = join(directory, `model${runCount}.json`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
    await writeFile(configurationPath, JSON.stringify({ name: 'fitted', targetTime, globalTimeStep: 0.25, outputInterval: 0.25, providers, execution: { backend: 'serial' }, ...method }));
    const outcome = await execute(['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
    return { ...outcome, result: outcome.code === 0 ? decodeResultFile(await readFile(outputPath)) : null };
}
const series = (result, stateId) => result.samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);

const methods = [
    ['node by node', {}],
    ['Adaptive', { method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } }],
    ['Stiff', { method: 'rodas5p', tolerance: { relative: 1e-9, absolute: 1e-12 } }]
];

try {
    let compared = 0;
    for (const [methodName, method] of methods) {
        // A node program reading another node's state, giving a rate, a value into an Update state, or (older format) setting a value.
        for (const kind of ['rate', 'update', ...(methodName === 'node by node' ? ['older'] : [])]) {
            const live = await run(sourceAndPart({ kind, use: 'live' }), method);
            const fit = await run(sourceAndPart({ kind, use: 'fitted' }), method);
            assert.equal(live.code, 0, `${methodName}, ${kind}, live: ${live.diagnostics}`);
            assert.equal(fit.code, 0, `${methodName}, ${kind}, fitted: ${fit.diagnostics}`);
            const liveSeries = series(live.result, 20);
            // An older-format program reads its inputs at the step's start and reports its value at the step's end, a co-simulation's
            // lag; its fitted version is an equation, read at the update instant: a step ahead of it, and so the live one a step later.
            const fitSeries = kind === 'older' ? [Number.NaN, ...series(fit.result, 20).slice(0, -1)] : series(fit.result, 20);
            assert.equal(fitSeries.length, liveSeries.length);
            for (let index = kind === 'older' ? 2 : 0; index < liveSeries.length; ++index) {
                assert.ok(Math.abs(fitSeries[index] - liveSeries[index]) <= 1e-9 * Math.max(1, Math.abs(liveSeries[index])),
                    `${methodName}, ${kind}: at sample ${index} the fitted part gives ${fitSeries[index]}, the live one ${liveSeries[index]}.`);
                compared += 1;
            }
        }
        // A plugin's node program the host has not resolved (the plugin is not installed here), in use as its fitted version: its equations
        // run, to the bit as an older-format program's fitted version does, and its settings, which only the plugin reads, are left as they
        // are. Switched to live it is refused, since the host must resolve a plugin that runs.
        if (methodName === 'node by node') {
            const asPlugin = (use) => {
                const model = sourceAndPart({ kind: 'older', use });
                const { source, ...rest } = model.nodes[1].implementation;
                model.nodes[1].implementation = { ...rest, kind: 'plugin', pluginId: 'example.solver', pluginVersion: '1.0.0', providerId: 'example.solver.case',
                    providerKind: 'computationalNode', settings: { case: { path: '/nowhere/case', relativePath: 'case' }, steps: 3 } };
                return model;
            };
            const older = await run(sourceAndPart({ kind: 'older', use: 'fitted' }), method);
            const plugin = await run(asPlugin('fitted'), method);
            assert.equal(plugin.code, 0, plugin.diagnostics);
            assert.deepEqual(series(plugin.result, 20), series(older.result, 20), 'An unresolved plugin node in use as its fitted version runs its equations.');
            assert.equal(plugin.result.plugins, undefined, 'Its result names no plugin program: none ran.');
            const live = await run(asPlugin('live'), method);
            assert.notEqual(live.code, 0, 'An unresolved plugin node run live is refused.');
        }
        // Reading its own state: the fitted version is, to the bit, the same equation written as an own part.
        const ownLive = await run(ownState('live'), method);
        const ownFit = await run(ownState('fitted'), method);
        const ownPart = await run(ownState('fitted', true), method);
        for (const outcome of [ownLive, ownFit, ownPart]) assert.equal(outcome.code, 0, outcome.diagnostics);
        assert.deepEqual(series(ownFit.result, 20), series(ownPart.result, 20), `${methodName}: a fitted part reading its own state is that equation as an own part.`);
        series(ownLive.result, 20).forEach((value, index) => assert.ok(Math.abs(value - series(ownFit.result, 20)[index]) < 1e-6, `${methodName}: own state, live against fitted at ${index}.`));
        // An own part and a relationship written as programs.
        const pairLive = await run(termAndEdge('live'), method);
        const pairFit = await run(termAndEdge('fitted'), method);
        assert.equal(pairLive.code, 0, pairLive.diagnostics);
        assert.equal(pairFit.code, 0, pairFit.diagnostics);
        const pairEquations = await run(termAndEdge('equations'), method);
        assert.equal(pairEquations.code, 0, pairEquations.diagnostics);
        // As the app writes them: an empty equation model kept beside each program, which the fitted version replaces whole.
        const asApp = termAndEdge('fitted');
        Object.assign(asApp.edges[0], { equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 20 }, bindings: [], mathJson: null } });
        Object.assign(asApp.nodes[0].sourceTerms[0], { expression: '', expressionModel: { latex: '', output: { stateId: 10 }, bindings: [], mathJson: null } });
        const pairApp = await run(asApp, method);
        assert.equal(pairApp.code, 0, pairApp.diagnostics);
        for (const stateId of [10, 20]) assert.deepEqual(series(pairApp.result, stateId), series(pairFit.result, stateId), `${methodName}: tank ${stateId / 10}, an empty equation model beside the program changes nothing.`);
        for (const stateId of [10, 20]) {
            assert.deepEqual(series(pairFit.result, stateId), series(pairEquations.result, stateId), `${methodName}: tank ${stateId / 10}, fitted is the same equations to the bit.`);
            series(pairLive.result, stateId).forEach((value, index) => {
                assert.ok(Math.abs(value - series(pairFit.result, stateId)[index]) <= 1e-8, `${methodName}: tank ${stateId / 10}, live against fitted at sample ${index}.`);
                compared += 1;
            });
        }
    }

    // Two outputs of one node program reading another node, each its own lowered part.
    for (const [methodName, method] of methods) {
        const live = await run(twoOutputs('live'), method);
        const fit = await run(twoOutputs('fitted'), method);
        assert.equal(live.code, 0, `${methodName}, two outputs, live: ${live.diagnostics}`);
        assert.equal(fit.code, 0, `${methodName}, two outputs, fitted: ${fit.diagnostics}`);
        for (const stateId of [20, 21]) {
            series(live.result, stateId).forEach((value, index) => {
                assert.ok(Math.abs(value - series(fit.result, stateId)[index]) <= 1e-9 * Math.max(1, Math.abs(value)),
                    `${methodName}, two outputs, state ${stateId}: at sample ${index} fitted ${series(fit.result, stateId)[index]}, live ${value}.`);
                compared += 1;
            });
        }
    }

    // Units: the part's port in minutes, the state it reads in seconds; the fit, in the port's unit, reads the state converted as the program does.
    {
        const model = sourceAndPart({ kind: 'update', use: 'fitted', partUnit: 'min', range: [0, 1] });
        model.nodes[1].implementation.source = currentProgram('2 * x.u + 0.5').replace('u = Input("")', 'u = Input("min")');
        model.nodes[0].states[0].unit = 's';
        const live = await run({ ...model, nodes: [model.nodes[0], { ...model.nodes[1], implementation: { ...model.nodes[1].implementation, fitted: { ...model.nodes[1].implementation.fitted, use: 'live' } } }] });
        const fit = await run(model);
        assert.equal(live.code, 0, live.diagnostics);
        assert.equal(fit.code, 0, fit.diagnostics);
        series(live.result, 20).forEach((value, index) => assert.ok(Math.abs(value - series(fit.result, 20)[index]) < 1e-12, `Units: sample ${index}.`));
        assert.ok(Math.abs(series(fit.result, 20).at(-1) - (2 * 5 / 60 + 0.5)) < 1e-9, 'At 5 s the port reads 5/60 min.');
    }

    // Outside the range: Warn finds it once an excursion; Stop and Refuse stop the run, naming the input.
    {
        const warned = await run(sourceAndPart({ kind: 'update', use: 'fitted', range: [0, 2] }));
        assert.equal(warned.code, 0, warned.diagnostics);
        const findings = warned.result.stabilityFindings.filter((finding) => finding.code === 'fittedInputOutOfRange');
        assert.equal(findings.length, 1, 'One excursion, one finding.');
        assert.ok(findings[0].globalTime > 2 && findings[0].globalTime <= 2.25, `It is found at the first step past 2 s (${findings[0].globalTime}).`);
        assert.match(findings[0].message, /Input ‘u’ of the fitted version of node Part is 2\.25 at t = 2\.25 s, outside the range it was fitted over, 0 to 2\./);
        for (const outsideRange of ['stop', 'refuse']) {
            const stopped = await run(sourceAndPart({ kind: 'update', use: 'fitted', range: [0, 2], outsideRange }));
            assert.notEqual(stopped.code, 0, `${outsideRange} stops the run.`);
            assert.match(stopped.diagnostics, /Input ‘u’ of the fitted version of node Part is 2\.25/, `${outsideRange}: ${stopped.diagnostics}`);
        }
        const adaptive = await run(sourceAndPart({ kind: 'rate', use: 'fitted', range: [0, 2], outsideRange: 'refuse' }), methods[1][1]);
        assert.notEqual(adaptive.code, 0, 'Refuse under Adaptive cannot shorten its way past a range the input leaves for good.');
        assert.match(adaptive.diagnostics, /Input ‘u’ of the fitted version of node Part/);
        const live = await run(sourceAndPart({ kind: 'update', use: 'live', range: [0, 2], outsideRange: 'stop' }));
        assert.equal(live.code, 0, 'A live part is not held to its fit\'s range.');
    }
    // Validation: what a fitted version says is checked against its part, in use or not; and a file using one says it requires it.
    {
        const issues = async (model) => {
            runCount += 1;
            const inputPath = join(directory, `model${runCount}.kjt`);
            const reportPath = join(directory, `model${runCount}.rep`);
            await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
            await execute(['validate', inputPath, '--report', reportPath]);
            return decodeValidationReport(await readFile(reportPath)).issues;
        };
        const variants = (found) => found.filter((issue) => issue.code === 'fittedVersionInvalid')
            .map((issue) => issue.arguments.find((argument) => argument.name === 'variant')?.text).sort();
        assert.deepEqual(variants(await issues(sourceAndPart({ kind: 'update', use: 'fitted' }))), [], 'A sound fitted version.');
        const broken = sourceAndPart({ kind: 'update', use: 'live', range: [3, 1] });
        const fittedObject = broken.nodes[1].implementation.fitted;
        fittedObject.outsideRange = 'ignore';
        fittedObject.inputs.push({ key: 'v', minimum: 0, maximum: 1 });
        fittedObject.outputs[0].equation.mathJson = ['Add', 'u', 'w'];
        fittedObject.outputs.push(equation('z', 1));
        assert.deepEqual(variants(await issues(broken)), ['equationSymbol', 'inputPort', 'outputPort', 'outsideRange', 'range']);
        const found = await issues(broken);
        assert.match(found.find((issue) => issue.message.includes('reads')).message, /The fitted equation of output ‘y’ of node Part's program reads ‘w’, which is not an input of the part\./);
        assert.match(found.find((issue) => issue.message.includes('fitted over')).message, /Input ‘u’ of the fitted version of node Part's program is fitted over 3 to 1: its minimum must be a number below its maximum\./);
        const missing = sourceAndPart({ kind: 'update', use: 'fitted' });
        missing.nodes[1].implementation.fitted.outputs = [];
        missing.nodes[1].implementation.fitted.use = 'fitted';
        assert.deepEqual(variants(await issues(missing)), ['equationMissing']);
        const badUse = sourceAndPart({ kind: 'update', use: 'sometimes' });
        assert.deepEqual(variants(await issues(badUse)), ['use']);
        // Not saying it requires "fittedParts": warned, and run as it says.
        const unsaid = sourceAndPart({ kind: 'update', use: 'fitted', range: [0, 2] });
        unsaid.requires = [];
        const warning = (await issues(unsaid)).find((issue) => issue.code === 'fittedRequiresMissing');
        assert.ok(warning, 'A file using a fitted version without requiring it is warned.');
        assert.equal(warning.severity, 'warning');
        assert.match(warning.message, /Fitted versions are in use in Part, but the file does not list "fittedParts" in its requires/);
        const ran = await run(unsaid);
        assert.equal(ran.code, 0, ran.diagnostics);
        assert.equal(ran.result.stabilityFindings.filter((finding) => finding.code === 'fittedInputOutOfRange').length, 1, 'Run with its fitted version.');
        // Fingerprints (stage 5): the engine works out the page's fingerprint, a source in other scripts included; a changed program is
        // warned out of date until it is fitted again or dismissed with a reason for that version of it.
        const outOfDate = async (model) => (await issues(model)).filter((issue) => issue.code === 'fittedPartOutOfDate');
        const current = sourceAndPart({ kind: 'update', use: 'fitted' });
        const part = current.nodes[1].implementation;
        part.source = part.source.replace('class Part', '# A part in °C, ünïcode and 😀\nclass Part');
        part.fitted.source = fittedSource(part, '2.4.0');
        assert.equal(fittedOutOfDate(part), false);
        assert.deepEqual(await outOfDate(current), [], 'The engine works out the same fingerprint as the page.');
        const fmu = sourceAndPart({ kind: 'update', use: 'live' });
        Object.assign(fmu.nodes[1].implementation, { fmuSha256: 'ab'.repeat(32), fmuId: 'guid', fmuVersion: '1.2' });
        fmu.nodes[1].implementation.fitted.source = fittedSource(fmu.nodes[1].implementation);
        assert.deepEqual(await outOfDate(fmu), [], 'With an FMU\'s fields too.');
        part.source = part.source.replace('2 * x.u', '3 * x.u');
        assert.equal(fittedOutOfDate(part), true);
        const [changed] = await outOfDate(current);
        assert.ok(changed && changed.severity === 'warning', 'A changed program makes its fit out of date.');
        assert.match(changed.message, /The fitted version of node Part's program was fitted to an earlier version of the part/);
        part.fitted.dismissed = { fingerprint: fittedFingerprint(part), reason: 'Only a comment changed.' };
        assert.equal(fittedOutOfDate(part), false);
        assert.deepEqual(await outOfDate(current), [], 'Dismissed for this version of the part.');
        part.source = part.source.replace('3 * x.u', '4 * x.u');
        assert.equal((await outOfDate(current)).length, 1, 'A dismissal is for the version it was given for.');
        const unrecorded = sourceAndPart({ kind: 'update', use: 'fitted' });
        assert.deepEqual(await outOfDate(unrecorded), [], 'A fit with no recorded fingerprint is not called out of date.');
    }
    console.log(`Fitted parts: ${compared} samples of live and fitted parts agree under node by node, Adaptive and Stiff; ranges warn, stop and refuse; fingerprints agree with the page and a changed part is warned out of date.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
