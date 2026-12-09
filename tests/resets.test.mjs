/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Resets at events (docs/proposals/resetAtEvent.md): what a reset's fields are read as, its line in words, its order under its state, the
// file's `requires`, the codec keeping a node's resets (and writing nothing for a node without), and plots drawing the jumps; and a
// relationship's (stage 3): a collision's two lines sharing one condition, its words, the states it may set, and a relationship that only resets.

import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeFromDocument, nodeToDocument, relationshipFromDocument, relationshipToDocument } from '../src/modelCodec.mjs';
import { termsReachingStates } from '../src/ratesAndUpdates.mjs';
import { documentRequires } from '../src/nodeProgram.mjs';
import { validateEquationLatex } from '../src/equationModel.mjs';
import {
    displaySymbolText, formulaText, movedRelationshipReset, relationshipResetAdds, resetAdds, resetKickTerm, splitResetSum, resetValueMode, composedResetValue, kickDirection, relationshipResetKickText, movedReset, newRelationshipReset, newReset, readResetCondition, relationshipResetCandidates, relationshipResetFromFields,
    relationshipResetIssue, relationshipResetsOnState, relationshipResetsOnly, relationshipResetTargets, relationshipResetWords, requiresWithResets, resetBindingCandidates,
    resetConditionShown, resetFromFields, resetIssue, resetWords, retargetedRelationshipReset, stateResets
} from '../src/resets.mjs';
import { resetEvents, resetsBeyondList, withResetJumps } from '../src/renderer/resultPlot.mjs';

const ball = {
    id: 1, title: 'Ball',
    states: [{ id: 2, symbol: 'height', label: 'Height' }, { id: 3, symbol: 'velocity', label: 'Velocity' }, { id: 4, symbol: 'count', label: 'Count' }]
};
const ids = () => {
    let next = 100;
    return () => next++;
};

test('a reset condition is a comparison, or comparisons joined, never = or ≠', () => {
    const candidates = resetBindingCandidates(ball);
    const one = readResetCondition('\\mathrm{height} < 0', candidates);
    assert.equal(one.valid, true);
    assert.deepEqual(one.mathJson, ['Less', 'height', 0]);
    assert.equal(one.single, true);
    const both = readResetCondition('\\mathrm{height} < 0 \\wedge \\mathrm{velocity} < 0', candidates);
    assert.equal(both.valid, true);
    assert.equal(both.single, false);
    assert.equal(readResetCondition('\\mathrm{height} = 0', candidates).valid, false);
    assert.match(readResetCondition('\\mathrm{height} = 0', candidates).problems[0].message, /never crossed/);
    assert.equal(readResetCondition('', candidates).valid, false);
});

test('a reset read from its fields keeps what both read, and a new name becomes its parameter', () => {
    const reset = resetFromFields(ball, { id: 9, stateId: 3, parameters: [] }, {
        condition: '\\mathrm{height} < 0', value: '-\\mathrm{restitution}\\,\\mathrm{velocity}', newId: ids()
    });
    assert.equal(reset.state, 'velocity');
    assert.deepEqual(reset.when.mathJson, ['Less', 'height', 0]);
    assert.deepEqual(reset.value.mathJson, ['Negate', ['Multiply', 'restitution', 'velocity']]);
    assert.deepEqual(reset.parameters.map((parameter) => [parameter.id, parameter.symbol, parameter.value]), [[100, 'restitution', 1]]);
    const read = reset.bindings.map((binding) => binding.symbol);
    assert.ok(read.includes('height') && read.includes('velocity') && read.includes('restitution'));
    assert.ok(!read.includes('count'), 'a state neither field reads is not bound');
    // An old file's fires: "crosses" (decision C7), edited, becomes the crossing ↕ its editor showed; typed anew, it is what was typed.
    const old = { ...reset, fires: 'crosses' };
    assert.equal(resetConditionShown(old, resetBindingCandidates(ball, old)), '\\mathrm{height} \\updownarrow 0');
    assert.equal(resetConditionShown(reset, resetBindingCandidates(ball, reset)), '\\mathrm{height} < 0');
    const edited = resetFromFields(ball, old, { value: '0' });
    assert.equal(edited.fires, undefined);
    assert.deepEqual(edited.when, { latex: '\\mathrm{height} \\updownarrow 0', mathJson: ['Crosses', 'height', 0] });
    assert.equal(resetFromFields(ball, old, { condition: '\\mathrm{height} < 0 \\vee \\mathrm{count} > 1' }).fires, undefined);
});

test('a crossing in a reset\'s condition: ↗ ↘ ↕ read, said in words, joined to levels by ∧ only, and listed in requires', () => {
    const candidates = resetBindingCandidates(ball, {});
    const read = (latex) => readResetCondition(latex, candidates);
    assert.deepEqual(read('\\mathrm{height}\\searrow 0'), { valid: true, mathJson: ['FallsThrough', 'height', 0], symbols: ['height'], problems: [], single: false, crossing: 'FallsThrough' });
    assert.deepEqual(read('\\mathrm{count} ↗ 1').mathJson, ['RisesThrough', 'count', 1]);
    assert.deepEqual(read('\\mathrm{count}\\nearrow 1 \\land \\mathrm{height} > 0.5').mathJson, ['And', ['RisesThrough', 'count', 1], ['Greater', 'height', 0.5]]);
    assert.equal(read('\\mathrm{count}\\nearrow 1 \\lor \\mathrm{height} > 0.5').problems[0].kind, 'crossingPlacement');
    assert.equal(read('\\lnot(\\mathrm{count}\\nearrow 1)').problems[0].kind, 'crossingPlacement');
    assert.equal(read('\\mathrm{count}\\nearrow 1 \\land \\mathrm{height}\\searrow 0').problems[0].kind, 'twoCrossings');
    assert.equal(read('0 \\nearrow \\mathrm{count} \\nearrow 1').problems[0].kind, 'syntax');
    const words = (latex) => resetWords(ball, resetFromFields(ball, { id: 12, stateId: 3, parameters: [] }, { condition: latex, value: '0' }));
    assert.equal(words('\\mathrm{height}\\searrow 0'), 'when Height falls through 0, Velocity becomes 0');
    assert.equal(words('1 \\nearrow \\mathrm{count}'), 'when Count falls through 1, Velocity becomes 0');
    assert.equal(words('\\mathrm{height}\\updownarrow 0'), 'when Height crosses 0, Velocity becomes 0');
    assert.equal(words('\\mathrm{count}\\nearrow 1 \\land \\mathrm{height} > 0.5'), 'when Count rises through 1 while Height > 0.5, Velocity becomes 0');
    const crossing = { resets: [{ when: { mathJson: ['RisesThrough', 'count', 1] } }] };
    const level = { resets: [{ when: { mathJson: ['Greater', 'count', 1] } }] };
    assert.deepEqual(requiresWithResets(['fmu', 'resets'], [crossing]), ['fmu', 'resets', 'resetCrossings']);
    assert.deepEqual(requiresWithResets(['resetCrossings', 'resets'], [level]), ['resets'], 'a file without a crossing is as before');
    assert.deepEqual(requiresWithResets(['resets', 'resetCrossings'], [], [{ resets: crossing.resets }]), ['resets', 'resetCrossings']);
    assert.deepEqual(requiresWithResets(['resets', 'resetCrossings'], []), []);
});

test('a reset is said in words, in the reader names', () => {
    const reset = resetFromFields(ball, { id: 9, stateId: 3, parameters: [{ id: 5, symbol: 'restitution', displaySymbol: 'e' }] }, {
        condition: '\\mathrm{height} < 0', value: '-\\mathrm{restitution}\\,\\mathrm{velocity}'
    });
    assert.equal(resetWords(ball, reset), 'when Height falls below 0, Velocity becomes −e times what it was');
    const counter = resetFromFields(ball, { id: 10, stateId: 4, parameters: [] }, { condition: '\\mathrm{height} > 2\\pi', value: '\\mathrm{count} + 1' });
    assert.equal(resetWords(ball, counter), 'when Height rises above 2π, Count goes up by 1');
    assert.equal(resetWords(ball, { ...counter, fires: 'crosses' }), 'when Height crosses 2π, Count goes up by 1');
    const setTo = resetFromFields(ball, { id: 11, stateId: 2, parameters: [] }, { condition: '0 > \\mathrm{height}', value: '0' });
    assert.equal(resetWords(ball, setTo), 'when Height falls below 0, Height becomes 0');
    assert.equal(resetWords(ball, { ...setTo, value: { latex: '', mathJson: null } }), null);
    assert.equal(formulaText(['Add', 'height', ['Negate', ['Multiply', 2, 'velocity']]], (symbol) => symbol), 'height − 2·velocity');
});

test('a new reset takes the node\'s first condition, and a state\'s resets keep their order', () => {
    const first = { id: 20, stateId: 3, when: { latex: '\\mathrm{height}<0', mathJson: ['Less', 'height', 0] }, value: { latex: '0', mathJson: 0 } };
    const definition = { ...ball, resets: [first] };
    const added = newReset(definition, ball.states[1], 21);
    assert.equal(added.when.latex, '\\mathrm{height}<0');
    assert.equal(added.stateId, 3);
    const resets = [first, { id: 22, stateId: 2 }, { ...added }];
    assert.deepEqual(movedReset(resets, 21, -1).map((reset) => reset.id), [21, 22, 20], 'moves past its own state\'s, not another\'s');
    assert.deepEqual(movedReset(resets, 20, -1).map((reset) => reset.id), [20, 22, 21], 'the first cannot move up');
    assert.deepEqual(stateResets({ resets }, 3).map((reset) => reset.id), [20, 21]);
});

test('a reset of an Update, or on a node whose program owns its states, is refused in words', () => {
    assert.match(resetIssue(ball, { stateId: 3 }, () => 'update'), /Velocity is an Update/);
    assert.match(resetIssue({ ...ball, implementation: { kind: 'python' } }, { stateId: 3 }, () => 'rate'), /program owns its states/);
    assert.equal(resetIssue(ball, { stateId: 3 }, () => 'rate'), null);
});

test('a file says it requires resets while a node has one, and nothing otherwise', () => {
    assert.deepEqual(requiresWithResets(['settlingNodePrograms'], [{ resets: [{ id: 1 }] }]), ['settlingNodePrograms', 'resets']);
    assert.deepEqual(requiresWithResets(['resets'], [{ resets: [] }]), []);
    assert.deepEqual(requiresWithResets(['resets'], [{ deleted: true, resets: [{ id: 1 }] }]), []);
    assert.deepEqual(documentRequires(undefined, [{ resets: [{ id: 1 }] }]), ['resets']);
    assert.deepEqual(documentRequires(['resets'], [{}]), []);
    assert.deepEqual(documentRequires(['resetCrossings'], [{ resets: [{ id: 1, when: { mathJson: ['FallsThrough', 'h', 0] } }] }]), ['resets', 'resetCrossings']);
    assert.deepEqual(documentRequires(['resets', 'resetCrossings'], [{ resets: [{ id: 1, when: { mathJson: ['Less', 'h', 0] } }] }]), ['resets']);
});

test('the codec keeps a node\'s resets, and writes none for a node without', () => {
    const context = {
        geometryFromDocument: (mesh) => ({ mesh }), serializeGeometry: (geometry) => geometry.mesh, stateValueText: (value) => ({ text: String(value), exact: true }),
        transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }), newId: () => 9999,
        sourceTermExpressionModel: (definition, term) => term.expressionModel, relationshipEquationModel: (definition) => definition.equationModel
    };
    const plain = { id: 1, name: 'Ball', type: 'Point mass', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0],
        states: [{ id: 3, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' }], sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#34727a' } };
    const written = nodeToDocument(nodeFromDocument(plain, context), context);
    assert.deepEqual(written, plain);
    assert.ok(!('resets' in written));
    assert.equal(JSON.stringify(written), JSON.stringify(plain), 'byte for byte, in the same order');
    const withReset = { ...plain, resets: [{ id: 9, state: 'velocity', stateId: 3, when: { latex: 'v<0', mathJson: ['Less', 'velocity', 0] }, value: { latex: '0', mathJson: 0 }, bindings: [], parameters: [] }] };
    assert.deepEqual(nodeToDocument(nodeFromDocument(withReset, context), context), withReset);
});

test('plots draw each reset as a jump at its instant, from the event list', () => {
    const result = {
        integration: {
            resets: 2,
            eventList: [
                { time: 0.45, sourceId: 9, stateId: 3 },
                { time: 0.45, resetId: 9, stateId: 3, round: 0, before: -4.4, after: 3.5 },
                { time: 1.17, resetId: 9, stateId: 3, round: 0, before: -3.5, after: 2.8 }
            ]
        }
    };
    assert.equal(resetEvents(result).length, 2);
    assert.equal(resetsBeyondList(result), false);
    const series = [{ stateId: 3, samples: [{ time: 0.4, value: -3.9 }, { time: 0.5, value: 3.0 }, { time: 1.2, value: 2.5 }] }, { stateId: 2, samples: [{ time: 0.4, value: 0.1 }] }];
    const drawn = withResetJumps(series, result);
    assert.deepEqual(drawn[0].samples.map((sample) => [sample.time, sample.value]), [[0.4, -3.9], [0.45, -4.4], [0.45, 3.5], [0.5, 3.0], [1.17, -3.5], [1.17, 2.8], [1.2, 2.5]]);
    assert.deepEqual(drawn[0].resetTimes, [0.45, 1.17]);
    assert.equal(drawn[1], series[1], 'a state no reset sets is drawn as it was');
    assert.equal(resetsBeyondList({ resetsAtSubsteps: { fired: 1500, eventList: [{ time: 1, resetId: 1, stateId: 3 }] } }), true);
    assert.equal(withResetJumps(series, {}), series);
});

// Two carts and the relationship between them that only resets: a collision.
const cartA = { id: 1, title: 'Cart A', states: [{ id: 2, symbol: 'x', label: 'Position' }, { id: 3, symbol: 'v', label: 'Velocity' }] };
const cartB = { id: 5, title: 'Cart B', states: [{ id: 6, symbol: 'x', label: 'Position' }, { id: 7, symbol: 'v', label: 'Velocity' }] };
const carts = [cartA, cartB];
const collision = () => ({
    id: 10, title: 'Collision', source: 1, target: 5, sourceStateId: 2, targetStateId: 6, directionality: 'directed', equation: '',
    equationModel: { latex: '', output: { role: 'target', stateId: 6 }, bindings: [], mathJson: null },
    parameters: [{ id: 11, name: 'e', symbol: 'e', value: 0.9, unit: '', mode: 'constant' }]
});

test('a relationship\'s reset reads both ends and its own parameters, and a new name becomes the relationship\'s parameter', () => {
    const edge = collision();
    const candidates = relationshipResetCandidates(edge, carts);
    assert.deepEqual(candidates.filter((binding) => binding.kind === 'state').map((binding) => binding.symbol), ['sourceX', 'sourceV', 'targetX', 'targetV']);
    assert.ok(candidates.some((binding) => binding.kind === 'parameter' && binding.symbol === 'e'));
    const first = newRelationshipReset(edge, carts, 20);
    assert.equal(first.role, 'target', 'the first sets the state the relationship lands on');
    assert.equal(first.stateId, 6);
    const { reset, parameters } = relationshipResetFromFields(edge, carts, retargetedRelationshipReset(first, { role: 'source', state: cartA.states[1] }), {
        condition: '\\mathrm{targetX} - \\mathrm{sourceX} < \\mathrm{width}', value: '-\\mathrm{e}\\,\\mathrm{sourceV}', newId: ids()
    });
    assert.equal(reset.role, 'source');
    assert.equal(reset.state, 'v');
    assert.deepEqual(reset.when.mathJson, ['Less', ['Add', 'targetX', ['Negate', 'sourceX']], 'width']);
    assert.deepEqual(parameters.map((parameter) => parameter.symbol), ['e', 'width'], 'width, typed, is the relationship\'s new parameter');
    assert.deepEqual(reset.bindings.map((binding) => binding.symbol).sort(), ['e', 'sourceV', 'sourceX', 't', 'targetX', 'width'].sort());
    assert.ok(reset.bindings.every((binding) => binding.label === undefined));
    // The second line of a collision: the other end's state of the same symbol, at the same condition.
    const second = newRelationshipReset({ ...edge, parameters, resets: [reset] }, carts, 21);
    assert.equal(second.role, 'target');
    assert.equal(second.stateId, 7);
    assert.deepEqual(second.when, reset.when);
    assert.deepEqual(second.bindings.map((binding) => binding.symbol).sort(), ['e', 'sourceX', 't', 'targetX', 'width'].sort(), 'it keeps what the condition reads');
});

test('a relationship\'s reset in words names each end\'s state with its node', () => {
    const edge = {
        ...collision(),
        parameters: [{ id: 11, name: 'e', symbol: 'e', value: 0.9, unit: '', mode: 'constant' }, { id: 12, name: 'width', symbol: 'w', value: 0.2, unit: 'm', mode: 'constant' }]
    };
    const reset = {
        id: 20, role: 'source', state: 'v', stateId: 3,
        when: { latex: '', mathJson: ['Less', ['Add', 'targetX', ['Negate', 'sourceX']], 'w'] },
        value: { latex: '', mathJson: ['Negate', ['Multiply', 'e', 'sourceV']] },
        bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: 2, symbol: 'sourceX' }, { kind: 'state', role: 'target', nodeId: 5, stateId: 6, symbol: 'targetX' },
            { kind: 'state', role: 'source', nodeId: 1, stateId: 3, symbol: 'sourceV' }]
    };
    assert.equal(relationshipResetWords(edge, carts, reset),
        'when Cart B · Position − Cart A · Position falls below w, Cart A · Velocity becomes −e times what it was');
    // A kick: B goes up by ε when A fires.
    const kick = { ...reset, role: 'target', state: 'v', stateId: 7, when: { latex: '', mathJson: ['Greater', 'sourceV', 1] }, value: { latex: '', mathJson: ['Add', 'targetV', 'e'] } };
    assert.equal(relationshipResetWords(edge, carts, kick), 'when Cart A · Velocity rises above 1, Cart B · Velocity goes up by e');
    assert.equal(relationshipResetWords(edge, carts, { ...reset, value: { latex: '', mathJson: null } }), null);
});

test('a relationship\'s reset sets a Rate state of an end: an Update, a program\'s state or a gone one is said', () => {
    const edge = collision();
    const kindOf = (stateId) => (stateId === 7 ? 'update' : 'rate');
    assert.deepEqual(relationshipResetTargets(edge, carts, kindOf).map((target) => [target.role, target.state.id]), [['source', 2], ['source', 3], ['target', 6]]);
    assert.deepEqual(relationshipResetTargets(edge, [cartA, { ...cartB, implementation: { kind: 'cpp' } }]).map((target) => target.role), ['source', 'source']);
    const reset = { id: 20, role: 'target', stateId: 7 };
    assert.match(relationshipResetIssue(edge, carts, reset, kindOf), /Update/);
    assert.match(relationshipResetIssue(edge, [cartA, { ...cartB, implementation: { kind: 'cpp' } }], reset, () => 'rate'), /Cart B/);
    assert.ok(relationshipResetIssue(edge, carts, { ...reset, stateId: 99 }, kindOf));
    assert.equal(relationshipResetIssue(edge, carts, { ...reset, stateId: 6 }, kindOf), null);
});

test('a relationship that only resets adds no term; its resets are listed on the states they set and reordered', () => {
    const edge = { ...collision(), resets: [{ id: 20, role: 'source', stateId: 3 }, { id: 21, role: 'target', stateId: 7 }] };
    assert.equal(relationshipResetsOnly(edge), true);
    assert.equal(relationshipResetsOnly({ ...edge, equationModel: { ...edge.equationModel, latex: 'k' } }), false);
    assert.equal(relationshipResetsOnly(collision()), false, 'an empty equation with no reset is not finished, not a collision');
    const nodes = [{ ...cartA, sourceTerms: [] }, { ...cartB, sourceTerms: [] }];
    const reaching = termsReachingStates(nodes, [{ ...edge, source: { nodeId: 1, stateId: 2 }, target: { nodeId: 5, stateId: 6 } }]);
    assert.equal(reaching.get(6), undefined, 'no term reaches the state the relationship lands on');
    assert.deepEqual(relationshipResetsOnState([edge, { ...edge, id: 30, deleted: true }], 7).map(({ edge: found, reset }) => [found.id, reset.id]), [[10, 21]]);
    assert.deepEqual(movedRelationshipReset(edge.resets, 21, -1).map((reset) => reset.id), [21, 20]);
    assert.deepEqual(movedRelationshipReset(edge.resets, 20, -1).map((reset) => reset.id), [20, 21]);
});

test('a relationship keeps its resets in the file, writes none when it has none, and says requires', () => {
    const document = {
        id: 10, name: 'Collision', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 5, stateId: 6 }, directionality: 'directed', enabled: true, equation: '',
        equationModel: { latex: '', output: { role: 'target', stateId: 6 }, bindings: [], mathJson: null }, parameters: [],
        resets: [{ id: 20, role: 'source', state: 'v', stateId: 3, when: { latex: 'c', mathJson: ['Less', 'x', 0] }, value: { latex: '0', mathJson: 0 }, bindings: [] }],
        appearance: { color: '#9c83c4', offset: 0, waypoints: [] }
    };
    const context = { relationshipEquationModel: (definition) => definition.equationModel };
    const definition = relationshipFromDocument(document);
    assert.deepEqual(definition.resets, document.resets);
    assert.equal(definition.extraFields?.resets, undefined, 'resets are known, not kept as an unknown field');
    assert.deepEqual(relationshipToDocument(definition, context).resets, document.resets);
    const { resets: _resets, ...without } = document;
    assert.equal('resets' in relationshipToDocument(relationshipFromDocument(without), context), false);
    assert.deepEqual(requiresWithResets([], [], [document]), ['resets']);
    assert.deepEqual(requiresWithResets(['resets'], [], [without]), []);
    assert.deepEqual(documentRequires([], [], () => null, [document]), ['resets']);
});

test('a parameter shown with a display symbol is said by it as text in a reset\'s words, never as its LaTeX', () => {
    assert.equal(displaySymbolText({ symbol: 'epsilon', displaySymbol: '\\varepsilon' }), 'ε');
    assert.equal(displaySymbolText({ symbol: 'omegaZero', displaySymbol: '\\omega_{0}' }), 'ω_0');
    assert.equal(displaySymbolText({ symbol: 'k', displaySymbol: '\\mathrm{k}' }), 'k');
    assert.equal(displaySymbolText({ symbol: 'ratio', displaySymbol: '\\frac{a}{b}' }), 'ratio', 'what cannot be written as text is said by its symbol');
    assert.equal(displaySymbolText({ symbol: 'g' }), 'g');
    // A relationship's kick, as konjugate-117's fireflies have it: B goes up by ε.
    const edge = { ...collision(), parameters: [{ id: 11, name: 'Strength', symbol: 'epsilon', displaySymbol: '\\varepsilon', value: 0.1, unit: '', mode: 'constant' }] };
    const kick = { id: 21, role: 'target', state: 'v', stateId: 7, when: { latex: '', mathJson: ['Greater', 'sourceV', 1] }, value: { latex: '', mathJson: ['Add', 'targetV', 'epsilon'] } };
    assert.equal(relationshipResetWords(edge, carts, kick), 'when Cart A · Velocity rises above 1, Cart B · Velocity goes up by ε');
    // And a node's own reset, the same way.
    const node = { ...ball, resets: [] };
    const reset = { id: 9, state: 'velocity', stateId: 3, when: { latex: '', mathJson: ['Less', 'height', 0] }, value: { latex: '', mathJson: ['Negate', ['Multiply', 'restitution', 'velocity']] },
        parameters: [{ id: 10, name: 'Restitution', symbol: 'restitution', displaySymbol: '\\varepsilon', value: 0.8 }] };
    assert.equal(resetWords(node, reset), 'when Height falls below 0, Velocity becomes −ε times what it was');
});

test('a reset whose value is its state plus or minus a term adds (a kick); every other sets it', () => {
    assert.deepEqual(resetKickTerm(['Add', 'x', 'delta'], 'x'), 'delta');
    assert.deepEqual(resetKickTerm(['Add', 'delta', 'x'], 'x'), 'delta');
    assert.deepEqual(resetKickTerm(['Add', 'x', ['Negate', 'delta']], 'x'), ['Negate', 'delta']);
    assert.deepEqual(resetKickTerm(['Add', 'x', ['Multiply', 'k', 'y']], 'x'), ['Multiply', 'k', 'y']);
    assert.equal(resetKickTerm(['Multiply', 2, 'x'], 'x'), null, 'not 2x');
    assert.equal(resetKickTerm(['Multiply', 'x', 'k'], 'x'), null, 'not x·k');
    assert.equal(resetKickTerm(['Add', 'x', 'x'], 'x'), null, 'not x + x');
    assert.equal(resetKickTerm(['Add', 'x', ['Multiply', 0.1, 'x']], 'x'), null, 'not a term reading the state');
    assert.equal(resetKickTerm(['Add', 'x', 'a', 'b'], 'x'), null, 'two operands only');
    assert.equal(resetKickTerm(['Add', 'y', 'delta'], 'x'), null, 'another state plus a term sets');
    assert.equal(resetKickTerm(['Which', ['Less', ['Add', 'x', 'e'], 1], ['Add', 'x', 'e'], 'True', 0], 'x'), null, 'min(1, x + ε) sets');
    assert.equal(resetKickTerm(0, 'x'), null);
    // A node's reset, by its state's symbol; a relationship's, by the symbol it reads its end's state with.
    assert.equal(resetAdds(ball, { stateId: 4, value: { mathJson: ['Add', 'count', 1] } }), true);
    assert.equal(resetAdds(ball, { stateId: 3, value: { mathJson: ['Negate', ['Multiply', 'e', 'velocity']] } }), false);
    const edge = collision();
    assert.equal(relationshipResetAdds(edge, carts, { role: 'target', stateId: 7, value: { mathJson: ['Add', 'targetV', 'e'] } }), true);
    assert.equal(relationshipResetAdds(edge, carts, { role: 'target', stateId: 7, value: { mathJson: ['Add', 'sourceV', 'e'] } }), false, 'the other end\'s state plus a term sets');
});

test('a reset\'s line shows a kick as what it adds or takes off, and writes it back as the state plus or minus it', () => {
    // The two terms of one sum or difference at the top level, not one inside brackets, nor a sign.
    assert.deepEqual(splitResetSum('x+\\varepsilon'), { left: 'x', operator: '+', right: '\\varepsilon' });
    assert.deepEqual(splitResetSum('x\\,-\\,a'), { left: 'x', operator: '-', right: 'a' });
    assert.deepEqual(splitResetSum('x+-a'), { left: 'x', operator: '+', right: '-a' });
    assert.deepEqual(splitResetSum('x+10^{-3}'), { left: 'x', operator: '+', right: '10^{-3}' });
    assert.equal(splitResetSum('x+a+b'), null, 'two operators');
    assert.equal(splitResetSum('-e\\cdot x'), null, 'a leading sign');
    assert.equal(splitResetSum('a\\cdot -b'), null, 'a sign after an operator');
    assert.equal(splitResetSum('\\left(a+b\\right)'), null, 'inside brackets');
    // What the line shows: a kick as adds or subtracts with its amount alone, everything else under sets as typed.
    const bindings = ['x', 'a', 'b', 'e'].map((symbol) => ({ symbol }));
    const read = (latex) => validateEquationLatex(latex, bindings).mathJson;
    const shown = (latex) => resetValueMode(latex, read(latex), 'x', read);
    assert.deepEqual(shown('x+a'), { mode: 'adds', amount: 'a' });
    assert.deepEqual(shown('a + x'), { mode: 'adds', amount: 'a' });
    assert.deepEqual(shown('x - a'), { mode: 'subtracts', amount: 'a' });
    assert.deepEqual(shown('x-2'), { mode: 'subtracts', amount: '2' }, 'x − 2 is read x + −2');
    assert.deepEqual(shown('x+\\left(a+b\\right)'), { mode: 'adds', amount: 'a+b' }, 'brackets around the whole amount are not shown');
    assert.deepEqual(shown('-e\\cdot x'), { mode: 'sets', amount: '-e\\cdot x' });
    assert.deepEqual(shown('x+a+b'), { mode: 'sets', amount: 'x+a+b' }, 'three terms set');
    assert.deepEqual(shown('x+0.1x'), { mode: 'sets', amount: 'x+0.1x' }, 'an amount reading the state sets');
    assert.deepEqual(shown(''), { mode: 'sets', amount: '' });
    // Written back: the state plus or minus the amount, bracketed where it is a sum itself or, taken off, starts with a sign.
    assert.equal(composedResetValue('sets', ' a ', 'x'), 'a');
    assert.equal(composedResetValue('adds', 'a', 'x'), 'x+a');
    assert.equal(composedResetValue('adds', '-a', 'x'), 'x+-a');
    assert.equal(composedResetValue('adds', 'a+b', 'x'), 'x+\\left(a+b\\right)');
    assert.equal(composedResetValue('subtracts', 'a', 'x'), 'x-a');
    assert.equal(composedResetValue('subtracts', '-a', 'x'), 'x-\\left(-a\\right)');
    assert.equal(composedResetValue('adds', '', 'x'), '', 'nothing typed is no value');
    for (const [mode, amount] of [['adds', 'a+b'], ['subtracts', 'a-b'], ['subtracts', '-a'], ['adds', '\\frac{a}{b}']]) {
        assert.deepEqual(shown(composedResetValue(mode, amount, 'x')), { mode, amount }, `${mode} ${amount} is shown as it was chosen`);
    }
    // A kick's direction: x − Δ and x − 2 go down.
    assert.deepEqual(kickDirection(['Negate', 'a']), { down: true, amount: 'a' });
    assert.deepEqual(kickDirection(-2), { down: true, amount: 2 });
    assert.deepEqual(kickDirection('a'), { down: false, amount: 'a' });
    assert.equal(resetWords(ball, { stateId: 4, when: { mathJson: ['Greater', 'height', 1] }, value: { mathJson: ['Add', 'count', -2] } }), 'when Height rises above 1, Count goes down by 2');
    // A relationship's kick by its amount and sign, for the chip that gathers a state's kicks on its node's card.
    const edge = collision();
    assert.equal(relationshipResetKickText(edge, carts, { role: 'target', stateId: 7, value: { mathJson: ['Add', 'targetV', 'e'] } }), '+e');
    assert.equal(relationshipResetKickText(edge, carts, { role: 'target', stateId: 7, value: { mathJson: ['Add', 'targetV', ['Negate', 'e']] } }), '−e');
    assert.equal(relationshipResetKickText(edge, carts, { role: 'target', stateId: 7, value: { mathJson: 0 } }), null);
});

test('a reset that sets its state moves past the next that sets it, kicks staying in place', () => {
    const sets = (reset) => !reset.kick;
    const node = [{ id: 1, stateId: 3 }, { id: 2, stateId: 3, kick: true }, { id: 3, stateId: 3 }, { id: 4, stateId: 5 }];
    assert.deepEqual(movedReset(node, 3, -1, sets).map((reset) => reset.id), [3, 2, 1, 4]);
    assert.deepEqual(movedReset(node, 1, 1, sets).map((reset) => reset.id), [3, 2, 1, 4]);
    assert.deepEqual(movedReset(node, 1, -1, sets).map((reset) => reset.id), [1, 2, 3, 4], 'the first cannot move up');
    const relationship = [{ id: 1, stateId: 7 }, { id: 2, stateId: 8 }, { id: 3, stateId: 7 }];
    const sameState = (reset) => reset.stateId === 7;
    assert.deepEqual(movedRelationshipReset(relationship, 3, -1, sameState).map((reset) => reset.id), [3, 2, 1], 'past the other that sets v_A, not v_B');
    assert.deepEqual(movedRelationshipReset(relationship, 3, 1, sameState).map((reset) => reset.id), [1, 2, 3], 'the last cannot move down');
    assert.deepEqual(movedRelationshipReset(relationship, 2, -1).map((reset) => reset.id), [2, 1, 3], 'without a narrowing, past the next');
});
