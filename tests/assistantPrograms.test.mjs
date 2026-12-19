/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Relationship arrays, FMU nodes and programs, through the assistant (docs/proposals/assistantDriftCheck.md, stage 5): a relationship
// stored as one array with those like it, or written once for every pair of some nodes, and an array stored back as separate
// relationships, as the canvas does (src/relationshipArrays.mjs); a node made from an FMU of the person's library, as Add › FMU… makes
// one (fmiNodeFromPorts); and a program written for a node, a relationship or a source term, its ports bound as the code editor's Ports
// panel binds them. What the model is told of a refusal is English whatever language the app is in.

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssistantProposal, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { loadCatalog, localizedMessage, setLanguage } from '../src/i18n.mjs';
import { arrayMembers, expandMember, expandRelationshipArrays, fileFormOfHeld, heldRelationshipArrays } from '../src/relationshipArrays.mjs';
import { fmuStartValuesRequirement } from '../src/nodeProgram.mjs';

const apply = (document, operations, options) => applyAssistantProposal(document, { proposalVersion: 1, operations }, options);
const refused = (document, operations, pattern, options) => assert.throws(() => apply(document, operations, options), (error) => error.name === 'AssistantProposalError' && pattern.test(error.message));
const empty = () => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] });

// Four cells, each with a voltage, and a coupling from the first to the second.
const cells = () => apply(empty(), [
    ...[1, 2, 3, 4].flatMap((number) => [
        { kind: 'addNode', ref: `cell${number}`, name: `Cell ${number}`, position: [number * 4, 0, 0] },
        { kind: 'addState', ref: `v${number}`, nodeRef: `cell${number}`, name: 'Voltage', symbol: 'v', initialValue: number, unit: 'V' }
    ]),
    { kind: 'addEdge', ref: 'coupling', sourceNodeRef: 'cell1', targetNodeRef: 'cell2', name: 'Coupling' },
    { kind: 'addParameter', ref: 'g', edgeRef: 'coupling', name: 'Gain', symbol: 'g', value: 0.5, unit: '1/s' },
    { kind: 'setEdgeEquation', edgeRef: 'coupling', outputStateRef: 'v2', latex: '\\mathrm{g}\\cdot(\\mathrm{sourceV}-\\mathrm{targetV})' }
]).document;
const nodeId = (document, name) => document.nodes.find((node) => node.name === name).id;

test('a relationship written once for every pair of some nodes is one array in its place, each member the relationship between its pair', () => {
    const document = cells();
    const ids = ['Cell 1', 'Cell 2', 'Cell 3', 'Cell 4'].map((name) => nodeId(document, name));
    const edge = document.edges[0];
    const { document: after, changes } = apply(document, [{ kind: 'storeAsArray', ref: 'all', edgeRef: edge.id, nodeRefs: ids, name: 'Couplings' }, { kind: 'updateArrayParameter', arrayRef: 'all', symbol: 'g', value: 0.25 }]);
    assert.equal(after.edges.length, 0);
    const [record] = after.relationshipArrays;
    assert.deepEqual(record.members, { pattern: 'unorderedPairs', nodes: { list: ids } });
    assert.equal(changes[0].label, 'Store “Couplings” as one array of 6 relationships');
    const nodesById = new Map(after.nodes.map((node) => [node.id, node]));
    const members = [...arrayMembers(record)].map((member) => expandMember(record, member, nodesById));
    assert.deepEqual(members.map((member) => member.name), ['Couplings 1–2', 'Couplings 1–3', 'Couplings 1–4', 'Couplings 2–3', 'Couplings 2–4', 'Couplings 3–4']);
    // Each member reads and writes its own pair's voltages, with its own parameter, at the value given to every member.
    const last = members.at(-1);
    const cell3 = nodesById.get(ids[2]);
    const cell4 = nodesById.get(ids[3]);
    assert.deepEqual([last.source.stateId, last.target.stateId, last.equationModel.output.stateId], [cell3.states[0].id, cell4.states[0].id, cell4.states[0].id]);
    assert.equal(last.equationModel.latex, edge.equationModel.latex);
    assert.deepEqual(last.parameters.map((parameter) => [parameter.symbol, parameter.value]), [['g', 0.25]]);
    // Every id is its own, past what the model held, and the next thing made takes one after them.
    const allIds = [...after.nodes.flatMap((node) => [node.id, ...node.states.map((state) => state.id)]), record.id, ...members.flatMap((member) => [member.id, member.parameters[0].id])];
    assert.equal(new Set(allIds).size, allIds.length);
    const next = apply(after, [{ kind: 'addNode', ref: 'cell5', name: 'Cell 5' }]).document.nodes.at(-1).id;
    assert.ok(allIds.every((id) => id < next));
    // As the file keeps it, opened again, the same model.
    const fileForm = fileFormOfHeld(after);
    assert.deepEqual(fileForm.requires, ['relationshipArrays']);
    const { requires: unusedRequires, ...reopened } = heldRelationshipArrays(fileForm);
    assert.deepEqual(reopened, after);
    assert.equal(expandRelationshipArrays(after).edges.length, 6);
    // The summary says it as an array.
    const summary = summarizeDocumentForAssistant(after);
    assert.deepEqual(summary.relationshipArrays.map((item) => [item.name, item.pattern, item.nodes.length]), [['Couplings', 'unorderedPairs', 4]]);
});

test('every ordered pair, or a list of pairs; a relationship stored with those like it; and an array stored back as separate relationships', () => {
    const document = cells();
    const ids = ['Cell 1', 'Cell 2', 'Cell 3'].map((name) => nodeId(document, name));
    const edge = document.edges[0];
    const ordered = apply(document, [{ kind: 'storeAsArray', edgeRef: edge.id, nodeRefs: ids, pattern: 'orderedPairs' }]).document;
    assert.equal(expandRelationshipArrays(ordered).edges.length, 6);
    const listed = apply(document, [{ kind: 'storeAsArray', edgeRef: edge.id, pairs: [[ids[0], ids[1]], [ids[2], ids[0]]] }]).document;
    assert.deepEqual(listed.relationshipArrays[0].members, { pattern: 'pairs', pairs: [[ids[0], ids[1]], [ids[2], ids[0]]] });
    // Store as one array, as a relationship's menu does: it and every relationship like it.
    const two = apply(document, [
        { kind: 'addEdge', ref: 'again', sourceNodeRef: ids[1], targetNodeRef: ids[2], name: 'Coupling' },
        { kind: 'addParameter', edgeRef: 'again', name: 'Gain', symbol: 'g', value: 0.5, unit: '1/s' },
        { kind: 'setEdgeEquation', edgeRef: 'again', outputStateRef: document.nodes.find((node) => node.id === ids[2]).states[0].id, latex: '\\mathrm{g}\\cdot(\\mathrm{sourceV}-\\mathrm{targetV})' }
    ]).document;
    const stored = apply(two, [{ kind: 'storeAsArray', ref: 'chain', edgeRef: edge.id }]);
    assert.equal(stored.document.edges.length, 0);
    assert.equal(stored.changes[0].label, 'Store “Coupling” as one array of 2 relationships');
    // And back, as the array's card does: the relationships the model had.
    const back = apply(stored.document, [{ kind: 'separateArray', arrayRef: stored.document.relationshipArrays[0].id }]);
    assert.equal(back.document.relationshipArrays, undefined);
    assert.deepEqual(back.document.edges.map((item) => [item.source.nodeId, item.target.nodeId]), two.edges.map((item) => [item.source.nodeId, item.target.nodeId]));
    assert.equal(back.changes[0].label, 'Store “Coupling” back as 2 separate relationships');
});

test('an array that cannot be made is refused, with why', () => {
    const document = cells();
    const ids = document.nodes.map((node) => node.id);
    const edge = document.edges[0];
    refused(document, [{ kind: 'storeAsArray', edgeRef: edge.id }], /No other relationship is like “Coupling”/);
    refused(document, [{ kind: 'storeAsArray', edgeRef: edge.id, nodeRefs: [ids[1], ids[0], ids[2]] }], /“Coupling” is not one of the pairs/);
    refused(document, [{ kind: 'storeAsArray', edgeRef: edge.id, nodeRefs: [ids[0], ids[0], ids[1]] }], /listed twice/);
    refused(document, [{ kind: 'storeAsArray', edgeRef: edge.id, pattern: 'orderedPairs' }], /pattern needs nodeRefs/);
    // A pair already joined by the same relationship would be joined twice.
    const again = apply(document, [
        { kind: 'addEdge', ref: 'again', sourceNodeRef: ids[1], targetNodeRef: ids[2], name: 'Coupling 2' },
        { kind: 'addParameter', edgeRef: 'again', name: 'Gain', symbol: 'g', value: 0.5, unit: '1/s' },
        { kind: 'setEdgeEquation', edgeRef: 'again', outputStateRef: document.nodes.find((node) => node.id === ids[2]).states[0].id, latex: '\\mathrm{g}\\cdot(\\mathrm{sourceV}-\\mathrm{targetV})' }
    ]).document;
    refused(again, [{ kind: 'storeAsArray', edgeRef: edge.id, nodeRefs: ids }], /“Coupling 2” already joins two of these nodes as “Coupling” would/);
    const bare = apply(document, [{ kind: 'addNode', ref: 'bare', name: 'Bare' }]).document;
    refused(bare, [{ kind: 'storeAsArray', edgeRef: edge.id, nodeRefs: [ids[0], ids[1], bare.nodes.at(-1).id] }], /Node “Bare” has no state v/);
});

// An FMU of the person's library, as the host offers it: its ports as describeInstalledFmuPorts gives them.
const thermostat = {
    guid: '{1234-abcd}', version: '1.0.0',
    ports: {
        name: 'Thermostat', fmiVersion: '2.0',
        inputs: [
            { key: 'temperature', name: 'temperature', causality: 'input', type: 'Real', unit: 'K', start: 293 },
            { key: 'setPoint', name: 'setPoint', causality: 'parameter', type: 'Real', variability: 'tunable', unit: 'K', start: 294 }
        ],
        outputs: [{ key: 'heaterOn', name: 'heaterOn', type: 'Real', start: 0 }]
    }
};
const fmus = new Map([['{1234-abcd}@1.0.0', thermostat]]);

test('a node made from an FMU of the library has a state for each output, its inputs bound as given and the rest at the FMU\'s start', () => {
    const room = apply(empty(), [
        { kind: 'addNode', ref: 'room', name: 'Room' },
        { kind: 'addState', ref: 'temperature', nodeRef: 'room', name: 'Temperature', symbol: 'temp', initialValue: 290, unit: 'K' }
    ]).document;
    const temperature = room.nodes[0].states[0].id;
    const { document, changes } = apply(room, [{ kind: 'addFmuNode', ref: 'control', fmu: '{1234-abcd}@1.0.0', inputs: [{ key: 'temperature', stateRef: temperature }] }], { fmus });
    const node = document.nodes.at(-1);
    assert.equal(node.name, 'Thermostat');
    assert.deepEqual(node.states.map((state) => [state.symbol, state.initialValue]), [['heaterOn', 0]]);
    assert.deepEqual(node.implementation, {
        kind: 'fmi', fmuId: '{1234-abcd}', fmuVersion: '1.0.0',
        bindings: [{ key: 'temperature', kind: 'state', nodeId: room.nodes[0].id, stateId: temperature }],
        outputs: [{ key: 'heaterOn', stateId: node.states[0].id, setsValue: true }]
    });
    // The set point keeps the FMU's start, which the file says it relies on.
    assert.ok(document.requires.includes(fmuStartValuesRequirement));
    assert.equal(changes[0].label, 'Add node “Thermostat” made from the FMU Thermostat');
    // A value of its own, then the FMU's start again.
    const given = apply(document, [{ kind: 'bindPort', nodeRef: node.id, key: 'setPoint', value: 295 }], { fmus }).document;
    assert.deepEqual(given.nodes.at(-1).implementation.bindings.at(-1), { key: 'setPoint', kind: 'value', value: 295 });
    const unbound = apply(given, [{ kind: 'bindPort', nodeRef: node.id, key: 'setPoint', unbind: true }], { fmus }).document;
    assert.deepEqual(unbound.nodes.at(-1).implementation, node.implementation);
    // The summary says what it reads and sets.
    assert.deepEqual(summarizeDocumentForAssistant(document).nodes.at(-1).program, {
        fmu: '{1234-abcd}@1.0.0', inputs: [{ key: 'temperature', state: temperature }], outputs: [{ key: 'heaterOn', state: node.states[0].id }]
    });
    refused(room, [{ kind: 'addFmuNode', ref: 'other', fmu: 'missing@1' }], /No FMU “missing@1” is offered/, { fmus });
    refused(document, [{ kind: 'bindPort', nodeRef: node.id, key: 'gain', value: 1 }], /gain is not an input or output the program declares \(it declares: temperature, setPoint\)/, { fmus });
});

const tankProgram = `from konjugate.v2 import Input, Node, Output, Parameter


class Tank(Node):
    """Fills at the inflow, drains in proportion to its level."""

    level = Input("m")
    inflow = Parameter("m/s")
    level_rate = Output("m/s")

    def evaluate(self, t, x):
        return self.outputs(level_rate=x.inflow - 0.1 * x.level)
`;
const conduction = `#include <konjugate/sdk/v2/program.hpp>

#include <memory>

namespace k = konjugate::sdk::v2;

namespace {

class Conduction final : public k::Relationship {
public:
    k::Input     hot        {this, "hot",         "K"};
    k::Input     cold       {this, "cold",        "K"};
    k::Parameter conductance{this, "conductance", "W/K"};
    k::Output    warming    {this, "warming",     "K/s"};

    double evaluate(double, const k::Inputs& x) const override {
        return x[conductance] * (x[hot] - x[cold]);
    }
};

}

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Conduction>(); }
`;

const tank = () => apply(empty(), [
    { kind: 'addNode', ref: 'tank', name: 'Tank' },
    { kind: 'addState', ref: 'h', nodeRef: 'tank', name: 'Level', symbol: 'h', initialValue: 1, unit: 'm' },
    { kind: 'addSharedParameter', ref: 'q', name: 'Inflow', symbol: 'q', value: 0.2, unit: 'm/s' },
    { kind: 'addNode', ref: 'hot', name: 'Hot' },
    { kind: 'addState', ref: 'hotT', nodeRef: 'hot', name: 'Temperature', symbol: 'temp', initialValue: 350, unit: 'K' },
    { kind: 'addNode', ref: 'cold', name: 'Cold' },
    { kind: 'addState', ref: 'coldT', nodeRef: 'cold', name: 'Temperature', symbol: 'temp', initialValue: 290, unit: 'K' },
    { kind: 'addEdge', ref: 'wall', sourceNodeRef: 'hot', targetNodeRef: 'cold', name: 'Wall' },
    { kind: 'addParameter', ref: 'conductanceRef', edgeRef: 'wall', name: 'Conductance', symbol: 'conductance', value: 2, unit: 'W/K' },
    { kind: 'setEdgeEquation', edgeRef: 'wall', outputStateRef: 'coldT', latex: '\\mathrm{conductance}\\cdot(\\mathrm{sourceTemp}-\\mathrm{targetTemp})' }
]).document;
const ids = (document) => {
    const [tankNode, hot, cold] = document.nodes;
    return { tank: tankNode.id, level: tankNode.states[0].id, inflow: document.sharedParameters[0].id, hot: hot.states[0].id, cold: cold.states[0].id, wall: document.edges[0].id, conductance: document.edges[0].parameters[0].id };
};

test('a program is written for a node and for a relationship, its ports bound as the code editor binds them, and shown before it is applied', () => {
    const document = tank();
    const id = ids(document);
    const { document: after, changes } = apply(document, [
        { kind: 'writeProgram', nodeRef: id.tank, language: 'python', source: tankProgram, inputs: [{ key: 'level', stateRef: id.level }, { key: 'inflow', parameterRef: id.inflow }], outputs: [{ key: 'levelRate', stateRef: id.level }] },
        { kind: 'writeProgram', edgeRef: id.wall, language: 'cpp', source: conduction, inputs: [{ key: 'hot', stateRef: id.hot }, { key: 'cold', stateRef: id.cold }, { key: 'conductance', parameterRef: id.conductance }] }
    ]);
    assert.deepEqual(after.nodes[0].implementation, {
        kind: 'python', providerApiVersion: 2, source: tankProgram,
        bindings: [{ key: 'level', kind: 'state', stateId: id.level }, { key: 'inflow', kind: 'parameter', sharedParameterId: id.inflow }],
        outputs: [{ key: 'levelRate', stateId: id.level }],
        // Settling with the Updates around it, as its node does, as a program made on the node's card does.
        updates: 'settle'
    });
    const wall = after.edges[0];
    assert.deepEqual(wall.implementation, {
        kind: 'cpp', providerApiVersion: 2, source: conduction,
        bindings: [
            { key: 'hot', kind: 'state', role: 'source', nodeId: after.nodes[1].id, stateId: id.hot },
            { key: 'cold', kind: 'state', role: 'target', nodeId: after.nodes[2].id, stateId: id.cold },
            { key: 'conductance', kind: 'parameter', parameterId: id.conductance }
        ],
        // The state its equation reached.
        output: { key: 'warming', role: 'target', stateId: id.cold }
    });
    assert.equal(wall.equation, '');
    assert.deepEqual(changes.map((change) => [change.label, change.code?.language]), [['Write the program of “Tank”', 'python'], ['Write the program of “Wall”', 'cpp']]);
    assert.equal(changes[1].code.source, conduction);
    // The summary gives each program with what its ports read, never its source.
    const summary = summarizeDocumentForAssistant(after);
    assert.ok(!JSON.stringify(summary).includes('x.inflow') && !JSON.stringify(summary).includes('x[conductance]'));
    assert.deepEqual(summary.nodes[0].program, {
        language: 'python', lines: tankProgram.split('\n').length, reads: [{ key: 'level', state: id.level }, { key: 'inflow', parameter: id.inflow }], outputs: [{ key: 'levelRate', state: id.level }],
        updates: 'settle'
    });
    assert.equal(summary.edges[0].program.language, 'cpp');
    // A port bound again, as the Ports panel binds it.
    const rebound = apply(after, [{ kind: 'bindPort', edgeRef: id.wall, key: 'hot', stateRef: id.cold }]);
    assert.deepEqual(rebound.document.edges[0].implementation.bindings[0], { key: 'hot', kind: 'state', role: 'target', nodeId: after.nodes[2].id, stateId: id.cold });
    assert.equal(rebound.changes[0].label, 'Bind hot of the program of “Wall”');
});

test('a source term\'s program gives its one output to the state the term reaches', () => {
    const document = apply(tank(), [{ kind: 'addSourceTerm', ref: 'fill', nodeRef: 'tank', outputStateRef: 'h', latex: '0' }].map((operation) => ({ ...operation, nodeRef: tank().nodes[0].id, outputStateRef: tank().nodes[0].states[0].id }))).document;
    const term = document.nodes[0].sourceTerms[0];
    const relationship = conduction.replace('k::Input     hot        {this, "hot",         "K"};\n    k::Input     cold       {this, "cold",        "K"};\n    k::Parameter conductance{this, "conductance", "W/K"};\n', 'k::Input     level      {this, "level",       "m"};\n')
        .replace('x[conductance] * (x[hot] - x[cold])', '-0.1 * x[level]');
    const after = apply(document, [{ kind: 'writeProgram', termRef: term.id, language: 'cpp', source: relationship, inputs: [{ key: 'level', stateRef: document.nodes[0].states[0].id }] }]).document;
    const written = after.nodes[0].sourceTerms[0];
    assert.equal(written.expression, '');
    assert.equal(written.expressionModel, undefined);
    assert.deepEqual(written.implementation.output, { key: 'warming', stateId: document.nodes[0].states[0].id });
    assert.deepEqual(written.implementation.bindings, [{ key: 'level', kind: 'state', stateId: document.nodes[0].states[0].id }]);
});

test('a program that could not run as written is refused, with why, in English whatever the app\'s language', async () => {
    const document = tank();
    const id = ids(document);
    const node = (source, extra = {}) => [{ kind: 'writeProgram', nodeRef: id.tank, language: 'python', source, inputs: [{ key: 'level', stateRef: id.level }, { key: 'inflow', parameterRef: id.inflow }], outputs: [{ key: 'levelRate', stateRef: id.level }], ...extra }];
    refused(document, node(tankProgram.replace('konjugate.v2', 'konjugate')), /program SDK version 2/);
    refused(document, node(tankProgram.replace('(Node)', '(Relationship)')), /A program for “Tank” is a Node/);
    refused(document, node(tankProgram, { inputs: [{ key: 'level', stateRef: id.level }] }), /input inflow has no default/);
    refused(document, node(tankProgram, { outputs: [] }), /Give the program's output levelRate the state it reaches/);
    refused(document, node(tankProgram, { inputs: [{ key: 'level', stateRef: id.level }, { key: 'inflow', parameterRef: id.conductance }] }), /reads shared parameters only/);
    refused(document, node(tankProgram, { inputs: [{ key: 'level', stateRef: id.level }, { key: 'inflow', parameterRef: id.inflow }, { key: 'outflow', value: 1 }] }), /outflow is not an input or output the program declares \(it declares: level, inflow\)/);
    refused(document, [{ kind: 'writeProgram', nodeRef: id.tank, edgeRef: id.wall, language: 'python', source: tankProgram }], /exactly one of nodeRef, edgeRef and termRef/);
    refused(document, [{ kind: 'writeProgram', edgeRef: id.wall, language: 'cpp', source: conduction, inputs: [{ key: 'hot', stateRef: id.level }, { key: 'cold', stateRef: id.cold }, { key: 'conductance', parameterRef: id.conductance }] }], /reads a state of one of the relationship's two nodes/);
    refused(document, [{ kind: 'bindPort', nodeRef: id.tank, key: 'level', stateRef: id.level }], /“Tank” has no program or FMU/);
    setLanguage('de', (await loadCatalog('de')).messages);
    try {
        assert.throws(() => apply(document, node(tankProgram.replace('(Node)', '(Relationship)'))), (error) => {
            assert.match(error.message, /^Operation 1: A program for “Tank” is a Node/);
            assert.doesNotMatch(localizedMessage(error), /A program for/);
            return true;
        });
    } finally {
        setLanguage('en');
    }
});
