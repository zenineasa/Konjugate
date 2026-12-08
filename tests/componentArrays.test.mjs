/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Relationship arrays held packed inside components (docs/relationshipArrays.md, Arrays in components): a component's definition holds an
// array wholly inside it as its entry, placing it, saving it as a component file or a library template and placing another instance make
// no member, a component file goes through placing and saving again byte for byte, and an instance is its expanded relationships.
// The engine's side (an instance validated and run as its expanded relationships, bit for bit) is tests/engine/componentArrays.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    componentCopyOf, componentDocumentOf, describeComponentDocument, linkConflicts, migrateLegacySubsystems, pasteComponentCopy, placeAnotherInstance, placeComponent, projectComponentDocument,
    refreshDefinition, separateInstance, stripComponents, syncDefinitions, declareRootPort
} from '../src/components.mjs';
import { membersMade, modelRelationships, resetMembersMade } from '../src/modelRelationships.mjs';
import {
    canonicalJson, relationshipArraysSentinelStateId, detachArrayMember, expandRelationshipArrays, fileFormOfHeld, heldComponentBlock, relationshipArraysNotice, relationshipArraysSentinelName, heldRelationshipArrays, memberCount, packRelationshipArrays, relationshipArraysRequirement,
    setArrayMemberParameter
} from '../src/relationshipArrays.mjs';
import { buildUserComponentTemplate } from '../src/userLibrary.mjs';
import { largeModel } from '../benchmarks/largeModels/models.mjs';
import { allToAllFireflies, arrayModels } from './fixtures/relationshipArrayModels.mjs';
import {
    describeComponentDocument as describeInV1, placeComponentAsReleased as placeInV1, placeSubsystemOfProjectAsReleased as placeSubsystemInV1
} from './fixtures/olderVersions/v1.4.15/readers/componentPlacement.mjs';
import {
    describeComponentDocument as describeInV2, placeComponentAsReleased as placeInV2, placeSubsystemOfProjectAsReleased as placeSubsystemInV2
} from './fixtures/olderVersions/v2.3.5/readers/componentPlacement.mjs';
import { hydrateProjectDocument as openInV1 } from './fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs';
import { hydrateProjectDocument as openInV2 } from './fixtures/olderVersions/v2.3.5/readers/projectDocument.mjs';

const swarmId = 9_000_000;
const held = (model) => heldRelationshipArrays(packRelationshipArrays(model.arrayed));
// Every node of a model in one subsystem, made an instance of a definition of its own (as a new subsystem is).
function swarm(document, name = 'Swarm') {
    const next = structuredClone(document);
    next.subsystems = [{ id: swarmId, name, parentSubsystemId: null, position: [0, 0, 0] }];
    next.nodes.forEach((node) => { node.subsystemId = swarmId; });
    return migrateLegacySubsystems(next);
}
const emptyProject = (document) => ({
    format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: structuredClone(document.runConfigurations ?? []),
    ...(document.activeRunConfigurationId !== undefined ? { activeRunConfigurationId: document.activeRunConfigurationId } : {}), nodes: [], edges: []
});
// Two instances of a component file in a new project: placed, and placed again.
function twoInstances(fileText, from) {
    const placed = placeComponent(emptyProject(from), JSON.parse(fileText), { position: [0, 0, 0] });
    const another = placeAnotherInstance(placed.document, placed.subsystemId);
    return { document: another.document, first: placed.subsystemId, second: another.subsystemId };
}
const sorted = (edges) => edges.map(canonicalJson).sort();
// Alike but for the numbers new things are given (ids), which differ between a packed and an expanded model, and the keys tying an
// instance's parts to its definition (an array's members have their entry's, the expanded relationships one each), and positions to the
// last bits: a component without arrays is centred on its middle at every save, as it always was, and one with arrays is left where it is
// when it is centred but for rounding, so the two layouts differ by 1e-16 (layout only: no run reads it).
const unnumbered = (value) => JSON.parse(JSON.stringify(value, (key, child) => {
    if (key === 'definitionKey') return undefined;
    if (key === 'position' && Array.isArray(child)) return child.map((coordinate) => Math.round(Number(coordinate) * 1e9) / 1e9 + 0);
    if (key.endsWith('Ids') && Array.isArray(child)) return child.map(() => 0);
    return typeof child === 'number' && (key === 'id' || key.endsWith('Id') || key.endsWith('Key')) ? 0 : child;
}));
function assertAlike(packed, expanded, message) {
    const flat = expandRelationshipArrays(packed);
    assert.deepEqual(sorted(unnumbered(flat.edges)), sorted(unnumbered(expanded.edges)), message);
    const rest = (document) => canonicalJson(unnumbered({ ...document, edges: undefined, relationshipArrays: undefined, requires: undefined, subsystemDefinitions: undefined }));
    assert.equal(rest(flat), rest(expanded), message);
    // Each definition holds the same relationships, its array's members as its expanded ones.
    const definitions = (document) => (document.subsystemDefinitions ?? []).map((definition) => definition.document);
    definitions(packed).forEach((document, index) => {
        const other = definitions(expanded)[index];
        assert.deepEqual(sorted(unnumbered(expandRelationshipArrays(document).edges)), sorted(unnumbered(other.edges)), `${message}: a definition's relationships`);
    });
}

test('a component holding the 1,000-firefly array is made, saved, placed and placed again with no member made, in a normal heap', () => {
    const document = swarm(heldRelationshipArrays(largeModel('allToAllArray', 1000).document));
    resetMembersMade();
    const heapBefore = process.memoryUsage().heapUsed;
    // The definition holds the array packed: one entry, its 499,500 members as its members' table, not as relationships.
    const definition = document.subsystemDefinitions[0].document;
    assert.equal(definition.relationshipArrays.length, 1);
    assert.equal(memberCount(definition.relationshipArrays[0].members), 499500);
    assert.equal(definition.edges.length, 0);
    assert.equal(document.relationshipArrays[0].definitionKey, document.relationshipArrays[0].id);
    // Saved as a component file, placed, another instance placed beside it, the first saved again.
    const fileText = JSON.stringify(componentDocumentOf(document, swarmId));
    const { document: placed, first, second } = twoInstances(fileText, document);
    assert.equal(placed.relationshipArrays.length, 2);
    assert.equal(placed.edges.length, 0);
    const [one, two] = placed.relationshipArrays;
    assert.deepEqual([one.definitionKey, two.definitionKey], [definition.relationshipArrays[0].id, definition.relationshipArrays[0].id]);
    // Each instance's members over its own nodes, with ids no other has.
    const nodesOf = (subsystemId) => new Set(placed.nodes.filter((node) => node.subsystemId === subsystemId).map((node) => node.id));
    assert.ok(one.members.nodes.list.every((id) => nodesOf(first).has(id)));
    assert.ok(two.members.nodes.list.every((id) => nodesOf(second).has(id)));
    const span = (entry) => [entry.memberIds.first, entry.memberIds.first + entry.memberIds.step * memberCount(entry.members)];
    assert.ok(span(two)[0] >= span(one)[1] || span(one)[0] >= span(two)[1], 'the two instances\' members have ids of their own');
    assert.equal(modelRelationships(placed).count(), 2 * 499500);
    const savedAgain = JSON.stringify(componentDocumentOf(placed, first));
    assert.equal(savedAgain, fileText, 'the component saved again is its file, byte for byte');
    // In step: syncing changes nothing, and the library and copying carry the array too.
    const synced = structuredClone(placed);
    assert.equal(syncDefinitions(synced).changed, false);
    const template = buildUserComponentTemplate({ componentDocument: JSON.parse(fileText), name: 'Swarm', takenIds: [] });
    assert.equal(template.document.relationshipArrays.length, 1);
    const pasted = pasteComponentCopy(placed, componentCopyOf(placed, second), { position: [9, 0, 0] });
    assert.equal(pasted.document.relationshipArrays.length, 3);
    assert.equal(membersMade(), 0, 'no member of the array was made');
    const grown = (process.memoryUsage().heapUsed - heapBefore) / 1e6;
    assert.ok(grown < 400, `the heap grew ${grown.toFixed(0)} MB`);
});

test('a component file holding arrays goes through placing and saving again byte for byte, and says what it needs', () => {
    for (const model of arrayModels()) {
        const document = swarm(held(model));
        const fileText = JSON.stringify(componentDocumentOf(document, swarmId));
        const file = JSON.parse(fileText);
        // A Konjugate without arrays refuses it by name: the requirement, and the sentinel first, a relationship at a node the component has
        // but a state no node has (the released placements, below, keep a relationship whose nodes are there and refuse it at its state).
        assert.ok(file.requires.includes(relationshipArraysRequirement), model.name);
        assert.equal(file.edges[0].sentinel, relationshipArraysRequirement, model.name);
        assert.ok(file.nodes.some((node) => node.id === file.edges[0].source.nodeId), model.name);
        assert.equal(file.edges[0].source.stateId, relationshipArraysSentinelStateId, model.name);
        assert.equal(file.relationshipArrays.length, document.relationshipArrays.length, model.name);
        const { document: placed, first, second } = twoInstances(fileText, document);
        assert.equal(JSON.stringify(componentDocumentOf(placed, first)), fileText, `${model.name}: placed and saved again`);
        // The second instance is the same component, under its own name.
        const secondFile = componentDocumentOf(placed, second);
        assert.equal(JSON.stringify({ ...secondFile, component: { ...secondFile.component, name: file.component.name } }), fileText, `${model.name}: the other instance`);
        // As a library template: the same document, placed the same way.
        const template = buildUserComponentTemplate({ componentDocument: file, name: file.component.name, takenIds: [] });
        const fromLibrary = placeComponent(emptyProject(document), template.document);
        assert.equal(JSON.stringify(componentDocumentOf(fromLibrary.document, fromLibrary.subsystemId)), fileText, `${model.name}: from the library`);
    }
});

test('released v1.4.15 and v2.3.5 refuse a component holding arrays by name, placed from a file, the library or the clipboard, or opened', () => {
    const refusals = [
        [placeInV1, openInV1, `Edge “${relationshipArraysSentinelName}” references a missing source state.`],
        [placeInV2, openInV2, `The relationship “${relationshipArraysSentinelName}” references a missing state at its from end.`]
    ];
    for (const model of arrayModels()) {
        const document = swarm(held(model));
        const file = JSON.parse(JSON.stringify(componentDocumentOf(document, swarmId)));
        const template = buildUserComponentTemplate({ componentDocument: file, name: file.component.name, takenIds: [] }).document;
        // A linked instance's copy holds its definition's document, given the requirement and the sentinel again.
        const linked = placeComponent(emptyProject(document), structuredClone(file), { link: { kind: 'file', fileName: 'swarm.kjt' } });
        const linkedCopy = componentCopyOf(linked.document, linked.subsystemId).document;
        // A project with root ports saved to the library.
        const rooted = held(model);
        rooted.component = { name: 'Rooted', ports: [{ key: 1, stateId: rooted.nodes[0].states[0].id }] };
        const library = projectComponentDocument(rooted);
        // Every other writer writes through fileFormOfHeld: a component file opened and saved (Save, Save as and autosave write
        // fileFormOfHeld(heldRelationshipArrays(...)), the renderer's projectFileContent, and the MCP server fileFormOfHeld), a project with
        // root ports saved, a subsystem copied, and a library entry given a description of its own.
        const resaved = fileFormOfHeld(heldRelationshipArrays(structuredClone(file)));
        const rootedSaved = JSON.parse(JSON.stringify(fileFormOfHeld(heldRelationshipArrays(rooted))));
        const copied = componentCopyOf(document, swarmId).document;
        const described = buildUserComponentTemplate({ componentDocument: file, name: 'Swarm', description: 'Fireflies that flash together.', takenIds: [] }).document;
        const libraryResaved = fileFormOfHeld(heldRelationshipArrays(structuredClone(template)));
        for (const [what, componentDocument] of [
            ['file', file], ['library template', template], ['linked copy', linkedCopy], ['root ports to the library', library], ['file opened and saved', resaved],
            ['project with root ports saved', rootedSaved], ['copied subsystem', copied], ['library template described', described], ['library template opened and saved', libraryResaved],
            ['file opened and saved twice', fileFormOfHeld(heldRelationshipArrays(JSON.parse(JSON.stringify(resaved))))]
        ]) {
            for (const [place, open, message] of refusals) {
                assert.throws(() => place(emptyProject(document), structuredClone(componentDocument)), { message }, `${model.name}: ${what}`);
                assert.throws(() => open(structuredClone(componentDocument)), { message }, `${model.name}: ${what} opened as a project`);
            }
            // One form whatever wrote it: no sentinel at a missing node, which released placement would drop with every array.
            assert.ok(componentDocument.edges.filter((edge) => edge.sentinel).every((edge) => componentDocument.nodes.some((node) => node.id === edge.source.nodeId)), `${model.name}: ${what}`);
        }
        assert.equal(JSON.stringify(resaved), JSON.stringify(file), `${model.name}: opened and saved, byte for byte`);
    }
    // A component without arrays is placed by both, as before.
    const plain = swarm(expandRelationshipArrays(held(allToAllFireflies(4))));
    const plainFile = JSON.parse(JSON.stringify(componentDocumentOf(plain, swarmId)));
    assert.equal(plainFile.requires?.includes(relationshipArraysRequirement) ?? false, false);
    for (const [place] of refusals) assert.equal(place(emptyProject(plain), structuredClone(plainFile)).document.edges.length, plainFile.edges.length);
});

// A project of `document`'s nodes in top-level subsystems: `place(index)` is the subsystem id of node `index`, or null to leave it at the top.
function inSubsystems(document, names, place) {
    const next = structuredClone(document);
    next.subsystems = names.map((name, index) => ({ id: swarmId + index, name, parentSubsystemId: null, position: [0, 0, 0] }));
    next.nodes.forEach((node, index) => {
        const at = place(index);
        if (at === null) delete node.subsystemId; else node.subsystemId = swarmId + at;
    });
    return migrateLegacySubsystems(next);
}

test('released v1.4.15 and v2.3.5 refuse a subsystem holding arrays placed out of a project file, saying why on the card, and place one without as before', () => {
    const released = [
        [placeSubsystemInV1, `Edge “${relationshipArraysSentinelName}” references a missing source state.`],
        [placeSubsystemInV2, `The relationship “${relationshipArraysSentinelName}” references a missing state at its from end.`]
    ];
    const fireflies = held(allToAllFireflies(10));
    const cases = [
        // The array wholly in one subsystem (its definition holds it), the first node, no array's, in another: a sentinel in the first alone.
        ['array in a subsystem', inSubsystems({ ...fireflies, nodes: [{ id: 8_000_000, name: 'Lamp', position: [0, 0, 0], states: [] }, ...fireflies.nodes] }, ['Swarm', 'Lamp'], (index) => (index === 0 ? 1 : 0)), ['Swarm']],
        // The array across two subsystems (the project holds it), the first node in one of them.
        ['array across two', inSubsystems(fireflies, ['Few', 'Many'], (index) => (index < 3 ? 0 : 1)), ['Few', 'Many']],
        // One in a subsystem nested in another.
        ['array in a nested subsystem', (() => {
            const document = structuredClone(fireflies);
            document.subsystems = [{ id: swarmId, name: 'Field', parentSubsystemId: null, position: [0, 0, 0] }, { id: swarmId + 1, name: 'Swarm', parentSubsystemId: swarmId, position: [0, 0, 0] }];
            document.nodes.forEach((node, index) => { node.subsystemId = index === 0 ? swarmId : swarmId + 1; });
            return migrateLegacySubsystems(document);
        })(), ['Field']],
        // The array's definition linked to a file: a released version puts the instance back as its definition's document has it.
        ['linked array in a subsystem', (() => {
            const document = inSubsystems(fireflies, ['Swarm'], () => 0);
            document.subsystemDefinitions.forEach((definition) => { definition.link = { kind: 'file', fileName: 'swarm.kjt' }; });
            return document;
        })(), ['Swarm']]
    ];
    for (const [what, document, refused] of cases) {
        const fileText = JSON.stringify(fileFormOfHeld(document));
        // Opened and saved again, byte for byte, and held as it was.
        assert.equal(JSON.stringify(fileFormOfHeld(heldRelationshipArrays(JSON.parse(fileText)))), fileText, `${what}: saved again`);
        assert.equal(canonicalJson(heldRelationshipArrays(JSON.parse(fileText))), canonicalJson(heldRelationshipArrays(document)), `${what}: held`);
        const offered = describeInV2(JSON.parse(fileText)).subsystems;
        assert.deepEqual(offered.map((item) => item.name).sort(), [...new Set([...refused, ...(what === 'array in a subsystem' ? ['Lamp'] : [])])].sort(), what);
        for (const [place, message] of released) {
            for (const subsystem of offered) {
                if (!refused.includes(subsystem.name)) continue;
                assert.throws(() => place(emptyProject(document), JSON.parse(fileText), subsystem.id), (error) => {
                    assert.equal(error.message, message, `${what}: ${subsystem.name}`);
                    assert.ok(error.card.startsWith(relationshipArraysNotice), `${what}: ${subsystem.name}: the card says why (${error.card})`);
                    return true;
                });
            }
        }
    }
    // A subsystem without an array node is placed by both as before, and its card says nothing new.
    const lamp = cases[0][1];
    const lampId = describeInV2(fileFormOfHeld(lamp)).subsystems.find((item) => item.name === 'Lamp').id;
    for (const [place] of released) {
        const placed = place(emptyProject(lamp), JSON.parse(JSON.stringify(fileFormOfHeld(lamp))), lampId);
        assert.equal(placed.document.nodes.length, 1);
        assert.equal(placed.card.includes(relationshipArraysNotice), false);
    }
});

test('a component file with arrays starts its description with the notice released versions show on the card, which this version never shows', () => {
    for (const model of arrayModels()) {
        const document = swarm(held(model));
        document.subsystemDefinitions[0].document.component.description = 'Fireflies that flash together.';
        const file = JSON.parse(JSON.stringify(componentDocumentOf(document, swarmId)));
        const template = buildUserComponentTemplate({ componentDocument: file, name: 'Swarm', description: 'Typed in the library.', takenIds: [] }).document;
        const bare = JSON.parse(JSON.stringify(componentDocumentOf(swarm(held(model)), swarmId)));
        for (const [what, componentDocument, shown] of [['file', file, 'Fireflies that flash together.'], ['library template', template, 'Typed in the library.'], ['no description', bare, '']]) {
            // What the released card shows: the notice, then the description.
            for (const describe of [describeInV1, describeInV2]) {
                assert.equal(describe(componentDocument).description, shown ? `${relationshipArraysNotice} ${shown}` : relationshipArraysNotice, `${model.name}: ${what}`);
            }
            // This version's card, and the document as it holds it, have the description alone.
            assert.equal(describeComponentDocument(componentDocument).description, shown, `${model.name}: ${what}`);
            const kept = heldRelationshipArrays(structuredClone(componentDocument)).component;
            assert.equal(kept.description, shown || undefined, `${model.name}: ${what}`);
            assert.equal('description' in kept, Boolean(shown), `${model.name}: ${what}`);
            // Opened as a project, its component block is held the same (the renderer's loadProjectDocument).
            assert.equal(canonicalJson(heldComponentBlock(componentDocument)), canonicalJson(kept), `${model.name}: ${what} opened as a project`);
            assert.equal(JSON.stringify(fileFormOfHeld(heldRelationshipArrays(structuredClone(componentDocument)))), JSON.stringify(componentDocument), `${model.name}: ${what} saved again`);
            // Placed and written as a component again, the description is as it was.
            const placed = placeComponent(emptyProject(document), structuredClone(componentDocument));
            assert.equal(JSON.stringify(componentDocumentOf(placed.document, placed.subsystemId).component.description), JSON.stringify(componentDocument.component.description), `${model.name}: ${what} placed`);
        }
    }
    // An empty description is kept apart from none.
    const empty = swarm(held(allToAllFireflies(4)));
    empty.subsystemDefinitions[0].document.component.description = '';
    const emptyFile = componentDocumentOf(empty, swarmId);
    assert.equal(emptyFile.component.description, `${relationshipArraysNotice} `);
    assert.equal(heldRelationshipArrays(emptyFile).component.description, '');
    // Without arrays, the description is as it always was.
    const plain = swarm(expandRelationshipArrays(held(allToAllFireflies(4))));
    plain.subsystemDefinitions[0].document.component.description = 'Plain.';
    assert.equal(componentDocumentOf(plain, swarmId).component.description, 'Plain.');
});

test('instances of a component holding arrays are their expanded relationships', () => {
    for (const model of arrayModels()) {
        const packed = swarm(held(model));
        const expanded = swarm(expandRelationshipArrays(held(model)));
        const onPacked = twoInstances(JSON.stringify(componentDocumentOf(packed, swarmId)), packed).document;
        const onExpanded = twoInstances(JSON.stringify(componentDocumentOf(expanded, swarmId)), expanded).document;
        assertAlike(onPacked, onExpanded, `${model.name}: two instances`);
        // What the engine is given has no key, and the arrays as entries.
        const stripped = stripComponents(onPacked);
        assert.ok(stripped.relationshipArrays.every((entry) => entry.definitionKey === undefined), model.name);
        assert.equal(stripped.subsystemDefinitions, undefined);
    }
});

test('a change to an instance\'s array, a member\'s own value or a member detached, goes to every instance through the definition', () => {
    const document = swarm(held(allToAllFireflies(5)));
    const fileText = JSON.stringify(componentDocumentOf(document, swarmId));
    const { document: placed, first, second } = twoInstances(fileText, document);
    const entryOf = (model, subsystemId) => model.relationshipArrays.find((entry) => model.nodes.find((node) => node.id === entry.members.nodes.list[0]).subsystemId === subsystemId);
    // A member of the first instance's array detached and changed alone: the second's member at the same place is detached and changed too.
    const one = entryOf(placed, first);
    const memberId = one.memberIds.first + one.memberIds.step * 3;
    let next = detachArrayMember(placed, one.id, memberId);
    next.edges.find((edge) => edge.id === memberId).name = 'Changed alone';
    next = setArrayMemberParameter(next, one.id, one.memberIds.first, next.relationshipArrays[0].definition.parameters[0].symbol, 0.5) ?? next;
    const report = syncDefinitions(next, { preferredSubsystemId: first });
    assert.ok(report.changed);
    const two = entryOf(next, second);
    assert.deepEqual(two.detached, [two.memberIds.first + two.memberIds.step * 3]);
    assert.equal(next.edges.find((edge) => edge.id === two.detached[0]).name, 'Changed alone');
    assert.deepEqual(two.perMember, entryOf(next, first).perMember);
    // As for the expanded relationships: the same relationships in both instances.
    const flat = expandRelationshipArrays(next);
    const named = (subsystemId) => sorted(unnumbered(flat.edges.filter((edge) => flat.nodes.find((node) => node.id === edge.source.nodeId).subsystemId === subsystemId)));
    assert.deepEqual(named(first), named(second));
    // Saved and placed again, the change is the component's.
    const saved = JSON.stringify(componentDocumentOf(next, first));
    const again = twoInstances(saved, next);
    assert.equal(JSON.stringify(componentDocumentOf(again.document, again.first)), saved);
});

test('a node moved out of an instance takes its array\'s members at it with it, packed, the rest staying the definition\'s, as for its expanded relationships', () => {
    const moveOut = (model) => {
        const next = structuredClone(model);
        const node = next.nodes.find((candidate) => candidate.subsystemId === swarmId);
        node.subsystemId = null;
        // As the canvas does: the node is no longer made from the definition.
        const strip = (value) => {
            if (Array.isArray(value)) value.forEach(strip);
            else if (value && typeof value === 'object') { delete value.definitionKey; Object.values(value).forEach(strip); }
        };
        strip(node);
        syncDefinitions(next, { preferredSubsystemId: swarmId });
        return next;
    };
    const base = (document) => {
        const placed = placeAnotherInstance(swarm(document), swarmId).document;
        syncDefinitions(placed);
        return placed;
    };
    const placed = base(held(allToAllFireflies(6)));
    const edgesBefore = placed.edges.length;
    resetMembersMade();
    const packed = moveOut(placed);
    assert.equal(membersMade(), 0, 'no member is made');
    const expanded = moveOut(base(expandRelationshipArrays(held(allToAllFireflies(6)))));
    assertAlike(packed, expanded, 'a node moved out');
    // The first instance's entry keeps its key over the five nodes left, the node moved out a hole; its five members there cross the
    // boundary as an entry of the model's own, packed, listed by pair with their ids and names; no relationship is made.
    const entry = packed.relationshipArrays.find((candidate) => candidate.members.nodes?.list.includes(null) && candidate.definitionKey != null);
    assert.equal(entry.members.nodes.list.filter((id) => id != null).length, 5);
    const crossing = packed.relationshipArrays.filter((candidate) => candidate.members.pattern === 'pairs');
    assert.equal(crossing.length, 1);
    assert.equal(crossing[0].definitionKey, undefined);
    assert.equal(crossing[0].members.pairs.length, 5);
    assert.equal(crossing[0].memberIds.list.length, 5);
    assert.equal(packed.edges.length, edgesBefore);
    // Dissolved (its keys taken off, as the canvas does), its array is the model's, with its members as they were.
    const dissolved = structuredClone(packed);
    const second = dissolved.subsystems.find((subsystem) => subsystem.id !== swarmId);
    dissolved.subsystems = dissolved.subsystems.filter((subsystem) => subsystem !== second);
    dissolved.nodes.forEach((node) => { if (node.subsystemId === second.id) node.subsystemId = null; });
    const before = modelRelationships(dissolved).count();
    syncDefinitions(dissolved);
    assert.equal(modelRelationships(dissolved).count(), before);
    assert.equal(dissolved.relationshipArrays.filter((candidate) => candidate.definitionKey == null).length, 2);
});

test('nodes moved out of a subsystem holding the 1,000-firefly array make no member, and undo puts the model back byte for byte', () => {
    const document = swarm(heldRelationshipArrays(largeModel('allToAllArray', 1000).document));
    const strip = (value) => {
        if (Array.isArray(value)) value.forEach(strip);
        else if (value && typeof value === 'object') { delete value.definitionKey; Object.values(value).forEach(strip); }
    };
    for (const count of [1, 100]) {
        const before = JSON.stringify(document);
        const next = JSON.parse(before);
        // As the canvas moves them (moveNodesToSubsystem): out of the subsystem, their keys taken off, the entries kept for undo.
        const saved = next.nodes.slice(0, count).map((node) => structuredClone(node));
        const arraysBefore = next.relationshipArrays;
        next.nodes.slice(0, count).forEach((node) => { node.subsystemId = null; strip(node); });
        resetMembersMade();
        syncDefinitions(next, { preferredSubsystemId: swarmId });
        assert.equal(membersMade(), 0, `${count} moved: no member made`);
        assert.equal(next.edges.length, 0, `${count} moved: no relationship made`);
        assert.equal(modelRelationships(next).count(), 499500, `${count} moved: every member kept`);
        const [inside, crossing] = next.relationshipArrays;
        assert.equal(inside.members.nodes.list.filter((id) => id == null).length, count);
        assert.ok(inside.definitionKey != null);
        assert.equal(crossing.members.pattern, 'pairs');
        assert.equal(crossing.members.pairs.length, 999 * count - count * (count - 1) / 2);
        assert.equal(crossing.definitionKey, undefined);
        // Undo, as the canvas does it: the nodes back with their keys, the entries as they were before the move; synced again, the model
        // is as it was, byte for byte.
        saved.forEach((node, index) => { next.nodes[index] = node; });
        next.relationshipArrays = arraysBefore;
        syncDefinitions(next, { preferredSubsystemId: swarmId });
        assert.equal(JSON.stringify(next), before, `${count} moved: undone`);
        assert.equal(membersMade(), 0);
    }
});

test('a project with root ports saved to the library, a linked component updated and an instance separated keep arrays packed', () => {
    const model = held(allToAllFireflies(4));
    const project = declareRootPort(structuredClone(model), { stateId: model.nodes[0].states[0].id }).document;
    const asComponent = projectComponentDocument(project, { name: 'Fireflies' });
    assert.equal(asComponent.relationshipArrays.length, 1);
    assert.ok(asComponent.requires.includes(relationshipArraysRequirement));
    assert.ok(asComponent.edges[0].sentinel !== undefined);
    resetMembersMade();
    const placed = placeComponent(emptyProject(model), asComponent, { link: { kind: 'library', templateId: 'user_fireflies', sha256: 'a' } });
    assert.equal(placed.document.relationshipArrays.length, 1);
    assert.ok(placed.document.subsystemDefinitions[0].document.edges.every((edge) => edge.sentinel === undefined), 'the definition is held without the sentinel');
    // A new version of the linked component, its pulses stronger: every instance follows, its array replaced by the new one's.
    const nextVersion = structuredClone(asComponent);
    const parameter = nextVersion.relationshipArrays[0].definition.parameters.find((entry) => typeof entry.value === 'number');
    parameter.value *= 2;
    assert.deepEqual(linkConflicts(placed.document, placed.definitionId, nextVersion), []);
    const updated = refreshDefinition(placed.document, placed.definitionId, nextVersion, { link: { sha256: 'b' } });
    assert.deepEqual(updated.removedEdgeIds, []);
    assert.equal(updated.document.relationshipArrays.length, 1);
    assert.equal(updated.document.relationshipArrays[0].id, placed.document.relationshipArrays[0].id, 'the entry keeps its id');
    assert.equal(updated.document.relationshipArrays[0].definition.parameters.find((entry) => entry.symbol === parameter.symbol).value, parameter.value);
    const separated = separateInstance(updated.document, placed.subsystemId);
    assert.equal(separated.relationshipArrays.length, 1);
    assert.equal(membersMade(), 0);
});

test('a component without arrays is centred on its middle at every save, as it always was, to the last bit', () => {
    const node = (index, position) => ({ id: 10 + index * 3, name: `N${index}`, subsystemId: 1, ...(position ? { position } : {}), states: [{ id: 11 + index * 3, name: 'x', symbol: 'x', initialValue: 0 }] });
    const project = (positions) => ({
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: positions.map((position, index) => node(index, position)), edges: [],
        subsystems: [{ id: 1, name: 'S', parentSubsystemId: null, position: [0, 0, 0] }]
    });
    // Centred but for rounding: moved by its rounded middle all the same (what a component placed and saved again writes).
    assert.deepEqual(componentDocumentOf(project([[0.1, 0, 0], [0.2, 0, 0], [-0.3, 0, 0]]), 1).nodes.map((item) => item.position), [[0.09999999999999999, 0, 0], [0.19999999999999998, 0, 0], [-0.3, 0, 0]]);
    // Centred exactly: a node without a position is written at the middle.
    assert.deepEqual(componentDocumentOf(project([undefined, [-1, 0, 0], [1, 0, 0]]), 1).nodes.map((item) => item.position), [[0, 0, 0], [-1, 0, 0], [1, 0, 0]]);
    // A project with root ports saved to the library, the same.
    const rooted = project([[0.1, 0, 0], [0.2, 0, 0], [-0.3, 0, 0]]);
    delete rooted.subsystems;
    rooted.nodes.forEach((item) => { delete item.subsystemId; });
    rooted.component = { name: 'R', ports: [{ key: 1, stateId: 11 }] };
    assert.deepEqual(projectComponentDocument(rooted).nodes.map((item) => item.position), [[0.09999999999999999, 0, 0], [0.19999999999999998, 0, 0], [-0.3, 0, 0]]);
});
