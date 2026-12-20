/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    applyAssistantProposal,
    AssistantProposalError,
    focusAssistantContext,
    focusAssistantSummary,
    summarizeDocumentForAssistant,
    validateAssistantClarification,
    validateAssistantProposal
} from '../src/assistantOperations.mjs';

const emptyProject = () => ({
    format: 'konjugate', version: 1, metadata: { units: 'SI' },
    runConfigurations: [], nodes: [], edges: []
});
const idFactory = () => {
    let index = 1;
    return () => index++;
};

test('assistant operation schema is valid JSON and describes proposal version 1', async () => {
    const schema = JSON.parse(await readFile(new URL('../schemas/assistantOperations.schema.json', import.meta.url), 'utf8'));
    assert.equal(schema.$defs.proposal.properties.proposalVersion.const, 1);
    assert.equal(schema.$defs.addNode.properties.kind.const, 'addNode');
    assert.equal(schema.$defs.updateNode.properties.enabled.type, 'boolean');
    assert.equal(schema.$defs.updateEdge.properties.enabled.type, 'boolean');
});

test('assistant operation schema also describes a clarification response', async () => {
    const schema = JSON.parse(await readFile(new URL('../schemas/assistantOperations.schema.json', import.meta.url), 'utf8'));
    assert.equal(schema.$defs.clarification.properties.responseKind.const, 'clarification');
    assert.equal(schema.$defs.clarification.required.includes('question'), true);
});

test('validateAssistantClarification accepts a question with optional suggestions and rejects malformed ones', () => {
    assert.equal(validateAssistantClarification({ question: 'Which node?' }), true);
    assert.equal(validateAssistantClarification({ question: 'Which node?', suggestions: ['Battery module', 'Enclosed air'] }), true);
    assert.throws(() => validateAssistantClarification(null), AssistantProposalError);
    assert.throws(() => validateAssistantClarification({}), AssistantProposalError);
    assert.throws(() => validateAssistantClarification({ question: '  ' }), AssistantProposalError);
    assert.throws(() => validateAssistantClarification({ question: 'Which node?', suggestions: 'Battery module' }), AssistantProposalError);
    assert.throws(() => validateAssistantClarification({ question: 'Which node?', suggestions: [42] }), AssistantProposalError);
});

test('builds a model from ordered temporary-reference operations without mutating the source', () => {
    const source = emptyProject();
    const proposal = {
        proposalVersion: 1,
        summary: 'Create a heated body and ambient environment.',
        operations: [
            { kind: 'addNode', ref: 'body', name: 'Heated body', type: 'Thermal mass', shape: 'box' },
            { kind: 'addState', ref: 'bodyTemperature', nodeRef: 'body', name: 'Temperature', symbol: 'temperature', initialValue: 320, unit: 'K' },
            { kind: 'addNode', ref: 'ambient', name: 'Ambient', type: 'Boundary', shape: 'sphere' },
            { kind: 'addState', ref: 'ambientTemperature', nodeRef: 'ambient', name: 'Temperature', symbol: 'temperature', initialValue: 293.15, unit: 'K' },
            { kind: 'addEdge', ref: 'heatLoss', name: 'Heat loss', sourceNodeRef: 'body', targetNodeRef: 'ambient', directionality: 'directed' },
            { kind: 'addParameter', ref: 'conductance', edgeRef: 'heatLoss', name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K' },
            {
                kind: 'setEdgeEquation', edgeRef: 'heatLoss', outputStateRef: 'ambientTemperature',
                latex: '\\mathrm{conductance}\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})'
            }
        ]
    };

    const result = applyAssistantProposal(source, proposal, { idFactory: idFactory() });
    assert.deepEqual(source.nodes, []);
    assert.equal(result.document.nodes.length, 2);
    assert.equal(result.document.edges.length, 1);
    assert.equal(result.document.edges[0].equationModel.output.role, 'target');
    assert.deepEqual(result.document.edges[0].equationModel.mathJson, [
        'Multiply', 'conductance', ['Add', 'sourceTemperature', ['Negate', 'targetTemperature']]
    ]);
    assert.equal(result.changes.length, proposal.operations.length);
    assert.equal(result.temporaryReferences.body, result.document.nodes[0].id);
});

test('creates a validated node-local source term', () => {
    const proposal = {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'heater', name: 'Heater' },
            { kind: 'addState', ref: 'heatRate', nodeRef: 'heater', name: 'Heat rate', symbol: 'heatRate', initialValue: 10, unit: 'W' },
            { kind: 'addSourceTerm', ref: 'constantHeating', nodeRef: 'heater', outputStateRef: 'heatRate', latex: '\\mathrm{heatRate}' }
        ]
    };
    const { document } = applyAssistantProposal(emptyProject(), proposal, { idFactory: idFactory() });
    assert.equal(document.nodes[0].sourceTerms[0].expressionModel.output.stateId, document.nodes[0].states[0].id);
    assert.equal(document.nodes[0].sourceTerms[0].expressionModel.mathJson, 'heatRate');
});

test('creates a programmable (cpp) source term in place of an equation', () => {
    const proposal = {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'input', name: 'Ambient temperature' },
            { kind: 'addState', ref: 'inputState', nodeRef: 'input', name: 'Temperature', symbol: 'temperature', initialValue: 293.15, unit: 'K' },
            {
                kind: 'addSourceTerm', ref: 'replay', nodeRef: 'input', outputStateRef: 'inputState',
                implementation: { kind: 'cpp', source: '// replay provider source' }
            }
        ]
    };
    const { document } = applyAssistantProposal(emptyProject(), proposal, { idFactory: idFactory() });
    const term = document.nodes[0].sourceTerms[0];
    assert.equal(term.expression, '');
    assert.equal(term.expressionModel, undefined);
    assert.equal(term.implementation.kind, 'cpp');
    assert.equal(term.implementation.providerApiVersion, 1);
    assert.equal(term.implementation.source, '// replay provider source');
    assert.deepEqual(term.implementation.bindings, []);
    assert.equal(term.implementation.output.stateId, document.nodes[0].states[0].id);
});

test('addSourceTerm passes setsValue through, on both the equation and implementation paths', () => {
    const proposal = {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'input', name: 'Ambient temperature' },
            { kind: 'addState', ref: 'inputState', nodeRef: 'input', name: 'Temperature', symbol: 'temperature', initialValue: 293.15, unit: 'K' },
            {
                kind: 'addSourceTerm', ref: 'replay', nodeRef: 'input', outputStateRef: 'inputState',
                implementation: { kind: 'cpp', source: '// replay provider source' }, setsValue: true
            },
            { kind: 'addNode', ref: 'plain', name: 'Plain' },
            { kind: 'addState', ref: 'plainState', nodeRef: 'plain', name: 'X', symbol: 'x', initialValue: 0, unit: '' },
            { kind: 'addSourceTerm', ref: 'plainTerm', nodeRef: 'plain', outputStateRef: 'plainState', latex: '5' }
        ]
    };
    const { document } = applyAssistantProposal(emptyProject(), proposal, { idFactory: idFactory() });
    assert.equal(document.nodes[0].sourceTerms[0].setsValue, true);
    assert.equal(document.nodes[1].sourceTerms[0].setsValue, undefined);
});

test('rejects a source-term implementation kind other than cpp or python', () => {
    const proposal = {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'input', name: 'Ambient temperature' },
            { kind: 'addState', ref: 'inputState', nodeRef: 'input', name: 'Temperature', symbol: 'temperature', initialValue: 0, unit: '' },
            { kind: 'addSourceTerm', ref: 'replay', nodeRef: 'input', outputStateRef: 'inputState', implementation: { kind: 'rust', source: 'fn evaluate() {}' } }
        ]
    };
    assert.throws(() => applyAssistantProposal(emptyProject(), proposal, { idFactory: idFactory() }), AssistantProposalError);
});

test('allocates after run-configuration IDs that share the project namespace', () => {
    const source = emptyProject();
    source.runConfigurations = [{ id: 10, name: 'Default' }];
    const { document } = applyAssistantProposal(source, {
        proposalVersion: 1,
        operations: [{ kind: 'addNode', ref: 'newNode', name: 'New node' }]
    });
    assert.equal(document.nodes[0].id, 11);
});

test('rejects unresolved references and invalid equations without returning a partial model', () => {
    assert.throws(() => applyAssistantProposal(emptyProject(), {
        proposalVersion: 1,
        operations: [{ kind: 'addState', ref: 'temperature', nodeRef: 'missingNode', name: 'Temperature', symbol: 'temperature', initialValue: 0 }]
    }, { idFactory: idFactory() }), /does not exist or has not been created yet/);

    assert.throws(() => applyAssistantProposal(emptyProject(), {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'nodeA', name: 'A' },
            { kind: 'addState', ref: 'stateA', nodeRef: 'nodeA', name: 'State', symbol: 'state', initialValue: 0 },
            { kind: 'addSourceTerm', ref: 'termA', nodeRef: 'nodeA', outputStateRef: 'stateA', latex: '\\mathrm{unknownValue}' }
        ]
    }, { idFactory: idFactory() }), /Unknown symbol/);
});

test('rejects unsupported proposal versions and operation kinds', () => {
    assert.throws(() => validateAssistantProposal({ proposalVersion: 2, operations: [{}] }), AssistantProposalError);
    assert.throws(() => validateAssistantProposal({ proposalVersion: 1, operations: [{ kind: 'deleteEverything' }] }), /Unsupported operation/);
});

test('updates existing model entities and reports before and after fields', () => {
    const source = emptyProject();
    source.nodes.push({
        id: 1, name: 'Body', type: 'Mass', numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0],
        states: [{ id: 2, name: 'Temperature', symbol: 'temperature', initialValue: 300, unit: 'K' }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#34727a' }
    });
    source.nodes.push({
        id: 3, name: 'Ambient', type: 'Boundary', numerics: { substepsPerGlobalStep: 1 }, position: [3, 0, 0],
        states: [{ id: 4, name: 'Temperature', symbol: 'temperature', initialValue: 290, unit: 'K' }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'sphere', color: '#34727a' }
    });
    source.edges.push({
        id: 5, name: 'Heat transfer', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 },
        directionality: 'directed', equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 4 }, bindings: [], mathJson: null },
        parameters: [{ id: 6, name: 'Conductance', symbol: 'conductance', value: 10, unit: 'W/K', mode: 'constant' }],
        appearance: { color: '#9c83c4', offset: 0 }
    });
    const result = applyAssistantProposal(source, { proposalVersion: 1, operations: [
        { kind: 'updateNode', nodeRef: 1, name: 'Battery body', substepsPerGlobalStep: 4 },
        { kind: 'updateState', stateRef: 2, initialValue: 315 },
        { kind: 'updateEdge', edgeRef: 5, directionality: 'bidirectional' },
        { kind: 'updateParameter', parameterRef: 6, value: 18, mode: 'live' }
    ] });
    assert.equal(result.document.nodes[0].name, 'Battery body');
    assert.equal(result.document.nodes[0].numerics.substepsPerGlobalStep, 4);
    assert.equal(result.document.nodes[0].states[0].initialValue, 315);
    assert.equal(result.document.edges[0].directionality, 'bidirectional');
    assert.equal(result.document.edges[0].parameters[0].value, 18);
    assert.equal(result.changes.every((change) => change.action === 'update' && change.fields.length), true);
    assert.equal(result.changes[1].focusEntityId, 1);
});

test('updateNode and updateEdge can toggle enabled, and reject a non-boolean value', () => {
    const source = emptyProject();
    source.nodes.push({
        id: 1, name: 'Body', type: 'Mass', numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0],
        states: [{ id: 2, name: 'Temperature', symbol: 'temperature', initialValue: 300, unit: 'K' }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#34727a' }
    });
    source.nodes.push({
        id: 3, name: 'Ambient', type: 'Boundary', numerics: { substepsPerGlobalStep: 1 }, position: [3, 0, 0],
        states: [{ id: 4, name: 'Temperature', symbol: 'temperature', initialValue: 290, unit: 'K' }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'sphere', color: '#34727a' }
    });
    source.edges.push({
        id: 5, name: 'Heat transfer', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 },
        directionality: 'directed', equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 4 }, bindings: [], mathJson: null },
        parameters: [], appearance: { color: '#9c83c4', offset: 0 }
    });
    const result = applyAssistantProposal(source, { proposalVersion: 1, operations: [
        { kind: 'updateNode', nodeRef: 1, enabled: false },
        { kind: 'updateEdge', edgeRef: 5, enabled: false }
    ] });
    assert.equal(result.document.nodes[0].enabled, false);
    assert.equal(result.document.edges[0].enabled, false);
    assert.deepEqual(result.changes[0].fields, [{ field: 'enabled', before: undefined, after: false }]);
    assert.deepEqual(result.changes[1].fields, [{ field: 'enabled', before: undefined, after: false }]);

    assert.throws(() => applyAssistantProposal(source, {
        proposalVersion: 1, operations: [{ kind: 'updateNode', nodeRef: 1, enabled: 'false' }]
    }), /enabled must be a boolean/);
    assert.throws(() => applyAssistantProposal(source, {
        proposalVersion: 1, operations: [{ kind: 'updateEdge', edgeRef: 5, enabled: 'true' }]
    }), /enabled must be a boolean/);
});

test('removing a node cascades to connected edges and their parameters', () => {
    const proposal = {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'firstNode', name: 'First' },
            { kind: 'addNode', ref: 'secondNode', name: 'Second' },
            { kind: 'addEdge', ref: 'connection', name: 'Connection', sourceNodeRef: 'firstNode', targetNodeRef: 'secondNode' },
            { kind: 'addParameter', ref: 'gain', edgeRef: 'connection', name: 'Gain', symbol: 'gain', value: 1 },
            { kind: 'removeEntity', entityRef: 'firstNode' }
        ]
    };
    const result = applyAssistantProposal(emptyProject(), proposal, { idFactory: idFactory() });
    assert.equal(result.document.nodes.length, 1);
    assert.equal(result.document.edges.length, 0);
    assert.equal(result.changes.at(-1).action, 'remove');
    assert.throws(() => applyAssistantProposal(result.document, {
        proposalVersion: 1, operations: [{ kind: 'updateParameter', parameterRef: result.temporaryReferences.gain, value: 2 }]
    }), /does not exist/);
});

test('a fitted value can be applied to a shared parameter by its id', () => {
    const document = {
        ...emptyProject(),
        sharedParameters: [{ id: 50, name: 'Shared gain', symbol: 'gain', value: 1, mode: 'constant', tuning: { minimum: 0, maximum: 10 } }],
        nodes: [{ id: 1, name: 'Node', states: [{ id: 2, symbol: 'level', initialValue: 0 }], sourceTerms: [] }]
    };
    const result = applyAssistantProposal(document, { proposalVersion: 1, operations: [{ kind: 'updateParameter', parameterRef: 50, value: 3 }] });
    assert.equal(result.document.sharedParameters[0].value, 3);
    assert.deepEqual(result.document.sharedParameters[0].tuning, { minimum: 0, maximum: 10 }, 'Fitting keeps the bounds.');
    assert.equal(document.sharedParameters[0].value, 1, 'The input document must not be mutated.');
});

// A heat exchanger's worth of nodes in a chain: Hot inlet, Hot segment 1..n, Battery, each with a temperature state.
function chainSummary(count) {
    const names = ['Hot inlet', ...Array.from({ length: count }, (_, index) => `Hot segment ${index + 1}`), 'Battery module'];
    const nodes = names.map((name, index) => ({
        id: index * 10 + 1, name, type: name.startsWith('Hot segment') ? 'Water segment' : 'Boundary', enabled: true,
        states: [{ id: index * 10 + 2, name: 'Temperature', symbol: 'temperature', initialValue: 290, unit: 'K' }]
    }));
    const edges = nodes.slice(1).map((node, index) => ({
        id: 1000 + index, name: `Flow into ${node.name}`, sourceNodeId: nodes[index].id, targetNodeId: node.id, directionality: 'directed', enabled: true
    }));
    return { format: 'konjugate', version: 1, units: 'SI', nodes, edges };
}

test('a model under the budget is described whole, as it was', () => {
    const summary = chainSummary(3);
    assert.equal(focusAssistantSummary(summary, { request: 'Make hot segment 2 longer.', budget: 100_000 }), summary);
});

test('a large model is described in full only where the request names it, and next to it', () => {
    const summary = chainSummary(40);
    const focused = focusAssistantSummary(summary, { request: 'Make hot segment 3 twice as long.', budget: 8000 });
    assert.ok(JSON.stringify(focused).length <= 8000);
    const inFull = focused.nodes.filter((node) => node.states).map((node) => node.name);
    assert.deepEqual(inFull, ['Hot segment 2', 'Hot segment 3', 'Hot segment 4']);
    // Every node still listed, by id and name, so the model can refer to any of them.
    assert.equal(focused.nodes.length, summary.nodes.length);
    assert.ok(focused.nodes.every((node) => typeof node.id === 'number' && node.name));
    assert.deepEqual(focused.abridged.nodesInFull, 3);
    assert.equal(focused.abridged.nodes, 42);
    assert.match(focused.abridged.note, /ask a clarification/);
});

test('the components and FMUs offered take their room first, so the whole request stays within the budget', () => {
    const summary = chainSummary(40);
    const components = Array.from({ length: 20 }, (_, index) => ({ id: `library:component${index}`, name: `Component ${index}`, description: 'A component the person keeps in My library, with a few ports.', ports: [{ name: 'heat', unit: 'W', direction: 'in' }] }));
    const request = 'Make hot segment 3 twice as long.';
    const alone = focusAssistantSummary(summary, { request, budget: 8000 });
    assert.ok(JSON.stringify({ ...alone, components }).length > 8000, 'the case: the model alone fits, with the components it would not');
    const context = focusAssistantContext(summary, { components, fmus: [], writeInCpp: null }, { request, budget: 8000 });
    assert.ok(JSON.stringify(context).length <= 8000, `${JSON.stringify(context).length} characters`);
    assert.deepEqual(context.components, components, 'the components go whole');
    assert.ok(!('fmus' in context) && !('writeInCpp' in context), 'nothing empty is sent');
    assert.ok(context.nodes.find((node) => node.name === 'Hot segment 3').states, 'the named node is still described in full');
    assert.deepEqual(focusAssistantContext(chainSummary(3), {}, { request, budget: 100_000 }), chainSummary(3), 'a small model with nothing offered goes as it is');
});

test('a distinctive word of a name, the canvas selection and a referred proposal each bring a node into focus', () => {
    const summary = chainSummary(40);
    const byWord = focusAssistantSummary(summary, { request: 'Cool the battery.', budget: 8000 });
    assert.ok(byWord.nodes.find((node) => node.name === 'Battery module').states, 'A word only one node has did not name it.');
    // "segment" is in forty names: it names none of them alone.
    const common = focusAssistantSummary(summary, { request: 'Add a segment.', budget: 8000 });
    assert.equal(common.abridged.nodesInFull, 0);
    const selected = focusAssistantSummary(summary, { request: 'Double this one.', selectedIds: [summary.nodes[20].id], budget: 8000 });
    assert.ok(selected.nodes[20].states);
    const referred = focusAssistantSummary(summary, { request: 'Do that again.', referenceIds: [summary.nodes[30].states[0].id], budget: 8000 });
    assert.ok(referred.nodes[30].states, 'A state the referred proposal touched did not bring its node into focus.');
});

test('a request about much of a large model falls back to listing it briefly, within the budget', () => {
    const summary = chainSummary(120);
    const focused = focusAssistantSummary(summary, { request: 'Insulate every water segment.', budget: 6000 });
    assert.ok(JSON.stringify(focused).length <= 6000, `${JSON.stringify(focused).length} characters`);
    assert.equal(focused.abridged.nodesInFull, 0);
    assert.ok(focused.abridged.relationshipsLeftOut > 0);
});

test('the model is described with its Updates, as the engine reads them: each Update state, its node\'s settling, and a relationship\'s several equations', () => {
    const nodes = (kinds) => [
        { id: 1, name: 'Counter', states: [{ id: 2, name: 'Count', symbol: 'n', initialValue: 0, unit: '', ...(kinds ? { kind: 'update' } : {}) }, { id: 3, name: 'Level', symbol: 'level', initialValue: 1, unit: 'm', ...(kinds ? { kind: 'rate' } : {}) }],
            ...(kinds ? { updates: 'settle', updatesLimit: 50 } : {}),
            sourceTerms: [{ id: 4, state: 'n', expression: '\\mathrm{n} + 1', setsValue: true }] },
        { id: 5, name: 'Junction', states: [{ id: 6, name: 'Voltage', symbol: 'v', initialValue: 0, unit: 'V' }, { id: 7, name: 'Current', symbol: 'i', initialValue: 0, unit: 'A' }] }
    ];
    const edges = [{ id: 8, name: 'Split', source: { nodeId: 1 }, target: { nodeId: 5 }, directionality: 'directed', equation: '',
        equationModel: { bindings: [], definitions: [{ symbol: 'g', latex: '2' }], outputs: [
            { role: 'target', stateId: 6, latex: '\\mathrm{g} \\cdot \\mathrm{sourceN}', setsValue: true },
            { role: 'target', stateId: 7, latex: '\\mathrm{sourceN}', setsValue: true }] } }];
    const project = (kinds) => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: nodes(kinds), edges });

    // A file that says no kinds: the setsValue term and the relationship's equations make Updates, and every node settles.
    const legacy = summarizeDocumentForAssistant(project(false));
    assert.deepEqual(legacy.nodes[0].states.map((state) => state.kind), ['update', undefined]);
    assert.equal(legacy.nodes[0].updates, 'settle');
    assert.deepEqual(legacy.nodes[1].states.map((state) => state.kind), ['update', 'update']);
    assert.deepEqual(legacy.edges[0].equations, [{ outputStateId: 6, equation: '\\mathrm{g} \\cdot \\mathrm{sourceN}' }, { outputStateId: 7, equation: '\\mathrm{sourceN}' }]);
    assert.deepEqual(legacy.edges[0].definitions, [{ symbol: 'g', equation: '2' }]);
    assert.equal(legacy.edges[0].equation, undefined);
    assert.equal(legacy.edges[0].outputStateId, undefined);

    // A file that says kinds: the node's own setting, its limit, and once per step where a node says nothing.
    const explicit = summarizeDocumentForAssistant(project(true));
    assert.equal(explicit.nodes[0].updates, 'settle');
    assert.equal(explicit.nodes[0].updatesLimit, 50);
    assert.equal(explicit.nodes[1].updates, 'oncePerStep');
    // A node with no Update says nothing about them.
    const plain = summarizeDocumentForAssistant({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [{ id: 1, name: 'Tank', states: [{ id: 2, name: 'Level', symbol: 'level', initialValue: 1, unit: 'm' }] }], edges: [] });
    assert.deepEqual(Object.keys(plain.nodes[0]).sort(), ['enabled', 'id', 'name', 'states', 'type']);
    assert.equal(plain.nodes[0].states[0].kind, undefined);
});

test('a counter is built as an Update: its state says its kind, and its term sets its value from the step before', () => {
    const { document, changes } = applyAssistantProposal(emptyProject(), {
        proposalVersion: 1,
        operations: [
            { kind: 'addNode', ref: 'counter', name: 'Counter' },
            { kind: 'addState', ref: 'count', nodeRef: 'counter', name: 'Count', symbol: 'n', initialValue: 0, stateKind: 'update' },
            { kind: 'addSourceTerm', ref: 'tick', nodeRef: 'counter', outputStateRef: 'count', latex: '\\mathrm{n} + 1', setsValue: true },
            { kind: 'updateNode', nodeRef: 'counter', updates: 'settle', updatesLimit: 20 }
        ]
    }, { idFactory: idFactory() });
    const [node] = document.nodes;
    assert.equal(node.states[0].kind, 'update');
    assert.equal(node.sourceTerms[0].setsValue, true);
    assert.equal(node.updates, 'settle');
    assert.equal(node.updatesLimit, 20);
    // An empty model says no kinds and holds nothing to convert, so the conversion has nothing to say beyond its line.
    assert.equal(changes[0].kind, 'sayKinds');
});

test('saying a kind in a model that says none first makes it say every kind as it runs now, so nothing else changes', () => {
    const legacy = {
        ...emptyProject(),
        nodes: [
            { id: 1, name: 'Meter', states: [{ id: 2, name: 'Reading', symbol: 'r', initialValue: 0, unit: '' }, { id: 3, name: 'Level', symbol: 'level', initialValue: 1, unit: 'm' }],
                sourceTerms: [{ id: 4, state: 'r', expression: '\\mathrm{level}', setsValue: true }] },
            { id: 5, name: 'Tank', states: [{ id: 6, name: 'Volume', symbol: 'v', initialValue: 1, unit: 'm^3' }], sourceTerms: [] }
        ]
    };
    const { document, changes } = applyAssistantProposal(legacy, {
        proposalVersion: 1, operations: [{ kind: 'addState', ref: 'total', nodeRef: 5, name: 'Total', symbol: 'total', initialValue: 0, stateKind: 'update' }]
    }, { idFactory: () => 7 });
    assert.equal(changes[0].kind, 'sayKinds');
    assert.equal(changes.length, 2);
    // What was an Update by its setsValue term says so, and its node keeps settling, as every node of the older file did.
    assert.deepEqual(document.nodes[0].states.map((state) => state.kind), ['update', 'rate']);
    assert.equal(document.nodes[0].updates, 'settle');
    assert.equal(document.nodes[0].sourceTerms[0].setsValue, undefined);
    assert.deepEqual(document.nodes[1].states.map((state) => state.kind), ['rate', 'update']);
    // The original is left as it was.
    assert.equal(legacy.nodes[0].states[0].kind, undefined);

    // A proposal that says no kind leaves an older file as it is.
    const plain = applyAssistantProposal(legacy, { proposalVersion: 1, operations: [{ kind: 'updateState', stateRef: 6, initialValue: 2 }] });
    assert.equal(plain.document.nodes[0].states[0].kind, undefined);
    assert.ok(!plain.changes.some((change) => change.kind === 'sayKinds'));
});

test('updateState changes a state\'s kind, and kinds and settling refuse values they do not have', () => {
    const project = { ...emptyProject(), nodes: [{ id: 1, name: 'A', states: [{ id: 2, name: 'x', symbol: 'x', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] }] };
    const { document, changes } = applyAssistantProposal(project, { proposalVersion: 1, operations: [{ kind: 'updateState', stateRef: 2, stateKind: 'update' }] });
    assert.equal(document.nodes[0].states[0].kind, 'update');
    assert.deepEqual(changes[0].fields, [{ field: 'kind', before: 'rate', after: 'update' }]);
    for (const operation of [
        { kind: 'updateState', stateRef: 2, stateKind: 'algebraic' },
        { kind: 'addState', ref: 'y', nodeRef: 1, name: 'y', symbol: 'y', initialValue: 0, stateKind: 'Update' },
        { kind: 'updateNode', nodeRef: 1, updates: 'always' },
        { kind: 'updateNode', nodeRef: 1, updatesLimit: 0 },
        { kind: 'updateNode', nodeRef: 1, updatesLimit: 2.5 }
    ]) {
        assert.throws(() => applyAssistantProposal(project, { proposalVersion: 1, operations: [operation] }, { idFactory: () => 9 }), AssistantProposalError, JSON.stringify(operation));
    }
});

test('a source term declares parameters of its own, which its equation reads, and one shared value can drive several equations', () => {
    const { document, changes } = applyAssistantProposal(emptyProject(), {
        proposalVersion: 1,
        operations: [
            { kind: 'addSharedParameter', ref: 'ambient', name: 'Ambient temperature', symbol: 'ambient', value: 293, unit: 'K', mode: 'live' },
            { kind: 'addNode', ref: 'room', name: 'Room' },
            { kind: 'addState', ref: 'temperature', nodeRef: 'room', name: 'Temperature', symbol: 'temperature', initialValue: 300, unit: 'K' },
            { kind: 'addSourceTerm', ref: 'loss', nodeRef: 'room', outputStateRef: 'temperature', latex: '-\\mathrm{k} \\cdot (\\mathrm{temperature} - \\mathrm{outside})',
                parameters: [{ name: 'Loss rate', symbol: 'k', value: 0.01, unit: '1/s' }, { ref: 'outside', name: 'Outside', symbol: 'outside', value: 0, sharedParameterRef: 'ambient' }] },
            { kind: 'addNode', ref: 'wall', name: 'Wall' },
            { kind: 'addState', ref: 'wallTemperature', nodeRef: 'wall', name: 'Temperature', symbol: 'temperature', initialValue: 295, unit: 'K' },
            { kind: 'addEdge', ref: 'contact', name: 'Contact', sourceNodeRef: 'room', targetNodeRef: 'wall' },
            { kind: 'addParameter', ref: 'edgeAmbient', edgeRef: 'contact', name: 'Ambient', symbol: 'ambient', value: 1, sharedParameterRef: 'ambient' },
            { kind: 'setEdgeEquation', edgeRef: 'contact', outputStateRef: 'wallTemperature', latex: '\\mathrm{ambient} - \\mathrm{targetTemperature}' }
        ]
    }, { idFactory: idFactory() });
    const [shared] = document.sharedParameters;
    assert.equal(shared.mode, 'live');
    const term = document.nodes[0].sourceTerms[0];
    assert.deepEqual(term.parameters.map((parameter) => parameter.symbol), ['k', 'outside']);
    assert.ok(term.expressionModel.bindings.some((binding) => binding.kind === 'parameter' && binding.symbol === 'k'));
    // A linked parameter takes the shared value and mode, and says which it follows.
    assert.equal(term.parameters[1].sharedParameterId, shared.id);
    assert.equal(term.parameters[1].value, 293);
    assert.equal(term.parameters[1].mode, 'live');
    assert.equal(document.edges[0].parameters[0].sharedParameterId, shared.id);
    assert.equal(changes[0].kind, 'addSharedParameter');
    // The summary says which parameter follows which shared one, so a change goes to the shared one.
    assert.equal(summarizeDocumentForAssistant(document).nodes[0].sourceTerms[0].parameters[1].sharedParameterId, shared.id);

    // Changing a linked parameter's value is refused; changing the shared one is the way.
    assert.throws(() => applyAssistantProposal(document, { proposalVersion: 1, operations: [{ kind: 'updateParameter', parameterRef: term.parameters[1].id, value: 280 }] }),
        (error) => error instanceof AssistantProposalError && /shared parameter/.test(error.message));
    assert.equal(applyAssistantProposal(document, { proposalVersion: 1, operations: [{ kind: 'updateParameter', parameterRef: shared.id, value: 280 }] }).document.sharedParameters[0].value, 280);

    // Removing the shared parameter leaves each linked parameter with the value it had, as its own.
    const removed = applyAssistantProposal(document, { proposalVersion: 1, operations: [{ kind: 'removeEntity', entityRef: shared.id }] }).document;
    assert.deepEqual(removed.sharedParameters, []);
    const kept = removed.nodes[0].sourceTerms[0].parameters[1];
    assert.equal(kept.sharedParameterId, undefined);
    assert.equal(kept.value, 293);
    assert.equal(removed.edges[0].parameters[0].sharedParameterId, undefined);

    // sharedParameterRef must name a shared parameter.
    assert.throws(() => applyAssistantProposal(document, { proposalVersion: 1, operations: [{ kind: 'addParameter', ref: 'x', edgeRef: document.edges[0].id, name: 'X', symbol: 'x', value: 1, sharedParameterRef: term.parameters[0].id }] }, { idFactory: () => 500 }),
        (error) => error instanceof AssistantProposalError && /not a shared parameter/.test(error.message));
});

test('removing a state removes every term that writes it, a program\'s too', () => {
    const project = {
        ...emptyProject(),
        nodes: [{ id: 1, name: 'A', states: [{ id: 2, name: 'x', symbol: 'x', initialValue: 0, unit: '' }, { id: 3, name: 'y', symbol: 'y', initialValue: 0, unit: '' }],
            sourceTerms: [
                { id: 4, state: 'x', expression: '', implementation: { kind: 'python', source: 'pass', bindings: [], output: { key: 'output', stateId: 2 } } },
                { id: 5, state: 'x', expression: '1', expressionModel: { latex: '1', bindings: [], output: { stateId: 2 }, mathJson: 1 } },
                { id: 6, state: 'y', expression: '2', expressionModel: { latex: '2', bindings: [], output: { stateId: 3 }, mathJson: 2 } }] }]
    };
    const { document } = applyAssistantProposal(project, { proposalVersion: 1, operations: [{ kind: 'removeEntity', entityRef: 2 }] });
    assert.deepEqual(document.nodes[0].sourceTerms.map((term) => term.id), [6]);
});

test('setEdgeEquation will not replace a relationship\'s several equations with one', () => {
    const project = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [],
        nodes: [{ id: 1, name: 'A', states: [{ id: 2, name: 'x', symbol: 'x', initialValue: 0, unit: '' }], sourceTerms: [] },
            { id: 3, name: 'B', states: [{ id: 4, name: 'y', symbol: 'y', initialValue: 0, unit: '' }, { id: 5, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [] }],
        edges: [{ id: 6, name: 'Both', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 }, directionality: 'directed', equation: '', parameters: [],
            equationModel: { bindings: [], outputs: [{ role: 'target', stateId: 4, latex: '\\mathrm{sourceX}', setsValue: true }, { role: 'target', stateId: 5, latex: '2', setsValue: true }] } }]
    };
    assert.throws(() => applyAssistantProposal(project, { proposalVersion: 1, operations: [{ kind: 'setEdgeEquation', edgeRef: 6, outputStateRef: 4, latex: '\\mathrm{sourceX}' }] }),
        (error) => error instanceof AssistantProposalError && /several states/.test(error.message));
});

test('the model is described with each relationship\'s equation, output and parameters, each node\'s source terms, and the shared parameters; a program is named, not sent', () => {
    const summary = summarizeDocumentForAssistant({
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [
            { id: 1, name: 'Battery', type: 'Battery', states: [{ id: 2, name: 'Temperature', symbol: 'temperature', initialValue: 300, unit: 'K' }],
                sourceTerms: [{ id: 3, state: 'temperature', expression: '5', parameters: [{ id: 4, name: 'Heating', symbol: 'heating', value: 5, unit: 'W', mode: 'constant' }] }] },
            { id: 5, name: 'Air', type: 'Air', states: [{ id: 6, name: 'Temperature', symbol: 'temperature', initialValue: 290, unit: 'K' }],
                sourceTerms: [{ id: 7, state: 'temperature', expression: '', implementation: { kind: 'python', source: 'secret()' } }] }
        ],
        edges: [{ id: 8, name: 'Convection', source: { nodeId: 1 }, target: { nodeId: 5 }, directionality: 'directed', equation: `\\mathrm{h}\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})${'x'.repeat(700)}`,
            equationModel: { output: { stateId: 6 } }, parameters: [{ id: 9, name: 'Coefficient', symbol: 'h', value: 8, unit: 'W/K', mode: 'live' }] }],
        sharedParameters: [{ id: 10, name: 'Ambient', symbol: 'ambient', value: 293, unit: 'K' }]
    });
    assert.deepEqual(summary.nodes[0].sourceTerms, [{ id: 3, state: 'temperature', equation: '5', parameters: [{ id: 4, name: 'Heating', symbol: 'heating', value: 5, unit: 'W' }] }]);
    assert.deepEqual(summary.nodes[1].sourceTerms, [{ id: 7, state: 'temperature', program: { language: 'python', lines: 1, outputs: [] } }]);
    assert.ok(!JSON.stringify(summary).includes('secret()'), 'A program\'s source was sent.');
    const [edge] = summary.edges;
    assert.equal(edge.outputStateId, 6);
    assert.deepEqual(edge.parameters, [{ id: 9, name: 'Coefficient', symbol: 'h', value: 8, unit: 'W/K', mode: 'live' }]);
    assert.match(edge.equation, /… \(cut\)$/);
    assert.ok(edge.equation.length < 700);
    assert.deepEqual(summary.sharedParameters, [{ id: 10, name: 'Ambient', symbol: 'ambient', value: 293, unit: 'K' }]);
});
