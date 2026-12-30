/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Relationship arrays in the document (src/relationshipArrays.mjs; docs/proposals/largerProjects.md, stage 1, recommendations 3, 4 and
// 7), under the hard rule of backwards compatibility:
//   - a model without arrays is written exactly as before (and tests/projectRoundTrip.test.mjs writes every file in the repository again
//     byte for byte);
//   - a model with an array is saved, opened and saved again byte for byte, its content the same each time;
//   - an array expanded into ordinary relationships and stored as an array again is the same document, and stored back as separate
//     relationships it is the flat model it was made from;
//   - the released apps' own open path (v1.4.15's and v2.3.5's, tests/fixtures/olderVersions/<tag>/readers/projectDocument.mjs) refuses
//     a file with an array, naming what it needs, and loads nothing; stored back as separate relationships, they open it;
//   - this version refuses a `requires` entry it does not know, by name.
// The engine's runs of each array model against its expanded model, bit for bit, are tests/engine/relationshipArrays.mjs.

import { algebraicStatesRequirement } from '../src/algebraicStates.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { nodeFromDocument, nodeToDocument, relationshipFromDocument, relationshipToDocument } from '../src/modelCodec.mjs';
import {
    arrayMemberName, arrayMembers, checkRelationshipArray, expandMember, expandRelationshipArrays, isPackedDocument, packRelationshipArrays, relationshipArraysRequirement,
    relationshipArraysSentinelName, relationshipArraysSentinelStateId, relationshipsAlike, storeAsRelationshipArray, storeAsSeparateRelationships, storeGroupAsRelationshipArray, unpackRelationshipArrays
} from '../src/relationshipArrays.mjs';
import { knownProjectRequirements, unknownProjectRequirement } from '../src/projectRequirements.mjs';
import { chunkedModelRequirement } from '../src/projectFileForms.mjs';
import { englishText } from '../src/i18n.mjs';
import { contentForEngine, rootPortSignalsRequirement } from '../src/components.mjs';
import { engineDocument, stripEdgeGroups } from '../src/edgeGroups.mjs';
import { bindingTransformsRequirement, fmiModelExchangeRequirement, fmuAttachmentsRequirement, fmuStartValuesRequirement, settlingNodeProgramsRequirement } from '../src/nodeProgram.mjs';
import { resetCrossingsRequirement, resetsRequirement } from '../src/resets.mjs';
import { equalityToleranceRequirement } from '../src/equalityTolerance.mjs';
import { fittedPartsRequirement } from '../src/fittedParts.mjs';
import { solvedSettlingRingsRequirement } from '../src/ratesAndUpdates.mjs';
import { pluginReferencesIn } from '../src/pluginReferences.mjs';
import * as releasedProjectFile from './fixtures/olderVersions/v1.4.15/readers/projectFile.mjs';
import { hydrateProjectDocument as openInV1 } from './fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs';
import { hydrateProjectDocument as openInV2 } from './fixtures/olderVersions/v2.3.5/readers/projectDocument.mjs';
import { allToAllFireflies, arrayModels, conductionGroup, detachedFireflies, perMemberFireflies, sparseFireflies } from './fixtures/relationshipArrayModels.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// The canvas's normalisers, replaced by stand-ins that change nothing, as in tests/olderVersions.test.mjs.
const context = {
    geometryFromDocument: (mesh) => ({ mesh }),
    serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999,
    sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};
const normalize = (edge) => relationshipToDocument(relationshipFromDocument(edge), context);

// Opening a file's text as the app does (hydrateProjectDocument): the requires check, the arrays unpacked, every node and relationship
// through the codec; and saving the model as the app does (serializeProjectDocument, then projectFileContent).
function open(text) {
    const document = JSON.parse(text);
    const unknown = unknownProjectRequirement(document);
    if (unknown !== null) throw new Error(englishText('projectFile.document.unknownRequirement', { feature: unknown }));
    const unpacked = isPackedDocument(document) ? unpackRelationshipArrays(document) : document;
    return { ...unpacked, nodes: unpacked.nodes.map((node) => nodeFromDocument(node, context)), edges: unpacked.edges.map((edge) => relationshipFromDocument(edge)) };
}
function save(model) {
    const document = { ...model, nodes: model.nodes.map((node) => nodeToDocument(node, context)), edges: model.edges.map((edge) => relationshipToDocument(edge, context)) };
    return `${JSON.stringify(packRelationshipArrays(document, { normalize }), null, 4)}\n`;
}
const fileText = (unpacked) => `${JSON.stringify(packRelationshipArrays(unpacked, { normalize }), null, 4)}\n`;
const byId = (edges) => [...edges].sort((a, b) => a.id - b.id);

async function projectFiles(directory) {
    const found = [];
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) found.push(...await projectFiles(path));
        else if (entry.name.endsWith('.kjt')) found.push(path);
    }
    return found;
}

test('every model the repository holds without an array is packed, expanded and given to the engine as it is, and one with arrays stays packed', async () => {
    const paths = (await Promise.all(['examples', 'benchmarks', 'tests/fixtures', 'tests/engine/fixtures'].map((directory) => projectFiles(join(root, directory))))).flat();
    assert.ok(paths.length >= 99, `Only ${paths.length} project files were found.`);
    let arrayed = 0;
    for (const path of paths) {
        const { content } = await decodeProjectBundle(await readFile(path));
        const document = JSON.parse(content);
        // A model stored with arrays (the Spiking Neuron Network example): packed, and given to the engine with every array still packed.
        if (Array.isArray(document.relationshipArrays)) {
            ++arrayed;
            assert.equal(isPackedDocument(document), true, path);
            const given = JSON.parse(contentForEngine(content));
            assert.deepEqual(given.relationshipArrays.map((record) => record.id), document.relationshipArrays.map((record) => record.id), `${path} is given to the engine with its arrays packed`);
            assert.equal(given.edges.length, document.edges.length, `${path} is given to the engine without its members made`);
            continue;
        }
        assert.equal(isPackedDocument(document), false, path);
        assert.equal(packRelationshipArrays(document), document, `${path} is packed into something else`);
        assert.equal(expandRelationshipArrays(document), document, `${path} is expanded into something else`);
        if (!content.includes('"signal"') && !content.includes(rootPortSignalsRequirement)) assert.equal(contentForEngine(content), content, `${path} is given to the engine changed`);
    }
    assert.ok(arrayed >= 1, 'The Spiking Neuron Network example holds its synapses as an array.');
});

test('a model with an array is saved, opened and saved again byte for byte, its content the same each time', async () => {
    for (const { name, arrayed } of arrayModels()) {
        // The app's first save of the model (the codec writes every relationship as the app does: the generator's ones without their
        // waypoints, say), then opened and saved again and again.
        const first = save(open(fileText(arrayed)));
        const second = save(open(first));
        assert.equal(second, first, `${name}: opened and saved, the file is not what was saved`);
        assert.equal(save(open(second)), second, `${name}: changes each time it is saved`);
        // An array no relationship of which the codec writes differently is the file as stored, from the first save.
        if (!arrayed.edges.some((edge) => edge.arrayId == null && edge.appearance && !edge.appearance.waypoints)) assert.equal(first, fileText(arrayed), name);
        // And as the file layer writes it: the same bytes.
        const bytes = await encodeProjectFile(first);
        const reopened = await decodeProjectBundle(bytes);
        assert.equal(reopened.content, first);
        assert.ok((await encodeProjectFile(save(open(reopened.content)))).equals(bytes), `${name}: the .kjt is not written again byte for byte`);
        // Opened, its relationships are the flat model's, each member carrying the array's id.
        const model = open(first);
        assert.deepEqual(model.edges.filter((edge) => edge.arrayId != null).length, [...arrayMembers(model.relationshipArrays[0])].length - (model.relationshipArrays[0].detached ?? []).length);
    }
});

test('a file with an array says it needs relationship arrays and starts with the sentinel, one past every id it uses', () => {
    const { arrayed, flat } = allToAllFireflies();
    const file = JSON.parse(fileText(arrayed));
    assert.ok(file.requires.includes(relationshipArraysRequirement));
    // Its ends are the first node, at a state no node has (docs/relationshipArrays.md, The sentinel).
    const end = { nodeId: file.nodes[0].id, stateId: relationshipArraysSentinelStateId };
    assert.deepEqual(file.edges[0], {
        id: file.edges[0].id, name: relationshipArraysSentinelName, sentinel: relationshipArraysRequirement, source: end, target: end
    });
    assert.equal(file.edges.length, 1, 'All the pulses are the array\'s.');
    assert.deepEqual(Object.keys(file).slice(Object.keys(file).indexOf('edges'), Object.keys(file).indexOf('edges') + 2), ['edges', 'relationshipArrays']);
    // Its id is one past every id the file uses, the array's own and its members' and their parameters' and resets' included.
    const largest = Math.max(file.relationshipArrays[0].id, ...expandRelationshipArrays(file).edges.flatMap((edge) => [edge.id, ...edge.parameters.map((p) => p.id), ...edge.resets.map((r) => r.id)]));
    assert.equal(file.edges[0].id, largest + 1);
    const separate = JSON.parse(fileText(storeAsSeparateRelationships(arrayed, file.relationshipArrays[0].id)));
    assert.equal(JSON.stringify(separate), JSON.stringify(flat), 'Stored back as separate relationships, the model is not the flat one, byte for byte.');
});

test('an array expanded into ordinary relationships and stored as an array again is the same document', () => {
    for (const { name, arrayed, record } of arrayModels()) {
        const file = fileText(arrayed);
        const expanded = expandRelationshipArrays(JSON.parse(file));
        const again = record.members.pattern === 'orderedPairs' && expanded.edgeGroups?.length
            ? storeGroupAsRelationshipArray(expanded, expanded.edgeGroups[0].id, { id: record.id }).document
            : storeAsRelationshipArray(expanded, expanded.edges.map((edge) => edge.id), { id: record.id, name: record.name }).document;
        assert.equal(fileText(again), file, `${name}: stored as an array again, it is another document`);
    }
});

test('an array stored back as separate relationships is the flat model it was made from', () => {
    for (const { name, arrayed, flat: made, record } of arrayModels()) {
        const flat = JSON.parse(JSON.stringify(made));
        const separate = JSON.parse(fileText(storeAsSeparateRelationships(arrayed, record.id)));
        assert.equal(separate.relationshipArrays, undefined);
        assert.ok(!(separate.requires ?? []).includes(relationshipArraysRequirement), `${name} still requires arrays`);
        assert.ok(!separate.edges.some((edge) => edge.sentinel !== undefined || edge.arrayId !== undefined));
        assert.deepEqual(byId(separate.edges), byId(flat.edges), `${name}: not the flat model's relationships`);
        assert.deepEqual({ ...separate, edges: null }, { ...flat, edges: null }, `${name}: not the flat model`);
        // Expanded for the engine, the same.
        assert.deepEqual(byId(expandRelationshipArrays(JSON.parse(fileText(arrayed))).edges), byId(flat.edges), `${name}: expanded, not the flat model`);
    }
});

test('the released apps refuse a file with an array at open, naming what it needs, and load nothing', async () => {
    for (const { name, arrayed } of arrayModels()) {
        const bytes = await encodeProjectFile(fileText(arrayed));
        // v1.4.15's own reader decodes the file (the container is version 1, the model one gzip member) ...
        const text = await releasedProjectFile.decodeProjectFile(bytes);
        // ... and its open path refuses it at the sentinel, naming it.
        assert.throws(() => openInV1(JSON.parse(text)), { message: `Edge “${relationshipArraysSentinelName}” references a missing source state.` }, `${name}: v1.4.15 does not refuse it by name`);
        assert.throws(() => openInV2(JSON.parse(text)), { message: `The relationship “${relationshipArraysSentinelName}” references a missing state at its from end.` }, `${name}: v2.3.5 does not refuse it by name`);
    }
});

test('stored back as separate relationships, a model opens in the released apps', async () => {
    for (const { name, arrayed, record } of arrayModels()) {
        const text = await releasedProjectFile.decodeProjectFile(await encodeProjectFile(fileText(storeAsSeparateRelationships(arrayed, record.id))));
        const v1 = openInV1(JSON.parse(text));
        const v2 = openInV2(JSON.parse(text));
        assert.equal(v1.relationships.length, JSON.parse(text).edges.length, `${name}: v1.4.15 does not load every relationship`);
        assert.equal(v2.relationships.length, JSON.parse(text).edges.length, `${name}: v2.3.5 does not load every relationship`);
    }
});

test('this version names a requires entry it does not know when it opens a project, and knows every one it writes', () => {
    assert.deepEqual([...knownProjectRequirements].sort(), [
        fmuStartValuesRequirement, fmuAttachmentsRequirement, bindingTransformsRequirement, settlingNodeProgramsRequirement, resetsRequirement, resetCrossingsRequirement,
        rootPortSignalsRequirement, relationshipArraysRequirement, chunkedModelRequirement, equalityToleranceRequirement, fittedPartsRequirement,
        fmiModelExchangeRequirement, algebraicStatesRequirement, solvedSettlingRingsRequirement
    ].sort());
    assert.equal(unknownProjectRequirement({ requires: ['resets', relationshipArraysRequirement, chunkedModelRequirement] }), null);
    assert.equal(unknownProjectRequirement({}), null);
    assert.equal(unknownProjectRequirement({ requires: ['resets', 'futureFeature', 'other'] }), 'futureFeature');
    const { arrayed } = allToAllFireflies();
    const file = JSON.parse(fileText(arrayed));
    file.requires.push('futureFeature');
    assert.throws(() => open(JSON.stringify(file)), { message: 'This project needs “futureFeature”, which this version of Konjugate does not know. Open it in a newer version of Konjugate.' });
});

test('a member changed alone is detached when saved; its pulse strength alone becomes a column', () => {
    const { arrayed, record } = allToAllFireflies();
    const model = open(fileText(arrayed));
    const members = model.edges.filter((edge) => edge.arrayId === record.id);
    // A stronger kick on one member: detached, an ordinary relationship of its own.
    members[3].resets = structuredClone(members[3].resets);
    members[3].resets[0].value = { latex: '\\mathrm{targetX} + 0.5', mathJson: ['Add', 'targetX', 0.5] };
    // Another member's own pulse strength: a column, the member still the array's.
    members[7].parameters = [{ ...members[7].parameters[0], value: 0.25 }];
    const file = JSON.parse(save(model));
    const [array] = file.relationshipArrays;
    assert.deepEqual(array.detached, [members[3].id]);
    assert.equal(array.perMember.parameters.epsilon[7], 0.25);
    assert.equal(array.perMember.parameters.epsilon[3], null);
    assert.equal(array.perMember.parameters.epsilon[0], 0.1);
    assert.equal(file.edges.length, 2, 'The sentinel and the detached member.');
    assert.equal(file.edges[1].id, members[3].id);
    assert.equal(file.edges[1].arrayId, undefined);
    // And it opens to the same model, and saves the same again.
    assert.equal(save(open(JSON.stringify(file, null, 4) + '\n')), JSON.stringify(file, null, 4) + '\n');
    assert.deepEqual(byId(expandRelationshipArrays(file).edges), byId(expandRelationshipArrays({ ...model, edges: model.edges.map((edge) => relationshipToDocument(edge, context)) }).edges));
});

test('a member removed is detached, and a node removed leaves a hole so no other member\'s id moves', () => {
    const { arrayed, record } = allToAllFireflies();
    const model = open(fileText(arrayed));
    const removed = model.edges.find((edge) => edge.arrayId === record.id && edge.title === 'Pulses 2–9');
    let file = JSON.parse(save({ ...model, edges: model.edges.filter((edge) => edge !== removed) }));
    assert.deepEqual(file.relationshipArrays[0].detached, [removed.id]);
    assert.equal(file.edges.length, 1);
    // Firefly 4's node gone (as the canvas saves a model with a node deleted: its relationships not written).
    const gone = 130;
    file = JSON.parse(save({ ...model, nodes: model.nodes.filter((node) => node.id !== gone), edges: model.edges.filter((edge) => edge.source !== gone && edge.target !== gone) }));
    const [array] = file.relationshipArrays;
    assert.deepEqual(array.members.nodes.list, [100, 110, 120, null, 140, 150, 160, 170, 180, 190]);
    assert.equal(array.detached, undefined, 'The members of a node that is gone are not members, not detached ones.');
    const expanded = expandRelationshipArrays(file).edges;
    assert.equal(expanded.length, 36);
    const before = new Map(model.edges.map((edge) => [edge.id, edge.title]));
    expanded.forEach((edge) => assert.equal(edge.name, before.get(edge.id), 'A member\'s id or name moved.'));
});

// A group's members share its parameters' ids: kept as they are in the definition, never taken for ids of each member's own.
test('a relationship group whose members share a parameter id is stored as an array with that id as it is', () => {
    const { flat } = conductionGroup();
    const group = flat.edgeGroups[0];
    const parameter = { id: 700, name: 'Conductance', symbol: 'conductance', value: 0.3, unit: 'W/K', mode: 'constant' };
    group.definition.parameters = [parameter];
    flat.edges.forEach((edge) => { edge.parameters = [structuredClone(parameter)]; });
    const { document, record } = storeGroupAsRelationshipArray(flat, group.id, { id: 90000 });
    assert.equal(record.definition.parameters[0].id, 700);
    assert.equal(record.detached, undefined);
    assert.equal(JSON.stringify(JSON.parse(fileText(storeAsSeparateRelationships(document, record.id)))), JSON.stringify(flat));
});

test('a relationship group stored as an array keeps the group, and stored back is the group as it was', () => {
    const { flat, arrayed, record } = conductionGroup();
    const file = JSON.parse(fileText(arrayed));
    assert.equal(file.edges.length, 1);
    assert.deepEqual(file.edgeGroups, flat.edgeGroups);
    assert.equal(file.relationshipArrays[0].definition.groupId, flat.edgeGroups[0].id);
    assert.equal(file.relationshipArrays[0].definition.name, 'Conduction');
    assert.equal(JSON.stringify(JSON.parse(fileText(storeAsSeparateRelationships(arrayed, record.id)))), JSON.stringify(flat));
    // The group's editor changes every member: the array's definition changes with them, nothing detached.
    const model = open(JSON.stringify(file));
    model.edges.filter((edge) => edge.arrayId === record.id).forEach((edge) => {
        edge.equationModel = { ...edge.equationModel, latex: edge.equationModel.latex.replace('0.3', '0.7'), mathJson: JSON.parse(JSON.stringify(edge.equationModel.mathJson).replace('0.3', '0.7')) };
    });
    const edited = JSON.parse(save(model));
    assert.match(edited.relationshipArrays[0].definition.equationModel.latex, /^0\.7/);
    assert.equal(edited.relationshipArrays[0].detached, undefined);
    assert.equal(edited.relationshipArrays[0].perMember, undefined);
});

test('a column of values and detached members survive expanding and storing again', () => {
    for (const { name, arrayed } of [perMemberFireflies(), detachedFireflies()]) {
        const file = save(open(fileText(arrayed)));
        assert.equal(save(open(file)), file, name);
        assert.deepEqual(JSON.parse(file).relationshipArrays, JSON.parse(fileText(arrayed)).relationshipArrays, name);
    }
    const { record } = detachedFireflies();
    assert.equal(record.detached.length, 2);
    assert.equal(perMemberFireflies().record.perMember.parameters.epsilon.length, 28);
});

test('the engine is given arrays packed, as the file holds them, and export every array expanded', () => {
    const { arrayed, flat } = allToAllFireflies();
    const text = fileText(arrayed);
    // Packed already: given as it is, string for string.
    assert.equal(contentForEngine(text), text);
    // As the app holds it, unpacked: packed, its members as the array gives them.
    const given = JSON.parse(contentForEngine(JSON.stringify(arrayed)));
    assert.equal(isPackedDocument(given), true);
    assert.deepEqual(given.relationshipArrays, JSON.parse(text).relationshipArrays);
    assert.deepEqual(expandRelationshipArrays(given), JSON.parse(JSON.stringify(flat)));
    // The engine's document from the canvas: no group records, the array packed (its members still their group's).
    const group = conductionGroup();
    const forEngine = engineDocument(group.arrayed);
    assert.equal(forEngine.edgeGroups, undefined);
    assert.equal(forEngine.edges.length, 1);
    assert.equal(forEngine.relationshipArrays[0].definition.groupId, group.flat.edgeGroups[0].id);
    assert.equal(forEngine.relationshipArrays[0].detached, undefined);
    assert.equal(engineDocument(JSON.parse(text)).relationshipArrays.length, 1, 'A packed document is given packed.');
    // Code and FMU export: every array expanded, no group metadata.
    const stripped = stripEdgeGroups(arrayed);
    assert.equal(stripped.relationshipArrays, undefined);
    assert.ok(stripped.edges.every((edge) => edge.arrayId === undefined && edge.sentinel === undefined));
    assert.equal(stripped.edges.length, flat.edges.length);
});

test('a member\'s own value that is not a number is refused, naming the array, the member and the parameter', () => {
    const { arrayed } = perMemberFireflies();
    const nodesById = new Map(arrayed.nodes.map((node) => [node.id, node]));
    const good = JSON.parse(fileText(arrayed)).relationshipArrays[0];
    assert.ok(good.perMember.parameters.epsilon, 'The fixture gives each member its own pulse strength.');
    assert.doesNotThrow(() => checkRelationshipArray(good, nodesById));
    const members = [...arrayMembers(good)];
    for (const [bad, index] of [['abc', 3], [null, 0], [{ value: 1 }, 7], [Number.NaN, 12]]) {
        const record = structuredClone(good);
        record.perMember.parameters.epsilon[index] = bad;
        const place = members.find((each) => each.index === index);
        const member = arrayMemberName(record, place);
        assert.throws(() => checkRelationshipArray(record, nodesById), (error) => error.key === 'projectFile.document.relationshipArrayValue'
            && error.values.name === good.name && error.values.member === member && error.values.symbol === 'epsilon'
            && error.message === `In the relationship array “${good.name}”, the member “${member}” gives its parameter “epsilon” a value that is not a number.`,
        `${JSON.stringify(bad)} at member ${index}`);
        assert.throws(() => expandRelationshipArrays({ ...JSON.parse(fileText(arrayed)), relationshipArrays: [record] }), { key: 'projectFile.document.relationshipArrayValue' });
        // Its expanded model's relationship is refused as the app opens it, named as the member is (renderer.mjs's document check).
        const edge = expandMember(record, place, nodesById);
        assert.equal(edge.name, member);
        assert.deepEqual(edge.parameters.find((parameter) => parameter.symbol === 'epsilon').value, bad);
        assert.equal(englishText('projectFile.document.edgeParameterValue', { name: edge.name, symbol: 'epsilon' }),
            `The relationship “${member}” gives its parameter “epsilon” a value that is not a number.`);
    }
    // A detached member's place is not read: it has no relationship of the array's.
    const detached = structuredClone(good);
    detached.perMember.parameters.epsilon[5] = 'abc';
    detached.detached = [members.find((each) => each.index === 5).id];
    assert.doesNotThrow(() => checkRelationshipArray(detached, nodesById));
});

test('the app\'s document check refuses an ordinary relationship\'s parameter value that is not a number', async () => {
    const renderer = await readFile(new URL('../src/renderer/renderer.mjs', import.meta.url), 'utf8');
    assert.match(renderer, /if \('value' in parameter && !\(typeof parameter\.value === 'number' && Number\.isFinite\(parameter\.value\)\)\) \{\n\s+throw new LocalizedError\('projectFile\.document\.edgeParameterValue', \{ name: edge\.name \?\? edge\.id, symbol: parameter\.symbol \}\);/);
});

test('a plugin a relationship array\'s definition names is found in the file', () => {
    const { arrayed } = conductionGroup();
    const file = JSON.parse(fileText(arrayed));
    file.relationshipArrays[0].definition.implementation = { kind: 'plugin', pluginId: 'com.example.heat', pluginVersion: '1.0.0', providerId: 'conduction' };
    assert.deepEqual(pluginReferencesIn(file), [{ pluginId: 'com.example.heat', pluginVersion: '1.0.0', providerIds: ['conduction'] }]);
});

test('an array that cannot be read is refused, naming it', () => {
    const { arrayed } = allToAllFireflies();
    const nodesById = new Map(arrayed.nodes.map((node) => [node.id, node]));
    const good = JSON.parse(fileText(arrayed)).relationshipArrays[0];
    const refuse = (change, reason) => {
        const record = structuredClone(good);
        change(record);
        assert.throws(() => checkRelationshipArray(record, nodesById), (error) => error.key === 'projectFile.document.relationshipArrayInvalid' && error.values.name === 'Pulses', reason);
    };
    refuse((record) => { record.members.nodes.list[2] = 4242; }, 'a node the model does not have');
    refuse((record) => { record.members.pattern = 'everyOther'; }, 'a pattern this version does not know');
    refuse((record) => { record.members.nodes.list[2] = 100; }, 'a node listed twice');
    refuse((record) => { record.memberIds = { list: [1, 2, 3] }; }, 'too few ids');
    refuse((record) => { record.perMember = { parameters: { epsilon: [0.1] } }; }, 'a column too short');
    refuse((record) => { record.perMember = { parameters: { other: Array(45).fill(1) } }; }, 'a column of a parameter the definition does not have');
    assert.doesNotThrow(() => checkRelationshipArray(good, nodesById));
    // A member whose id is an ordinary relationship's too.
    const file = JSON.parse(fileText(arrayed));
    file.edges.push({ ...expandRelationshipArrays(file).edges[0] });
    assert.throws(() => unpackRelationshipArrays(file), { message: 'The relationship array “Pulses” cannot be read.' });
});

test('the relationships like one are the same relationship between other pairs of nodes, a group\'s members its members', () => {
    const { flat } = detachedFireflies();
    const changed = flat.edges.find((edge) => edge.name === 'Pulses 2–5');
    const alike = relationshipsAlike(flat, flat.edges[0].id);
    assert.equal(alike.length, flat.edges.length - 1, 'The pulses alike are every one but the one changed alone.');
    assert.ok(!alike.includes(changed.id));
    assert.deepEqual(relationshipsAlike(flat, changed.id), [changed.id]);
    const group = conductionGroup();
    assert.deepEqual(relationshipsAlike(group.flat, group.flat.edges[3].id), group.flat.edges.map((edge) => edge.id));
    // A member of an array is in one already.
    assert.deepEqual(relationshipsAlike(group.arrayed, group.arrayed.edges.find((edge) => edge.arrayId != null).id), []);
});

test('a file whose arrays have no sentinel is still read as a file, its arrays unpacked, never dropped', () => {
    const { arrayed, flat } = allToAllFireflies();
    const file = JSON.parse(fileText(arrayed));
    const withoutSentinel = { ...file, edges: file.edges.slice(1) };
    assert.equal(isPackedDocument(withoutSentinel), true);
    assert.equal(open(JSON.stringify(withoutSentinel)).edges.length, flat.edges.length);
    assert.equal(isPackedDocument(arrayed), false, 'The app\'s own document, its members there, is not packed.');
});

test('a member without a name of its own is named by its nodes\' places, or in a list of pairs by its number, as the engine names it', () => {
    // A list of pairs with no names column (a file written by hand): member k is "Pulses k + 1", never "Pulses null–null".
    const file = packRelationshipArrays(sparseFireflies().arrayed);
    const record = file.relationshipArrays[0];
    delete record.perMember.names;
    if (!Object.keys(record.perMember).length) delete record.perMember;
    const expanded = new Map(unpackRelationshipArrays(file).edges.filter((edge) => edge.arrayId != null).map((edge) => [edge.id, edge.name]));
    for (const member of arrayMembers(record)) {
        assert.equal(arrayMemberName(record, member), `${record.name} ${member.index + 1}`);
        assert.equal(expanded.get(member.id), `${record.name} ${member.index + 1}`);
    }
    // A null in a names column is named as without the column; every other member keeps its own.
    const withNames = packRelationshipArrays(allToAllFireflies(4).arrayed).relationshipArrays[0];
    const members = [...arrayMembers(withNames)];
    delete withNames.definition.name;
    withNames.perMember = { ...(withNames.perMember ?? {}), names: members.map((member) => `Own ${member.index}`) };
    withNames.perMember.names[members[1].index] = null;
    assert.equal(arrayMemberName(withNames, members[0]), `Own ${members[0].index}`);
    assert.equal(arrayMemberName(withNames, members[1]), `${withNames.name} ${members[1].sourcePlace}–${members[1].targetPlace}`);
});

test('relationshipArrays is written last in requires, however the app ordered it', () => {
    const { arrayed } = allToAllFireflies();
    const file = fileText(arrayed);
    // As the app's serializeProjectDocument gives it back: the requirements it works out (resets, resetCrossings) after the others.
    const model = open(file);
    model.requires = [relationshipArraysRequirement, ...model.requires.filter((entry) => entry !== relationshipArraysRequirement)];
    assert.equal(save(model), file);
    assert.deepEqual(JSON.parse(file).requires, ['resets', 'resetCrossings', relationshipArraysRequirement]);
});

// The algebraic states' sentinel (src/algebraicStates.mjs) says nothing of arrays: a held model with array records, their members and an
// algebraic state is not packed, and the engine is given it packed once, the members not made again on top of the records.
test('a held model with an array and an algebraic state is given to the engine packed once, not read as packed already', async () => {
    const { diffusionArray } = await import('./fixtures/relationshipArrayModels.mjs');
    const { markAlgebraicStates } = await import('../src/algebraicStates.mjs');
    const held = structuredClone(diffusionArray().arrayed);
    held.nodes[0].states[0].kind = 'algebraic';
    const marked = markAlgebraicStates(structuredClone(held));
    assert.equal(marked.edges[0].sentinel, algebraicStatesRequirement);
    assert.equal(isPackedDocument(marked), false, 'The algebraic states\' sentinel made the held model read as packed.');
    const given = engineDocument(held);
    assert.equal(given.edges.some((edge) => edge.arrayId != null), false, 'The members are given beside their array.');
    assert.deepEqual(given.edges.filter((edge) => edge.sentinel !== undefined).map((edge) => edge.sentinel).sort(), ['relationshipArrays']);
    assert.ok(given.requires.includes(algebraicStatesRequirement) && given.requires.includes('relationshipArrays'));
    assert.equal(given.relationshipArrays.length, 1);
});
