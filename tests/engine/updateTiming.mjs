/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What is so today of when an Update is worked out (docs/proposals/updateTiming.md, What was measured), through the engine's own
// run: models of one to four nodes in steps of 1 s, the serial backend, Euler node by node. Each table of the proposal is asserted
// as it stands; a change to any of these numbers is a change to the engine's timing and must change the proposal too.
//   - cuts in a ring: Pump's flow = head / 2 + 1 and Tank's head = flow, under each setting of the table, with whether validation
//     warns of a ring; Tank's gauge = flow is a step late when Tank is once per step and exact with a copying node instead; a
//     settling subsystem no longer overrules a node in it saying oncePerStep (change 2: the nearest that says decides), so
//     that row now cuts the ring as Tank once per step does; measured before change 2 it gave 2, 2, 2, 2 and a ring
//   - node programs: a = t read by a program, the program's value read by a settling Update b, at t = 4; and a ring through a node
//     program is not found as a ring (it goes round once every two steps), which validation says (nodeProgramInRing)
//   - fixed rounds: three nodes in a triangle, h_i <- x_i + 0.4 sum_j h_j, three rounds a step; unrolled into one Update a round it
//     gives the three rounds at every sample with no warning, and as a ring limited to three sweeps only at the run's start

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { cutRingWithPreviousStep, ringCuts, updateRings } from '../../src/ratesAndUpdates.mjs';

const root = join(import.meta.dirname, '..', '..');
const providers = { executionMode: 'inProcess', python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };

function execute(executable, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
const project = (nodes, edges, extra = {}) => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes, edges, ...extra });
const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
const node = (id, name, states, { updates, ...extra } = {}) => ({
    id, name, position: [id * 3, 0, 0], appearance, sourceTerms: [], states, ...(updates ? { updates } : {}), ...extra
});
const stateBinding = (symbol, nodeId, stateId, role = 'source') => ({ symbol, kind: 'state', role, nodeId, stateId });
// A one-way relationship whose equations set Update states: `outputs` gives each [role, stateId, mathJson].
const edge = (id, from, to, bindings, outputs) => ({
    id, name: `Link ${id}`, directionality: 'directed', source: { nodeId: from }, target: { nodeId: to }, parameters: [],
    equationModel: { bindings, outputs: outputs.map(([role, stateId, mathJson]) => ({ role, stateId, mathJson, setsValue: true })) }
});
// A source term setting an Update state of its node.
const ownTerm = (id, state, value) => ({ id, state: state.symbol, expression: String(value), expressionModel: { latex: String(value), output: { stateId: state.id }, mathJson: value, bindings: [] } });

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const directory = await mkdtemp(join(tmpdir(), 'konjugateUpdateTiming-'));
let runs = 0;
// Validates `model` (it must be valid), runs it for `targetTime` s in steps of 1 s, and returns its samples and validation issues.
async function run(model, targetTime = 3) {
    const name = `run${runs++}`;
    const inputPath = join(directory, `${name}.kjt`);
    const reportPath = join(directory, `${name}.report`);
    const outputPath = join(directory, `${name}.kjr`);
    const configurationPath = join(directory, `${name}.json`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
    await writeFile(configurationPath, JSON.stringify({ name, targetTime, globalTimeStep: 1, outputInterval: 1, providers, execution: { backend: 'serial' } }));
    const validation = await execute(executable, ['validate', inputPath, '--report', reportPath]);
    if (validation.code !== 0) assert.fail(`Validation failed: ${validation.diagnostics}${JSON.stringify(decodeValidationReport(await readFile(reportPath).catch(() => new Uint8Array())).issues ?? '')}`);
    const report = decodeValidationReport(await readFile(reportPath));
    assert.equal(report.valid, true, JSON.stringify(report.issues));
    const outcome = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(outcome.code, 0, outcome.diagnostics);
    const result = decodeResultFile(await readFile(outputPath));
    const series = (stateId) => result.samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);
    const at = (stateId, time) => series(stateId)[result.samples.findIndex((sample) => sample.time === time)];
    return { result, series, at, issues: report.issues, codes: report.issues.map((issue) => issue.code) };
}

// Validates `model` only (programs are not run), returning its issues.
async function validateOnly(model, { valid = true } = {}) {
    const name = `validate${runs++}`;
    const inputPath = join(directory, `${name}.kjt`);
    const reportPath = join(directory, `${name}.report`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
    const validation = await execute(executable, ['validate', inputPath, '--report', reportPath]);
    if (valid && validation.code !== 0) assert.fail(`Validation failed: ${validation.diagnostics}`);
    return decodeValidationReport(await readFile(reportPath)).issues ?? [];
}

// 250 nodes of 32 settling Updates, each set from the one before it in its node; 128 node programs of 32 outputs, each reading 32 of
// the first 125 nodes' last Updates, all feeding the 126th node, whose last Update feeds the 127th, and so on to the 250th.
function manyPrograms() {
    const nodes = [];
    const edges = [];
    let edgeId = 9_000_000;
    for (let index = 1; index <= 250; ++index) {
        const states = Array.from({ length: 32 }, (_, k) => update(index * 1000 + k, `S${k}`, `s${k}`));
        const sourceTerms = states.slice(1).map((state, k) => ({ id: 5_000_000 + index * 100 + k, state: state.symbol, expression: '0.5 p',
            expressionModel: { latex: '0.5 p', output: { stateId: state.id }, mathJson: ['Multiply', 0.5, 'p'], bindings: [{ kind: 'state', nodeId: index, stateId: index * 1000 + k, symbol: 'p' }] } }));
        nodes.push({ ...node(index, `Plain ${index}`, states, { updates: 'settle' }), sourceTerms });
        if (index > 126) edges.push(edge(edgeId++, index - 1, index, [stateBinding('v', index - 1, (index - 1) * 1000 + 31)], [['target', index * 1000, 'v']]));
    }
    for (let program = 0; program < 128; ++program) {
        const id = 300 + program;
        const states = Array.from({ length: 32 }, (_, k) => update(id * 1000 + k, `O${k}`, `o${k}`));
        const bindings = Array.from({ length: 32 }, (_, k) => { const from = ((program * 7 + k * 13) % 125) + 1; return { key: `in${k}`, kind: 'state', nodeId: from, stateId: from * 1000 + 31 }; });
        nodes.push(node(id, `Program ${program}`, states, { updates: 'settle',
            implementation: { kind: 'python', providerApiVersion: 2, source: 'from konjugate.v2 import Node', bindings, outputs: states.map((state, k) => ({ key: `out${k}`, stateId: state.id })) } }));
        edges.push(edge(edgeId++, id, 126, states.map((state, k) => stateBinding(`v${k}`, id, state.id)),
            [['target', 126 * 1000, states.reduce((sum, _, k) => (k ? ['Add', sum, `v${k}`] : 'v0'), 'v0')]]));
    }
    return project(nodes, edges);
}

const within = (actual, expected, what, tolerance = 1e-9) => {
    assert.equal(actual.length, expected.length, `${what}: ${actual} against ${expected}.`);
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < tolerance, `${what}: ${actual} against ${expected}.`));
};

try {
    // Cuts in a ring. Pump (1) holds flow (11), Tank (2) head (21) and gauge (22); `copy` puts a third node, Copy (3), between
    // Tank's head and Pump, its h (31) = head once per step.
    const ring = ({ pump, tank, copy = false, subsystem = false }) => {
        const nodes = [
            node(1, 'Pump', [update(11, 'Flow', 'flow')], { updates: pump }),
            node(2, 'Tank', [update(21, 'Head', 'head'), update(22, 'Gauge', 'gauge')], { updates: tank })
        ];
        const edges = [edge(5, 1, 2, [stateBinding('flow', 1, 11)], [['target', 21, 'flow'], ['target', 22, 'flow']])];
        if (copy) {
            nodes.push(node(3, 'Copy', [update(31, 'H', 'h')], { updates: 'oncePerStep' }));
            edges.push(edge(6, 2, 3, [stateBinding('head', 2, 21)], [['target', 31, 'head']]),
                edge(7, 3, 1, [stateBinding('h', 3, 31)], [['target', 11, ['Add', ['Divide', 'h', 2], 1]]]));
        } else {
            edges.push(edge(6, 2, 1, [stateBinding('head', 2, 21)], [['target', 11, ['Add', ['Divide', 'head', 2], 1]]]));
        }
        const model = project(nodes, edges);
        if (subsystem) {
            nodes.forEach((each) => { each.subsystemId = 8; });
            model.subsystems = [{ id: 8, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates: 'settle' }];
        }
        return model;
    };
    const cuts = [
        ['Both nodes settle', { pump: 'settle', tank: 'settle' }, [2, 2, 2, 2], true],
        ['Tank once per step', { pump: 'settle', tank: 'oncePerStep' }, [1, 1.5, 1.75, 1.875], false],
        ['Pump once per step', { pump: 'oncePerStep', tank: 'settle' }, [0, 1, 1.5, 1.75], false],
        ['Both once per step', { pump: 'oncePerStep', tank: 'oncePerStep' }, [0, 1, 1, 1.5], false],
        // Measured before change 2 as 2, 2, 2, 2, warned of: the subsystem overruled Tank. Now Tank's own word decides.
        ['Both in a settling subsystem, Tank saying oncePerStep', { tank: 'oncePerStep', subsystem: true }, [1, 1.5, 1.75, 1.875], false],
        ['Both settle, through a third node that copies head once per step', { pump: 'settle', tank: 'settle', copy: true }, [1, 1.5, 1.75, 1.875], false]
    ];
    const cutRuns = {};
    for (const [row, setting, flow, warned] of cuts) {
        const outcome = cutRuns[row] = await run(ring(setting));
        // A settling ring stops within its tolerance of its value (1.9999999999982 for 2), as tests/engine/ringSettling.mjs reads it.
        within(outcome.series(11), flow, `${row}: flow at t = 0, 1, 2, 3`);
        assert.equal(outcome.codes.includes('updatesRing'), warned, `${row}: ${warned ? '' : 'not '}warned of as a ring.`);
    }
    // The canvas flattens the subsystem onto its nodes and reads it the same way: Tank's oncePerStep decides for Tank.
    within((await run(executionProjectDocument(ring({ tank: 'oncePerStep', subsystem: true })))).series(11), [1, 1.5, 1.75, 1.875],
        'Flattened by the canvas, a node saying oncePerStep in a settling subsystem stays once per step.');
    // The cut is coarse: Tank once per step makes gauge, which is not in the ring, a step late; the copying node leaves it exact.
    const late = cutRuns['Tank once per step'];
    assert.deepEqual(late.series(22), [0, ...late.series(11).slice(0, -1)], 'Tank once per step: gauge is a step behind flow.');
    const copied = cutRuns['Both settle, through a third node that copies head once per step'];
    assert.deepEqual(copied.series(22), copied.series(11), 'Through a copying node: gauge is flow, exactly.');
    // The app's cut (change 3): a Previous step put on Tank to Pump, by the function the ring's warning uses, is that copying node,
    // with both nodes settling or both in a settling subsystem, which leaves the Previous step once per step.
    for (const setting of [{ pump: 'settle', tank: 'settle' }, { subsystem: true }]) {
        const model = ring(setting);
        const [found] = updateRings(model);
        const back = ringCuts(model, found).find((cut) => cut.edgeId === 6);
        let next = 900;
        const outcome = await run(cutRingWithPreviousStep(model, back, () => next++));
        within(outcome.series(11), [1, 1.5, 1.75, 1.875], `Cut with a Previous step${setting.subsystem ? ', in a settling subsystem' : ''}: flow`);
        assert.deepEqual(outcome.series(22), outcome.series(11), 'Cut with a Previous step: gauge is flow, exactly.');
        assert.ok(!outcome.codes.includes('updatesRing'), 'Cut with a Previous step, the ring is gone.');
    }

    // Node programs. Clock (1) holds a = t (11) and a Rate r (12, dr/dt = 1); a program on Middle (2) or on the relationship into it
    // sets p (21, and q = 2 a, 22, for two outputs); Reader (3), settling, holds b (31) = the program's value. Programs in Python.
    const program = (base, inputs, outputs, body) => `from konjugate.v2 import Input, ${base}, Output


class Copy(${base}):
${inputs.map((key) => `    ${key} = Input("")`).join('\n')}
${outputs.map((key) => `    ${key} = Output("")`).join('\n')}

    def evaluate(self, t, x):
        return ${body}
`;
    const copyNode = program('Node', ['value'], ['copied'], 'self.outputs(copied=x.value)');
    const nodeProgram = (bindTo, stateId) => ({
        kind: 'python', providerApiVersion: 2, source: copyNode,
        bindings: [{ key: 'value', kind: 'state', nodeId: bindTo[0], stateId: bindTo[1] }], outputs: [{ key: 'copied', stateId }]
    });
    const programs = ({ middle, middleUpdates = 'settle', readRate = false, second = false, settles = false }) => {
        const clock = node(1, 'Clock', [update(11, 'A', 'a'), { id: 12, name: 'R', symbol: 'r', initialValue: 0, unit: '', kind: 'rate' }], { updates: 'settle' });
        clock.sourceTerms.push({ id: 13, state: 'r', expression: '1', expressionModel: { latex: '1', output: { stateId: 12 }, mathJson: 1, bindings: [] } });
        const nodes = [clock, node(2, 'Middle', [update(21, 'P', 'p'), update(22, 'Q', 'q')], { updates: middleUpdates }),
            node(3, 'Reader', [update(31, 'B', 'b')], { updates: 'settle' })];
        // a = t: a relationship into Clock reading only the time.
        const edges = [edge(54, 3, 1, [{ symbol: 't', kind: 'time' }], [['target', 11, 't']])];
        let read = [2, 21];
        if (middle === 'relationship') {
            const link = edge(55, 1, 2, [], []);
            delete link.equationModel;
            link.implementation = {
                kind: 'python', providerApiVersion: 2, source: program('Relationship', ['value'], ['copied'], 'x.value'),
                bindings: [{ key: 'value', kind: 'state', nodeId: 1, stateId: 11 }], output: { role: 'target', key: 'copied', stateId: 21 }
            };
            edges.push(link);
        } else if (middle === 'twoOutputs') {
            const link = edge(55, 1, 2, [], []);
            delete link.equationModel;
            link.implementation = {
                kind: 'python', providerApiVersion: 2, source: program('Node', ['value'], ['copied', 'doubled'], 'self.outputs(copied=x.value, doubled=2 * x.value)'),
                bindings: [{ key: 'value', kind: 'state', nodeId: 1, stateId: 11 }],
                outputs: [{ key: 'copied', role: 'target', stateId: 21 }, { key: 'doubled', role: 'target', stateId: 22 }]
            };
            edges.push(link);
            read = [2, 22];
        } else {
            nodes[1].implementation = { ...nodeProgram(readRate ? [1, 12] : [1, 11], 21), ...(settles ? { updates: 'settle' } : {}) };
            if (second) {
                nodes.push(node(4, 'After', [update(41, 'P2', 'p2')], { updates: 'settle', implementation: { ...nodeProgram([2, 21], 41), ...(settles ? { updates: 'settle' } : {}) } }));
                read = [4, 41];
            }
        }
        edges.push(edge(56, read[0], 3, [stateBinding('v', read[0], read[1])], [['target', 31, 'v']]));
        return project(nodes, edges);
    };
    // [row, setting, the program's value(s) at t = 4, b at t = 4]
    const nodePrograms = [
        ['A relationship program, its node settling', { middle: 'relationship' }, [4], 4],
        ['A relationship program with two outputs, its node settling', { middle: 'twoOutputs' }, [4], 4],
        ['A node program, its node settling', { middle: 'node' }, [3], 2],
        ['A node program, its node once per step', { middle: 'node', middleUpdates: 'oncePerStep' }, [3], 2],
        ['Two node programs in a row, both nodes settling', { middle: 'node', second: true }, [3, 2], 1],
        ['A node program reading a Rate state (whose value is 4)', { middle: 'node', readRate: true }, [4], 3],
        // Change 1: a node program that says its values settle is exact, as a relationship program is, whatever its node says.
        ['A node program that settles, its node settling', { middle: 'node', settles: true }, [4], 4],
        ['A node program that settles, its node once per step', { middle: 'node', middleUpdates: 'oncePerStep', settles: true }, [4], 4],
        ['Two node programs that settle in a row', { middle: 'node', second: true, settles: true }, [4, 4], 4],
        ['A node program that settles reading a Rate state', { middle: 'node', readRate: true, settles: true }, [4], 4]
    ];
    for (const [row, setting, values, b] of nodePrograms) {
        const outcome = await run(programs(setting), 4);
        assert.equal(outcome.at(setting.readRate ? 12 : 11, 4), 4, `${row}: what the program reads is 4 at t = 4.`);
        assert.deepEqual([outcome.at(21, 4), ...(setting.second ? [outcome.at(41, 4)] : [])], values, `${row}: the program's value at t = 4.`);
        // The two-output program's second output is twice its input; the table gives b scaled by the same factor.
        assert.equal(setting.middle === 'twoOutputs' ? outcome.at(31, 4) / 2 : outcome.at(31, 4), b, `${row}: b at t = 4.`);
        if (setting.middle === 'twoOutputs') assert.equal(outcome.at(22, 4), 8, `${row}: the second output is twice its input.`);
    }
    // A ring through a node program: Pump's flow = head + 1 settles, and Tank's head is its node program's copy of flow. It is not
    // found as a ring (updatesRing), and goes round once every two steps; validation says the program is in it (nodeProgramInRing).
    const throughProgram = project([
        node(1, 'Pump', [update(11, 'Flow', 'flow')], { updates: 'settle' }),
        node(2, 'Tank', [update(21, 'Head', 'head')], { updates: 'settle', implementation: nodeProgram([1, 11], 21) })
    ], [edge(6, 2, 1, [stateBinding('head', 2, 21)], [['target', 11, ['Add', 'head', 1]]])]);
    const programRing = await run(throughProgram, 5);
    assert.deepEqual(programRing.series(11), [1, 1, 2, 2, 3, 3], 'A ring through a node program goes round once every two steps.');
    assert.ok(!programRing.codes.includes('updatesRing'), 'A ring through a node program is not found as a ring of settling Updates.');
    const notes = programRing.issues.filter((issue) => issue.code === 'nodeProgramInRing');
    assert.equal(notes.length, 1, 'Validation says, once, that a ring passes through a node program.');
    assert.equal(notes[0].severity, 'warning');
    assert.match(notes[0].message, /Tank's program/);
    assert.match(notes[0].message, /Pump · Flow/);
    assert.match(notes[0].message, /relationship program/);
    // The same program in no ring, and a node program whose ring nothing settles, are not noted.
    assert.ok(!(await run(programs({ middle: 'node' }), 1)).codes.includes('nodeProgramInRing'), 'A node program in a chain is not in a ring.');
    const unsettled = structuredClone(throughProgram);
    unsettled.nodes.forEach((each) => { each.updates = 'oncePerStep'; });
    assert.ok(!(await run(unsettled, 1)).codes.includes('nodeProgramInRing'), 'A ring nothing in which settles goes round as it says.');
    // A node program that settles (change 1) is a step of the update phase: a ring through it settles within the step and is warned
    // of as a ring of settling Updates, not as a ring through a node program. Pump's flow = head / 2 + 1, Tank's program head = flow.
    const settlingRing = project([
        node(1, 'Pump', [update(11, 'Flow', 'flow')], { updates: 'settle' }),
        node(2, 'Tank', [update(21, 'Head', 'head')], { implementation: { ...nodeProgram([1, 11], 21), updates: 'settle' } })
    ], [edge(6, 2, 1, [stateBinding('head', 2, 21)], [['target', 11, ['Add', ['Divide', 'head', 2], 1]]])], { requires: ['settlingNodePrograms'] });
    const settledRing = await run(settlingRing, 3);
    within(settledRing.series(11), [2, 2, 2, 2], 'A ring through a node program that settles settles: flow');
    assert.ok(settledRing.codes.includes('updatesRing') && !settledRing.codes.includes('nodeProgramInRing'), 'It is warned of as a ring of settling Updates.');
    // Settling, it is called once a pass or sweep for all its outputs: a program with two outputs in a chain, 4 steps of 1 s, is called
    // once at the start and once a step, plus once more for the engine's check that evaluate() is pure.
    const counter = join(directory, 'calls');
    await writeFile(counter, '');
    const counting = program('Node', ['value'], ['copied', 'doubled'], `self._count() or self.outputs(copied=x.value, doubled=2 * x.value)\n\n    def _count(self):\n        with open(${JSON.stringify(counter)}, "a") as f:\n            f.write("1")`);
    const twoOutputs = programs({ middle: 'node', settles: true });
    twoOutputs.nodes[1].implementation = { ...twoOutputs.nodes[1].implementation, source: counting, outputs: [{ key: 'copied', stateId: 21 }, { key: 'doubled', stateId: 22 }] };
    const counted = await run(twoOutputs, 4);
    assert.deepEqual([counted.at(21, 4), counted.at(22, 4), counted.at(31, 4)], [4, 8, 4], 'Both outputs settle.');
    assert.equal((await readFile(counter, 'utf8')).length, 1 + 4 + 1, 'A node program that settles is called once a pass for all its outputs.');
    // Only a program in the current format may settle, and only by "settle".
    const olderSettling = structuredClone(throughProgram);
    olderSettling.nodes[1].implementation = { ...olderSettling.nodes[1].implementation, providerApiVersion: 1, updates: 'settle' };
    assert.ok((await validateOnly(olderSettling, { valid: false })).some((issue) => issue.code === 'programUpdatesUnsupported' && issue.severity === 'error'));
    const misspelt = structuredClone(throughProgram);
    misspelt.nodes[1].implementation.updates = 'settled';
    assert.ok((await validateOnly(misspelt, { valid: false })).some((issue) => issue.code === 'programUpdatesInvalid' && issue.severity === 'error'));
    // A ring that settles only in part is noted too: Pump settles, the ring passing through Middle, once per step, and Tank's program;
    // and one in which only the program's own node asks to settle.
    const partly = project([
        node(1, 'Pump', [update(11, 'Flow', 'flow')], { updates: 'settle' }),
        node(3, 'Middle', [update(31, 'M', 'm')]),
        node(2, 'Tank', [update(21, 'Head', 'head')], { implementation: nodeProgram([1, 11], 21) })
    ], [edge(6, 3, 1, [stateBinding('m', 3, 31)], [['target', 11, ['Add', 'm', 1]]]), edge(7, 2, 3, [stateBinding('head', 2, 21)], [['target', 31, 'head']])]);
    assert.deepEqual((await validateOnly(partly)).filter((issue) => issue.code === 'nodeProgramInRing').map((issue) => issue.location.entityId), ['2'],
        'A ring that settles at Pump, through a once-per-step node and a program, is noted.');
    const programSettles = structuredClone(throughProgram);
    programSettles.nodes[0].updates = 'oncePerStep';
    assert.equal((await validateOnly(programSettles)).filter((issue) => issue.code === 'nodeProgramInRing').length, 1,
        'A ring in which only the program\'s own node asks to settle is noted.');
    // An older-format program, and an FMU (an older-format program once the host has resolved it, keeping its fmuId), are said as they
    // are: neither reads the Rates at the end of the step, and an FMU is not told to become a relationship program.
    const olderCopy = `from konjugate import NodeProvider, NodeProviderDescription, ScalarPort


class OlderCopy(NodeProvider):
    def describe(self):
        return NodeProviderDescription("olderCopy", "Older copy", [ScalarPort("value", "value", "")], [ScalarPort("copied", "copied", "")])

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient("copied", inputs["value"])

    def checkpoint(self):
        return b""

    def restore(self, payload):
        pass
`;
    const older = structuredClone(throughProgram);
    older.nodes[1].implementation = { kind: 'python', providerApiVersion: 1, source: olderCopy, bindings: [{ key: 'value', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'copied', stateId: 21, setsValue: true }] };
    const [olderNote] = (await validateOnly(older)).filter((issue) => issue.code === 'nodeProgramInRing');
    assert.match(olderNote?.message ?? '', /Tank's program, in the older format, advances over the step from what it read at its start/);
    assert.match(olderNote.message, /convert it to the current format/);
    const fmu = structuredClone(older);
    fmu.nodes[1].implementation.fmuId = '{copy}';
    const [fmuNote] = (await validateOnly(fmu)).filter((issue) => issue.code === 'nodeProgramInRing');
    assert.match(fmuNote?.message ?? '', /Tank's FMU is in a ring/);
    assert.match(fmuNote.message, /Previous step/);
    assert.doesNotMatch(fmuNote.message, /relationship program/, 'An FMU cannot be written as a relationship program.');
    assert.match(notes[0].message, /Updates as they were at the start of the step \(and the Rates at its end\)/, 'A current-format program reads the Rates at the end of the step.');
    // One pass, however many programs: 8,000 Updates, 128 programs of 32 inputs and 32 outputs feeding a chain of 4,000 Updates that
    // leads back to none of them (a search for each input and output took 18 s here).
    const started = performance.now();
    assert.ok(!(await validateOnly(manyPrograms())).some((issue) => issue.code === 'nodeProgramInRing'), 'No program of the large model is in a ring.');
    assert.ok(performance.now() - started < 4000, `Validating the large model took ${Math.round(performance.now() - started)} ms.`);

    // Fixed rounds. x = 1, 2, 3; h_i <- x_i + 0.4 (h_j + h_k), three rounds from h = 0, worked out by hand.
    const x = [1, 2, 3];
    const rounds = [[0, 0, 0]];
    for (let round = 1; round <= 6; ++round) {
        const h = rounds.at(-1);
        rounds.push(x.map((value, i) => value + 0.4 * (h[(i + 1) % 3] + h[(i + 2) % 3])));
    }
    const close = (actual, expected, what) => within(actual, expected, what, 1e-12);
    const triangle = (statesPerNode, limit) => {
        const ids = [1, 2, 3];
        const nodes = ids.map((id) => {
            const each = node(id, `Node ${id}`, Array.from({ length: statesPerNode }, (_, round) => update(id * 10 + round + 1, `H${round + 1}`, `h${round + 1}`)),
                { updates: 'settle', ...(limit ? { updatesLimit: limit } : {}) });
            each.sourceTerms = each.states.map((state, round) => ownTerm(500 + id * 10 + round, state, x[id - 1]));
            return each;
        });
        const edges = [];
        for (const from of ids) for (const to of ids) {
            if (from === to) continue;
            // Unrolled, round k + 1 of `to` reads round k of `from`; as a ring, h reads h.
            const reads = statesPerNode === 1 ? [[from * 10 + 1, to * 10 + 1]] : [[from * 10 + 1, to * 10 + 2], [from * 10 + 2, to * 10 + 3]];
            edges.push(edge(200 + from * 10 + to, from, to, reads.map(([stateId], k) => stateBinding(`v${k}`, from, stateId)),
                reads.map(([, stateId], k) => ['target', stateId, ['Multiply', 0.4, `v${k}`]])));
        }
        return project(nodes, edges);
    };
    const unrolled = await run(triangle(3), 3);
    for (let index = 0; index < unrolled.result.samples.length; ++index) {
        for (const round of [1, 2, 3]) close([1, 2, 3].map((id) => unrolled.series(id * 10 + round)[index]), rounds[round], `Unrolled, round ${round} at sample ${index}`);
    }
    assert.ok(!unrolled.codes.includes('updatesRing'), 'Unrolled, the rounds have no cycle and are not warned of.');
    assert.deepEqual(unrolled.result.stabilityFindings, [], 'Unrolled, the rounds settle in one pass.');
    const limited = await run(triangle(1, 3), 3);
    const hAt = (index) => [1, 2, 3].map((id) => limited.series(id * 10 + 1)[index]);
    close(hAt(0), rounds[3], 'A ring limited to three sweeps, at the run\'s start');
    close(hAt(1), rounds[6], 'A ring limited to three sweeps, the next step: rounds four to six');
    assert.ok(limited.codes.includes('updatesRing'), 'The ring is warned of as a ring.');
    assert.equal(limited.result.stabilityFindings.length, 1);
    assert.equal(limited.result.stabilityFindings[0].code, 'ringDidNotSettle', 'A ring limited to three sweeps is reported as not settled.');
    console.log('updateTiming: cuts in a ring, node programs and fixed rounds give the numbers the proposal measured.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
