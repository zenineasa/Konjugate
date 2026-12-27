/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Test benches and sampling with the engine (docs/proposals/fittedParts.md, stage 3): a node program in the current and the older format,
// a node's own part and a relationship written as programs, each sampled on its bench, every sample the program's own value; parallel and
// serial sampling giving identical samples; a part with memory settling, or reported unsettled when the run is too short for it; and the
// whole way from a part to its fitted version: sampled, fitted by fitTable, its preselected equation made the part's fitted version, and a
// run with it giving the live run's numbers.
//
//   node tests/engine/fittedBench.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { fitPartSamples, samplePart } from '../../src/fittedPartsRunner.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
process.env.KONJUGATE_ENGINE_PATH = executable;
const options = { applicationPath: root, resourcesPath: root, packaged: false };
const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };

const nodeProgram = `from konjugate.v2 import Input, Node, Output


class Part(Node):
    u = Input("")
    y = Output("")
    z = Output("")

    def evaluate(self, t, x):
        return self.outputs(y=2 * x.u + 0.5, z=x.u * x.u)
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
// A first-order lag kept in memory: its output follows u with a time constant of one second.
const lagProgram = `from konjugate.v2 import Input, Memory, Node, Output


class Lag(Node):
    u = Input("")
    y = Output("")
    held = Memory(0.0)

    def evaluate(self, t, x):
        return self.outputs(y=x.held)

    def advance(self, step, x, m):
        m.held = x.held + (x.u - x.held) * step.size
`;

// A source whose state is the time, and a part reading it, written as `source` with outputs `outputs`.
function model(implementation, outputStates) {
    const source = { id: 1, name: 'Source', position: [0, 0, 0], appearance, states: [{ id: 10, name: 'R', symbol: 'r', initialValue: 0, unit: '', kind: 'rate' }],
        sourceTerms: [{ id: 101, state: 'r', expression: '1', expressionModel: { latex: '1', output: { stateId: 10 }, mathJson: 1, bindings: [] } }] };
    const part = { id: 2, name: 'Part', position: [1, 0, 0], appearance, states: outputStates, sourceTerms: [], implementation };
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [source, part], edges: [] };
}
const plan = (ranges, count, extra = {}) => ({ method: 'latinHypercube', seed: 4, ranges, blocks: [{ kind: 'initial', count }], timeStep: 0.25, ...extra });
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${label}: ${actual}, expected ${expected}`);

// A node program in the current format: two outputs, a rate and an Update, both sampled as values; parallel and serial alike.
const current = model({ kind: 'python', providerApiVersion: 2, source: nodeProgram, bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }],
    outputs: [{ key: 'y', stateId: 20 }, { key: 'z', stateId: 21 }],
    fitted: { use: 'live', inputs: [{ key: 'u', unit: '', minimum: 0, maximum: 4 }], outputs: [{ key: 'y', unit: '' }, { key: 'z', unit: '' }], plan: plan([{ key: 'u', minimum: 0, maximum: 4 }], 12) } },
[{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: 'rate' }, { id: 21, name: 'Z', symbol: 'z', initialValue: 0, unit: '', kind: 'update' }]);
const part = { kind: 'node', nodeId: 2 };
const fittedOf = (document) => document.nodes[1].implementation.fitted;
const serial = await samplePart({ document: current, part, fitted: fittedOf(current), options, concurrency: 1 });
const parallel = await samplePart({ document: current, part, fitted: fittedOf(current), options, concurrency: 4 });
assert.deepEqual(parallel, serial, 'Parallel and serial benches give identical samples.');
// Measured, as Time a run asks: each run's memory, the engine's and its Python program's together, is sent with the sample and not kept.
// The program holds 80 MB for a second and a half, so the watch sees it in the program's own process.
{
    const heavy = model({ kind: 'python', providerApiVersion: 2, source: `import time

from konjugate.v2 import Input, Node, Output


class Heavy(Node):
    u = Input("")
    y = Output("")

    def evaluate(self, t, x):
        held = bytearray(80 * 1024 * 1024)
        for index in range(0, len(held), 4096):
            held[index] = 1
        time.sleep(1.5)
        return self.outputs(y=x.u + held[0] - 1)
`, bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }], outputs: [{ key: 'y', stateId: 20 }],
    fitted: { use: 'live', inputs: [{ key: 'u', unit: '', minimum: 0, maximum: 4 }], outputs: [{ key: 'y', unit: '' }], plan: plan([{ key: 'u', minimum: 0, maximum: 4 }], 1, { timeStep: 1 }) } },
    [{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: 'update' }]);
    const sent = [];
    const measured = await samplePart({ document: heavy, part, fitted: fittedOf(heavy), options, concurrency: 1, measureMemory: true, onSample: (sample) => sent.push(sample) });
    assert.equal(sent.length, 1);
    assert.ok(!sent[0].failed, sent[0].failed);
    assert.ok(sent[0].peakMemory > 80 * 1024 * 1024, `The run took ${sent[0].peakMemory} bytes; its program alone held 80 MB.`);
    assert.ok(measured.every((sample) => !('peakMemory' in sample)));
}
assert.equal(serial.length, 12);
for (const sample of serial) {
    assert.ok(!sample.failed, sample.failed);
    near(sample.outputs.y, 2 * sample.inputs.u + 0.5, `current format, y at u = ${sample.inputs.u}`);
    near(sample.outputs.z, sample.inputs.u ** 2, `current format, z at u = ${sample.inputs.u}`);
}

// The older format, a node's own part and a relationship written as programs.
{
    const older = model({ kind: 'python', providerApiVersion: 1, source: olderProgram, bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }], outputs: [{ key: 'y', stateId: 20, setsValue: true }],
        fitted: { use: 'live', inputs: [{ key: 'u', minimum: -1, maximum: 1 }], outputs: [{ key: 'y' }], plan: plan([{ key: 'u', minimum: -1, maximum: 1 }], 6) } },
    [{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: 'update' }]);
    for (const sample of await samplePart({ document: older, part, fitted: fittedOf(older), options })) {
        assert.ok(!sample.failed, sample.failed);
        near(sample.outputs.y, 2 * sample.inputs.u + 0.5, `older format at u = ${sample.inputs.u}`);
    }
    const tank = { id: 1, name: 'Tank', position: [0, 0, 0], appearance, states: [{ id: 10, name: 'Level', symbol: 'level', initialValue: 4, unit: '', kind: 'rate' }],
        sourceTerms: [{ id: 11, state: 'level', parameters: [{ id: 12, name: 'k', symbol: 'k', value: 0.2, unit: '', mode: 'constant' }],
            implementation: { kind: 'python', providerApiVersion: 2, source: termProgram, bindings: [{ key: 'y', kind: 'state', stateId: 10 }, { key: 'k', kind: 'parameter', parameterId: 12 }],
                output: { key: 'rate', stateId: 10 },
                fitted: { use: 'live', inputs: [{ key: 'y', minimum: 0, maximum: 10 }, { key: 'k', minimum: 0, maximum: 1 }], outputs: [{ key: 'rate' }],
                    plan: plan([{ key: 'y', minimum: 0, maximum: 10 }, { key: 'k', minimum: 0, maximum: 1 }], 8) } } }] };
    const second = { id: 2, name: 'Tank 2', position: [1, 0, 0], appearance, states: [{ id: 20, name: 'Level', symbol: 'level', initialValue: 1, unit: '', kind: 'rate' }], sourceTerms: [] };
    const pipe = { id: 30, name: 'Pipe', directionality: 'directed', source: { nodeId: 1, stateId: 10 }, target: { nodeId: 2, stateId: 20 }, parameters: [],
        implementation: { kind: 'python', providerApiVersion: 2, source: edgeProgram,
            bindings: [{ key: 'a', kind: 'state', role: 'source', nodeId: 1, stateId: 10 }, { key: 'b', kind: 'state', role: 'target', nodeId: 2, stateId: 20 }],
            output: { key: 'flow', role: 'target', stateId: 20 },
            fitted: { use: 'live', inputs: [{ key: 'a', minimum: 0, maximum: 10 }, { key: 'b', minimum: 0, maximum: 10 }], outputs: [{ key: 'flow' }],
                plan: plan([{ key: 'a', minimum: 0, maximum: 10 }, { key: 'b', minimum: 0, maximum: 10 }], 8) } } };
    const tanks = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [tank, second], edges: [pipe] };
    for (const sample of await samplePart({ document: tanks, part: { kind: 'ownPart', nodeId: 1, termId: 11 }, fitted: tank.sourceTerms[0].implementation.fitted, options })) {
        assert.ok(!sample.failed, sample.failed);
        near(sample.outputs.rate, -sample.inputs.k * sample.inputs.y, `own part at (${sample.inputs.y}, ${sample.inputs.k})`);
    }
    for (const sample of await samplePart({ document: tanks, part: { kind: 'relationship', edgeId: 30 }, fitted: pipe.implementation.fitted, options })) {
        assert.ok(!sample.failed, sample.failed);
        near(sample.outputs.flow, 0.3 * (sample.inputs.a - sample.inputs.b), `relationship at (${sample.inputs.a}, ${sample.inputs.b})`);
    }
}

// A part with memory, a lag of one second: run for 20 s it settles at u; run for 2 s it has not, and says so.
{
    const lag = (duration) => model({ kind: 'python', providerApiVersion: 2, source: lagProgram, bindings: [{ key: 'u', kind: 'state', nodeId: 1, stateId: 10 }], outputs: [{ key: 'y', stateId: 20 }],
        fitted: { use: 'live', inputs: [{ key: 'u', minimum: 1, maximum: 3 }], outputs: [{ key: 'y' }],
            plan: plan([{ key: 'u', minimum: 1, maximum: 3 }], 4, { timeStep: 0.01, settle: { rule: 'window', duration, window: 0.5, tolerance: 1e-6 } }) } },
    [{ id: 20, name: 'Y', symbol: 'y', initialValue: 0, unit: '', kind: 'update' }]);
    const long = lag(20);
    for (const sample of await samplePart({ document: long, part, fitted: fittedOf(long), options })) {
        assert.ok(sample.settled, `settled at u = ${sample.inputs.u}`);
        assert.ok(Math.abs(sample.outputs.y - sample.inputs.u) < 1e-6 * sample.inputs.u, `lag settles at u: ${sample.outputs.y} for ${sample.inputs.u}`);
    }
    const short = lag(2);
    const unsettled = await samplePart({ document: short, part, fitted: fittedOf(short), options });
    assert.ok(unsettled.every((sample) => sample.settled === false), 'Two seconds is too short for a lag of one second to settle.');
}

// From a part to its fitted version: the current-format part's samples fitted, the preselected equations its fitted version, and a run
// with it giving the live run's numbers.
{
    const { report } = await fitPartSamples({ fitted: fittedOf(current), samples: serial, options });
    const fitted = structuredClone(fittedOf(current));
    for (const output of report.outputs) {
        const chosen = output.candidates.find((entry) => entry.id === output.preselected);
        assert.ok(chosen.errors.rmsOfSpread < 1e-10, `${output.key}: ${output.preselected}, ${chosen.errors.rmsOfSpread}`);
        fitted.outputs.find((entry) => entry.key === output.key).equation = { latex: '', mathJson: chosen.mathJson };
    }
    assert.equal(report.outputs.find((output) => output.key === 'y').preselected, 'polynomial:1:cross:u=identity');
    fitted.use = 'fitted';
    fitted.samples = serial;
    const live = await runWithEngine(JSON.stringify(current), { name: 'live', targetTime: 4, globalTimeStep: 0.25, outputInterval: 0.25, execution: { backend: 'serial' } }, options);
    const usingFit = structuredClone(current);
    usingFit.requires = ['fittedParts'];
    usingFit.nodes[1].implementation.fitted = fitted;
    const fit = await runWithEngine(JSON.stringify(usingFit), { name: 'fitted', targetTime: 4, globalTimeStep: 0.25, outputInterval: 0.25, execution: { backend: 'serial' } }, options);
    const series = (result, stateId) => result.samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);
    for (const stateId of [20, 21]) {
        series(live.result, stateId).forEach((value, index) => assert.ok(Math.abs(value - series(fit.result, stateId)[index]) < 1e-9 * Math.max(1, Math.abs(value)),
            `state ${stateId} at sample ${index}: live ${value}, fitted ${series(fit.result, stateId)[index]}`));
    }
}
console.log('Test benches: four kinds of part sampled to their programs\' values, parallel as serial; a lag settles or says it has not; sampled, fitted and run fitted, a part gives its live numbers; a run\'s memory counts its program\'s process.');
