/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Conditions and found states in the app's modules (docs/proposals/algebraicConstraints.md, Conditions and found states): what the file
// holds for them and how each writer keeps it (src/conditions.mjs, src/modelCodec.mjs, src/algebraicStates.mjs), how they group and count
// before any run as the engine's plan does, a condition read from what is typed, and its two sides' units. The engine's runs of them are
// tests/engine/algebraicConstraints.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import { algebraicBlocks, algebraicStatesRequirement, algebraicStatesSentinelName, balanceReads, firstAlgebraicState, markAlgebraicStates } from '../src/algebraicStates.mjs';
import {
    conditionGroups, conditionRelationships, conditionResidual, conditionStateReads, nodeConditionFromFields, nodeConditionParameters, refreshNodeConditions, relationshipConditionFromFields,
    relationshipHoldsOnly
} from '../src/conditions.mjs';
import { liveControlParameterIds, resolveSharedParameters } from '../src/sharedParameters.mjs';
import { summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { constraintUnitIssues } from '../src/constraintUnits.mjs';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { nodeFromDocument, nodeToDocument, relationshipFromDocument, relationshipToDocument } from '../src/modelCodec.mjs';
import { stateKinds } from '../src/ratesAndUpdates.mjs';
import { modelRelationships } from '../src/modelRelationships.mjs';
import { fourBar, robertsonDae } from './engine/fixtures/algebraicModels.mjs';

const context = {
    geometryFromDocument: (mesh) => ({ mesh }),
    serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999,
    sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};

// Two pins and a rod between them, the rod holding its length: pin B moves on a circle (its X and Y Rate states), pin C's X and Y are found.
function rodAndPins({ withCondition = true, cFound = ['found', 'found'] } = {}) {
    const pinB = { id: 1, name: 'Pin B', enabled: true, position: [0, 0, 0], states: [
        { id: 2, name: 'X position', symbol: 'x', initialValue: 1, unit: 'm', kind: 'rate' },
        { id: 3, name: 'Y position', symbol: 'y', initialValue: 0, unit: 'm', kind: 'rate' }
    ], sourceTerms: [] };
    const pinC = { id: 4, name: 'Pin C', enabled: true, position: [2, 0, 0], states: [
        { id: 5, name: 'X position', symbol: 'x', initialValue: 3, unit: 'm', kind: cFound[0] },
        { id: 6, name: 'Y position', symbol: 'y', initialValue: 0, unit: 'm', kind: cFound[1] }
    ], sourceTerms: [] };
    const rod = {
        id: 7, name: 'Coupler rod', enabled: true, source: { nodeId: 1, stateId: 2 }, target: { nodeId: 4, stateId: 5 }, directionality: 'directed',
        equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 5 }, bindings: [], mathJson: null },
        parameters: [{ id: 8, name: 'Rod length', symbol: 'L', value: 2, unit: 'm', mode: 'constant' }]
    };
    if (withCondition) {
        const { parameters, condition } = relationshipConditionFromFields(rod, [pinB, pinC], { id: 9 }, {
            name: 'length', left: '(\\mathrm{targetX}-\\mathrm{sourceX})^2+(\\mathrm{targetY}-\\mathrm{sourceY})^2', right: 'L^2'
        });
        rod.parameters = parameters;
        rod.conditions = [condition];
    }
    return { pinB, pinC, rod };
}

test('a node\'s and a relationship\'s conditions survive the codec, and are written only when there is one', () => {
    const { document } = robertsonDae();
    const reactor = document.nodes[0];
    assert.equal(reactor.conditions.length, 1);
    const back = nodeToDocument(nodeFromDocument(reactor, context), context);
    assert.deepEqual(back.conditions, reactor.conditions);
    assert.deepEqual(nodeToDocument(nodeFromDocument(back, context), context), back, 'Opened and saved again: the same.');
    const plain = structuredClone(reactor);
    plain.conditions = [];
    assert.equal('conditions' in nodeToDocument(nodeFromDocument(plain, context), context), false, 'An empty list is not written.');
    const { rod } = rodAndPins();
    const edgeBack = relationshipToDocument(relationshipFromDocument(rod), context);
    assert.deepEqual(edgeBack.conditions, rod.conditions);
    assert.deepEqual(relationshipToDocument(relationshipFromDocument(edgeBack), context), edgeBack);
});

test('a condition read from what is typed: its bindings, its residual left - right, and new names as parameters', () => {
    const { pinB, pinC, rod } = rodAndPins();
    const [condition] = rod.conditions;
    assert.deepEqual(conditionStateReads(condition).sort(), [2, 3, 5, 6]);
    assert.deepEqual(conditionResidual(condition)[0], 'Add');
    assert.ok(condition.left.mathJson && condition.right.mathJson);
    // A name typed that the relationship does not have becomes one of its parameters (value 1).
    let next = 100;
    const { parameters, condition: widened } = relationshipConditionFromFields(rod, [pinB, pinC], condition, { right: 'L^2 + s', newId: () => next++ });
    assert.deepEqual(parameters.map((parameter) => [parameter.symbol, parameter.value]), [['L', 2], ['s', 1]]);
    assert.ok(widened.bindings.some((binding) => binding.kind === 'parameter' && binding.parameterId === 100));
    // A node's condition reads its own states, and a new name becomes the condition's own parameter.
    const { document } = robertsonDae();
    const reactor = document.nodes[0];
    const typed = nodeConditionFromFields(reactor, { id: 50 }, { name: 'mass is kept', left: 'a+b+c', right: 'm', newId: () => 51 });
    assert.deepEqual(typed.parameters.map((parameter) => [parameter.id, parameter.symbol, parameter.value]), [[51, 'm', 1]]);
    assert.deepEqual(conditionStateReads(typed).length, 3);
    assert.equal(nodeConditionFromFields(reactor, { id: 50 }, { name: 'x', left: '', right: '1' }).left.mathJson, null, 'An empty side cannot be read.');
});

test('a relationship that only holds adds no term, and a found state is said as found', () => {
    const { pinB, pinC, rod } = rodAndPins();
    assert.equal(relationshipHoldsOnly(rod), true);
    assert.equal(relationshipHoldsOnly({ ...rod, equation: 'k', equationModel: { latex: 'k' } }), false);
    assert.equal(relationshipHoldsOnly({ ...rod, conditions: [] }), false);
    const kinds = stateKinds([pinB, pinC], [rod]);
    assert.equal(kinds.get(5)?.kind, 'found');
});

test('a file with a found state or a condition says it needs algebraic states, and a file with neither does not', () => {
    const { pinB, pinC, rod } = rodAndPins();
    const document = { format: 'konjugate', version: 1, metadata: {}, nodes: [pinB, pinC], edges: [rod] };
    const marked = markAlgebraicStates(document);
    assert.ok(marked.requires.includes(algebraicStatesRequirement));
    assert.equal(marked.edges[0].name, algebraicStatesSentinelName);
    assert.deepEqual(markAlgebraicStates(marked), marked, 'Marked twice: the same.');
    // Only a condition (its states not yet found): the file still says so, since a released version cannot meet it.
    const onlyCondition = rodAndPins({ cFound: ['rate', 'rate'] });
    const conditionOnly = markAlgebraicStates({ format: 'konjugate', version: 1, metadata: {}, nodes: [onlyCondition.pinB, onlyCondition.pinC], edges: [onlyCondition.rod] });
    assert.ok(conditionOnly.requires.includes(algebraicStatesRequirement));
    // Neither: the requirement and the sentinel are taken out.
    const neither = rodAndPins({ withCondition: false, cFound: ['rate', 'rate'] });
    const plain = markAlgebraicStates({ ...marked, nodes: [neither.pinB, neither.pinC], edges: marked.edges.map((edge) => (edge.id === 7 ? neither.rod : edge)) });
    assert.equal((plain.requires ?? []).includes(algebraicStatesRequirement), false);
    assert.equal(plain.edges.some((edge) => edge.sentinel !== undefined), false);
    // What an export refuses names the found state.
    assert.deepEqual(firstAlgebraicState(document), { node: 'Pin C', state: 'X position' });
    // An export refuses it as the engine does: two found states, one condition.
    assert.throws(() => generateStandaloneProgram(marked, 'cpp'), (error) => error.key === 'engine.issue.conditionsTooFew' && error.values.nodes === 'Pin C' && error.values.found === 2 && error.values.conditions === 1);
});

test('conditions and found states group and count as the engine\'s plan does: too few, too many, matched', () => {
    // The rod alone: Pin C has two found states and one condition, one short.
    const { pinB, pinC, rod } = rodAndPins();
    let [group] = conditionGroups([pinB, pinC], [rod]);
    assert.deepEqual(group.found, [5, 6]);
    assert.deepEqual(group.conditions, [{ ownerKind: 'relationship', ownerId: 7, conditionId: 9 }]);
    assert.deepEqual([group.short, group.extra, group.matched], [1, 0, false]);
    assert.deepEqual(group.edgeIds, [7]);
    // A second rod from a fixed pin: two found, two held.
    const pinD = { id: 10, name: 'Pin D', enabled: true, states: [{ id: 11, name: 'X position', symbol: 'x', initialValue: 4, unit: 'm', kind: 'rate' }, { id: 12, name: 'Y position', symbol: 'y', initialValue: 0, unit: 'm', kind: 'rate' }], sourceTerms: [] };
    const rocker = structuredClone(rod);
    Object.assign(rocker, { id: 13, name: 'Rocker rod', source: { nodeId: 10, stateId: 11 } });
    rocker.conditions = [relationshipConditionFromFields(rocker, [pinD, pinC], { id: 14 }, { name: 'length', left: '(\\mathrm{targetX}-\\mathrm{sourceX})^2+(\\mathrm{targetY}-\\mathrm{sourceY})^2', right: 'L^2' }).condition];
    [group] = conditionGroups([pinB, pinC, pinD], [rod, rocker]);
    assert.deepEqual([group.found.length, group.conditions.length, group.matched], [2, 2, true]);
    // A third condition on the same two: one too many.
    const slider = structuredClone(rocker);
    Object.assign(slider, { id: 15, name: 'Slider rail' });
    slider.conditions = [{ ...slider.conditions[0], id: 16 }];
    [group] = conditionGroups([pinB, pinC, pinD], [rod, rocker, slider]);
    assert.deepEqual([group.extra, group.matched], [1, false]);
    // A disabled relationship's condition is not counted.
    [group] = conditionGroups([pinB, pinC, pinD], [rod, rocker, { ...slider, enabled: false }]);
    assert.equal(group.matched, true);
});

test('the blocks the editor shows list the conditions solved with the found states', () => {
    const { document } = fourBar();
    const blocks = algebraicBlocks(document.nodes, document.edges.filter((edge) => edge.sentinel === undefined));
    const block = blocks.find((candidate) => candidate.conditions?.length);
    assert.ok(block, JSON.stringify(blocks));
    assert.equal(block.conditions.length, 2);
    assert.equal(block.states.length, 2);
});

test('a condition whose two sides are in different units is said, naming its owner and itself', () => {
    const { pinB, pinC, rod } = rodAndPins();
    const document = { nodes: [pinB, pinC], edges: [rod] };
    assert.deepEqual(constraintUnitIssues(document), [], 'm² = m²');
    const wrong = structuredClone(rod);
    wrong.conditions[0] = relationshipConditionFromFields(wrong, [pinB, pinC], wrong.conditions[0], { right: 'L' }).condition;
    const issues = constraintUnitIssues({ nodes: [pinB, pinC], edges: [wrong] });
    assert.deepEqual(issues.map((issue) => [issue.code, issue.location]), [['conditionUnitsDiffer', { kind: 'edge', entityId: '7', field: 'conditions' }]]);
    assert.match(issues[0].message, /Coupler rod's length condition/);
});

test('a relationship that only holds writes no equation model, so a holding rod opened and saved is written as it was', async () => {
    const { rod } = rodAndPins();
    const holding = structuredClone(rod);
    delete holding.equationModel;
    const back = relationshipToDocument(relationshipFromDocument(holding), context);
    assert.equal('equationModel' in back, false, 'A holding relationship gained an equation model.');
    assert.deepEqual(relationshipToDocument(relationshipFromDocument(back), context), back);
    // One with an equation keeps its model.
    const adding = { ...structuredClone(holding), equation: 'k', equationModel: { latex: 'k', output: { role: 'target', stateId: 5 }, bindings: [], mathJson: 'k' } };
    assert.ok('equationModel' in relationshipToDocument(relationshipFromDocument(adding), context));
    // The rigid four-bar's rods, as the example holds them.
    const { readFile } = await import('node:fs/promises');
    const { decodeProjectFile } = await import('../src/projectFile.mjs');
    const example = JSON.parse(await decodeProjectFile(await readFile(new URL('../examples/fourBarLinkageRigid.kjt', import.meta.url))));
    for (const edge of example.edges.filter((item) => item.conditions)) {
        const saved = relationshipToDocument(relationshipFromDocument(edge), context);
        assert.deepEqual(Object.keys(saved).sort(), Object.keys(edge).sort(), `${edge.name}: saved with other fields.`);
        assert.deepEqual(saved, edge, `${edge.name}: not saved as the example holds it.`);
    }
});

test('renaming a state or a condition\'s parameter keeps what a node\'s condition reads, with no new parameter', () => {
    const node = { id: 1, name: 'Bob', states: [{ id: 2, name: 'P', symbol: 'p', initialValue: 1, kind: 'found' }], sourceTerms: [] };
    let ids = 50;
    const condition = nodeConditionFromFields(node, { id: 10, parameters: [] }, { name: 'circle', left: 'p^2', right: 'L^2', newId: () => ids++ });
    node.conditions = [condition];
    assert.deepEqual(condition.parameters.map((parameter) => parameter.symbol), ['L']);
    // The state p renamed q, and the parameter L renamed len: the condition reads them by their new names.
    node.states[0].symbol = 'q';
    node.conditions[0].parameters[0].symbol = 'len';
    refreshNodeConditions(node);
    const [renamed] = node.conditions;
    assert.equal(renamed.left.latex, 'q^2');
    assert.equal(renamed.right.latex, '\\mathrm{len}^2');
    assert.deepEqual(renamed.left.mathJson, ['Power', 'q', 2]);
    assert.deepEqual(renamed.right.mathJson, ['Power', 'len', 2]);
    assert.deepEqual(renamed.bindings.filter((binding) => binding.kind !== 'time').map((binding) => [binding.kind, binding.symbol]), [['state', 'q'], ['parameter', 'len']]);
    // Committed again as the card does, with new names allowed: still one parameter.
    const again = nodeConditionFromFields(node, renamed, { newId: () => ids++ });
    assert.deepEqual(again.parameters.map((parameter) => [parameter.id, parameter.symbol]), [[50, 'len']]);
    // Nothing renamed: unchanged, the same object.
    const before = node.conditions[0];
    refreshNodeConditions(node);
    assert.equal(node.conditions[0], before);
});

test('every parameter of a node\'s condition is one of the node\'s parameters: listed, shared, live and fitted as any other', () => {
    const { document } = robertsonDae();
    const reactor = document.nodes[0];
    const condition = reactor.conditions[0];
    condition.parameters = [
        { id: 900, name: 'Total', symbol: 'total', value: 1, unit: '', mode: 'live', control: { minimum: 0, maximum: 2, step: 0.1 } },
        { id: 901, name: 'Shared', symbol: 'shared', value: 0, unit: '', mode: 'constant', sharedParameterId: 902 }
    ];
    document.sharedParameters = [{ id: 902, name: 'Shared', symbol: 'shared', value: 3, unit: 'm', mode: 'constant' }];
    assert.deepEqual(nodeConditionParameters(reactor).map((parameter) => parameter.id), [900, 901]);
    assert.ok(liveControlParameterIds(document).has(900), 'A live condition parameter does not take live control.');
    const resolved = resolveSharedParameters(document);
    assert.equal(resolved.nodes[0].conditions[0].parameters[1].value, 3, 'A condition parameter linked to a shared one is not baked.');
    // The assistant is told of them, with the node's own.
    const summary = summarizeDocumentForAssistant({ ...document, metadata: { units: 'SI' } });
    assert.deepEqual(summary.nodes[0].conditions[0].parameters.map((parameter) => parameter.symbol), ['total', 'shared']);
});

test('a top-level subsystem whose only constraint is a relationship\'s condition gets its own sentinel, at a node of its own', () => {
    // A junction at the top with a found state and its condition; a rod holding two Rate pins in subsystem 9001, its condition kept by
    // differentiating it, the subsystem's only constraint.
    const junction = { id: 20, name: 'Junction', position: [0, 0, 0], sourceTerms: [], states: [{ id: 21, name: 'Current', symbol: 'i', initialValue: 0, unit: 'A', kind: 'found' }] };
    junction.conditions = [nodeConditionFromFields(junction, { id: 22, parameters: [] }, { name: 'zero', left: 'i', right: '0', newId: () => 23 })];
    const { pinB, pinC, rod } = rodAndPins({ cFound: ['rate', 'rate'] });
    pinB.subsystemId = 9001;
    pinC.subsystemId = 9001;
    const document = {
        format: 'konjugate', version: 1, metadata: {}, nodes: [junction, pinB, pinC], edges: [rod],
        subsystems: [{ id: 9001, name: 'Linkage', parentSubsystemId: null, position: [0, 0, 0] }]
    };
    const sentinels = markAlgebraicStates(document).edges.filter((edge) => edge.sentinel !== undefined);
    assert.deepEqual(sentinels.map((edge) => edge.source.nodeId), [20, 1], 'One at the junction, one in the subsystem at the rod\'s end there.');
    // A rod whose ends are in different top-level subsystems is no subsystem's alone: a released placement of either drops it.
    const apart = structuredClone(document);
    apart.subsystems.push({ id: 9002, name: 'Other', parentSubsystemId: null, position: [0, 0, 0] });
    apart.nodes.find((node) => node.id === 4).subsystemId = 9002;
    assert.deepEqual(markAlgebraicStates(apart).edges.filter((edge) => edge.sentinel !== undefined).map((edge) => edge.source.nodeId), [20]);
});

test('an array\'s conditions are counted for every member, as the engine counts them, not only those the editor holds', () => {
    // Four pins, each with a found X, and an array of gaps between every two of them, each member holding targetX - sourceX = 1: six
    // conditions on four found states, too many by two.
    const nodes = [1, 2, 3, 4].map((id) => ({ id, name: `Pin ${id}`, position: [id, 0, 0], sourceTerms: [], states: [{ id: 10 + id, name: 'X', symbol: 'x', initialValue: id, unit: 'm', kind: 'found' }] }));
    const end = (role) => ({ kind: 'state', role, nodeId: role, stateId: `${role}.x`, symbol: `${role}X` });
    const record = {
        id: 900, name: 'Gaps', members: { pattern: 'unorderedPairs', nodes: { list: nodes.map((node) => node.id) } }, memberIds: { first: 1000, step: 2 },
        definition: {
            source: { nodeId: 'source', stateId: 'source.x' }, target: { nodeId: 'target', stateId: 'target.x' }, directionality: 'directed', enabled: true, parameters: [],
            conditions: [{ id: 'member+1', name: 'gap', left: { latex: '\\mathrm{targetX}-\\mathrm{sourceX}', mathJson: ['Subtract', 'targetX', 'sourceX'] }, right: { latex: '1', mathJson: 1 }, bindings: [end('source'), end('target')] }]
        }
    };
    // The app's view: each member made carrying its array's id.
    const view = modelRelationships({ nodes, edges: [], relationshipArrays: [record] }, { make: (edge, array) => ({ ...edge, arrayId: array.id }) });
    const count = (edges) => {
        const groups = conditionGroups(nodes, edges, balanceReads(nodes, edges));
        return groups.map((group) => [group.found.length, group.conditions.length, group.extra, group.matched]);
    };
    // The editor holds one member of the array for each node in each role, and every member touching the node it edits.
    const held = [...view.representatives().filter((edge) => !view.touching(1).some((member) => member.id === edge.id)), ...view.touching(1)];
    assert.ok(held.length < 6, 'The editor holds fewer than every member.');
    assert.notDeepEqual(count(held), [[4, 6, 2, false]], 'Counted from what the editor holds, the conditions fall short.');
    assert.deepEqual(count(conditionRelationships(view, nodes, held)), [[4, 6, 2, false]]);
    // An array with no condition, whose nodes hold no found state or balance, is left as the editor holds it.
    const plainNodes = nodes.map((node) => ({ ...node, states: node.states.map((state) => ({ ...state, kind: 'rate' })) }));
    const plainRecord = { ...record, definition: { ...record.definition, conditions: undefined } };
    const plainView = modelRelationships({ nodes: plainNodes, edges: [], relationshipArrays: [plainRecord] }, { make: (edge, array) => ({ ...edge, arrayId: array.id }) });
    const representatives = plainView.representatives();
    assert.equal(conditionRelationships(plainView, plainNodes, representatives), representatives);
});

test('a Rate state\'s starts near is dropped from the file once the model has no condition, found state or balance left to use it', () => {
    const { pinB, pinC, rod } = rodAndPins({ cFound: ['rate', 'rate'] });
    pinB.states[0].initialValueFixed = false;
    const document = { format: 'konjugate', version: 1, metadata: {}, nodes: [pinB, pinC], edges: [rod] };
    // With the rod's condition: kept.
    assert.equal(markAlgebraicStates(document).nodes[0].states[0].initialValueFixed, false);
    // The condition removed: nothing could move the start, so the file no longer says it, as if it had never been ticked.
    const without = { ...document, edges: [{ ...rod, conditions: undefined }] };
    delete without.edges[0].conditions;
    const marked = markAlgebraicStates(without);
    assert.equal('initialValueFixed' in marked.nodes[0].states[0], false);
    assert.equal(pinB.states[0].initialValueFixed, false, 'The given document is not changed.');
    assert.deepEqual(markAlgebraicStates(marked), marked);
    // And in a definition the file holds.
    const held = markAlgebraicStates({ ...without, subsystemDefinitions: [{ id: 900, document: { nodes: [structuredClone(pinB)], edges: [] } }] });
    assert.equal('initialValueFixed' in held.subsystemDefinitions[0].document.nodes[0].states[0], false);
});
