/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Every feature that acts on a model's relationships acts on a relationship array as on its expanded relationships (docs/relationshipArrays.md,
// Reading a model's relationships): the same feature run on the model with its arrays held packed and on the same model expanded gives the
// same model, compared as its expanded relationships. The assistant's (and an agent's) changes to one member and to every member, another
// instance of a component holding members, a subsystem replaced by its FMU across which members cross, a fitted array parameter, and what the
// modules beside the canvas read of a model (the FMU interface's counts, the twin's readers, native parts, rings, a model's differences).

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssistantProposal } from '../src/assistantOperations.mjs';
import { migrateLegacySubsystems, placeAnotherInstance } from '../src/components.mjs';
import { replaceInstanceWithFmu } from '../src/fmuReplacement.mjs';
import { fmuExportInterface } from '../src/fmuInterface.mjs';
import { describeModelDiff, diffModels } from '../src/modelDiff.mjs';
import { modelRelationships } from '../src/modelRelationships.mjs';
import { nativePartsOf } from '../src/nativeParts.mjs';
import {
    arrayMembers, arrayParameterIds, arrayTuningVariables, canonicalJson, expandRelationshipArrays, heldRelationshipArrays, packRelationshipArrays, storeAsRelationshipArray,
    withArrayFittedValues, withArrayTuningLinked
} from '../src/relationshipArrays.mjs';
import { twinOutline } from '../src/twinOutline.mjs';
import { updateRings } from '../src/ratesAndUpdates.mjs';
import { allToAllFireflies, perMemberFireflies } from './fixtures/relationshipArrayModels.mjs';
import { replacementHost } from './fixtures/fmuReplacementHost.mjs';

const held = (model) => heldRelationshipArrays(packRelationshipArrays(model.arrayed));
const sorted = (edges) => edges.map(canonicalJson).sort();
// Two models alike: the same relationships, an array's members as relationships, whatever the order, and the same everything else.
function assertAlike(packed, expanded, message) {
    const flat = expandRelationshipArrays(packed);
    assert.deepEqual(sorted(flat.edges), sorted(expanded.edges), message);
    const rest = (document) => canonicalJson({ ...document, edges: undefined, relationshipArrays: undefined, requires: undefined });
    assert.equal(rest(flat), rest(expanded), message);
}
const proposal = (operations) => ({ proposalVersion: 1, operations });

test('the assistant\'s change to one member is a column or a detach, and its removal a hole, as on the expanded relationships', () => {
    for (const model of [perMemberFireflies(), allToAllFireflies(5)]) {
        const packed = held(model);
        const expanded = expandRelationshipArrays(packed);
        const view = modelRelationships(packed);
        const [record] = view.arrays;
        const members = [...arrayMembers(record)];
        const member = view.memberEdge(members[3].id);
        const [parameter] = member.parameters;
        const own = parameter.sharedParameterId === undefined;
        const cases = [
            [{ kind: 'removeEntity', entityRef: members[1].id }],
            [{ kind: 'updateEdge', edgeRef: members[2].id, enabled: false }],
            [{ kind: 'updateEdge', edgeRef: members[2].id, name: 'The strongest pulse' }],
            ...(own ? [[{ kind: 'updateParameter', parameterRef: parameter.id, value: 0.5 }], [{ kind: 'updateParameter', parameterRef: parameter.id, unit: '1' }]] : [])
        ];
        for (const operations of cases) {
            const onPacked = applyAssistantProposal(packed, proposal(operations)).document;
            const onExpanded = applyAssistantProposal(expanded, proposal(operations)).document;
            assertAlike(onPacked, onExpanded, `${model.name}: ${JSON.stringify(operations)}`);
        }
        // A new value for one member's own parameter stays in its array, its place in the column; any other change detaches it.
        if (own) {
            const column = applyAssistantProposal(packed, proposal([{ kind: 'updateParameter', parameterRef: parameter.id, value: 0.5 }])).document;
            assert.equal(column.edges.length, packed.edges.length, model.name);
            assert.equal(column.relationshipArrays[0].perMember.parameters.epsilon[members[3].index], 0.5);
        }
        const disabled = applyAssistantProposal(packed, proposal([{ kind: 'updateEdge', edgeRef: members[2].id, enabled: false }])).document;
        assert.deepEqual(disabled.relationshipArrays[0].detached, [members[2].id]);
    }
});

test('the assistant\'s change to every member is the array\'s definition, as a change to each of its expanded relationships', () => {
    const packed = held(perMemberFireflies());
    const expanded = expandRelationshipArrays(packed);
    const [record] = packed.relationshipArrays;
    const onPacked = applyAssistantProposal(packed, proposal([{ kind: 'updateArrayParameter', arrayRef: record.id, symbol: 'epsilon', value: 0.07, unit: '1' }]));
    const ids = modelRelationships(packed).arrays.flatMap((entry) => [...modelRelationships(packed).members({ record: entry })]).map((edge) => edge.parameters[0].id);
    const onExpanded = applyAssistantProposal(expanded, proposal(ids.flatMap((id) => [{ kind: 'updateParameter', parameterRef: id, value: 0.07, unit: '1' }])));
    assertAlike(onPacked.document, onExpanded.document, 'every member\'s strength');
    assert.equal(onPacked.document.relationshipArrays[0].perMember, undefined, 'The column is gone: one value for every member.');
    assert.equal(onPacked.changes.length, 1);
    // A parameter linked to a shared one is changed there.
    const linked = held(allToAllFireflies(4));
    assert.throws(() => applyAssistantProposal(linked, proposal([{ kind: 'updateArrayParameter', arrayRef: linked.relationshipArrays[0].id, symbol: 'epsilon', value: 1 }])), /shared/);
});

test('an id the assistant gives is never one an array\'s members have', () => {
    const packed = held(allToAllFireflies(5));
    const { document, temporaryReferences } = applyAssistantProposal(packed, proposal([{ kind: 'addNode', ref: 'lamp', name: 'Lamp' }]));
    const taken = new Set(expandRelationshipArrays(packed).edges.flatMap((edge) => [edge.id, ...(edge.parameters ?? []).map((parameter) => parameter.id), ...(edge.resets ?? []).map((reset) => reset.id)]));
    assert.ok(!taken.has(temporaryReferences.lamp), 'The new node took an array member\'s id.');
    assert.ok(document.nodes.some((node) => node.name === 'Lamp'));
});

// Six fireflies, the first three in a subsystem made a component instance.
function swarm(document) {
    const next = structuredClone(document);
    next.subsystems = [{ id: 70001, name: 'Trio', parentSubsystemId: null, position: [0, 0, 0] }];
    next.nodes.slice(0, 3).forEach((node) => { node.subsystemId = 70001; });
    return migrateLegacySubsystems(next);
}

test('another instance of a component holding an array\'s members has their relationships, as for the expanded relationships', () => {
    const packed = swarm(held(allToAllFireflies(6)));
    const expanded = swarm(expandRelationshipArrays(held(allToAllFireflies(6))));
    const onPacked = placeAnotherInstance(packed, 70001).document;
    const onExpanded = placeAnotherInstance(expanded, 70001).document;
    // Alike but for the numbers new things are given: the packed model numbers them after its array's own id, which the expanded model
    // has not, and a definition's keys for the members it now holds after its own.
    const unnumbered = (document) => JSON.parse(JSON.stringify(document, (key, value) => (typeof value === 'number' && (key === 'id' || key.endsWith('Id') || key.endsWith('Key')) ? 0 : value)));
    assertAlike(unnumbered(expandRelationshipArrays(onPacked)), unnumbered(onExpanded), 'another instance');
    // The members inside the first instance are its relationships now, the rest of the array's still its own.
    const view = modelRelationships(onPacked);
    assert.equal(view.count(), modelRelationships(onExpanded).count());
    assert.equal(onPacked.relationshipArrays[0].detached.length, 3);
});

test('a subsystem replaced by its FMU takes the array members inside it, and moves those crossing at its ports, as its expanded relationships', () => {
    // The controller's command drives two valves alike, the two stored as one array crossing the instance at its out port.
    const { document, subsystemId } = replacementHost();
    document.nodes.push({ id: 1007, name: 'Second valve', position: [8, -3, 0], states: [{ id: 1008, name: 'Opening', symbol: 'opening', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] });
    const drive = document.edges.find((edge) => edge.id === 2003);
    document.edges.push({ ...structuredClone(drive), id: 2013, name: 'Drive', target: { nodeId: 1007, stateId: 1008 }, equationModel: { ...structuredClone(drive.equationModel), output: { role: 'target', stateId: 1008 } } });
    const arrayed = storeAsRelationshipArray(document, [2003, 2013], { id: 95000 }).document;
    const packed = heldRelationshipArrays(arrayed);
    assert.equal(packed.relationshipArrays.length, 1, 'The two drives were not stored as one array.');
    const expanded = expandRelationshipArrays(packed);
    const ports = {
        name: 'PortedController', fmiVersion: '3.0',
        inputs: [
            { key: 'setpoint', name: 'setpoint', causality: 'input', variability: 'continuous', type: 'Float64', unit: 'degC', start: 20 },
            { key: 'measurement', name: 'measurement', causality: 'input', variability: 'continuous', type: 'Float64', unit: 'degC', start: 18 },
            { key: 'g', name: 'g', causality: 'parameter', variability: 'tunable', type: 'Float64', unit: '1/s', start: 0.5 }
        ],
        outputs: [{ key: 'command', name: 'command', type: 'Float64', start: 0 }]
    };
    const fmu = { fmuPorts: ports, guid: 'g', version: '3.0', newId: (() => { let next = 500000; return () => next++; })() };
    const onPacked = replaceInstanceWithFmu(packed, subsystemId, { ...fmu, newId: (() => { let next = 500000; return () => next++; })() });
    const onExpanded = replaceInstanceWithFmu(expanded, subsystemId, { ...fmu, newId: (() => { let next = 500000; return () => next++; })() });
    assertAlike(onPacked.document, onExpanded.document, 'replaced by its FMU');
    // Both drives now read the FMU's command.
    const drives = expandRelationshipArrays(onPacked.document).edges.filter((edge) => edge.name === 'Drive');
    assert.deepEqual(drives.map((edge) => edge.source.nodeId), [onPacked.nodeId, onPacked.nodeId]);
});

test('an array\'s own parameter is fitted once for every member: linked to a shared parameter for the fit, its value written back to every member', () => {
    const packed = held(allToAllFireflies(5));
    const [parameter] = packed.relationshipArrays[0].definition.parameters;
    delete parameter.sharedParameterId;
    Object.assign(parameter, { value: 0.1, tuning: { minimum: 0.05, maximum: 0.2 } });
    const [variable] = arrayTuningVariables(packed);
    assert.equal(variable.symbol, 'epsilon');
    assert.deepEqual(arrayTuningVariables(packed), [variable], 'The same document gave other ids.');
    const linked = withArrayTuningLinked(packed);
    const shared = linked.sharedParameters.find((entry) => entry.id === variable.parameterId);
    assert.deepEqual(shared.tuning, { minimum: 0.05, maximum: 0.2 });
    assert.equal(linked.relationshipArrays[0].definition.parameters[0].sharedParameterId, variable.parameterId);
    assert.ok(!expandRelationshipArrays(packed).edges.some((edge) => edge.id === variable.parameterId || edge.parameters?.some((item) => item.id === variable.parameterId)));
    // Every member's value, as fitting each expanded relationship's to the same value.
    const fitted = withArrayFittedValues(packed, new Map([[variable.parameterId, 0.13]]));
    assert.ok(expandRelationshipArrays(fitted).edges.every((edge) => edge.parameters[0].value === 0.13));
});

test('what the modules beside the canvas read of a model is the same of its arrays as of their expanded relationships', () => {
    // The FMU interface's baked parameters: an array's own parameter in every member.
    const ported = (document) => ({ ...document, component: { ports: [{ key: 'x', stateId: document.nodes[0].states[0].id, name: 'x', direction: 'out' }] } });
    for (const model of [perMemberFireflies(), allToAllFireflies(5)]) {
        const packed = held(model);
        const expanded = expandRelationshipArrays(packed);
        assert.deepEqual(fmuExportInterface(ported(packed))?.baked, fmuExportInterface(ported(expanded))?.baked, model.name);
        // The twin's readers of each shared parameter.
        assert.deepEqual(twinOutline(packed).readers, twinOutline(expanded).readers, model.name);
        assert.deepEqual(updateRings(packed), updateRings(expanded), model.name);
    }
    // A program written once in an array's definition is one native part, at the array.
    const program = held(allToAllFireflies(4));
    program.relationshipArrays[0].definition.implementation = { kind: 'python', source: 'def f(): pass', providerApiVersion: 2 };
    assert.equal(nativePartsOf(program).length, 1);
    // A changed array is said as a changed relationship, by its name.
    const before = held(perMemberFireflies());
    const after = applyAssistantProposal(before, proposal([{ kind: 'updateArrayParameter', arrayRef: before.relationshipArrays[0].id, symbol: 'epsilon', value: 0.2 }])).document;
    assert.match(describeModelDiff(diffModels(before, after)).join('\n'), /Pulses/);
});

test('an array\'s own parameter made live by the assistant is one live control for every member, listed for a fork under the engine\'s id', async () => {
    const { arrayLiveVariables } = await import('../src/relationshipArrays.mjs');
    const { tuningTargets } = await import('../src/mcpServer/tools.mjs');
    const packed = held(perMemberFireflies());
    const record = packed.relationshipArrays[0];
    const live = applyAssistantProposal(packed, proposal([{ kind: 'updateArrayParameter', arrayRef: record.id, symbol: 'epsilon', value: 0.05, mode: 'live' }])).document;
    assert.equal(live.relationshipArrays[0].definition.parameters[0].mode, 'live');
    const [variable] = arrayLiveVariables(live);
    const target = tuningTargets(live).find((entry) => entry.arrayId === record.id);
    assert.deepEqual([target.live, target.id], [true, variable.parameterId]);
});

test('the web edition readies its Python and C++ providers for a program written once in an array\'s definition', async () => {
    const { hasCppProviderImplementation, hasPythonProviderImplementation } = await import('../src/webEngineAdapter.mjs');
    const { collectCppProviderSources } = await import('../src/webCppProviderBridge.mjs');
    const withProgram = (kind) => {
        const packed = held(allToAllFireflies(4));
        packed.relationshipArrays[0].definition.implementation = { kind, source: `${kind} source`, providerApiVersion: 2 };
        return JSON.stringify(packed);
    };
    assert.equal(hasPythonProviderImplementation(withProgram('python')), true);
    assert.equal(hasCppProviderImplementation(withProgram('cpp')), true);
    assert.deepEqual(collectCppProviderSources(withProgram('cpp')), ['cpp source']);
    assert.equal(hasPythonProviderImplementation(JSON.stringify(held(allToAllFireflies(4)))), false);
});

test('a proposal that changes one member and its parameter both detaches it once, and says kinds with the array\'s members', async () => {
    const packed = held(perMemberFireflies());
    const expanded = expandRelationshipArrays(packed);
    const view = modelRelationships(packed);
    const member = view.memberEdge([...arrayMembers(view.arrays[0])][2].id);
    const operations = [
        { kind: 'updateEdge', edgeRef: member.id, name: 'Strong pulse' },
        { kind: 'updateParameter', parameterRef: member.parameters[0].id, value: 0.9 }
    ];
    const onPacked = applyAssistantProposal(packed, proposal(operations)).document;
    assertAlike(onPacked, applyAssistantProposal(expanded, proposal(operations)).document, 'a member changed and its parameter');
    assert.equal(onPacked.edges.find((edge) => edge.id === member.id).parameters[0].value, 0.9);
    // Saying kinds (a proposal giving a state a kind in a model that says none) reads the array's members as the expanded model's relationships.
    // The kind given is Rate, with a new start value: the firefly's phase has a reset, which an Update may not have, and is a Rate already.
    const kinds = [{ kind: 'updateState', stateRef: packed.nodes[0].states[0].id, stateKind: 'rate', initialValue: 0.25 }];
    assertAlike(applyAssistantProposal(packed, proposal(kinds)).document, applyAssistantProposal(expanded, proposal(kinds)).document, 'kinds said');
});

test('a linked component\'s ports, its conflicts and its update with them removed read an array crossing it as its expanded relationships', async () => {
    const { instancePorts, linkConflicts, refreshDefinition } = await import('../src/components.mjs');
    const { replacementComponent } = await import('./fixtures/fmuReplacementHost.mjs');
    // The controller's command drives two valves alike, stored as one array crossing the instance at its out port.
    const { document, subsystemId } = replacementHost();
    document.nodes.push({ id: 1007, name: 'Second valve', position: [8, -3, 0], states: [{ id: 1008, name: 'Opening', symbol: 'opening', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] });
    const drive = document.edges.find((edge) => edge.id === 2003);
    document.edges.push({ ...structuredClone(drive), id: 2013, target: { nodeId: 1007, stateId: 1008 }, equationModel: { ...structuredClone(drive.equationModel), output: { role: 'target', stateId: 1008 } } });
    const packed = heldRelationshipArrays(storeAsRelationshipArray(document, [2003, 2013], { id: 95000 }).document);
    assert.equal(packed.relationshipArrays.length, 1);
    const expanded = expandRelationshipArrays(packed);
    const definitionId = packed.subsystems.find((subsystem) => subsystem.id === subsystemId).definitionId;
    assert.deepEqual(instancePorts(packed, subsystemId), instancePorts(expanded, subsystemId));
    // The component no longer offers its command: both drives are what would be lost, and Update and remove takes them.
    const nextComponent = structuredClone(replacementComponent);
    nextComponent.component.ports = nextComponent.component.ports.filter((port) => port.name !== 'command');
    const conflicts = (model) => linkConflicts(model, definitionId, nextComponent).map((conflict) => ({ ...conflict, edgeIds: [...conflict.edgeIds].sort() }));
    assert.deepEqual(conflicts(packed), conflicts(expanded));
    assert.deepEqual(conflicts(packed)[0].edgeIds, [2003, 2013]);
    const onPacked = refreshDefinition(packed, definitionId, nextComponent, { removeConflicts: true, allocateId: (() => { let next = 600000; return () => next++; })() });
    const onExpanded = refreshDefinition(expanded, definitionId, nextComponent, { removeConflicts: true, allocateId: (() => { let next = 600000; return () => next++; })() });
    assertAlike(onPacked.document, onExpanded.document, 'updated, the conflicts removed');
    assert.deepEqual([...onPacked.removedEdgeIds].sort(), [...onExpanded.removedEdgeIds].sort());
});

test('what an array\'s members read a step late is what its expanded relationships read', async () => {
    const { lateReads } = await import('../src/ratesAndUpdates.mjs');
    const { diffusionArray } = await import('./fixtures/relationshipArrayModels.mjs');
    for (const updates of [false, true]) {
        const packed = held(diffusionArray(0.2));
        // Every body's temperature an Update (what its relationships give is its next value), or a Rate.
        if (updates) for (const node of packed.nodes) node.states[0].kind = 'update';
        const sorted = (result) => ({ behind: result.behind, reads: result.reads.map((read) => JSON.stringify(read)).sort() });
        const onPacked = sorted(lateReads(packed));
        const onExpanded = sorted(lateReads(expandRelationshipArrays(packed)));
        assert.deepEqual(onPacked, onExpanded, updates ? 'Updates' : 'Rates');
        if (updates) assert.ok(onPacked.reads.length > 0, 'Nothing read late to compare.');
    }
});

test('a run\'s program warning, a run failure and what an example needs name an array\'s member, or its program, as its expanded relationship', async () => {
    const { captureProgramWarnings, programWarningIssues } = await import('../src/programWarnings.mjs');
    const { describeRunFailure } = await import('../src/runFailure.mjs');
    const { exampleNeeds } = await import('../src/exampleNeeds.mjs');
    const { programArray } = await import('./fixtures/relationshipArrayModels.mjs');
    const packed = held(programArray('cpp', '// a program'));
    const expanded = expandRelationshipArrays(packed);
    const memberId = packed.relationshipArrays[0].memberIds.first + 2 * packed.relationshipArrays[0].memberIds.step;
    // A program's port left unbound, found by the engine on a member: said on the relationship, as for its expanded one.
    const result = { programWarnings: [{ code: 'inputUnbound', language: 'cpp', port: 'cold', entityIds: [memberId] }] };
    const issues = (document) => programWarningIssues(captureProgramWarnings(result, document), document);
    assert.equal(issues(packed).length, 1);
    assert.deepEqual(issues(packed), issues(expanded));
    // A run failure naming a member by its number names it by its name.
    const failure = (document) => describeRunFailure(`The relationship ${memberId} produced a non-finite value.`, document).title;
    assert.equal(failure(packed), failure(expanded));
    assert.match(failure(packed), /'Conduction'/);
    // A program written once in the array is a C++ program the model needs.
    assert.deepEqual(exampleNeeds(packed), exampleNeeds(expanded));
    assert.ok(exampleNeeds(packed).includes('cppProgram'));
});

test('an objective may name an array\'s own constant parameter, and a live twin offers, tracks and refits its tunable one, each as one value for every member', async () => {
    const { objectiveVocabulary } = await import('../src/renderer/tuningObjective.mjs');
    const { tunableParameters, withValues, describeRefit } = await import('../src/twinOutline.mjs');
    const { withArrayTwinLinked } = await import('../src/relationshipArrays.mjs');
    const packed = held(allToAllFireflies(5));
    const [parameter] = packed.relationshipArrays[0].definition.parameters;
    delete parameter.sharedParameterId;
    parameter.value = 0.1;
    // A constant: the objective's names include it once, with the id the fit's document gives it and its value.
    const [id] = [...arrayParameterIds(packed).values()];
    const linked = withArrayTuningLinked(packed);
    const named = objectiveVocabulary(linked).variables.find((variable) => variable.id === id);
    assert.deepEqual({ kind: named?.kind, value: named?.value }, { kind: 'parameter', value: 0.1 }, 'The array\'s constant parameter is not in the objective\'s names.');
    assert.equal(linked.relationshipArrays[0].definition.parameters[0].sharedParameterId, id);
    assert.ok(!objectiveVocabulary(linked).parameters.find((entry) => entry.name === named.name).tunable);
    // The expanded relationships run as the linked array: the shared parameter carries the same value every member read.
    assert.ok(expandRelationshipArrays(linked).edges.every((edge) => edge.parameters[0].sharedParameterId === id));
    assert.equal(linked.sharedParameters.find((shared) => shared.id === id).value, 0.1);

    // Tunable: the twin is given it as one shared parameter it may set, track and refit.
    parameter.tuning = { minimum: 0.05, maximum: 0.2 };
    const twin = withArrayTwinLinked(packed);
    const [tunable] = tunableParameters(twin);
    assert.deepEqual({ parameterId: tunable?.parameterId, value: tunable?.value, minimum: tunable?.minimum, maximum: tunable?.maximum }, { parameterId: id, value: 0.1, minimum: 0.05, maximum: 0.2 });
    assert.equal(withValues(twin, [{ parameterId: id, value: 0.15 }]).sharedParameters.find((shared) => shared.id === id).value, 0.15);
    assert.equal(describeRefit(twin, [{ parameterId: id, value: 0.15 }])[0].from, 0.1);
    // A twin's constants stay the array's own (only what it may set is linked).
    delete parameter.tuning;
    assert.equal(withArrayTwinLinked(packed), packed);
});

test('a run\'s manifest counts an array\'s members as relationships, and new nodes joined only by members are laid out source before target', async () => {
    const { runManifest } = await import('../src/launcherRuns.mjs');
    const { layOutNewNodes } = await import('../src/mcpServer/tools.mjs');
    const packed = held(allToAllFireflies(5));
    const manifest = runManifest({ modelSha256: 'x', appVersion: '0', addon: { addonId: 'a', name: 'a', version: '1' }, importerId: 'i', inputs: [], document: packed, config: {}, scenario: null, files: [] });
    assert.equal(manifest.model.edges, expandRelationshipArrays(packed).edges.length);
    assert.equal(manifest.model.edges, 10);
    // Three nodes added, reached one from the next only by an array's members.
    const node = (id, position) => ({ id, name: `N${id}`, states: [{ id: id * 10, name: 'x', symbol: 'x', initialValue: 0 }], ...(position ? { position } : {}) });
    const document = {
        nodes: [node(1, [2, 5, 0]), node(2), node(3), node(4)], edges: [],
        relationshipArrays: [{
            id: 50, name: 'Links', members: { pattern: 'pairs', pairs: [[3, 4], [2, 3]] }, memberIds: { first: 60, step: 1 },
            definition: { name: 'Link', source: { nodeId: 'source', stateId: 'source.x' }, target: { nodeId: 'target', stateId: 'target.x' }, equation: '0', parameters: [] }
        }]
    };
    layOutNewNodes(document, [2, 3, 4]);
    const [x2, x3, x4] = [2, 3, 4].map((id) => document.nodes.find((item) => item.id === id).position[0]);
    assert.ok(x2 < x3 && x3 < x4, `a source left of what it reaches: ${x2}, ${x3}, ${x4}`);
});
