/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What is read late (docs/proposals/updateTiming.md, change 4), against the engine's own run: lateReads (src/ratesAndUpdates.mjs)
// says how many steps each Update is behind, and a run says how many it is. Random graphs, each a chain of nodes without rings,
// every one driven by the time: a Clock (a = t, settling), a Rate (dr/dt = 1, so r = t under Euler), and Updates of every kind
// after them -- once per step or settling, each set by one relationship copying one node before it, and node programs taking
// the least of one to three nodes before them, in the current format or the older one (which advances over the step from what
// it read at its start, so it reads a Rate a step late too), or in the current format saying its values settle. Every state is then t minus the steps it is behind, so
// once a run is past its start each sample says exactly how far behind the state is.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { lateReads } from '../../src/ratesAndUpdates.mjs';

const root = join(import.meta.dirname, '..', '..');
const providers = { executionMode: 'inProcess', python: { sdkPath: join(root, 'engine', 'sdk', 'python') } };
const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// A small seeded generator, so a failure can be run again.
function generator(seed) {
    let value = seed >>> 0;
    return () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 2 ** 32; };
}

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
const leastOf = (count) => `from konjugate.v2 import Input, Node, Output


class Least(Node):
${Array.from({ length: count }, (_, index) => `    in${index} = Input("")`).join('\n')}
    least = Output("")

    def evaluate(self, t, x):
        return self.outputs(least=${count === 1 ? 'x.in0' : `min(${Array.from({ length: count }, (_, index) => `x.in${index}`).join(', ')})`})
`;

const olderLeastOf = (count) => `from konjugate import NodeProvider, NodeProviderDescription, ScalarPort


class OlderLeast(NodeProvider):
    def describe(self):
        return NodeProviderDescription("olderLeast", "Older least", [${Array.from({ length: count }, (_, index) => `ScalarPort("in${index}", "in${index}", "")`).join(', ')}], [ScalarPort("least", "least", "")])

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient("least", min([${Array.from({ length: count }, (_, index) => `inputs["in${index}"]`).join(', ')}]))

    def checkpoint(self):
        return b""

    def restore(self, payload):
        pass
`;

// A random graph of `size` Updates after the Clock (1) and the Rate (2); node n holds state 10 n.
function randomGraph(random, size) {
    const nodes = [
        { id: 1, name: 'Clock', position: [0, 0, 0], appearance, updates: 'settle', states: [{ id: 10, name: 'A', symbol: 'a', initialValue: 0, unit: '', kind: 'update' }],
            sourceTerms: [{ id: 1001, state: 'a', expression: 't', expressionModel: { latex: 't', output: { stateId: 10 }, mathJson: 't', bindings: [{ kind: 'time', symbol: 't' }] } }] },
        { id: 2, name: 'Rate', position: [1, 0, 0], appearance, states: [{ id: 20, name: 'R', symbol: 'r', initialValue: 0, unit: '', kind: 'rate' }],
            sourceTerms: [{ id: 1002, state: 'r', expression: '1', expressionModel: { latex: '1', output: { stateId: 20 }, mathJson: 1, bindings: [] } }] }
    ];
    const edges = [];
    const kinds = [];
    for (let id = 3; id < 3 + size; ++id) {
        const kind = ['once', 'settle', 'program', 'older', 'settles'][Math.floor(random() * 5)];
        kinds.push(kind);
        const state = { id: id * 10, name: `X${id}`, symbol: `x${id}`, initialValue: 0, unit: '', kind: 'update' };
        const node = { id, name: `Node ${id}`, position: [id, 0, 0], appearance, states: [state], sourceTerms: [], ...(kind === 'settle' ? { updates: 'settle' } : {}) };
        const before = () => 1 + Math.floor(random() * (id - 1));
        if (kind === 'program' || kind === 'older' || kind === 'settles') {
            const parents = [...new Set(Array.from({ length: 1 + Math.floor(random() * 3) }, before))];
            node.updates = random() < 0.5 ? 'settle' : undefined;
            if (!node.updates) delete node.updates;
            node.implementation = {
                kind: 'python', providerApiVersion: kind === 'older' ? 1 : 2, source: kind === 'older' ? olderLeastOf(parents.length) : leastOf(parents.length),
                bindings: parents.map((parent, index) => ({ key: `in${index}`, kind: 'state', nodeId: parent, stateId: parent * 10 })),
                outputs: [{ key: 'least', stateId: state.id, ...(kind === 'older' ? { setsValue: true } : {}) }],
                // A current-format program that says its values settle (docs/proposals/updateTiming.md, change 1).
                ...(kind === 'settles' ? { updates: 'settle' } : {})
            };
        } else {
            const parent = before();
            edges.push({
                id: 5000 + id, name: `Into ${id}`, directionality: 'directed', source: { nodeId: parent, stateId: parent * 10 }, target: { nodeId: id, stateId: state.id }, parameters: [],
                equationModel: { latex: 'v', output: { role: 'target', stateId: state.id }, mathJson: 'v', bindings: [{ kind: 'state', role: 'source', nodeId: parent, stateId: parent * 10, symbol: 'v' }] }
            });
        }
        nodes.push(node);
    }
    return { model: { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes, edges }, kinds };
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateLateReads-'));
try {
    let compared = 0;
    let olderGraphs = 0;
    let settlingGraphs = 0;
    const seen = new Set();
    for (let seed = 1; seed <= 16; ++seed) {
        const { model, kinds } = randomGraph(generator(seed), 7);
        if (kinds.includes('older')) olderGraphs += 1;
        if (kinds.includes('settles')) settlingGraphs += 1;
        const { behind } = lateReads(model);
        const stepsBehind = (stateId) => behind.get(stateId)?.steps ?? 0;
        assert.ok([...behind.values()].every((entry) => !entry.ring), 'A graph without rings has no ring.');
        const deepest = Math.max(0, ...model.nodes.map((node) => stepsBehind(node.id * 10)));
        const targetTime = 2 * deepest + 6;
        const inputPath = join(directory, `graph${seed}.kjt`);
        const outputPath = join(directory, `graph${seed}.kjr`);
        const configurationPath = join(directory, `graph${seed}.json`);
        await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
        await writeFile(configurationPath, JSON.stringify({ name: `graph${seed}`, targetTime, globalTimeStep: 1, outputInterval: 1, providers, execution: { backend: 'serial' } }));
        const outcome = await execute(['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
        assert.equal(outcome.code, 0, `Graph ${seed}: ${outcome.diagnostics}`);
        const result = decodeResultFile(await readFile(outputPath));
        for (const node of model.nodes) {
            const stateId = node.id * 10;
            const expected = stepsBehind(stateId);
            for (const sample of result.samples) {
                if (sample.time < 2 * deepest + 1) continue;
                const value = sample.states.find((state) => state.stateId === stateId).value;
                assert.ok(Math.abs(value - (sample.time - expected)) < 1e-9,
                    `Graph ${seed} (${kinds.join(', ')}): ${node.name} at t = ${sample.time} is ${sample.time - value} steps behind, lateReads says ${expected}.`);
                compared += 1;
            }
            seen.add(expected);
        }
    }
    assert.ok(seen.has(0) && seen.has(1) && [...seen].some((steps) => steps >= 3), `The graphs must be behind by 0, 1 and several steps (${[...seen]}).`);
    assert.ok(olderGraphs >= 6, `Older-format programs must be in several graphs (${olderGraphs}).`);
    assert.ok(settlingGraphs >= 6, `Programs that settle must be in several graphs (${settlingGraphs}).`);
    console.log(`lateReads: ${compared} samples of 16 random graphs are as many steps behind as lateReads says.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
