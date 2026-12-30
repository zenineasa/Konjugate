/* Copyright © 2026 Zenin Easa Panthakkalakath */

// These tests cover what a JS unit test can meaningfully check: structural shape and
// embedded-data correctness of the generated source. Actual numerical fidelity against the real
// engine (Explicit Euler, snapshot semantics, provider embedding) was verified by compiling and
// running the generated C++/Python output against hand-computed expected trajectories -- not
// reproduced here, since that would mean re-implementing a C++ compiler and a Python interpreter
// in JS. See docs/codeExport.md.

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateStandaloneProgram } from '../src/codeExport.mjs';

let nextId;
function id() { return nextId++; }

function baseDocument() {
    nextId = 1;
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Test project' },
        runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1 }],
        activeRunConfigurationId: 900,
        exportDefaultTargetTime: 5,
        nodes: [], edges: []
    };
}

function balanced(source, openers, closers) {
    const opens = (source.match(openers) ?? []).length;
    const closes = (source.match(closers) ?? []).length;
    assert.equal(opens, closes, 'generated source has unbalanced delimiters.');
}

function singleNodeSourceTermModel() {
    const document = baseDocument();
    const nodeId = id();
    const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Tank',
        states: [{ id: stateId, name: 'Pressure', symbol: 'pressure', initialValue: 100, unit: 'Pa' }],
        sourceTerms: [{
            id: id(), state: 'pressure', expression: '',
            expressionModel: {
                latex: '-0.1 p', bindings: [{ kind: 'state', nodeId, stateId, symbol: 'p' }],
                output: { stateId }, mathJson: ['Multiply', '-0.1', 'p']
            }
        }]
    });
    return document;
}

test('single-node equation model emits the expression, the Euler update and the CSV header', () => {
    for (const kind of ['cpp', 'python']) {
        const source = generateStandaloneProgram(singleNodeSourceTermModel(), kind);
        assert.match(source, /-0\.1/);
        assert.match(source, /derivative\[0\] \+= contribution/);
        assert.match(source, kind === 'python' ? /time \(s\),Tank \\u2014 Pressure \(Pa\)/ : /time \(s\),Tank — Pressure \(Pa\)/);
    }
});

test('C++ output compiles-shaped constructs: constexpr timestep, isfinite guard, snapshot seeding', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp');
    assert.match(source, /constexpr double globalTimeStep = 0\.1;/);
    assert.match(source, /std::isfinite\(contributionValue\)/);
    assert.match(source, /double state\[1\] = \{ snapshot\[0\] \};/);
    balanced(source, /[{[]/g, /[}\]]/g);
    balanced(source, /\(/g, /\)/g);
});

test('Python output uses math.isfinite and seeds each node from the frozen snapshot', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'python');
    assert.match(source, /math\.isfinite\(contribution_value\)/);
    assert.match(source, /state = \[snapshot\[0\]\]/);
    balanced(source, /[{[(]/g, /[}\])]/g);
});

test('a cross-node edge reads the snapshot array, not the owning node\'s local array', () => {
    const document = baseDocument();
    const nodeAId = id(); const stateAId = id();
    const nodeBId = id(); const stateBId = id();
    document.nodes.push(
        { id: nodeAId, name: 'A', states: [{ id: stateAId, name: 'X', symbol: 'x', initialValue: 1, unit: '' }], sourceTerms: [] },
        { id: nodeBId, name: 'B', states: [{ id: stateBId, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }], sourceTerms: [] }
    );
    document.edges.push({
        id: id(), name: 'A to B', source: { nodeId: nodeAId, stateId: stateAId }, target: { nodeId: nodeBId, stateId: stateBId },
        directionality: 'directed',
        equationModel: {
            latex: 'x', bindings: [{ kind: 'state', role: 'source', nodeId: nodeAId, stateId: stateAId, symbol: 'x' }],
            output: { role: 'target', stateId: stateBId }, mathJson: 'x'
        },
        parameters: []
    });
    const source = generateStandaloneProgram(document, 'cpp');
    assert.match(source, /double contributionValue = snapshot\[0\];/);
});

test('a bidirectional edge negates the contribution on its other endpoint', () => {
    const document = baseDocument();
    const nodeAId = id(); const stateAId = id();
    const nodeBId = id(); const stateBId = id();
    document.nodes.push(
        { id: nodeAId, name: 'A', states: [{ id: stateAId, name: 'X', symbol: 'x', initialValue: 1, unit: '' }], sourceTerms: [] },
        { id: nodeBId, name: 'B', states: [{ id: stateBId, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }], sourceTerms: [] }
    );
    document.edges.push({
        id: id(), name: 'Coupling', source: { nodeId: nodeAId, stateId: stateAId }, target: { nodeId: nodeBId, stateId: stateBId },
        directionality: 'bidirectional',
        equationModel: {
            latex: 'x', bindings: [{ kind: 'state', role: 'source', nodeId: nodeAId, stateId: stateAId, symbol: 'x' }],
            output: { role: 'target', stateId: stateBId }, mathJson: 'x'
        },
        parameters: []
    });
    const source = generateStandaloneProgram(document, 'python');
    const negations = (source.match(/contribution_value = -contribution_value/g) ?? []).length;
    assert.equal(negations, 1, 'exactly one endpoint of a bidirectional edge should negate its contribution.');
});

test('a disabled node contributes no states and an edge touching it is excluded', () => {
    const document = baseDocument();
    const enabledId = id(); const enabledStateId = id();
    const disabledId = id(); const disabledStateId = id();
    document.nodes.push(
        { id: enabledId, name: 'Kept', states: [{ id: enabledStateId, name: 'X', symbol: 'x', initialValue: 1, unit: '' }], sourceTerms: [] },
        { id: disabledId, name: 'Dropped', enabled: false, states: [{ id: disabledStateId, name: 'Y', symbol: 'y', initialValue: 1, unit: '' }], sourceTerms: [] }
    );
    document.edges.push({
        id: id(), name: 'Into disabled', source: { nodeId: enabledId, stateId: enabledStateId }, target: { nodeId: disabledId, stateId: disabledStateId },
        directionality: 'directed',
        equationModel: {
            latex: 'x', bindings: [{ kind: 'state', role: 'source', nodeId: enabledId, stateId: enabledStateId, symbol: 'x' }],
            output: { role: 'target', stateId: disabledStateId }, mathJson: 'x'
        },
        parameters: []
    });
    const source = generateStandaloneProgram(document, 'cpp');
    assert.doesNotMatch(source, /Dropped/);
    assert.match(source, /globalState = \{ 1\.0 \};/);
});

test('a live parameter is emitted as a plain constant, not a runtime override', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id(); const parameterId = id();
    document.nodes.push({
        id: nodeId, name: 'Node', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            expressionModel: {
                latex: 'k', bindings: [{ kind: 'parameter', parameterId, symbol: 'k' }],
                output: { stateId }, mathJson: 'k'
            },
            parameters: [{ id: parameterId, name: 'Gain', symbol: 'k', value: 7.5, mode: 'live', control: { minimum: 0, maximum: 10, step: 0.1 } }]
        }]
    });
    const source = generateStandaloneProgram(document, 'cpp');
    assert.match(source, /double contributionValue = 7\.5;/);
});

test('a same-language relationship provider is embedded and callable', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Node', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            implementation: {
                kind: 'python', providerApiVersion: 1,
                source: 'from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort\n\n\nclass DoubleIt(RelationshipProvider):\n    def describe(self):\n        return RelationshipDescription("d", "D", [ScalarPort("input", "Input", "")], ScalarPort("output", "Output", ""))\n\n    def evaluate(self, context, inputs, outputs):\n        outputs.add_gradient(2.0 * inputs["input"])\n',
                bindings: [{ key: 'input', kind: 'state', nodeId, stateId }],
                output: { key: 'output', stateId }
            }
        }]
    });
    const source = generateStandaloneProgram(document, 'python');
    assert.match(source, /class DoubleItProvider0\(RelationshipProvider\):/);
    assert.doesNotMatch(source, /from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort\n\n\nclass DoubleItProvider0/);
    assert.match(source, /doubleItProvider0\.evaluate\(/);
    assert.match(source, /outputs\.add_gradient\(2\.0 \* inputs\["input"\]\)/);
});

test('a cross-language provider blocks export with a descriptive, node-naming error', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Controller', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            implementation: {
                kind: 'cpp', providerApiVersion: 1,
                source: '#include <konjugate/relationshipProvider.hpp>\n',
                bindings: [], output: { key: 'output', stateId }
            }
        }]
    });
    assert.throws(() => generateStandaloneProgram(document, 'python'), /"Controller"[\s\S]*C\+\+[\s\S]*Python/);
});

test('a plugin-referenced provider always blocks export', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Plugged', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            implementation: { kind: 'plugin', pluginId: 'example', pluginVersion: 1, providerId: 'p', bindings: [], output: { key: 'output', stateId } }
        }]
    });
    assert.throws(() => generateStandaloneProgram(document, 'cpp'), /"Plugged"[\s\S]*plugin/);
    assert.throws(() => generateStandaloneProgram(document, 'python'), /"Plugged"[\s\S]*plugin/);
});

test('serial (default) dispatches node integrators with a plain sequential loop', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp');
    assert.match(source, /for \(const auto& integrate : nodeIntegrators\) integrate\(\);/);
    assert.doesNotMatch(source, /#pragma omp/);
    assert.doesNotMatch(source, /std::thread/);
    assert.doesNotMatch(source, /MPI_/);
});

test('openmp mode wraps node dispatch in a parallel-for pragma and needs no extra includes', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { parallelism: 'openmp' });
    assert.match(source, /#pragma omp parallel for/);
    assert.match(source, /for \(int nodeIndex = 0; nodeIndex < nodeCount; \+\+nodeIndex\) nodeIntegrators\[static_cast<std::size_t>\(nodeIndex\)\]\(\);/);
    assert.match(source, /OMP_NUM_THREADS/);
    balanced(source, /[{[]/g, /[}\]]/g);
});

test('stdThread mode spawns and joins a std::thread per node', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { parallelism: 'stdThread' });
    assert.match(source, /#include <thread>/);
    assert.match(source, /workers\.emplace_back\(integrate\);/);
    assert.match(source, /worker\.join\(\);/);
    balanced(source, /[{[]/g, /[}\]]/g);
});

test('mpi mode partitions nodes into contiguous blocks and only rank 0 writes output', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { parallelism: 'mpi' });
    assert.match(source, /#include <mpi\.h>/);
    assert.match(source, /MPI_Init\(&argc, &argv\);/);
    assert.match(source, /MPI_Comm_rank\(MPI_COMM_WORLD, &worldRank\);/);
    assert.match(source, /MPI_Allgatherv\(MPI_IN_PLACE, 0, MPI_DATATYPE_NULL, globalState\.data\(\), recvCounts\.data\(\), displacements\.data\(\), MPI_DOUBLE, MPI_COMM_WORLD\);/);
    assert.match(source, /if \(worldRank == 0\) \{\s*\n\s*output\.open/);
    assert.match(source, /if \(worldRank != 0\) return;/);
    assert.match(source, /MPI_Finalize\(\);/);
    balanced(source, /[{[]/g, /[}\]]/g);
});

test('an unknown parallelism option is rejected', () => {
    assert.throws(() => generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { parallelism: 'bogus' }), /Unknown parallelism option "bogus"/);
});

test('Python export rejects thread-based parallelism (GIL-bound, would not actually parallelize)', () => {
    for (const parallelism of ['openmp', 'stdThread']) {
        assert.throws(() => generateStandaloneProgram(singleNodeSourceTermModel(), 'python', { parallelism }), /GIL-bound/);
    }
});

test('Python mpi mode imports mpi4py, partitions nodes into contiguous blocks and only rank 0 writes output', () => {
    const source = generateStandaloneProgram(singleNodeSourceTermModel(), 'python', { parallelism: 'mpi' });
    assert.match(source, /from mpi4py import MPI/);
    assert.match(source, /comm = MPI\.COMM_WORLD/);
    assert.match(source, /world_rank = comm\.Get_rank\(\)/);
    assert.match(source, /gathered_chunks = comm\.allgather\(global_state\[my_state_start:my_state_end\]\)/);
    assert.match(source, /global_state = \[value for chunk in gathered_chunks for value in chunk\]/);
    assert.match(source, /output = open\(output_path, 'w'\) if world_rank == 0 else None/);
    assert.match(source, /if my_node_start <= 0 < my_node_end:/);
    balanced(source, /[{[(]/g, /[}\])]/g);
});

test('a Python node program blocks C++ export by name, saying where it is (for Write it in C++), and exports to Python', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Controlled', states: [{ id: stateId, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }],
        sourceTerms: [],
        implementation: {
            kind: 'python', providerApiVersion: 1,
            source: 'from konjugate import NodeOutputCollector, NodeProvider, NodeProviderDescription, ScalarPort\n\n\nclass Controller(NodeProvider):\n    def describe(self):\n        return NodeProviderDescription("c", "C", [ScalarPort("level", "Level", "")], [ScalarPort("rate", "Rate", "")])\n\n    def evaluate(self, context, inputs, outputs):\n        outputs.add_gradient("rate", 1.0)\n\n    def checkpoint(self):\n        return b""\n\n    def restore(self, payload):\n        pass\n',
            bindings: [{ key: 'level', kind: 'state', stateId }],
            outputs: [{ key: 'rate', stateId }]
        }
    });
    assert.throws(() => generateStandaloneProgram(document, 'cpp'), (error) => error.key === 'codeExport.pythonProgram' && /Controlled/.test(error.message)
        && /Python/.test(error.message) && /Write it in C\+\+/.test(error.message) && error.values.targetType === 'node' && error.values.nodeId === nodeId);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /class ControllerProvider0\(NodeProvider\):/);
    assert.match(python, /node_outputs\.gradients\.get\("rate", 0\.0\)/);
});

// The engine reads a node provider's binding to another node's state from the step's snapshot, as an
// edge's; the export must too, or its run would differ from the engine's.
test('a node provider reads its own node\'s states as it advances and other nodes\' from the snapshot', () => {
    const document = baseDocument();
    const [motorId, motorTorque, mechanismId, angle] = [id(), id(), id(), id()];
    document.nodes.push({
        id: motorId, name: 'Motor', states: [{ id: motorTorque, name: 'Torque', symbol: 'torque', initialValue: 2, unit: '' }], sourceTerms: []
    }, {
        id: mechanismId, name: 'Mechanism', states: [{ id: angle, name: 'Angle', symbol: 'angle', initialValue: 0, unit: '' }],
        sourceTerms: [],
        implementation: {
            kind: 'python', providerApiVersion: 1,
            source: 'from konjugate import NodeOutputCollector, NodeProvider, NodeProviderDescription, ScalarPort\n\n\nclass Mechanism(NodeProvider):\n    def describe(self):\n        return NodeProviderDescription("m", "M", [ScalarPort("torque", "Torque", "")], [ScalarPort("angle", "Angle", "")])\n\n    def evaluate(self, context, inputs, outputs):\n        outputs.add_gradient("angle", inputs["torque"])\n\n    def checkpoint(self):\n        return b""\n\n    def restore(self, payload):\n        pass\n',
            bindings: [{ key: 'torque', kind: 'state', nodeId: motorId, stateId: motorTorque }],
            outputs: [{ key: 'angle', stateId: angle, setsValue: true }]
        }
    });
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /InputView\(\{"torque": snapshot\[0\]\}\)/);
    assert.doesNotMatch(python, /"torque": state\[/);
});

// A node has no parameters of its own; its provider binds shared ones, which the export bakes as it bakes a linked one.
test('a node provider\'s shared parameter reaches it in the export, as its value or its stored schedule', () => {
    const document = baseDocument();
    const [nodeId, angle, payloadId, gainId] = [id(), id(), id(), id()];
    document.sharedParameters = [
        { id: payloadId, name: 'Payload', symbol: 'payload', value: 2.5, unit: 'kg', mode: 'constant' },
        { id: gainId, name: 'Gain', symbol: 'gain', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1], [1, 3]] } }
    ];
    document.nodes.push({
        id: nodeId, name: 'Mechanism', states: [{ id: angle, name: 'Angle', symbol: 'angle', initialValue: 0, unit: '' }], sourceTerms: [],
        implementation: {
            kind: 'python', providerApiVersion: 1,
            source: 'from konjugate import NodeOutputCollector, NodeProvider, NodeProviderDescription, ScalarPort\n\n\nclass Mechanism(NodeProvider):\n    def describe(self):\n        return NodeProviderDescription("m", "M", [ScalarPort("payload", "Payload", ""), ScalarPort("gain", "Gain", "")], [ScalarPort("angle", "Angle", "")])\n\n    def evaluate(self, context, inputs, outputs):\n        outputs.add_gradient("angle", inputs["payload"] * inputs["gain"])\n\n    def checkpoint(self):\n        return b""\n\n    def restore(self, payload):\n        pass\n',
            bindings: [{ key: 'payload', kind: 'parameter', sharedParameterId: payloadId }, { key: 'gain', kind: 'parameter', sharedParameterId: gainId }],
            outputs: [{ key: 'angle', stateId: angle, setsValue: true }]
        }
    });
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /InputView\(\{"payload": 2\.5, "gain": schedule_value\(0, step_time\)\}\)/);
});

test('a cases expression exports as a conditional in both languages', async () => {
    const { compileExpressionNode, emitExpression, cppOperators } = await import('../src/codeExport.mjs');
    const expression = ['Which', ['Less', 0, 'x', 1], 'a', ['Not', ['Equal', 'x', 2]], 2, 'True', 3];
    const symbols = new Map([['x', 'x'], ['a', 'a']]);
    // = within the default tolerance, as the engine compares (docs/proposals/equalityTolerance.md).
    const equal = '([](double a, double b, double e) { return a == b || std::abs(a - b) <= e * std::fmax(1.0, std::fmax(std::abs(a), std::abs(b))); })(x, 2.0, 1e-12)';
    assert.equal(emitExpression(compileExpressionNode(expression), symbols, cppOperators),
        `(((0.0 < x) && (x < 1.0)) ? a : ((!(${equal})) ? 2.0 : 3.0))`);
});

test('every number is written as a floating-point literal, so C++ neither divides integers nor mixes them with doubles', async () => {
    const { compileExpressionNode, doubleLiteral, emitExpression, cppOperators } = await import('../src/codeExport.mjs');
    assert.deepEqual([75, 0.5, -3, 1e21, 1e-7, -0].map(doubleLiteral), ['75.0', '0.5', '-3.0', '1e+21', '1e-7', '-0.0']);
    const symbols = new Map([['x', 'x']]);
    // 1 / 2 is 0 in C++ with integer literals; and std::min(75, x) does not compile with x a double.
    assert.equal(emitExpression(compileExpressionNode(['Divide', '1', '2']), symbols, cppOperators), '(1.0 / 2.0)');
    assert.equal(emitExpression(compileExpressionNode(['Min', '75', 'x']), symbols, cppOperators), 'std::min(75.0, x)');
});

test('a setsValue source term is held through the substeps and assigned once after them, not integrated', async () => {
    const { generateFmiModel } = await import('../src/fmiCodeGen.mjs');
    const document = baseDocument();
    const nodeId = id();
    const [driver, doubled] = [id(), id()];
    const binding = (stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
    document.nodes.push({
        id: nodeId, name: 'Node',
        states: [
            { id: driver, name: 'Driver', symbol: 'driver', initialValue: 1, unit: '' },
            { id: doubled, name: 'Doubled', symbol: 'doubled', initialValue: 0, unit: '' }
        ],
        sourceTerms: [
            { id: id(), state: 'doubled', expression: '2 x', setsValue: true,
                expressionModel: { latex: '2 x', bindings: [binding(driver, 'x')], output: { stateId: doubled }, mathJson: ['Multiply', '2', 'x'] } },
            { id: id(), state: 'driver', expression: '0.5', expressionModel: { latex: '0.5', bindings: [], output: { stateId: driver }, mathJson: '0.5' } }
        ]
    });
    const sources = {
        cpp: generateStandaloneProgram(document, 'cpp'),
        python: generateStandaloneProgram(document, 'python'),
        fmu: generateFmiModel(document).source
    };
    // As the engine does (docs/proposals/ratesAndUpdates.md): an Update holds its value from the
    // step's start through every substep and is worked out once after the last one.
    for (const [kind, source] of Object.entries(sources)) {
        // The node's step: from its header to where it hands its states back.
        const integrationAt = source.indexOf(kind === 'python' ? 'state[index] += node_time_step * derivative[index]' : 'state[index] += nodeTimeStep * derivative[index];');
        assert.ok(integrationAt > 0, `${kind}: the node must integrate its rates.`);
        const nodeStart = source.lastIndexOf(kind === 'python' ? '# Node: Node' : '// Node: Node', integrationAt);
        const commitAt = source.slice(integrationAt).search(/(globalState|global_state|state_)\[\d+\] = state\[/);
        assert.ok(nodeStart > 0 && commitAt > 0, `${kind}: the node's step must be written.`);
        const step = source.slice(nodeStart, integrationAt + commitAt);
        const integration = integrationAt - nodeStart;
        const assignment = kind === 'python' ? 'state[1] = algebraic_value' : 'state[1] = algebraicValue;';
        assert.equal(step.split(assignment).length - 1, 1, `${kind}: the algebraic state must be assigned once per step.`);
        assert.ok(step.indexOf(assignment) > integration, `${kind}: the algebraic state must be assigned after the substeps, not within them.`);
        assert.doesNotMatch(source, /derivative\[1\] \+=/, `${kind}: the algebraic state must not be integrated.`);
    }
});

test('algebraic terms that bind every state of their node are ordered by the states they use', () => {
    // The node editor binds all of a node's states to each source term, used or not. Only what an
    // expression reads orders algebraic terms, so z = y + 1 follows y = 2x and nothing is a cycle.
    const document = baseDocument();
    const nodeId = id();
    const [x, y, z] = [id(), id(), id()];
    const everyState = [[x, 'x'], [y, 'y'], [z, 'z']].map(([stateId, symbol]) => ({ kind: 'state', nodeId, stateId, symbol }));
    document.nodes.push({
        id: nodeId, name: 'Node',
        states: [
            { id: x, name: 'X', symbol: 'x', initialValue: 3, unit: '' },
            { id: y, name: 'Y', symbol: 'y', initialValue: 0, unit: '' },
            { id: z, name: 'Z', symbol: 'z', initialValue: 0, unit: '' }
        ],
        sourceTerms: [
            { id: id(), state: 'z', expression: 'y + 1', setsValue: true,
                expressionModel: { latex: 'y + 1', bindings: everyState, output: { stateId: z }, mathJson: ['Add', 'y', '1'] } },
            { id: id(), state: 'y', expression: '2 x', setsValue: true,
                expressionModel: { latex: '2 x', bindings: everyState, output: { stateId: y }, mathJson: ['Multiply', '2', 'x'] } }
        ]
    });
    for (const kind of ['cpp', 'python']) {
        const source = generateStandaloneProgram(document, kind);
        const assign = (index) => source.indexOf(kind === 'python' ? `state[${index}] = algebraic_value` : `state[${index}] = algebraicValue;`);
        assert.ok(assign(1) > 0 && assign(2) > 0, `${kind}: both algebraic states must be assigned.`);
        assert.ok(assign(1) < assign(2), `${kind}: y must be computed before z, which uses it.`);
    }
});

// A shared parameter with a stored schedule (sharedParameters[].schedule).
function scheduledModel(schedule) {
    const document = baseDocument();
    const nodeId = id();
    const stateId = id();
    const algebraicId = id();
    document.sharedParameters = [{ id: 500, name: 'Rate', symbol: 'rate', value: 9, mode: 'constant', schedule }];
    const linked = () => ({ id: id(), name: 'Rate', symbol: 'r', value: 0, mode: 'constant', sharedParameterId: 500 });
    const derivativeParameter = linked();
    const algebraicParameter = linked();
    document.nodes.push({
        id: nodeId, name: 'Tank',
        states: [{ id: stateId, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }, { id: algebraicId, name: 'Shown', symbol: 'shown', initialValue: 0, unit: '' }],
        sourceTerms: [
            { id: id(), state: 'level', expression: '', parameters: [derivativeParameter],
                expressionModel: { latex: '', bindings: [{ kind: 'parameter', parameterId: derivativeParameter.id, symbol: 'r' }], output: { stateId }, mathJson: 'r' } },
            { id: id(), state: 'shown', expression: '', setsValue: true, parameters: [algebraicParameter],
                expressionModel: { latex: '', bindings: [{ kind: 'parameter', parameterId: algebraicParameter.id, symbol: 'r' }], output: { stateId: algebraicId }, mathJson: 'r' } }
        ]
    });
    return document;
}

test('a scheduled parameter is read from one table at the instant the engine reads it, in either language', () => {
    const document = scheduledModel({ interpolation: 'hold', samples: [[0, 1], [10, 3]] });
    const cpp = generateStandaloneProgram(document, 'cpp');
    assert.match(cpp, /const double scheduleTimes0\[\] = \{ 0\.0, 10\.0 \};/);
    assert.match(cpp, /const double scheduleValues0\[\] = \{ 1\.0, 3\.0 \};/);
    assert.match(cpp, /\{ scheduleTimes0, scheduleValues0, 2, true \}/);
    assert.doesNotMatch(cpp, /scheduleTimes1/, 'two parameters linked to one shared parameter share one table');
    assert.match(cpp, /double contributionValue = scheduleValue\(0, stepTime\);/);
    assert.match(cpp, /const double algebraicValue = scheduleValue\(0, algebraicTime\);/);
    balanced(cpp, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /^import bisect$/m);
    assert.match(python, /\(True, \[0\.0, 10\.0\], \[1\.0, 3\.0\]\),  # r$/m);
    assert.match(python, /contribution_value = schedule_value\(0, step_time\)/);
    assert.match(python, /algebraic_value = schedule_value\(0, algebraic_time\)/);
    // No schedule, no table or import.
    assert.doesNotMatch(generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp'), /scheduleValue/);
    assert.doesNotMatch(generateStandaloneProgram(singleNodeSourceTermModel(), 'python'), /import bisect/);
});

test('a malformed schedule blocks export with the parameter named', () => {
    for (const schedule of [{ interpolation: 'cubic', samples: [[0, 1]] }, { samples: [] }, { samples: [[0, 1], [0, 2]] }, { samples: [[0, Infinity]] }]) {
        assert.throws(() => generateStandaloneProgram(scheduledModel(schedule), 'cpp'), /"Rate"/);
    }
});

test('the Python header is ASCII however long, so Python 3.9 reads it, and still writes the names as they are', () => {
    // Python 3.9 refuses a source line of several thousand bytes with a non-ASCII character in it, and the header
    // names every state on one line, each with a dash between its node and its state.
    const document = baseDocument();
    for (let index = 0; index < 400; index += 1) {
        document.nodes.push({
            id: id(), name: index ? `Road A → B ${index}` : 'Tank "one" \\ 😀',
            states: [{ id: id(), name: 'Größe', symbol: 'x', initialValue: 1, unit: 'm³' }], sourceTerms: []
        });
    }
    const python = generateStandaloneProgram(document, 'python');
    const header = python.split('\n').find((line) => line.includes('output.write("time (s)'));
    assert.ok(header.length > 8000, 'the header is one long line');
    for (const line of python.split('\n')) {
        assert.ok(line.length < 1000 || /^[\x00-\x7f]*$/.test(line), `a long line has a non-ASCII character: ${line.slice(0, 80)}…`);
    }
    // Read as Python reads it, the literal is the header Konjugate's own CSV export writes.
    const literal = header.slice(header.indexOf('"'), header.lastIndexOf('"') + 1);
    const read = literal.slice(1, -1).replace(/\\(U[0-9a-f]{8}|u[0-9a-f]{4}|n|"|\\)/g, (_, escape) => (
        escape === 'n' ? '\n' : escape.length > 1 ? String.fromCodePoint(parseInt(escape.slice(1), 16)) : escape));
    assert.ok(read.startsWith('time (s),"Tank ""one"" \\ 😀 — Größe (m³)",Road A → B 1 — Größe (m³),'), read.slice(0, 80));
    assert.ok(read.endsWith('Road A → B 399 — Größe (m³)\n'));
    // The MPI program writes the same header.
    const mpi = generateStandaloneProgram(document, 'python', { parallelism: 'mpi' });
    assert.ok(mpi.includes(literal));
    // C++ reads UTF-8 in a string literal of any length: its header is left as it is.
    assert.ok(generateStandaloneProgram(document, 'cpp').includes('Road A → B 1 — Größe (m³)'));
});

test('code export writes atan2 and the other inverse functions, and refuses what it cannot write yet by name', async () => {
    const { compileExpressionNode, emitExpression, cppOperators } = await import('../src/codeExport.mjs');
    const symbols = new Map([['y', 'y'], ['x', 'x']]);
    assert.equal(emitExpression(compileExpressionNode(['Arctan2', 'y', 'x']), symbols, cppOperators), 'std::atan2(y, x)');
    assert.equal(emitExpression(compileExpressionNode(['Tanh', 'x']), symbols, cppOperators), 'std::tanh(x)');
    for (const [head, cpp] of [['Sinh', 'sinh'], ['Cosh', 'cosh'], ['Arsinh', 'asinh'], ['Arcosh', 'acosh'], ['Artanh', 'atanh']]) {
        assert.equal(emitExpression(compileExpressionNode([head, 'x']), symbols, cppOperators), `std::${cpp}(x)`);
        assert.throws(() => emitExpression(compileExpressionNode([head]), symbols, cppOperators), /missing an argument/, `${head} needs its argument.`);
    }
    // The functions the engine compiles into others are written as it works them out.
    const cpp = (mathJson) => emitExpression(compileExpressionNode(mathJson), new Map([['y', 'y'], ['x', 'x'], ['z', 'z']]), cppOperators);
    assert.equal(cpp(['Log', 'x', 10]), '(std::log(x) / std::log(10.0))');
    assert.equal(cpp(['Log', 'x']), 'std::log(x)');
    assert.equal(cpp(['Max', 'x', 'y', 'z']), 'std::max(std::max(x, y), z)');
    assert.equal(cpp(['Min', 'x', 'y']), 'std::min(x, y)');
    assert.equal(cpp(['Cot', 'x']), '(std::cos(x) / std::sin(x))');
    assert.equal(cpp(['Floor', 'x']), 'std::floor(x)');
    assert.equal(cpp(['Erf', 'x']), 'std::erf(x)');
    assert.match(cpp(['Sign', 'x']), /\? 1\.0 : v < 0 \? -1\.0 : v/);
        const semi = singleNodeSourceTermModel();
    semi.nodes[0].numerics = { substepsPerGlobalStep: 1, integration: 'semiImplicit' };
    assert.throws(() => generateStandaloneProgram(semi, 'python'), /integrated semi-implicitly, which code export cannot write yet/);
    const several = singleNodeSourceTermModel();
    several.edges.push({ id: id(), name: 'Joint', source: { nodeId: several.nodes[0].id }, target: { nodeId: several.nodes[0].id }, parameters: [],
        equationModel: { bindings: [], outputs: [] } });
    assert.throws(() => generateStandaloneProgram(several, 'python'), /sets several states with its equations, which code export cannot write yet/);
    // A file that says its kinds is written as the file that says none and means the same; one that means something else is
    // refused, saying what.
    const plain = generateStandaloneProgram(singleNodeSourceTermModel(), 'python');
    const rated = singleNodeSourceTermModel();
    rated.nodes[0].states[0].kind = 'rate';
    assert.equal(generateStandaloneProgram(rated, 'python'), plain, 'A Rate said as a rate exports as it did unsaid.');
    const oncePerStep = singleNodeSourceTermModel();
    oncePerStep.nodes[0].states[0].kind = 'update';
    // Worked out once per step (FMI review #3), after every node has stepped, reading itself as it was at the step's start.
    assert.match(generateStandaloneProgram(oncePerStep, 'python'), /# Updates worked out once per step/);
    const settling = structuredClone(oncePerStep);
    settling.nodes[0].updates = 'settle';
    assert.throws(() => generateStandaloneProgram(settling, 'python'),
        /"Tank · Pressure" reads itself in a node that settles its Updates within the step, which code export cannot write yet\. To export it, set "Tank"'s Updates to "Once per step"/);
    // An Update set from a constant, settling, exports as the setsValue term it was before.
    const constant = (document) => {
        Object.assign(document.nodes[0].sourceTerms[0].expressionModel, { latex: '5', bindings: [], mathJson: 5 });
        return document;
    };
    const settledConstant = constant(structuredClone(settling));
    const legacy = constant(singleNodeSourceTermModel());
    legacy.nodes[0].sourceTerms[0].setsValue = true;
    assert.equal(generateStandaloneProgram(settledConstant, 'python'), generateStandaloneProgram(legacy, 'python'), 'A settling Update exports as a setsValue term does.');
});

// Every method's step vectors (engine/include/konjugate/integrators/stepScratch.hpp), which each method's header includes: carried byte
// for byte, pasted once ahead of the methods, and no exported program is left with an include of a file only the engine has.
test('the C++ export pastes the engine\'s step vectors header once, and no program includes a file of its own', async () => {
    const { readFile } = await import('node:fs/promises');
    const { stepScratchCpp } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/stepScratch.hpp', import.meta.url), 'utf8');
    assert.equal(stepScratchCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/stepScratch.hpp has it.');
    const pasted = header.replace(/^#pragma once\n/m, '');
    for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'bdf']) {
        const document = singleNodeSourceTermModel();
        document.runConfigurations[0].method = method;
        const source = generateStandaloneProgram(document, 'cpp');
        assert.deepEqual(source.split('\n').filter((line) => /^#include "/.test(line)), [], `A program exported under ${method} must include only the standard library's headers.`);
        assert.equal(source.split(pasted).length - 1, method === 'nodeByNode' ? 0 : 1, `Under ${method} the step vectors header must be pasted ${method === 'nodeByNode' ? 'not at all' : 'once'}.`);
    }
});

// Runge–Kutta 4 (docs/proposals/integrators.md): the run configuration's method decides how the exported program steps.
test('the C++ export pastes the engine\'s own Runge–Kutta 4 header, byte for byte', async () => {
    const { readFile } = await import('node:fs/promises');
    const { rungeKutta4Cpp } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/rungeKutta4.hpp', import.meta.url), 'utf8');
    assert.equal(rungeKutta4Cpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/rungeKutta4.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'rungeKutta4';
    document.runConfigurations[0].stepsPerGlobalStep = 3;
    const source = generateStandaloneProgram(document, 'cpp');
    assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')), 'The header must be pasted in, less its #pragma once.');
    assert.match(source, /Reproduces one Runge–Kutta 4 run/);
    assert.match(source, /constexpr std::size_t stepsPerGlobalStep = 3;/);
    assert.match(source, /rungeKutta4GlobalStep\(currentTime, globalTimeStep, stepsPerGlobalStep, globalState, integrated, evaluateStage\)/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /def runge_kutta_4_global_step\(/);
    assert.match(python, /steps_per_global_step = 3/);
    // Euler node by node, named or not, writes the program it always wrote.
    const euler = singleNodeSourceTermModel();
    const named = singleNodeSourceTermModel();
    named.runConfigurations[0].method = 'nodeByNode';
    assert.equal(generateStandaloneProgram(named, 'cpp'), generateStandaloneProgram(euler, 'cpp'));
    assert.doesNotMatch(generateStandaloneProgram(euler, 'cpp'), /rungeKutta4GlobalStep/);
});

test('under Runge–Kutta 4 a node\'s integration does not apply, so a semi-implicit node exports; an unknown method is refused by name', () => {
    const semi = singleNodeSourceTermModel();
    semi.nodes[0].numerics = { substepsPerGlobalStep: 4, integration: 'semiImplicit' };
    semi.runConfigurations[0].method = 'rungeKutta4';
    assert.match(generateStandaloneProgram(semi, 'cpp'), /rungeKutta4GlobalStep/);
    const unknown = singleNodeSourceTermModel();
    unknown.runConfigurations[0].method = 'bdf15';
    assert.throws(() => generateStandaloneProgram(unknown, 'python'), /method “bdf15” is not one this version of Konjugate can export/);
});

// Adaptive (docs/proposals/integrators.md): the engine's own Dormand–Prince header, its tolerances, a state's own absolute one, and
// fixed steps when the run configuration turns the error control off.
test('the C++ export pastes the engine\'s own Dormand–Prince 5(4) header, byte for byte, with the run\'s tolerances', async () => {
    const { readFile } = await import('node:fs/promises');
    const { dormandPrince54Cpp } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/dormandPrince54.hpp', import.meta.url), 'utf8');
    assert.equal(dormandPrince54Cpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/dormandPrince54.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'dormandPrince54';
    document.runConfigurations[0].tolerance = { relative: 1e-8 };
    document.nodes[0].states[0].numerics = { absoluteTolerance: 0.001 };
    const source = generateStandaloneProgram(document, 'cpp');
    assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')), 'The header must be pasted in, less its #pragma once.');
    assert.match(source, /Reproduces one Adaptive run/);
    assert.match(source, /DormandPrince54Tolerance tolerance\{ 1e-8, \{ 0\.001 \} \}/);
    assert.match(source, /constexpr std::size_t fixedSteps = 0;/);
    assert.match(source, /dormandPrince54GlobalStep\(currentTime, endTime, globalState, integrated, errorGroups, tolerance,/);
    assert.doesNotMatch(source, /rungeKutta4GlobalStep/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /def dormand_prince_54_global_step\(/);
    assert.match(python, /relative_tolerance = 1e-8/);
    assert.match(python, /absolute_tolerance = \[0\.001\]/);
    document.runConfigurations[0].stepsPerGlobalStep = 4;
    assert.match(generateStandaloneProgram(document, 'cpp'), /constexpr std::size_t fixedSteps = 4;/);
    assert.match(generateStandaloneProgram(document, 'python'), /fixed_steps = 4/);
});

test('a Verlet node is written as the engine steps it: the first part in half steps around a whole step of the second', async () => {
    const { verletDocument } = await import('./engine/fixtures/verletFixture.mjs');
    const document = { ...verletDocument(), runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 900 };
    const cpp = generateStandaloneProgram(document, 'cpp');
    assert.match(cpp, /const double halfStep = 0\.5 \* nodeTimeStep;/);
    // Mass lists its speed first (velocity Verlet), Pendulum its angle (position Verlet): state 0 is kicked in both.
    assert.equal(cpp.match(/state\[0\] \+= halfStep \* \(kick\[0\] \+ held\[0\]\);/g).length, 4);
    assert.equal(cpp.match(/state\[1\] \+= nodeTimeStep \* \(derivative\[1\] \+ held\[1\]\);/g).length, 2);
    assert.match(cpp, /const double stepTime = startTime \+ halfStep;/);
    assert.match(cpp, /const double stepTime = currentTime \+ \(substep \+ 1\) \* nodeTimeStep;/);
    // Drive, explicit, keeps Euler's loop.
    assert.match(cpp, /state\[index\] \+= nodeTimeStep \* derivative\[index\];/);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /state\[0\] \+= half_step \* \(kick\[0\] \+ held\[0\]\)/);
    assert.match(python, /step_time = start_time \+ half_step/);
    // Under a whole-model method a node's integration does not apply.
    assert.doesNotMatch(generateStandaloneProgram({ ...document, runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, method: 'rungeKutta4' }] }, 'cpp'), /halfStep/);
    // A node whose rates do not split is refused in the engine's words.
    const damped = structuredClone(document);
    damped.nodes[1].sourceTerms[0].expressionModel.bindings.push({ kind: 'state', nodeId: 2, stateId: 21, symbol: 'v' });
    damped.nodes[1].sourceTerms[0].expressionModel.mathJson = ['Add', ['Multiply', '-1', 'k', 'x'], ['Negate', 'v']];
    assert.throws(() => generateStandaloneProgram(damped, 'python'), /Node "Mass" cannot be integrated with Verlet: the rate of V reads V itself\. Verlet splits/);
});

// BDF (docs/proposals/integrators.md): the engine's own header and the stiff methods' shared machinery pasted in, and the Python port.
test('the C++ export pastes the engine\'s own BDF and shared stiff headers, byte for byte', async () => {
    const { readFile } = await import('node:fs/promises');
    const { bdfCpp, bdfPython, stiffSystemCpp, stiffSystemPython } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/bdf.hpp', import.meta.url), 'utf8');
    const shared = await readFile(new URL('../engine/include/konjugate/integrators/stiffSystem.hpp', import.meta.url), 'utf8');
    assert.equal(bdfCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/bdf.hpp has it.');
    assert.equal(stiffSystemCpp, shared, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/stiffSystem.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'bdf';
    document.runConfigurations[0].tolerance = { relative: 1e-8 };
    const source = generateStandaloneProgram(document, 'cpp');
    assert.ok(source.includes(shared.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')), 'The shared stiff header must be pasted in.');
    assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, '')), 'The BDF header must be pasted in.');
    assert.match(source, /Reproduces one Stiff \(BDF\) run/);
    assert.match(source, /BdfTolerance tolerance\{ 1e-8, \{ 1e-9 \} \}/);
    assert.match(source, /bdfGlobalStep\(currentTime, endTime, globalState, system, tolerance, breakpointsWithin\(currentTime, endTime\), \{\}, restart,/);
    assert.doesNotMatch(source, /rodas4GlobalStep/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.ok(python.includes(stiffSystemPython) && python.includes(bdfPython));
    assert.match(python, /bdf_global_step\(current_time, end_time, global_state, system, relative_tolerance, absolute_tolerance/);
});

// Algebraic states (docs/proposals/algebraicConstraints.md, Code export, FMU export and SSP export): the engine's own Newton block header
// pasted in beside the linear algebra, byte for byte, and its Python port carried for the Python export.
test('the C++ export pastes the engine\'s own instant-system header, byte for byte, and the Python export its port', async () => {
    const { readFile } = await import('node:fs/promises');
    const { instantSolveCpp, instantSolvePython, linearSolveCpp } = await import('../src/integratorSources.mjs');
    const { diodeClamp } = await import('./engine/fixtures/algebraicModels.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/instantSolve.hpp', import.meta.url), 'utf8');
    assert.equal(instantSolveCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/instantSolve.hpp has it.');
    for (const method of ['nodeByNode', 'rungeKutta4', 'tsit5', 'rodas4']) {
        const { document } = diodeClamp();
        document.runConfigurations[0].method = method;
        const source = generateStandaloneProgram(document, 'cpp');
        assert.ok(source.includes(linearSolveCpp.replace(/^#pragma once\n/m, '')), `${method}: the linear algebra header pasted in.`);
        assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')), `${method}: the instant-system header pasted in, less its #pragma once and include.`);
        balanced(source, /\{/g, /\}/g);
        assert.ok(generateStandaloneProgram(document, 'python').includes(instantSolvePython), `${method}: the Python port carried.`);
    }
});

// Stiff, Rodas4 (docs/proposals/integrators.md): the engine's own header and its linear algebra pasted in, the Jacobian's structure from
// the model's graph, and the Python port carried for the Python export.
test('the C++ export pastes the engine\'s own Rodas4 and linear algebra headers, byte for byte', async () => {
    const { readFile } = await import('node:fs/promises');
    const { linearSolveCpp, rodas4Cpp, rodas4Python, stiffSystemPython } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/rodas4.hpp', import.meta.url), 'utf8');
    const linear = await readFile(new URL('../engine/include/konjugate/integrators/linearSolve.hpp', import.meta.url), 'utf8');
    assert.equal(rodas4Cpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/rodas4.hpp has it.');
    assert.equal(linearSolveCpp, linear, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/linearSolve.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'rodas4';
    document.runConfigurations[0].tolerance = { relative: 1e-8 };
    document.nodes[0].states[0].numerics = { absoluteTolerance: 0.001 };
    const source = generateStandaloneProgram(document, 'cpp');
    assert.ok(source.includes(linear.replace(/^#pragma once\n/m, '')), 'The linear algebra header must be pasted in, less its #pragma once.');
    assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, '')), 'The Rodas4 header must be pasted in, less its #pragma once and include.');
    assert.match(source, /Reproduces one Stiff run/);
    assert.match(source, /Rodas4Tolerance tolerance\{ 1e-8, \{ 0\.001 \} \}/);
    assert.match(source, /stageReads = \{ \{ 0 \} \}/);
    assert.match(source, /rodas4GlobalStep\(currentTime, endTime, globalState, system, tolerance,/);
    assert.doesNotMatch(source, /dormandPrince54GlobalStep|rungeKutta4GlobalStep/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.ok(python.includes(stiffSystemPython) && python.includes(rodas4Python));
    assert.match(python, /stage_reads = \[\[0\]\]/);
    assert.match(python, /rodas_4_global_step\(current_time, end_time, global_state, system, relative_tolerance, absolute_tolerance,/);
});

// Stiff, fifth order: Rodas5P's own header pasted after Rodas4's, which it builds on, and its Python port after Rodas4's.
test('the C++ export pastes the engine\'s own Rodas5P header after Rodas4\'s, byte for byte, and the Python port after Rodas4\'s', async () => {
    const { readFile } = await import('node:fs/promises');
    const { rodas4Cpp, rodas4Python, rodas5pCpp, rodas5pPython } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/rodas5p.hpp', import.meta.url), 'utf8');
    assert.equal(rodas5pCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/rodas5p.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'rodas5p';
    document.runConfigurations[0].tolerance = { relative: 1e-8 };
    const source = generateStandaloneProgram(document, 'cpp');
    const fourth = source.indexOf(rodas4Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, ''));
    const fifth = source.indexOf(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "rodas4\.hpp"\n/m, ''));
    assert.ok(fourth >= 0 && fifth > fourth, 'Rodas4\'s header, then Rodas5P\'s, each less its #pragma once and include.');
    assert.match(source, /rodas5pGlobalStep\(currentTime, endTime, globalState, system, tolerance,/);
    assert.doesNotMatch(source, /rodas4GlobalStep\(currentTime/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.ok(python.indexOf(rodas4Python) >= 0 && python.indexOf(rodas5pPython) > python.indexOf(rodas4Python));
    assert.match(python, /rodas_5p_global_step\(current_time, end_time, global_state, system, relative_tolerance, absolute_tolerance,/);
});

// Adaptive, Tsit5: its own header pasted after Dormand–Prince 5(4)'s, which it builds on, and its Python port after Dormand–Prince's.
test('the C++ export pastes the engine\'s own Tsit5 header after Dormand–Prince 5(4)\'s, byte for byte, and the Python port after its', async () => {
    const { readFile } = await import('node:fs/promises');
    const { dormandPrince54Cpp, dormandPrince54Python, tsit5Cpp, tsit5Python } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/tsit5.hpp', import.meta.url), 'utf8');
    assert.equal(tsit5Cpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/tsit5.hpp has it.');
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'tsit5';
    document.runConfigurations[0].tolerance = { relative: 1e-8 };
    const source = generateStandaloneProgram(document, 'cpp');
    const pair = source.indexOf(dormandPrince54Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, ''));
    const tsit5 = source.indexOf(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "dormandPrince54\.hpp"\n/m, ''));
    assert.ok(pair >= 0 && tsit5 > pair, 'Dormand–Prince 5(4)\'s header, then Tsit5\'s, each less its #pragma once and include.');
    assert.match(source, /Reproduces one Adaptive \(Tsit5\) run/);
    assert.match(source, /tsit5GlobalStep\(currentTime, endTime, globalState, integrated, errorGroups, tolerance,/);
    assert.doesNotMatch(source, /dormandPrince54GlobalStep\(currentTime/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.ok(python.indexOf(dormandPrince54Python) >= 0 && python.indexOf(tsit5Python) > python.indexOf(dormandPrince54Python));
    assert.match(python, /\n        tsit5_global_step\(current_time, end_time, global_state, integrated, error_groups, relative_tolerance, absolute_tolerance,\n {26}\[\] if fixed_steps/);
    assert.doesNotMatch(python, /\n        dormand_prince_54_global_step\(/);
});

// Event location (docs/proposals/integrators.md): under Runge–Kutta 4, Adaptive and Stiff each comparison of a Which condition in a Rate equation
// becomes a switching function, the term reads its latch, and the program locates the switch with the engine's own events header.
test('under Runge–Kutta 4, Adaptive and Stiff a switching condition is latched and located with the engine\'s events header, byte for byte', async () => {
    const { readFile } = await import('node:fs/promises');
    const { eventsCpp } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/events.hpp', import.meta.url), 'utf8');
    assert.equal(eventsCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/events.hpp has it.');
    const switched = () => {
        const document = singleNodeSourceTermModel();
        const term = document.nodes[0].sourceTerms[0];
        term.expressionModel.mathJson = ['Which', ['Less', '0', 'p', '200'], ['Multiply', '-0.1', 'p'], 'True', '0'];
        return document;
    };
    const rungeKutta4 = switched();
    rungeKutta4.runConfigurations[0].method = 'rungeKutta4';
    const source = generateStandaloneProgram(rungeKutta4, 'cpp');
    assert.ok(source.includes(header.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')), 'The events header must be pasted in, less its #pragma once.');
    // A chain is a switching function per pair, read as both latches.
    assert.match(source, /\(\(switching\.latches\[0\] && switching\.latches\[1\]\) \? \(-0\.1 \* state\[0\]\) : 0\.0\)/);
    assert.match(source, /values\[0\] = 0\.0 - state\[0\];/);
    assert.match(source, /switching\(evaluateSwitching, \{ 0, 0 \}\)/);
    assert.match(source, /switching\.beginGlobalStep\(currentTime, globalState\);/);
    assert.match(source, /rungeKutta4GlobalStepWithEvents\(currentTime, globalTimeStep, stepsPerGlobalStep, globalState, integrated, switching, evaluateStage\)/);
    balanced(source, /\{/g, /\}/g);
    const python = generateStandaloneProgram(rungeKutta4, 'python');
    assert.match(python, /def runge_kutta_4_global_step_with_events\(/);
    assert.match(python, /switching = Switching\(evaluate_switching, \[0, 0\]\)/);
    const adaptive = switched();
    adaptive.runConfigurations[0].method = 'dormandPrince54';
    assert.match(generateStandaloneProgram(adaptive, 'cpp'), /dormandPrince54GlobalStepWithEvents\(currentTime, endTime,/);
    assert.match(generateStandaloneProgram(adaptive, 'python'), /lambda _time, _values: None, switching\)/);
    const stiff = switched();
    stiff.runConfigurations[0].method = 'rodas4';
    assert.match(generateStandaloneProgram(stiff, 'cpp'), /rodas4GlobalStepWithEvents\(currentTime, endTime, globalState, system, tolerance,[^;]*readsTime, controller, statistics, switching,/);
    assert.match(generateStandaloneProgram(stiff, 'python'), /reads_time, controller, evaluate_adaptive,\n {28}lambda _time, _values: None, switching\)/);
    // With the error control off (for measuring order) neither locates.
    adaptive.runConfigurations[0].stepsPerGlobalStep = 4;
    assert.doesNotMatch(generateStandaloneProgram(adaptive, 'cpp'), /WithEvents\(currentTime|switching\.beginGlobalStep/);
    // Euler, node by node, and a model with no condition, are written as before: nothing latched, no events header.
    const euler = generateStandaloneProgram(switched(), 'cpp');
    assert.doesNotMatch(euler, /switching|Switching/);
    const plain = singleNodeSourceTermModel();
    plain.runConfigurations[0].method = 'rungeKutta4';
    assert.doesNotMatch(generateStandaloneProgram(plain, 'cpp'), /Switching|WithEvents/);
});

// The stiff methods' exact Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): each equation's derivatives written as
// the engine differentiates it, the system told to take every column from them, unless the run asks for finite differences.
test('under Stiff code export writes the Jacobian exactly, from the equations\' derivatives, unless the run asks for finite differences', () => {
    const document = singleNodeSourceTermModel();
    document.runConfigurations[0].method = 'rodas4';
    const cpp = generateStandaloneProgram(document, 'cpp');
    assert.match(cpp, /konjugate::integrators::useExactColumns\(system, std::vector<unsigned char>\(system\.integratedStates\.size\(\), 1\)\);/);
    assert.match(cpp, /system\.exact = \[&\]\(double time, const std::vector<double>& states, std::vector<double>& jacobian, std::vector<double>\* dT\) \{/);
    assert.match(cpp, /\(\*jacobianEntries\)\[0\] \+= value;/);
    balanced(cpp, /\{/g, /\}/g);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /def exact_jacobian\(step_time, snapshot, jacobian, d_t\):/);
    assert.match(python, /system\.exact = exact_jacobian/);
    document.runConfigurations[0].method = 'bdf';
    assert.match(generateStandaloneProgram(document, 'cpp'), /system\.exact = /);
    document.runConfigurations[0].jacobian = 'finiteDifference';
    assert.doesNotMatch(generateStandaloneProgram(document, 'cpp'), /system\.exact = /);
    assert.doesNotMatch(generateStandaloneProgram(document, 'python'), /exact_jacobian/);
});

// The C++ starter node program's comment shows how to declare an input, k::Input name{this, "name", "unit"}; reading it as one, the
// export refused a program made from it as having an input "name" left unbound. And a node's name goes into the exported C++ as a
// string, its backslashes escaped as its quotes are, or a name ending in one ends the string early.
test('a C++ node program from the starter exports, its comments not read as ports and its node\'s name escaped', async () => {
    const { defaultNodeProviderSource } = await import('../src/providerTemplate.mjs');
    const { programDeclarations } = await import('../src/codeExport.mjs');
    const source = defaultNodeProviderSource('cpp', [], [{ key: 'power', stateId: 11 }], 'Heater');
    assert.match(source, /\/\/.*k::Input name\{this, "name", "unit"\}/, 'The starter still shows how to declare an input in a comment.');
    assert.deepEqual(programDeclarations('cpp', source).inputs, []);
    assert.deepEqual(programDeclarations('cpp', `${source}\n/* k::Input hidden{this, "hidden"}; */`).inputs, []);
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, edges: [],
        nodes: [{
            id: 1, name: 'Heater \\ "B"\\', position: [0, 0, 0], sourceTerms: [],
            states: [{ id: 11, name: 'Power', symbol: 'power', initialValue: 0, unit: 'W', kind: 'update' }],
            implementation: { kind: 'cpp', providerApiVersion: 2, source, bindings: [], outputs: [{ key: 'power', stateId: 11, setsValue: true }] }
        }]
    };
    const cpp = generateStandaloneProgram(document, 'cpp');
    const message = cpp.split('\n').find((line) => line.includes('that is not a finite number'));
    assert.ok(message, 'The export checks the program\'s value is finite.');
    assert.ok(message.includes('node \\"Heater \\\\ \\"B\\"\\\\\\" gave'), message);
});

// docs/proposals/updateTiming.md, change 1: a node program whose values settle within the step is not written yet; code export and
// FMU export (which builds the same model) refuse it by name and say how to proceed.
test('a node program that settles its values is refused by name, by code export and FMU export', async () => {
    const { generateFmiModel } = await import('../src/fmiCodeGen.mjs');
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [{
            id: 1, name: 'Heater', position: [0, 0, 0], sourceTerms: [],
            states: [{ id: 11, name: 'Power', symbol: 'power', initialValue: 0, unit: 'W', kind: 'update' }],
            implementation: { kind: 'python', providerApiVersion: 2, updates: 'settle', source: 'from konjugate.v2 import Node', bindings: [], outputs: [{ key: 'power', stateId: 11 }] }
        }],
        edges: []
    };
    const refusal = /Node "Heater"'s program settles its values within the step, which code export cannot write yet\. To export it, set its program's values to "A step after what they read"/;
    for (const kind of ['cpp', 'python']) assert.throws(() => generateStandaloneProgram(document, kind), refusal);
    assert.throws(() => generateFmiModel(document), refusal);
    // One that gives only rates has nothing to settle: what it says is not looked at, and it exports as if it did not say it.
    const rates = structuredClone(document);
    rates.nodes[0].states[0].kind = 'rate';
    rates.nodes[0].implementation.source = 'from konjugate.v2 import Node, Output\n\n\nclass Heater(Node):\n    power = Output("W/s")\n\n    def evaluate(self, t, x):\n        return self.outputs(power=1)\n';
    const plain = structuredClone(rates);
    delete plain.nodes[0].implementation.updates;
    assert.equal(generateStandaloneProgram(rates, 'python'), generateStandaloneProgram(plain, 'python'));
});

// Resets at events (docs/proposals/resetAtEvent.md): the C++ export pastes the engine's own resets.hpp, byte for byte, only into a program
// whose model has a reset; a program without one is written as before.
test('the C++ export pastes the engine\'s own resets header, only into a model with resets', async () => {
    const { readFile } = await import('node:fs/promises');
    const { resetsCpp } = await import('../src/integratorSources.mjs');
    const header = await readFile(new URL('../engine/include/konjugate/integrators/resets.hpp', import.meta.url), 'utf8');
    assert.equal(resetsCpp, header, 'src/integratorSources.mjs must carry the header exactly as engine/include/konjugate/integrators/resets.hpp has it.');
    const plain = singleNodeSourceTermModel();
    assert.ok(!generateStandaloneProgram(plain, 'cpp').includes('struct Resets'), 'A model without resets is written without them.');
    const withReset = singleNodeSourceTermModel();
    const node = withReset.nodes[0];
    const state = node.states[0];
    node.resets = [{ id: 9001, state: state.symbol, stateId: state.id, when: { latex: 'x > 1', mathJson: ['Greater', state.symbol, '1'] }, value: { latex: '0', mathJson: '0' },
        bindings: [{ kind: 'state', nodeId: node.id, stateId: state.id, symbol: state.symbol }], parameters: [] }];
    withReset.requires = ['resets'];
    const cpp = generateStandaloneProgram(withReset, 'cpp');
    assert.ok(cpp.includes(header.replace(/^#pragma once\n/m, '')), 'The header must be pasted in, less its #pragma once.');
    assert.ok(cpp.includes('applyResets0(currentTime + (substep + 1) * nodeTimeStep, state, resetHeldNow);'), 'Under Euler each substep ends with the node\'s resets.');
    const python = generateStandaloneProgram(withReset, 'python');
    assert.ok(python.includes('class Resets:') && python.includes('apply_resets_0(current_time + (substep + 1) * node_time_step, state, reset_held_now)'));
});

// A relationship array is exported from its pattern, never member by member: a Python program on it is refused naming the array, so the
// dialog's Write it in C++ › opens the array's program (openWriteInCpp), not a member that is not there.
test('a relationship array\'s Python program blocks C++ export naming the array, for Write it in C++', async () => {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { programArray } = await import('./fixtures/relationshipArrayModels.mjs');
    const { heldRelationshipArrays, packRelationshipArrays } = await import('../src/relationshipArrays.mjs');
    const source = await readFile(join(import.meta.dirname, '..', 'examples', 'providers', 'conduction.py'), 'utf8');
    const document = heldRelationshipArrays(packRelationshipArrays(programArray('python', source).arrayed));
    const arrayId = document.relationshipArrays[0].id;
    assert.throws(() => generateStandaloneProgram(document, 'cpp'), (error) => error.key === 'codeExport.pythonProgram'
        && error.values.targetType === 'edge' && error.values.arrayId === arrayId && error.values.edgeId === undefined);
});

// Python raises ZeroDivisionError where C++ and the engine divide as IEEE 754 does (a signed infinity, or NaN for 0/0); the exported Python
// divides as they do, so a value that is not finite is caught where theirs is: here a bounce's new velocity, which stops the run naming it.
test('the Python export divides by zero as C++ and the engine do, and a reset that is not finite stops the run naming it', async () => {
    const { readFile, writeFile, mkdtemp, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { spawnSync } = await import('node:child_process');
    const { decodeProjectFile } = await import('../src/projectFile.mjs');
    const document = JSON.parse(await decodeProjectFile(await readFile(join(import.meta.dirname, '..', 'examples', 'bouncingBall.kjt'))));
    document.nodes.find((node) => node.resets?.length).resets[0].value = { latex: '\\mathrm{velocity} / 0', mathJson: ['Divide', 'velocity', 0] };
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /def _divide\(numerator, denominator\):/);
    assert.doesNotMatch(generateStandaloneProgram(JSON.parse(await decodeProjectFile(await readFile(join(import.meta.dirname, '..', 'examples', 'bouncingBall.kjt')))), 'python'),
        /def _divide/, 'A model that divides by nothing is exported as before.');
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-divide-'));
    try {
        await writeFile(join(directory, 'ball.py'), python);
        const run = spawnSync(process.env.PYTHON || 'python3', [join(directory, 'ball.py'), '--target-time', '3', '--output', join(directory, 'ball.csv')], { encoding: 'utf8' });
        const said = `${run.stdout}${run.stderr}`;
        assert.notEqual(run.status, 0, 'A reset that is not finite did not stop the run.');
        assert.doesNotMatch(said, /ZeroDivisionError/);
        assert.match(said, /finite/i, said);
        const probe = spawnSync(process.env.PYTHON || 'python3', ['-c', `${python.match(/def _divide[\s\S]*?\n\n/)[0]}\nimport math\nprint(_divide(1.0, 0.0), _divide(-1.0, 0.0), _divide(1.0, -0.0), _divide(0.0, 0.0), _divide(6.0, 3.0))`], { encoding: 'utf8' });
        assert.equal(probe.stdout.trim(), 'inf -inf -inf nan 2.0', probe.stderr);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

// Multiply-add rounding (docs/codeExport.md): the engine's interpreter rounds each operation of an equation on its own, so each C++
// expression that multiplies is written in KONJUGATE_AS_INTERPRETED, whose lambda contracts nothing even where the build contracts
// multiply-adds (macOS); the Euler step, written as the engine's own C++, stays outside it and rounds as the engine's build does.
test('a C++ expression that multiplies is rounded as the engine does, and one that does not is written as before', async () => {
    const { compileExpressionNode, emitExpression, cppOperators } = await import('../src/codeExport.mjs');
    const symbols = new Map([['x', 'x'], ['y', 'y'], ['k', 'k'], ['c', 'c']]);
    const cpp = (mathJson) => emitExpression(compileExpressionNode(mathJson), symbols, cppOperators);
    assert.equal(cpp(['Add', ['Multiply', 'k', 'x'], ['Negate', ['Multiply', 'c', 'y']]]), 'KONJUGATE_AS_INTERPRETED(((k * x) + (-(c * y))))');
    // A product alone too: a switching function writes left - right around two expressions, which the engine subtracts as two values.
    assert.equal(cpp(['Multiply', 'k', 'x']), 'KONJUGATE_AS_INTERPRETED((k * x))');
    assert.equal(cpp(['Sin', ['Add', 'x', ['Multiply', 'k', 'y']]]), 'KONJUGATE_AS_INTERPRETED(std::sin((x + (k * y))))');
    // No product, nothing to fuse: as before.
    assert.equal(cpp(['Add', 'x', ['Negate', 'y']]), '(x + (-y))');
    assert.equal(cpp(['Divide', 'x', 'k']), '(x / k)');
    assert.equal(cpp('x'), 'x');
});

test('the macro is defined once, after the includes, only in a program that uses it; Python and the Euler step are untouched', () => {
    const withProduct = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp');
    assert.match(withProduct, /double contributionValue = KONJUGATE_AS_INTERPRETED\(\(-0\.1 \* state\[0\]\)\);/);
    assert.equal(withProduct.match(/#define KONJUGATE_AS_INTERPRETED/g)?.length, 2, 'One definition for clang, one for every other compiler.');
    assert.match(withProduct, /#include <vector>\n(#ifndef KONJUGATE_NOINLINE[\s\S]*?#endif\n#endif\n)?#ifndef KONJUGATE_AS_INTERPRETED\n#if defined\(__clang__\)\n#define KONJUGATE_AS_INTERPRETED\(\.\.\.\) \(\[&\]\(\) \{ _Pragma\("clang fp contract\(off\)"\) return \(__VA_ARGS__\); \}\(\)\)\n#else\n#define KONJUGATE_AS_INTERPRETED\(\.\.\.\) \(__VA_ARGS__\)\n#endif\n#endif\n/);
    // The Euler step is the engine's own C++ (engine/src/executionPlan.cpp), never inside the macro.
    assert.match(withProduct, /\n\s*for \(int index = 0; index < 1; \+\+index\) state\[index\] \+= nodeTimeStep \* derivative\[index\];\n/);
    assert.doesNotMatch(withProduct, /KONJUGATE_AS_INTERPRETED\([^\n]*nodeTimeStep \* derivative/);
    const noProduct = singleNodeSourceTermModel();
    noProduct.nodes[0].sourceTerms[0].expressionModel.mathJson = ['Add', 'p', ['Negate', '1']];
    assert.doesNotMatch(generateStandaloneProgram(noProduct, 'cpp'), /KONJUGATE_AS_INTERPRETED/);
    const python = generateStandaloneProgram(singleNodeSourceTermModel(), 'python');
    assert.doesNotMatch(python, /KONJUGATE_AS_INTERPRETED|_Pragma/);
    assert.match(python, /contribution_value = \(-0\.1 \* state\[0\]\)\n/);
});

test('for tests only, the rounding fused rounds each expression\'s multiply-adds once, and nothing else changes', async () => {
    const { generateFmiModel } = await import('../src/fmiCodeGen.mjs');
    const asEngine = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp');
    const fused = generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { rounding: 'fused' });
    assert.match(fused, /#if defined\(__clang__\) && defined\(__x86_64__\)\n#define KONJUGATE_AS_INTERPRETED\(\.\.\.\) \(\[&\]\(\) __attribute__\(\(target\("fma"\)\)\) \{ _Pragma\("clang fp contract\(on\)"\)/);
    assert.match(fused, /#error KONJUGATE_FUSED_ROUNDING_NEEDS_CLANG/);
    const withoutDefinition = (source) => source.replace(/#ifndef KONJUGATE_AS_INTERPRETED\n[\s\S]*?\n#endif\n#endif\n/, '');
    assert.equal(withoutDefinition(fused), withoutDefinition(asEngine), 'Only the definition differs.');
    const fmuEngine = generateFmiModel(singleNodeSourceTermModel()).source;
    const fmuFused = generateFmiModel(singleNodeSourceTermModel(), { rounding: 'fused' }).source;
    assert.match(fmuEngine, /contract\(off\)/);
    assert.match(fmuFused, /contract\(on\)/);
    assert.equal(withoutDefinition(fmuFused), withoutDefinition(fmuEngine));
    assert.throws(() => generateStandaloneProgram(singleNodeSourceTermModel(), 'cpp', { rounding: 'fast' }), /Unknown rounding: fast/);
});

test('a source that uses the macro without the includes to define it after is a bug said at once, not left to the compiler', async () => {
    const { withAsInterpretedDefinition } = await import('../src/codeExport.mjs');
    const includes = '#include <cmath>';
    assert.equal(withAsInterpretedDefinition(`${includes}\nint main() { return 0; }`, includes), `${includes}\nint main() { return 0; }`);
    assert.match(withAsInterpretedDefinition(`${includes}\ndouble f(double x) { return KONJUGATE_AS_INTERPRETED((2.0 * x)); }`, includes), /#include <cmath>\n#ifndef KONJUGATE_AS_INTERPRETED\n/);
    assert.throws(() => withAsInterpretedDefinition('double f(double x) { return KONJUGATE_AS_INTERPRETED((2.0 * x)); }', includes), /KONJUGATE_AS_INTERPRETED is used but the source has no includes block/);
    assert.throws(() => withAsInterpretedDefinition('double f(double x) { return KONJUGATE_AS_INTERPRETED((2.0 * x)); }', ''), /no includes block/);
});
