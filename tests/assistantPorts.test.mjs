/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The model's own ports through the assistant (docs/proposals/rootPorts.md; docs/proposals/assistantDriftCheck.md, stage 3): a state
// offered outside as an input, an output or both, renamed, given a test signal or taken off, as the Ports list does it
// (src/components.mjs). A port whose state goes goes too, a file holding a signal says so in its `requires`, and what the assistant made is
// what the library, the FMU export and a run of the model on its own read.

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssistantProposal, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { applyRootPortSignals, projectComponentDocument, rootPorts } from '../src/components.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';

const apply = (document, operations, options) => applyAssistantProposal(document, { proposalVersion: 1, operations }, options);
const refused = (document, operations, pattern, options) => assert.throws(() => apply(document, operations, options), (error) => error.name === 'AssistantProposalError' && pattern.test(error.message));

// A room warmed from outside: the outdoor temperature an Update nothing reaches, the room's a Rate the outdoor air reaches.
const building = () => apply({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] }, [
    { kind: 'addNode', ref: 'outdoor', name: 'Outdoor air', position: [-4, 0, 0] },
    { kind: 'addState', ref: 'outdoorTemperature', nodeRef: 'outdoor', name: 'Temperature', symbol: 'temperature', initialValue: 278, unit: 'K', stateKind: 'update' },
    { kind: 'addNode', ref: 'room', name: 'Room', position: [0, 0, 0] },
    { kind: 'addState', ref: 'roomTemperature', nodeRef: 'room', name: 'Temperature', symbol: 'temperature', initialValue: 293, unit: 'K' },
    { kind: 'addEdge', ref: 'loss', name: 'Loss', sourceNodeRef: 'outdoor', targetNodeRef: 'room', directionality: 'directed' },
    { kind: 'addParameter', ref: 'conductance', edgeRef: 'loss', name: 'Conductance', symbol: 'conductance', value: 0.001 },
    { kind: 'setEdgeEquation', edgeRef: 'loss', outputStateRef: 'roomTemperature', latex: '\\mathrm{conductance} \\cdot (\\mathrm{sourceTemperature} - \\mathrm{targetTemperature})' }
]).document;
const stateOf = (document, nodeName) => document.nodes.find((node) => node.name === nodeName).states[0];

test('a state is offered outside as an input or an output, named, and the model context lists it', () => {
    const document = building();
    const { document: ported, changes } = apply(document, [
        { kind: 'setPort', stateRef: stateOf(document, 'Outdoor air').id, name: 'Outdoor temperature', direction: 'in' },
        { kind: 'setPort', stateRef: stateOf(document, 'Room').id, direction: 'out' }
    ], { componentName: 'Building' });
    assert.deepEqual(changes.map((change) => change.label), [
        'Offer temperature outside as the input port “Outdoor temperature”',
        'Offer temperature outside as the output port “Room · Temperature”'
    ]);
    assert.equal(ported.component.name, 'Building');
    assert.deepEqual(summarizeDocumentForAssistant(ported).ports, [
        { state: stateOf(document, 'Outdoor air').id, name: 'Outdoor temperature', direction: 'in', staysAt: 278 },
        { state: stateOf(document, 'Room').id, name: 'Room · Temperature', direction: 'out' }
    ]);
    // Renamed, and both ways: the direction is left out, as the file writes it.
    const renamed = apply(ported, [{ kind: 'setPort', stateRef: stateOf(document, 'Room').id, name: 'Room temperature', direction: 'both' }]);
    assert.equal(renamed.changes[0].label, 'Change the port “Room temperature”');
    assert.deepEqual(renamed.document.component.ports[1], { key: 2, stateId: stateOf(document, 'Room').id, name: 'Room temperature' });
    refused(renamed.document, [{ kind: 'setPort', stateRef: stateOf(document, 'Room').id, direction: 'both' }], /must change at least one field/);
    refused(document, [{ kind: 'setPort', stateRef: stateOf(document, 'Room').id, direction: 'sideways' }], /in, out or both/);
    refused(document, [{ kind: 'setPort', stateRef: stateOf(document, 'Room').id, name: ' ' }], /name is required/);
    // With no name for the model, the first port calls it what the Ports list does.
    assert.equal(apply(document, [{ kind: 'setPort', stateRef: stateOf(document, 'Room').id }]).document.component.name, 'Model');
});

test('an input follows a test signal when the model runs on its own, said in requires; one it would not use is refused', () => {
    const document = apply(building(), [{ kind: 'setPort', stateRef: stateOf(building(), 'Outdoor air').id, direction: 'in' }]).document;
    const outdoor = stateOf(document, 'Outdoor air').id;
    const signalled = apply(document, [{ kind: 'setPort', stateRef: outdoor, signal: { kind: 'constant', value: 268 } }]).document;
    assert.deepEqual(signalled.component.ports[0].signal, { kind: 'constant', value: 268 });
    assert.deepEqual(signalled.requires, ['rootPortSignals']);
    assert.deepEqual(summarizeDocumentForAssistant(signalled).ports[0].signal, { kind: 'constant', value: 268 });
    // The run on its own sets the outdoor temperature from it.
    const run = applyRootPortSignals(signalled);
    assert.ok(run.nodes.find((node) => node.name === 'Outdoor air').sourceTerms.some((term) => term.setsValue));
    const scheduled = apply(signalled, [{ kind: 'setPort', stateRef: outdoor, signal: { kind: 'schedule', interpolation: 'hold', samples: [[0, 278], [3600, 268]] } }]).document;
    assert.equal(scheduled.component.ports[0].signal.kind, 'schedule');
    const off = apply(signalled, [{ kind: 'setPort', stateRef: outdoor, signal: null }]).document;
    assert.equal(off.component.ports[0].signal, undefined);
    assert.equal(off.requires, undefined);
    // A Rate, an output, or a schedule that is not one, is refused, with why.
    const room = stateOf(document, 'Room').id;
    refused(document, [{ kind: 'setPort', stateRef: room, direction: 'in', signal: { kind: 'constant', value: 300 } }], /would not be used/);
    refused(document, [{ kind: 'setPort', stateRef: outdoor, direction: 'out', signal: { kind: 'constant', value: 300 } }], /would not be used/);
    refused(document, [{ kind: 'setPort', stateRef: outdoor, signal: { kind: 'schedule', interpolation: 'hold', samples: [[10, 1], [5, 2]] } }], /cannot be kept/);
    // A signal the model used is not left unused by a later change: its port made an output, or its state given a value.
    refused(signalled, [{ kind: 'setPort', stateRef: outdoor, direction: 'out' }], /would not be used/);
    refused(signalled, [{ kind: 'addSourceTerm', ref: 'set', nodeRef: signalled.nodes.find((node) => node.name === 'Outdoor air').id, outputStateRef: outdoor, latex: '270', setsValue: true }], /would not be used/);
});

test('a port is taken off, and goes with its state; a component file keeps its block', () => {
    const start = building();
    const document = apply(start, [
        { kind: 'setPort', stateRef: stateOf(start, 'Outdoor air').id, direction: 'in' },
        { kind: 'setPort', stateRef: stateOf(start, 'Room').id, direction: 'out' }
    ]).document;
    const removed = apply(document, [{ kind: 'removePort', stateRef: stateOf(start, 'Room').id }]);
    assert.equal(removed.changes[0].label, 'Remove the port “Room · Temperature”');
    assert.equal(removed.document.component.ports.length, 1);
    refused(removed.document, [{ kind: 'removePort', stateRef: stateOf(start, 'Room').id }], /not one of the model's ports/);
    // The last port gone takes the block with it, unless the project was a component file.
    const none = apply(removed.document, [{ kind: 'removePort', stateRef: stateOf(start, 'Outdoor air').id }]).document;
    assert.equal(none.component, undefined);
    const kept = apply(removed.document, [{ kind: 'removePort', stateRef: stateOf(start, 'Outdoor air').id }], { keepComponentBlock: true }).document;
    assert.deepEqual(kept.component.ports, []);
    // Deleting the room deletes its port, said.
    const gone = apply(document, [{ kind: 'removeEntity', entityRef: document.nodes.find((node) => node.name === 'Room').id }]);
    assert.deepEqual(gone.document.component.ports.map((port) => port.stateId), [stateOf(start, 'Outdoor air').id]);
    assert.ok(gone.changes.some((change) => change.kind === 'removePort'));
});

test('ports the assistant made are what the library and the file read', async () => {
    const start = building();
    const document = apply(start, [
        { kind: 'setPort', stateRef: stateOf(start, 'Outdoor air').id, name: 'Outdoor temperature', direction: 'in', signal: { kind: 'constant', value: 270 } },
        { kind: 'setPort', stateRef: stateOf(start, 'Room').id, name: 'Room temperature', direction: 'out' }
    ], { componentName: 'Building' }).document;
    assert.deepEqual(rootPorts(document).map((port) => [port.name, port.direction]), [['Outdoor temperature', 'in'], ['Room temperature', 'out']]);
    const component = projectComponentDocument(document);
    assert.deepEqual(component.component.ports.map((port) => port.name), ['Outdoor temperature', 'Room temperature']);
    const text = `${JSON.stringify(document, null, 4)}\n`;
    const { content } = await decodeProjectBundle(await encodeProjectFile(text));
    assert.deepEqual(JSON.parse(content), JSON.parse(text));
});
