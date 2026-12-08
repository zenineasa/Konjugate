/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A relationship array's program, edited in the code editor (docs/relationshipArrays.md, Programs): what the code editor changes on the
// member it reads the program by (a port bound) is written into the array's definition by role, so it is every member's; and the Run
// dialog offers an older array program's conversion, which opens the code editor on the array. The engine's runs of an edited array
// program against its expanded relationships, bit for bit, are tests/engine/arrayPrograms.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import { stageParticipation } from '../src/integrationMethods.mjs';
import { modelRelationships } from '../src/modelRelationships.mjs';
import { olderProviderSource } from '../src/providerTemplate.mjs';
import { canonicalJson, expandRelationshipArrays, heldRelationshipArrays, packRelationshipArrays, withArrayMemberImplementation } from '../src/relationshipArrays.mjs';
import { programArray } from './fixtures/relationshipArrayModels.mjs';

const source = 'class Conduction: pass\n';
const held = () => heldRelationshipArrays(packRelationshipArrays(programArray('python', source).arrayed));

test('a program written back from the member it is read by is the array\'s definition, unchanged', () => {
    const document = held();
    const view = modelRelationships(document);
    const [record] = view.arrays;
    const member = view.memberEdge(view.byId(record.memberIds.first + 3 * record.memberIds.step).member.id);
    const written = withArrayMemberImplementation(document, record.id, member.id, member.implementation);
    assert.equal(canonicalJson(written.relationshipArrays[0].definition), canonicalJson(record.definition));
});

test('a port bound on that member is bound for every member, by role and by the member\'s own ids', () => {
    const document = held();
    const view = modelRelationships(document);
    const [record] = view.arrays;
    const member = view.memberEdge(view.byId(record.memberIds.first).member.id);
    // "hot" bound to the member's target's temperature, "conductance" to its capacity parameter.
    const implementation = structuredClone(member.implementation);
    implementation.bindings[0] = { key: 'hot', kind: 'state', nodeId: member.target.nodeId, stateId: member.target.stateId };
    implementation.bindings[2] = { key: 'conductance', kind: 'parameter', parameterId: member.parameters[1].id };
    const written = withArrayMemberImplementation(document, record.id, member.id, implementation);
    const definition = written.relationshipArrays[0].definition.implementation;
    assert.deepEqual(definition.bindings[0], { key: 'hot', kind: 'state', nodeId: 'target', stateId: 'target.temperature' });
    assert.deepEqual(definition.bindings[2], { key: 'conductance', kind: 'parameter', parameterId: 'member+2' });
    // Every member reads its own target's temperature and its own capacity, as each relationship would.
    for (const edge of expandRelationshipArrays(written).edges) {
        assert.deepEqual(edge.implementation.bindings[0], { key: 'hot', kind: 'state', nodeId: edge.target.nodeId, stateId: edge.target.stateId });
        assert.equal(edge.implementation.bindings[2].parameterId, edge.parameters[1].id);
    }
    assert.equal(withArrayMemberImplementation(document, record.id, 987654321, implementation), null);
});

test('the Run dialog offers an array\'s older program for conversion, which opens the code editor on the array', () => {
    const older = olderProviderSource('python', [{ key: 'hot' }, { key: 'cold' }, { key: 'conductance' }, { key: 'capacity' }], 'warming', 'Conduction');
    const document = heldRelationshipArrays(packRelationshipArrays(programArray('python', older).arrayed));
    document.relationshipArrays[0].definition.implementation.providerApiVersion = 1;
    const { older: offered, programs } = stageParticipation(document);
    assert.deepEqual(offered, [{ name: 'Conduction', target: { type: 'array', arrayId: document.relationshipArrays[0].id } }]);
    assert.ok(programs.includes('Conduction'));
});
