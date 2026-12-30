/* Copyright © 2026 Zenin Easa Panthakkalakath */

// `constraintsMakeStiff` (src/constraintsStiffness.mjs; docs/proposals/algebraicConstraints.md, stage 3): the engine's stiffness findings
// said in the constraints' words where the state that moves fastest is one the model's algebraic states meet.

import assert from 'node:assert/strict';
import test from 'node:test';
import { statesMeetingConstraints, withConstraintStiffness } from '../src/constraintsStiffness.mjs';
import { t } from '../src/i18n.mjs';
import { createLibraryCircuit } from './engine/fixtures/acausalLibrary.mjs';

// Two capacitors behind a junction each, one a thousand times faster than the other (the probe the engine judged: Runge–Kutta 4 at 0.01 s
// needs 363 steps per global step), and a separate Rate state nothing algebraic reads.
function twoTimeConstants() {
    const circuit = createLibraryCircuit('Two time constants');
    const ground = circuit.node('acausalGround');
    const top = circuit.node('acausalJunction', { name: 'Junction 1' });
    const middle = circuit.node('acausalJunction', { name: 'Junction 2' });
    const fast = circuit.node('acausalJunction', { name: 'Junction 3' });
    circuit.element('acausalVoltageSource', top, ground, { values: { voltage: 1 } });
    circuit.element('acausalResistor', top, middle, { name: 'Resistor 1', values: { resistance: 1000 } });
    circuit.element('acausalCapacitor', middle, ground, { name: 'Slow capacitor', values: { capacitance: 1e-3 } });
    circuit.element('acausalResistor', middle, fast, { name: 'Resistor 2', values: { resistance: 1 } });
    circuit.element('acausalCapacitor', fast, ground, { name: 'Fast capacitor', values: { capacitance: 1e-5 } });
    const document = circuit.document({ runConfiguration: { name: 'Run', method: 'rungeKutta4', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 5 } });
    document.nodes.push({ id: 9000, name: 'Clock', enabled: true, states: [{ id: 9001, name: 'Phase', symbol: 'phase', initialValue: 0, kind: 'rate' }], sourceTerms: [] });
    return document;
}
const argument = (name, value) => (typeof value === 'number' ? { name, entityKind: '', entityId: '', number: value } : { name, entityKind: '', entityId: '', text: value });
const finding = (code, variant, { symbol = 'voltageAcross', method = 'rungeKutta4' } = {}) => ({
    code, severity: 'warning', message: `The engine's ${code}.`, location: { kind: 'runConfiguration', entityId: '7', field: 'numerics' },
    arguments: [argument('named', symbol ? 'true' : 'false'), argument('symbol', symbol), argument('judged', 'false'), argument('variant', variant),
        ...(method ? [argument('method', method)] : []), argument('ratio', 4000)]
});

test('the Rate states a model\'s algebraic states meet are those their equations read, or whose equations read them', () => {
    const document = twoTimeConstants();
    assert.deepEqual(statesMeetingConstraints(document).map((entry) => entry.node), ['Slow capacitor', 'Fast capacitor'], 'The clock, which nothing algebraic reads, is not one.');
    const plain = structuredClone(document);
    plain.nodes.forEach((node) => {
        node.states.forEach((state) => { if (state.kind === 'algebraic' || state.kind === 'found') state.kind = 'rate'; });
        delete node.conditions;
    });
    assert.deepEqual(statesMeetingConstraints(plain), [], 'A model without algebraic states has none.');
});

test('an explicit method held to small steps where the constraints meet the capacitors says constraintsMakeStiff once, in place of the engine\'s finding', () => {
    const document = twoTimeConstants();
    const other = { code: 'numericsUndampedOscillation', severity: 'warning', message: 'Other.', location: { kind: 'node', entityId: '3', field: 'numerics' }, arguments: [] };
    for (const [code, variant, method] of [['numericsPotentiallyUnstable', 'fixedSteps', 'rungeKutta4'], ['numericsPotentiallyUnstable', 'fixed', 'rungeKutta4'], ['numericsStiffModel', 'fixed', 'rungeKutta4'], ['numericsStiffModel', 'adaptive', null]]) {
        const issues = withConstraintStiffness(document, [other, finding(code, variant, { method })]);
        assert.deepEqual(issues.map((issue) => issue.code), ['numericsUndampedOscillation', 'constraintsMakeStiff'], `${code} (${variant})`);
        const said = issues[1];
        assert.equal(said.severity, 'warning');
        assert.deepEqual(said.location, { kind: 'runConfiguration', entityId: '7', field: 'numerics' }, 'It points where the engine\'s finding did: the run\'s method.');
        assert.equal(said.message, t('canvas.validation.constraintsMakeStiff', {
            states: ['Slow capacitor', 'Fast capacitor'].map((node) => t('canvas.validation.constraintsMakeStiffState', { node, state: 'Voltage across' })).join(', '),
            more: 0, method: method ?? 'adaptive', named: 'false', fastest: ''
        }), 'Both capacitors\' states are voltageAcross, so the one moving fastest is not named.');
        assert.match(said.message, method ? /Runge–Kutta 4 needs very small steps/ : /Adaptive needs very small steps/);
    }
    // A fastest state only one of the states met has is named.
    const renamed = structuredClone(document);
    renamed.nodes.find((node) => node.name === 'Fast capacitor').states.find((state) => state.symbol === 'voltageAcross').symbol = 'fastVoltage';
    assert.match(withConstraintStiffness(renamed, [finding('numericsStiffModel', 'fixed', { symbol: 'fastVoltage' })])[0].message, /\(Fast capacitor · Voltage across moves fastest\)/);
    // Said once, however many of the engine's findings it speaks for.
    assert.deepEqual(withConstraintStiffness(document, [finding('numericsStiffModel', 'fixed'), finding('numericsPotentiallyUnstable', 'fixedSteps')]).map((issue) => issue.code), ['constraintsMakeStiff']);
});

test('nothing is said in the constraints\' words under Stiff, for growth no step holds, for a node\'s own finding, or where the fastest state is not one they meet', () => {
    const document = twoTimeConstants();
    const engine = finding('numericsPotentiallyUnstable', 'fixedSteps');
    assert.deepEqual(withConstraintStiffness(document, [engine], { stiff: true }), [engine]);
    for (const kept of [finding('numericsPotentiallyUnstable', 'fixedGrowsWhateverStep'), finding('numericsPotentiallyUnstable', 'growsWhateverStep'), finding('numericsStiffModel', 'fixed', { symbol: 'phase' }),
        { ...finding('numericsStiffModel', 'node'), location: { kind: 'node', entityId: '3', field: 'numerics' } }]) {
        assert.deepEqual(withConstraintStiffness(document, [kept]), [kept]);
    }
    const plain = structuredClone(document);
    plain.nodes.forEach((node) => {
        node.states.forEach((state) => { if (state.kind === 'algebraic' || state.kind === 'found') state.kind = 'rate'; });
        delete node.conditions;
    });
    assert.deepEqual(withConstraintStiffness(plain, [engine]), [engine]);
});

// The engine names the state moving fastest by its symbol only, and the library's elements share symbols (every capacitor's voltageAcross,
// every inductor's current): the finding is said in the constraints' words only where every Rate state with that symbol is one they meet.
test('the fastest state is taken for one the constraints meet only where every Rate state with its symbol is, and never without a symbol', () => {
    const document = twoTimeConstants();
    // An unrelated Rate state named like an inductor's current: a motor's, which nothing algebraic reads.
    document.nodes.push({ id: 9100, name: 'Motor', enabled: true, states: [{ id: 9101, name: 'Current', symbol: 'current', initialValue: 0, kind: 'rate' }], sourceTerms: [] });
    const withInductor = structuredClone(document);
    withInductor.nodes.push({ id: 9200, name: 'Inductor', enabled: true, states: [{ id: 9201, name: 'Current', symbol: 'current', initialValue: 0, kind: 'rate' }, { id: 9202, name: 'Voltage across', symbol: 'voltageAcross', initialValue: 0, kind: 'algebraic' }],
        sourceTerms: [{ id: 9203, state: 'current', expression: 'voltageAcross', expressionModel: { latex: 'voltageAcross', bindings: [{ kind: 'state', nodeId: 9200, stateId: 9202, symbol: 'voltageAcross' }], output: { stateId: 9201 } } }] });
    assert.ok(statesMeetingConstraints(withInductor).some((entry) => entry.node === 'Inductor'), 'The inductor\'s current meets the constraints.');
    const current = finding('numericsStiffModel', 'fixed', { symbol: 'current' });
    assert.deepEqual(withConstraintStiffness(withInductor, [current]), [current], 'The motor\'s current could be the one moving fastest.');
    // Every voltageAcross is a capacitor's, met: said, the state unnamed since two have the symbol.
    assert.deepEqual(withConstraintStiffness(withInductor, [finding('numericsStiffModel', 'fixed')]).map((issue) => issue.code), ['constraintsMakeStiff']);
    // No symbol: the state moving fastest is not known, so the engine's finding stays.
    const unnamed = finding('numericsStiffModel', 'fixed', { symbol: '' });
    assert.deepEqual(withConstraintStiffness(document, [unnamed]), [unnamed]);
});
