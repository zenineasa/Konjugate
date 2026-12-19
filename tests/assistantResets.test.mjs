/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant's resets and additive kicks (docs/proposals/assistantDriftCheck.md, stage 1): addReset and updateReset make the resets the
// canvas makes (src/resets.mjs), a node's and a relationship's, keep `requires` as the canvas does, are refused with a reason the model
// can act on, go with what they set or read when that is removed, are in the model context, and survive the canvas's codec and the
// project file unchanged.

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssistantProposal, AssistantProposalError, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { nodeFromDocument, nodeToDocument, relationshipFromDocument, relationshipToDocument } from '../src/modelCodec.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { resetFromFields } from '../src/resets.mjs';

const apply = (document, ...operations) => applyAssistantProposal(document, { proposalVersion: 1, operations });

// A falling ball, and two neurons with no relationship yet, built by the assistant's own operations.
const ball = () => apply({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] },
    { kind: 'addNode', ref: 'ball', name: 'Ball' },
    { kind: 'addState', ref: 'h', nodeRef: 'ball', name: 'Height', symbol: 'height', initialValue: 2, unit: 'm' },
    { kind: 'addState', ref: 'v', nodeRef: 'ball', name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' },
    { kind: 'addSourceTerm', ref: 'fall', nodeRef: 'ball', outputStateRef: 'h', latex: '\\mathrm{velocity}' },
    { kind: 'addSourceTerm', ref: 'pull', nodeRef: 'ball', outputStateRef: 'v', latex: '-\\mathrm{gravity}', parameters: [{ name: 'Gravity', symbol: 'gravity', value: 9.81 }] }
).document;
const neurons = () => apply({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] },
    { kind: 'addNode', ref: 'a', name: 'Neuron A' },
    { kind: 'addState', ref: 'va', nodeRef: 'a', name: 'Voltage', symbol: 'voltage', initialValue: 0 },
    { kind: 'addNode', ref: 'b', name: 'Neuron B' },
    { kind: 'addState', ref: 'vb', nodeRef: 'b', name: 'Voltage', symbol: 'voltage', initialValue: 0 },
    { kind: 'addState', ref: 'fb', nodeRef: 'b', name: 'Filtered', symbol: 'filtered', initialValue: 0, stateKind: 'update' },
    { kind: 'addSourceTerm', ref: 'filter', nodeRef: 'b', outputStateRef: 'fb', setsValue: true, latex: '0.9 \\cdot \\mathrm{filtered}' }
).document;
const stateOf = (document, nodeName, symbol) => document.nodes.find((node) => node.name === nodeName).states.find((state) => state.symbol === symbol);
const bounce = (document) => apply(document, {
    kind: 'addReset', ref: 'bounce', stateRef: stateOf(document, 'Ball', 'velocity').id, when: '\\mathrm{height} < 0', value: '-\\mathrm{restitution} \\cdot \\mathrm{velocity}',
    parameters: [{ name: 'Restitution', symbol: 'restitution', value: 0.8 }]
});
const coupled = (document) => apply(document,
    { kind: 'addEdge', ref: 'synapse', name: 'Synapse', sourceNodeRef: document.nodes[0].id, targetNodeRef: document.nodes[1].id, directionality: 'directed' },
    { kind: 'addReset', ref: 'fire', stateRef: stateOf(document, 'Neuron A', 'voltage').id, when: '\\mathrm{voltage} \\nearrow 1', value: '0' },
    { kind: 'addReset', ref: 'kick', edgeRef: 'synapse', stateRef: stateOf(document, 'Neuron B', 'voltage').id, when: '\\mathrm{sourceVoltage} \\nearrow 1',
        value: '\\mathrm{targetVoltage} + \\mathrm{weight}', parameters: [{ name: 'Weight', symbol: 'weight', value: 0.2 }] }
);

test('a node\'s reset is the one the canvas writes, and the file then requires resets', () => {
    const before = ball();
    const { document, changes, temporaryReferences } = bounce(before);
    const [node] = document.nodes;
    assert.equal(node.resets.length, 1);
    const [reset] = node.resets;
    assert.equal(reset.id, temporaryReferences.bounce);
    assert.equal(reset.stateId, stateOf(document, 'Ball', 'velocity').id);
    assert.deepEqual(reset.when.mathJson, ['Less', 'height', 0]);
    assert.deepEqual(reset.parameters.map((parameter) => [parameter.symbol, parameter.value]), [['restitution', 0.8]]);
    // What the canvas makes of the same fields.
    assert.deepEqual(resetFromFields(node, reset), reset);
    assert.deepEqual(document.requires, ['resets']);
    assert.equal(before.requires, undefined, 'the model it started from is untouched');
    assert.equal(changes[0].label, 'Add a reset of velocity to “Ball”');
});

test('a relationship\'s reset sets one end, reads both in its equation\'s names, and a crossing adds resetCrossings', () => {
    const { document } = coupled(neurons());
    const synapse = document.edges[0];
    const [kick] = synapse.resets;
    assert.equal(kick.role, 'target');
    assert.equal(kick.stateId, stateOf(document, 'Neuron B', 'voltage').id);
    assert.deepEqual(kick.when.mathJson, ['RisesThrough', 'sourceVoltage', 1]);
    assert.deepEqual(synapse.parameters.map((parameter) => parameter.symbol), ['weight'], 'its parameters go to the relationship');
    assert.deepEqual(document.requires, ['resets', 'resetCrossings']);
    assert.equal(document.nodes[0].resets.length, 1);
});

test('the model context lists resets, and says which add', () => {
    const summary = summarizeDocumentForAssistant(coupled(neurons()).document);
    assert.deepEqual(summary.nodes[0].resets.map(({ state, when, value, adds }) => ({ state, when, value, adds })), [{ state: 'voltage', when: '\\mathrm{voltage} \\nearrow 1', value: '0', adds: undefined }]);
    const [kick] = summary.edges[0].resets;
    assert.equal(kick.role, 'target');
    assert.equal(kick.adds, true);
    assert.equal(typeof kick.id, 'number');
    const ballSummary = summarizeDocumentForAssistant(bounce(ball()).document);
    assert.deepEqual(ballSummary.nodes[0].resets[0].parameters.map((parameter) => parameter.value), [0.8]);
});

test('a reset is refused with the reason, before anything changes', () => {
    const document = neurons();
    const refused = (operation, pattern) => assert.throws(() => apply(document, { kind: 'addReset', ref: 'r', ...operation }), (error) => error instanceof AssistantProposalError && pattern.test(error.message));
    const voltageA = stateOf(document, 'Neuron A', 'voltage').id;
    refused({ stateRef: stateOf(document, 'Neuron B', 'filtered').id, when: '\\mathrm{voltage} > 1', value: '0' }, /filtered is an Update/);
    refused({ stateRef: voltageA, when: '\\mathrm{voltage} = 1', value: '0' }, /^Operation 1: when: /);
    refused({ stateRef: voltageA, when: '\\mathrm{voltage} > 1', value: '\\mathrm{nowhere}' }, /^Operation 1: value: /);
    refused({ stateRef: voltageA, when: '\\mathrm{voltage} \\nearrow 1 \\lor \\mathrm{voltage} \\searrow 0', value: '0' }, /^Operation 1: when: /);
    const linked = apply(document, { kind: 'addNode', ref: 'c', name: 'Neuron C' }, { kind: 'addState', ref: 'vc', nodeRef: 'c', name: 'Voltage', symbol: 'voltage', initialValue: 0 },
        { kind: 'addEdge', ref: 'e', name: 'A to C', sourceNodeRef: document.nodes[0].id, targetNodeRef: 'c' });
    const edge = linked.document.edges[0];
    assert.throws(() => apply(linked.document, { kind: 'addReset', ref: 'r', edgeRef: edge.id, stateRef: stateOf(linked.document, 'Neuron B', 'voltage').id, when: '\\mathrm{sourceVoltage} > 1', value: '0' }),
        /sets a state of one of its two nodes/);
    const programmed = structuredClone(document);
    programmed.nodes[0].implementation = { kind: 'cpp', providerApiVersion: 2, source: '', bindings: [] };
    assert.throws(() => apply(programmed, { kind: 'addReset', ref: 'r', stateRef: voltageA, when: '\\mathrm{voltage} > 1', value: '0' }), /“Neuron A” is given by a program/);
});

test('updateReset rewrites its condition or value; one that changes nothing is refused', () => {
    const { document } = bounce(ball());
    const resetId = document.nodes[0].resets[0].id;
    const raised = apply(document, { kind: 'updateReset', resetRef: resetId, when: '\\mathrm{height} < 0.5' }).document;
    assert.deepEqual(raised.nodes[0].resets[0].when.mathJson, ['Less', 'height', 0.5]);
    assert.equal(raised.nodes[0].resets[0].value.latex, '-\\mathrm{restitution} \\cdot \\mathrm{velocity}');
    assert.throws(() => apply(document, { kind: 'updateReset', resetRef: resetId, when: '\\mathrm{height} < 0' }), /updateReset must change at least one field/);
    const coupledModel = coupled(neurons()).document;
    const kick = coupledModel.edges[0].resets[0];
    const doubled = apply(coupledModel, { kind: 'updateReset', resetRef: kick.id, value: '\\mathrm{targetVoltage} + 2 \\cdot \\mathrm{weight}' }).document;
    assert.equal(doubled.edges[0].resets[0].role, 'target');
    assert.deepEqual(doubled.edges[0].resets[0].value.mathJson, ['Add', 'targetVoltage', ['Multiply', 2, 'weight']]);
    // A reset's own parameter is changed as any other parameter is.
    const parameterId = document.nodes[0].resets[0].parameters[0].id;
    assert.equal(apply(document, { kind: 'updateParameter', parameterRef: parameterId, value: 0.6 }).document.nodes[0].resets[0].parameters[0].value, 0.6);
});

test('a reset goes with what it sets or reads, and the last one takes requires with it', () => {
    const { document } = coupled(neurons());
    const kick = document.edges[0].resets[0];
    const fire = document.nodes[0].resets[0];
    const withoutKick = apply(document, { kind: 'removeEntity', entityRef: kick.id }).document;
    assert.equal(withoutKick.edges[0].resets, undefined);
    assert.deepEqual(withoutKick.requires, ['resets', 'resetCrossings']);
    const withoutEither = apply(withoutKick, { kind: 'removeEntity', entityRef: fire.id }).document;
    assert.equal(withoutEither.nodes[0].resets, undefined);
    assert.equal(withoutEither.requires, undefined);
    // Removing Neuron A's voltage takes its own reset and the synapse's, which reads it.
    const withoutVoltage = apply(document, { kind: 'removeEntity', entityRef: stateOf(document, 'Neuron A', 'voltage').id }).document;
    assert.equal(withoutVoltage.nodes[0].resets, undefined);
    assert.equal(withoutVoltage.edges[0].resets, undefined);
    assert.equal(withoutVoltage.requires, undefined);
    // Removing the relationship takes its resets; a reset's parameter taken away leaves it unread, for validation to name.
    assert.deepEqual(apply(document, { kind: 'removeEntity', entityRef: document.edges[0].id }).document.requires, ['resets', 'resetCrossings']);
    const bounced = bounce(ball()).document;
    const unread = apply(bounced, { kind: 'removeEntity', entityRef: bounced.nodes[0].resets[0].parameters[0].id }).document.nodes[0].resets[0];
    assert.deepEqual(unread.parameters, []);
    assert.equal(unread.value.mathJson, null);
});

test('a new id comes after every id the model holds, a reset\'s included', () => {
    const { document } = bounce(ball());
    const resetParameterId = document.nodes[0].resets[0].parameters[0].id;
    const largest = Math.max(document.nodes[0].resets[0].id, resetParameterId);
    const { document: grown } = apply(document, { kind: 'addNode', ref: 'floor', name: 'Floor' });
    assert.ok(grown.nodes[1].id > largest, `${grown.nodes[1].id} must come after ${largest}`);
    // A file whose largest id is a reset's, as the canvas may save one.
    const saved = structuredClone(document);
    saved.nodes[0].resets[0].id = 500;
    assert.ok(apply(saved, { kind: 'addNode', ref: 'floor', name: 'Floor' }).document.nodes[1].id > 500);
});

// The canvas's codec with stand-ins that change nothing (as tests/modelCodec.test.mjs has them), and the project file.
const context = {
    geometryFromDocument: (mesh) => ({ mesh }), serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999, sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};

test('what the assistant made survives the canvas and the file unchanged', async () => {
    for (const document of [bounce(ball()).document, coupled(neurons()).document]) {
        for (const node of document.nodes) assert.deepEqual(nodeToDocument(nodeFromDocument(node, context), context).resets, node.resets);
        for (const edge of document.edges) assert.deepEqual(relationshipToDocument(relationshipFromDocument(edge), context).resets, edge.resets);
        const text = `${JSON.stringify(document, null, 4)}\n`;
        const { content } = await decodeProjectBundle(await encodeProjectFile(text));
        // As written: a position's −0 is written 0.
        assert.deepEqual(JSON.parse(content), JSON.parse(text));
        // Opened again and changed by the assistant: still what it was, but for the change.
        const reopened = JSON.parse(content);
        const resetId = (reopened.nodes[0].resets ?? [])[0].id;
        const changed = apply(reopened, { kind: 'updateReset', resetRef: resetId, value: '0.5' }).document;
        assert.deepEqual({ ...changed, nodes: changed.nodes.map((node, index) => (index ? node : { ...node, resets: node.resets.slice(1) })) },
            { ...reopened, nodes: reopened.nodes.map((node, index) => (index ? node : { ...node, resets: node.resets.slice(1) })) });
    }
});

test('a relationship moved to another node loses its resets, as it loses its equation', () => {
    const { document } = coupled(neurons());
    const moved = apply(document, { kind: 'addNode', ref: 'c', name: 'Neuron C' }, { kind: 'addState', ref: 'vc', nodeRef: 'c', name: 'Voltage', symbol: 'voltage', initialValue: 0 },
        { kind: 'updateEdge', edgeRef: document.edges[0].id, targetNodeRef: 'c' }).document;
    assert.equal(moved.edges[0].resets, undefined);
    assert.deepEqual(moved.requires, ['resets', 'resetCrossings'], 'Neuron A\'s own reset is still there');
    // Its name changed only: its resets stay.
    assert.equal(apply(document, { kind: 'updateEdge', edgeRef: document.edges[0].id, name: 'Excitatory synapse' }).document.edges[0].resets.length, 1);
});

test('a state with a reset cannot be made an Update', () => {
    const { document } = bounce(ball());
    const velocity = stateOf(document, 'Ball', 'velocity').id;
    assert.throws(() => apply(document, { kind: 'updateState', stateRef: velocity, stateKind: 'update' }), /velocity has a reset, and only a Rate state may be reset/);
    // A file that says no kinds: a term setting its value would make it one.
    assert.throws(() => apply(document, { kind: 'addSourceTerm', ref: 'set', nodeRef: document.nodes[0].id, outputStateRef: velocity, setsValue: true, latex: '0' }), /velocity has a reset/);
    const coupledModel = coupled(neurons()).document;
    assert.throws(() => apply(coupledModel, { kind: 'updateState', stateRef: stateOf(coupledModel, 'Neuron B', 'voltage').id, stateKind: 'update' }), /voltage has a reset/,
        'a relationship\'s reset counts too');
});

test('updateReset may give its new text new parameters, and a parameter it added is changed in the same proposal', () => {
    const { document } = bounce(ball());
    const resetId = document.nodes[0].resets[0].id;
    const { document: damped, temporaryReferences } = apply(document,
        { kind: 'updateReset', resetRef: resetId, value: '-\\mathrm{restitution} \\cdot \\mathrm{velocity} \\cdot \\mathrm{damping}', parameters: [{ ref: 'damping', name: 'Damping', symbol: 'damping', value: 0.9 }] },
        { kind: 'updateParameter', parameterRef: 'damping', value: 0.95 });
    const [reset] = damped.nodes[0].resets;
    assert.deepEqual(reset.parameters.map((parameter) => [parameter.symbol, parameter.value]), [['restitution', 0.8], ['damping', 0.95]]);
    assert.equal(reset.parameters[1].id, temporaryReferences.damping);
    assert.ok(reset.bindings.some((binding) => binding.parameterId === temporaryReferences.damping));
    const coupledModel = coupled(neurons()).document;
    const kick = coupledModel.edges[0].resets[0];
    const scaled = apply(coupledModel, { kind: 'updateReset', resetRef: kick.id, value: '\\mathrm{targetVoltage} + \\mathrm{weight} \\cdot \\mathrm{gain}', parameters: [{ name: 'Gain', symbol: 'gain', value: 2 }] }).document;
    assert.deepEqual(scaled.edges[0].parameters.map((parameter) => parameter.symbol), ['weight', 'gain']);
    // A symbol it already has is refused, as in addReset.
    assert.throws(() => apply(document, { kind: 'updateReset', resetRef: resetId, value: '0', parameters: [{ name: 'Again', symbol: 'restitution', value: 1 }] }), /already contains the symbol/);
});

test('removing a node takes the resets of its relationships, and nothing of them stays addressable', () => {
    const { document } = coupled(neurons());
    const kick = document.edges[0].resets[0];
    const weight = document.edges[0].parameters[0];
    const without = apply(document, { kind: 'removeEntity', entityRef: document.nodes[1].id }).document;
    assert.equal(without.edges.length, 0);
    assert.deepEqual(without.requires, ['resets', 'resetCrossings'], 'Neuron A keeps its own reset');
    for (const id of [kick.id, weight.id]) assert.throws(() => apply(without, { kind: 'removeEntity', entityRef: id }), /does not exist/);
});
