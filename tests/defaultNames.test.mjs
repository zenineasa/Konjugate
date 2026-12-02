/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The names Konjugate gives what it makes (docs/proposals/i18n.md): a new node or relationship, an emptied name, a pasted copy, a
// numbered second one, in the app's language, kept in the project as the person's own; English word for word as before.

import assert from 'node:assert/strict';
import test from 'node:test';
import { anotherInstanceName } from '../src/components.mjs';
import { distinctPartName } from '../src/boxPorts.mjs';
import { hydrateEdgeGroups } from '../src/edgeGroups.mjs';
import { remapGraphFragment } from '../src/graphClipboard.mjs';
import { englishText, t, useLanguage } from '../src/i18n.mjs';
import { nodeFromDocument, relationshipFromDocument, subsystemFromDocument } from '../src/modelCodec.mjs';
import { fmiNodeFromPorts, isNewNodeName, newNodeName } from '../src/nodeProgram.mjs';

const context = { geometryFromDocument: (mesh) => ({ mesh }), serializeGeometry: (geometry) => geometry.mesh, stateValueText: (value) => ({ text: String(value), exact: true }) };
const fragment = {
    format: 'konjugateGraphFragment', version: 1,
    nodes: [
        { id: 1, name: 'New node', position: [0, 0, 0], states: [{ id: 2, name: 'X' }], sourceTerms: [] },
        { id: 3, name: 'Neuer Knoten', position: [2, 0, 0], states: [{ id: 4, name: 'X' }], sourceTerms: [] }
    ],
    edges: [{ id: 5, name: 'New relationship', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 }, parameters: [] }]
};
const fmuPorts = { name: 'PidController', inputs: [], outputs: [] };
const nameless = () => ({
    node: nodeFromDocument({ id: 1, position: [0, 0, 0], states: [], sourceTerms: [] }, context),
    relationship: relationshipFromDocument({ id: 2, source: { nodeId: 1, stateId: 3 }, target: { nodeId: 1, stateId: 3 }, parameters: [] }),
    subsystem: subsystemFromDocument({ id: 4 }),
    group: hydrateEdgeGroups({ nodes: [], edges: [], edgeGroups: [{ id: 5, memberNodeIds: [] }] }, () => {})[0]
});

test('in English, the default names are the ones Konjugate always gave, word for word', () => {
    assert.deepEqual(['cards.node.defaultName', 'cards.node.untitled', 'cards.node.defaultType', 'cards.edge.defaultName', 'cards.edge.untitled', 'cards.edgeGroup.untitled', 'cards.subsystem.untitled'].map((key) => t(key)),
        ['New node', 'Untitled node', 'Custom node', 'New relationship', 'Untitled relationship', 'Untitled relationship group', 'Untitled subsystem']);
    assert.equal(newNodeName(), 'New node');
    assert.equal(isNewNodeName('New node'), true);
    assert.equal(isNewNodeName('Heater'), false);
    const { node, relationship, subsystem, group } = nameless();
    assert.equal(node.title, 'Untitled node');
    assert.equal(node.type, 'Custom node');
    assert.equal(relationship.title, 'Untitled relationship');
    assert.equal(subsystem.name, 'Untitled subsystem');
    assert.equal(group.name, 'Untitled relationship group');
});

test('in English, a pasted copy is "… copy" and a second of a name is numbered', () => {
    const pasted = remapGraphFragment(fragment, 100);
    assert.deepEqual(pasted.nodes.map((node) => node.name), ['New node copy', 'Neuer Knoten copy']);
    assert.deepEqual(pasted.edges.map((edge) => edge.name), ['New relationship copy']);
    assert.deepEqual(remapGraphFragment(fragment, 100, [0, 0, 0], { keepNames: true }).nodes.map((node) => node.name), ['New node', 'Neuer Knoten'], 'A library part keeps its names.');
    assert.equal(distinctPartName('New node', ['New node']), 'New node 2');
    assert.equal(anotherInstanceName('New node 2', ['New node', 'New node 2']), 'New node 3');
    // A new node given an FMU takes the FMU's name, numbered beside another of it.
    assert.equal(fmiNodeFromPorts({ id: 1, name: 'New node', states: [] }, { guid: 'g', version: '1', ports: fmuPorts, newId: () => 5, takenNames: ['PidController'] }).name, 'PidController 2');
});

test('in German, a new node, relationship and an emptied name are named in German, and a new node is known by either name', async (context) => {
    context.after(() => useLanguage('en'));
    await useLanguage('de', { unreviewed: true });
    assert.deepEqual(['cards.node.defaultName', 'cards.node.untitled', 'cards.node.defaultType', 'cards.edge.defaultName', 'cards.edge.untitled', 'cards.edgeGroup.untitled', 'cards.subsystem.untitled'].map((key) => t(key)),
        ['Neuer Knoten', 'Unbenannter Knoten', 'Eigener Knoten', 'Neue Beziehung', 'Unbenannte Beziehung', 'Unbenannte Beziehungsgruppe', 'Unbenanntes Subsystem']);
    assert.equal(englishText('cards.node.defaultName'), 'New node', 'English stays as it was.');
    assert.equal(newNodeName(), 'Neuer Knoten');
    // A node made in English, or before default names were translated, is still a new node; a node the person named is not.
    assert.equal(isNewNodeName('Neuer Knoten'), true);
    assert.equal(isNewNodeName('New node'), true);
    assert.equal(isNewNodeName('Neue Beziehung'), false);
    assert.equal(isNewNodeName('Heizer'), false);
    const { node, relationship, subsystem, group } = nameless();
    assert.equal(node.title, 'Unbenannter Knoten');
    assert.equal(node.type, 'Eigener Knoten');
    assert.equal(relationship.title, 'Unbenannte Beziehung');
    assert.equal(subsystem.name, 'Unbenanntes Subsystem');
    assert.equal(group.name, 'Unbenannte Beziehungsgruppe');
    // A name the project has is kept, in whichever language it was made.
    assert.equal(nodeFromDocument({ id: 1, name: 'New node', type: 'Custom node', position: [0, 0, 0], states: [], sourceTerms: [] }, context).title, 'New node');
});

test('in German, a pasted copy says "Kopie", a second of a name is numbered, and a new node of either name takes an FMU\'s name', async (context) => {
    context.after(() => useLanguage('en'));
    await useLanguage('de', { unreviewed: true });
    const pasted = remapGraphFragment(fragment, 100);
    assert.deepEqual(pasted.nodes.map((node) => node.name), ['New node Kopie', 'Neuer Knoten Kopie']);
    assert.deepEqual(pasted.edges.map((edge) => edge.name), ['New relationship Kopie']);
    assert.equal(distinctPartName('Neuer Knoten', ['Neuer Knoten']), 'Neuer Knoten 2');
    assert.equal(anotherInstanceName('Neuer Knoten', ['Neuer Knoten', 'Neuer Knoten 2']), 'Neuer Knoten 3');
    assert.equal(anotherInstanceName('Neuer Knoten 2', ['Neuer Knoten', 'Neuer Knoten 2']), 'Neuer Knoten 3');
    for (const name of ['Neuer Knoten', 'New node']) {
        assert.equal(fmiNodeFromPorts({ id: 1, name, states: [] }, { guid: 'g', version: '1', ports: fmuPorts, newId: () => 5, takenNames: ['PidController'] }).name, 'PidController 2', `${name} takes the FMU's name`);
    }
    assert.equal(fmiNodeFromPorts({ id: 1, name: 'Regler', states: [] }, { guid: 'g', version: '1', ports: fmuPorts, newId: () => 5 }).name, 'Regler', 'A name the person gave is kept.');
});
