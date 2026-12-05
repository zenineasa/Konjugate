/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Resets at events (docs/proposals/resetAtEvent.md): what a reset's fields are read as, its line in words, its order under its state, the
// file's `requires`, the codec keeping a node's resets (and writing nothing for a node without), and plots drawing the jumps.

import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeFromDocument, nodeToDocument } from '../src/modelCodec.mjs';
import { documentRequires } from '../src/nodeProgram.mjs';
import { formulaText, movedReset, newReset, readResetCondition, requiresWithResets, resetBindingCandidates, resetFromFields, resetIssue, resetWords, stateResets } from '../src/resets.mjs';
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
    // Firing on a crossing either way is for one comparison only.
    assert.equal(resetFromFields(ball, { ...reset, fires: 'crosses' }).fires, 'crosses');
    assert.equal(resetFromFields(ball, { ...reset, fires: 'crosses' }, { condition: '\\mathrm{height} < 0 \\vee \\mathrm{count} > 1' }).fires, undefined);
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
