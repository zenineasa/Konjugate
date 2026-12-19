/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant's subsystems and components (docs/proposals/assistantDriftCheck.md, stage 3): grouping nodes, moving them, dissolving and
// deleting a subsystem, placing a component (another instance, or one the host offers), making one separate, exposing a parameter and
// giving an instance its own value, all as the canvas does them (src/components.mjs). A change inside one instance reaches the others and
// says so; a change inside a linked component is refused with where it is made. What the assistant made is in step as the canvas keeps it,
// survives the canvas's codec and the project file, and the engine sees the same model as without subsystems.

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssistantProposal, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { componentDocumentOf, migrateLegacySubsystems, syncDefinitions } from '../src/components.mjs';
import { nodeFromDocument, nodeToDocument, subsystemFromDocument, subsystemToDocument } from '../src/modelCodec.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';

const apply = (document, operations, options) => applyAssistantProposal(document, { proposalVersion: 1, operations }, options);
const refused = (document, operations, pattern, options) => assert.throws(() => apply(document, operations, options), (error) => error.name === 'AssistantProposalError' && pattern.test(error.message));

// A room heated by a heater, both built by the assistant's own operations.
const house = () => apply({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] }, [
    { kind: 'addNode', ref: 'room', name: 'Room', position: [0, 0, 0] },
    { kind: 'addState', ref: 'roomTemperature', nodeRef: 'room', name: 'Temperature', symbol: 'temperature', initialValue: 290, unit: 'K' },
    { kind: 'addNode', ref: 'heater', name: 'Heater', position: [-4, 0, 0] },
    { kind: 'addState', ref: 'heaterTemperature', nodeRef: 'heater', name: 'Temperature', symbol: 'temperature', initialValue: 300, unit: 'K' },
    { kind: 'addSourceTerm', ref: 'heating', nodeRef: 'heater', outputStateRef: 'heaterTemperature', latex: '\\frac{\\mathrm{power}}{\\mathrm{capacity}}',
        parameters: [{ name: 'Power', symbol: 'power', value: 1500, unit: 'W' }, { name: 'Heat capacity', symbol: 'capacity', value: 5000, unit: 'J/K' }] },
    { kind: 'addEdge', ref: 'warm', name: 'Warming', sourceNodeRef: 'heater', targetNodeRef: 'room', directionality: 'directed' },
    { kind: 'addParameter', ref: 'conductance', edgeRef: 'warm', name: 'Conductance', symbol: 'conductance', value: 0.001 },
    { kind: 'setEdgeEquation', edgeRef: 'warm', outputStateRef: 'roomTemperature', latex: '\\mathrm{conductance} \\cdot (\\mathrm{sourceTemperature} - \\mathrm{targetTemperature})' }
]).document;
const nodeNamed = (document, name, index = 0) => document.nodes.filter((node) => node.name === name)[index];
const subsystemNamed = (document, name) => document.subsystems.find((item) => item.name === name);
const heaterParameter = (document, symbol, index = 0) => nodeNamed(document, 'Heater', index).sourceTerms[0].parameters.find((parameter) => parameter.symbol === symbol);
// A heater unit, and a second instance of it beside it.
const grouped = () => apply(house(), [{ kind: 'addSubsystem', ref: 'unit', name: 'Heater unit', nodeRefs: [nodeNamed(house(), 'Heater').id] }]);
const twoUnits = () => {
    const { document, temporaryReferences } = grouped();
    return apply(document, [{ kind: 'placeComponent', ref: 'second', instanceOf: temporaryReferences.unit }]).document;
};

test('nodes grouped into a subsystem become an instance of a component holding them, and the model context says so', () => {
    const before = house();
    const { document, changes, temporaryReferences } = apply(before, [{ kind: 'addSubsystem', ref: 'unit', name: '  Heater unit ', nodeRefs: [nodeNamed(before, 'Heater').id] }]);
    const record = document.subsystems[0];
    assert.equal(record.id, temporaryReferences.unit);
    assert.equal(record.name, 'Heater unit');
    assert.equal(record.parentSubsystemId, null);
    assert.deepEqual(record.position, [-4, 0, 0], 'at the middle of what it groups');
    assert.equal(nodeNamed(document, 'Heater').subsystemId, record.id);
    assert.equal(document.subsystemDefinitions.length, 1);
    assert.equal(record.definitionId, document.subsystemDefinitions[0].id);
    assert.equal(changes[0].label, 'Group 1 node as the subsystem “Heater unit”');
    const summary = summarizeDocumentForAssistant(document);
    assert.equal(summary.nodes.find((node) => node.name === 'Heater').subsystem, record.id);
    assert.equal(summary.nodes.find((node) => node.name === 'Room').subsystem, undefined);
    // Its port is the heater's temperature, which the relationship to the room reads from outside.
    assert.deepEqual(summary.subsystems, [{ id: record.id, name: 'Heater unit', ports: [{ name: 'Heater · Temperature', state: nodeNamed(document, 'Heater').states[0].id, direction: 'both' }] }]);
    // The engine is given the model it was given before.
    assert.deepEqual(executionProjectDocument(document), executionProjectDocument(before));
    refused(document, [{ kind: 'addSubsystem', ref: 'apart', name: 'Apart', nodeRefs: [nodeNamed(document, 'Heater').id, nodeNamed(document, 'Room').id] }], /must all be in the same place/);
});

test('another instance shares the component: a change inside one reaches the other and is said, and two different changes are refused', () => {
    const document = twoUnits();
    const [first, second] = document.subsystems;
    assert.equal(second.name, 'Heater unit 2');
    assert.equal(second.definitionId, first.definitionId);
    assert.equal(summarizeDocumentForAssistant(document).subsystems[1].instances, 2);
    const { document: changed, changes } = apply(document, [{ kind: 'updateParameter', parameterRef: heaterParameter(document, 'capacity').id, value: 8000 }]);
    assert.deepEqual([heaterParameter(changed, 'capacity', 0).value, heaterParameter(changed, 'capacity', 1).value], [8000, 8000]);
    assert.equal(changes.at(-1).label, 'Also changes “Heater unit 2”, the same component as “Heater unit”');
    refused(document, [
        { kind: 'updateParameter', parameterRef: heaterParameter(document, 'capacity', 0).id, value: 8000 },
        { kind: 'updateParameter', parameterRef: heaterParameter(document, 'capacity', 1).id, value: 9000 }
    ], /instances of one component.*separate/);
});

test('an instance made separate changes alone', () => {
    const document = twoUnits();
    const second = subsystemNamed(document, 'Heater unit 2');
    const { document: changed, changes } = apply(document, [
        { kind: 'updateSubsystem', subsystemRef: second.id, separate: true },
        { kind: 'updateParameter', parameterRef: heaterParameter(document, 'capacity', 1).id, value: 8000 }
    ]);
    assert.deepEqual([heaterParameter(changed, 'capacity', 0).value, heaterParameter(changed, 'capacity', 1).value], [5000, 8000]);
    assert.notEqual(subsystemNamed(changed, 'Heater unit 2').definitionId, subsystemNamed(changed, 'Heater unit').definitionId);
    assert.ok(!changes.some((change) => change.kind === 'sameComponent'));
    refused(grouped().document, [{ kind: 'updateSubsystem', subsystemRef: grouped().temporaryReferences.unit, separate: true }], /must change at least one field/);
});

test('an exposed parameter takes each instance\'s own value, a shared parameter it follows, or the component\'s again', () => {
    const document = twoUnits();
    const [first, second] = document.subsystems;
    const exposed = apply(document, [{ kind: 'exposeParameter', subsystemRef: first.id, parameterRef: heaterParameter(document, 'power').id }]);
    assert.equal(exposed.changes[0].label, 'Expose power of “Heater unit”');
    const { key } = summarizeDocumentForAssistant(exposed.document).subsystems[1].parameters[0];
    const own = apply(exposed.document, [{ kind: 'updateSubsystem', subsystemRef: second.id, parameters: [{ key, value: 2000 }] }]).document;
    const described = summarizeDocumentForAssistant(own).subsystems;
    assert.deepEqual(described.map((item) => item.parameters[0].value), [1500, 2000]);
    assert.equal(described[1].parameters[0].defaultValue, 1500);
    const withShared = apply(own, [{ kind: 'addSharedParameter', ref: 'mains', name: 'Mains power', symbol: 'mains', value: 1800, unit: 'W' }]);
    const mains = withShared.temporaryReferences.mains;
    const following = apply(withShared.document, [{ kind: 'updateSubsystem', subsystemRef: second.id, parameters: [{ key, sharedParameterRef: mains }] }]).document;
    assert.equal(summarizeDocumentForAssistant(following).subsystems[1].parameters[0].sharedParameterId, mains);
    const back = apply(following, [{ kind: 'updateSubsystem', subsystemRef: second.id, parameters: [{ key, default: true }] }]).document;
    assert.equal(subsystemNamed(back, 'Heater unit 2').parameterValues, undefined);
    refused(exposed.document, [{ kind: 'updateSubsystem', subsystemRef: second.id, parameters: [{ key: 999, value: 1 }] }], /no exposed parameter with key 999/);
    refused(exposed.document, [{ kind: 'updateSubsystem', subsystemRef: second.id, parameters: [{ key, value: 1, default: true }] }], /exactly one of/);
    refused(exposed.document, [{ kind: 'exposeParameter', subsystemRef: first.id, parameterRef: heaterParameter(exposed.document, 'power').id }], /cannot be exposed/);
    refused(exposed.document, [{ kind: 'exposeParameter', subsystemRef: first.id, parameterRef: exposed.document.edges[0].parameters[0].id }], /cannot be exposed/);
});

test('nothing inside a linked component is changed here, and making it separate ends the link first', () => {
    const library = twoUnits();
    library.subsystemDefinitions[0].link = { kind: 'library', templateId: 'heater', templateName: 'Heater unit' };
    const file = structuredClone(library);
    file.subsystemDefinitions[0].link = { kind: 'file', fileName: 'HeaterUnit.kjt', path: '/work/HeaterUnit.kjt' };
    refused(file, [{ kind: 'updateParameter', parameterRef: heaterParameter(file, 'capacity').id, value: 8000 }], /linked to the component file HeaterUnit\.kjt.*Open in new window/);
    refused(library, [{ kind: 'updateParameter', parameterRef: heaterParameter(library, 'capacity').id, value: 8000 }], /linked to “Heater unit” in My library.*Edit component/);
    refused(file, [{ kind: 'updateNode', nodeRef: nodeNamed(file, 'Room').id, subsystemRef: file.subsystems[0].id }], /linked to the component file/);
    refused(file, [{ kind: 'exposeParameter', subsystemRef: file.subsystems[0].id, parameterRef: heaterParameter(file, 'power').id }], /linked component/);
    // Its name and its own values are the instance's, and may change.
    assert.equal(apply(file, [{ kind: 'updateSubsystem', subsystemRef: file.subsystems[0].id, name: 'Living-room heater' }]).document.subsystems[0].name, 'Living-room heater');
    const separated = apply(file, [
        { kind: 'updateSubsystem', subsystemRef: file.subsystems[1].id, separate: true },
        { kind: 'updateParameter', parameterRef: heaterParameter(file, 'capacity', 1).id, value: 8000 }
    ]).document;
    const [kept, own] = separated.subsystems.map((record) => separated.subsystemDefinitions.find((definition) => definition.id === record.definitionId));
    assert.equal(kept.link.fileName, 'HeaterUnit.kjt');
    assert.equal(own.link, undefined);
    assert.deepEqual([heaterParameter(separated, 'capacity', 0).value, heaterParameter(separated, 'capacity', 1).value], [5000, 8000]);
});

test('a component the host offers is placed linked to it, or as a copy; one not offered, or containing this model, is refused', () => {
    const offered = componentDocumentOf(grouped().document, grouped().temporaryReferences.unit);
    // Ids of its own, far past the model's, which the proposal's next ids must not meet.
    const shifted = JSON.parse(JSON.stringify(offered).replace(/"(id|stateId|nodeId|definitionKey)":(\d+)/g, (match, key, id) => `"${key}":${Number(id) + 30}`));
    const link = { kind: 'library', templateId: 'heater', templateName: 'Heater unit', sha256: null, savedAt: null };
    const components = new Map([['library:heater', { name: 'Heater unit', document: offered, link }]]);
    const { document, temporaryReferences, changes } = apply(house(), [
        { kind: 'placeComponent', ref: 'placed', component: 'library:heater', name: 'Spare heater' },
        { kind: 'addNode', ref: 'after', name: 'After' }
    ], { components });
    const record = subsystemNamed(document, 'Spare heater');
    assert.equal(record.id, temporaryReferences.placed);
    assert.deepEqual(document.subsystemDefinitions.find((definition) => definition.id === record.definitionId).link, link);
    assert.equal(summarizeDocumentForAssistant(document).subsystems[0].linked, 'library: Heater unit');
    assert.equal(changes[0].label, 'Place the component “Spare heater”');
    assert.equal(new Set(document.nodes.map((node) => node.id)).size, document.nodes.length);
    const far = apply(house(), [{ kind: 'placeComponent', ref: 'placed', component: 'library:heater' }, { kind: 'addNode', ref: 'after', name: 'After' }, { kind: 'addNode', ref: 'later', name: 'Later' }],
        { components: new Map([['library:heater', { name: 'Heater unit', document: shifted, link }]]) }).document;
    assert.equal(new Set(far.nodes.map((node) => node.id)).size, far.nodes.length);
    const copy = apply(house(), [{ kind: 'placeComponent', ref: 'placed', component: 'library:heater', copy: true }], { components }).document;
    assert.equal(copy.subsystemDefinitions[0].link, undefined);
    refused(house(), [{ kind: 'placeComponent', ref: 'placed', component: 'library:pump' }], /not one of the components MODEL CONTEXT offers/, { components });
    refused(house(), [{ kind: 'placeComponent', ref: 'placed' }], /exactly one of component/);
    const containing = structuredClone(offered);
    containing.subsystemDefinitions = [{ id: 900, document: { format: 'konjugate', version: 1, nodes: [], edges: [] }, link: { kind: 'file', fileName: 'House.kjt', path: '/work/House.kjt' } }];
    refused(house(), [{ kind: 'placeComponent', ref: 'placed', component: 'file:Heater.kjt' }], /contains this model/,
        { components: new Map([['file:Heater.kjt', { name: 'Heater', document: containing, link: { kind: 'file', fileName: 'Heater.kjt', path: '/work/Heater.kjt' } }]]), here: { path: '/work/House.kjt' } });
});

test('a subsystem dissolved hands its nodes to its parent, made from no component now; deleted, it takes its nodes and relationships', () => {
    const document = twoUnits();
    const second = subsystemNamed(document, 'Heater unit 2');
    const dissolved = apply(document, [{ kind: 'removeEntity', entityRef: second.id, keepContents: true }]);
    assert.equal(dissolved.changes[0].label, 'Dissolve the subsystem “Heater unit 2”, keeping what is in it');
    assert.equal(dissolved.document.subsystems.length, 1);
    const freed = nodeNamed(dissolved.document, 'Heater', 1);
    assert.equal(freed.subsystemId, undefined);
    assert.ok(!JSON.stringify(freed).includes('definitionKey'));
    const deleted = apply(document, [{ kind: 'removeEntity', entityRef: document.subsystems[0].id }]);
    assert.equal(deleted.changes[0].label, 'Delete the subsystem “Heater unit” with everything in it');
    assert.equal(deleted.document.nodes.filter((node) => node.name === 'Heater').length, 1);
    assert.equal(deleted.document.edges.length, 0, 'the relationship from its heater went with it');
    refused(document, [{ kind: 'removeEntity', entityRef: nodeNamed(document, 'Room').id, keepContents: true }], /only for removing a subsystem/);
});

test('a node moved into a subsystem or out to the top keeps its place in the components', () => {
    const { document, temporaryReferences } = grouped();
    const room = nodeNamed(document, 'Room');
    const moved = apply(document, [{ kind: 'updateNode', nodeRef: room.id, subsystemRef: temporaryReferences.unit }]).document;
    assert.equal(nodeNamed(moved, 'Room').subsystemId, temporaryReferences.unit);
    assert.ok(nodeNamed(moved, 'Room').definitionKey !== undefined, 'made part of its component');
    const out = apply(moved, [{ kind: 'updateNode', nodeRef: room.id, subsystemRef: null }]).document;
    assert.equal(nodeNamed(out, 'Room').subsystemId, undefined);
    assert.ok(!JSON.stringify(nodeNamed(out, 'Room')).includes('definitionKey'));
    const added = apply(document, [{ kind: 'addNode', ref: 'fan', name: 'Fan', subsystemRef: temporaryReferences.unit }]).document;
    assert.equal(nodeNamed(added, 'Fan').subsystemId, temporaryReferences.unit);
});

// The canvas's codec with stand-ins that change nothing (as tests/modelCodec.test.mjs has them), and the project file.
const context = {
    geometryFromDocument: (mesh) => ({ mesh }), serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999, sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};

test('what the assistant made is in step as the canvas keeps it, and survives the canvas and the file unchanged', async () => {
    const exposed = (() => {
        const document = twoUnits();
        return apply(document, [{ kind: 'exposeParameter', subsystemRef: document.subsystems[0].id, parameterRef: heaterParameter(document, 'power').id }]).document;
    })();
    for (const document of [grouped().document, twoUnits(), exposed]) {
        // The canvas brings components in step on opening and after every edit: nothing is left for it to do.
        const settled = structuredClone(document);
        migrateLegacySubsystems(settled);
        const report = syncDefinitions(settled);
        assert.equal(report.changed, false);
        assert.deepEqual(settled, document);
        for (const record of document.subsystems) assert.deepEqual(subsystemToDocument(subsystemFromDocument(record)), record);
        for (const node of document.nodes) assert.equal(nodeToDocument(nodeFromDocument(node, context), context).subsystemId, node.subsystemId);
        const text = `${JSON.stringify(document, null, 4)}\n`;
        const { content } = await decodeProjectBundle(await encodeProjectFile(text));
        assert.deepEqual(JSON.parse(content), JSON.parse(text));
    }
});

test('a subsystem grouped earlier in the proposal is used as an instance later in it, and an instance named as another is numbered', () => {
    const start = house();
    const heater = nodeNamed(start, 'Heater');
    const { document } = apply(start, [
        { kind: 'addSubsystem', ref: 'unit', name: 'Heater unit', nodeRefs: [heater.id] },
        { kind: 'exposeParameter', subsystemRef: 'unit', parameterRef: heaterParameter(start, 'power').id },
        { kind: 'placeComponent', ref: 'second', instanceOf: 'unit', name: 'Heater unit' }
    ]);
    assert.deepEqual(document.subsystems.map((item) => item.name), ['Heater unit', 'Heater unit 2']);
    assert.equal(new Set(document.subsystems.map((item) => item.definitionId)).size, 1);
    assert.equal(summarizeDocumentForAssistant(document).subsystems[1].parameters.length, 1);
});

test('a subsystem\'s Updates are set as its card sets them, the same in every instance, and not inside a linked one', () => {
    const document = twoUnits();
    const [first, second] = document.subsystems;
    const settled = apply(document, [{ kind: 'updateSubsystem', subsystemRef: first.id, updates: 'settle', updatesLimit: 40 }]);
    assert.deepEqual(settled.document.subsystems.map((item) => [item.updates, item.updatesLimit]), [['settle', 40], ['settle', 40]]);
    assert.ok(settled.changes.some((change) => change.kind === 'sameComponent'));
    const described = summarizeDocumentForAssistant(settled.document).subsystems;
    assert.deepEqual(described.map((item) => [item.updates, item.updatesLimit]), [['settle', 40], ['settle', 40]]);
    // Once per step takes the cap off, as the card does; null leaves it to each node again.
    const once = apply(settled.document, [{ kind: 'updateSubsystem', subsystemRef: second.id, updates: 'oncePerStep' }]).document;
    assert.deepEqual(once.subsystems.map((item) => [item.updates, item.updatesLimit]), [['oncePerStep', undefined], ['oncePerStep', undefined]]);
    const cleared = apply(once, [{ kind: 'updateSubsystem', subsystemRef: first.id, updates: null }]);
    assert.ok(cleared.document.subsystems.every((item) => item.updates === undefined));
    assert.ok(cleared.changes[0].fields.some((field) => field.field === 'updates'));
    refused(document, [{ kind: 'updateSubsystem', subsystemRef: first.id, updatesLimit: 10 }], /settle/);
    refused(document, [{ kind: 'updateSubsystem', subsystemRef: first.id, updates: 'sometimes' }], /oncePerStep or settle/);
    refused(settled.document, [{ kind: 'updateSubsystem', subsystemRef: first.id, updates: 'settle', updatesLimit: 40 }], /must change at least one field/);
    // A linked component's setting is changed where it lives.
    const linked = structuredClone(document);
    linked.subsystemDefinitions[0].link = { kind: 'file', fileName: 'HeaterUnit.kjt', path: '/x/HeaterUnit.kjt', sha256: 'a', savedAt: '2026-01-01T00:00:00.000Z' };
    refused(linked, [{ kind: 'updateSubsystem', subsystemRef: first.id, updates: 'settle' }], /HeaterUnit\.kjt/);
    // The canvas has nothing to bring in step, and the engine sees the nodes settle.
    const again = structuredClone(settled.document);
    migrateLegacySubsystems(again);
    assert.equal(syncDefinitions(again).changed, false);
    for (const record of settled.document.subsystems) assert.deepEqual(subsystemToDocument(subsystemFromDocument(record)), record);
});
