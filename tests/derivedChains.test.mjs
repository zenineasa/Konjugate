/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/derivedChains.mjs, without the engine: the chains read from a validation's findings, the rates put back as the engine composed them,
// and the rows How it's solved shows. tests/engine/derivedChains.mjs checks the same against the engine's own chains on four examples.

import test from 'node:test';
import assert from 'node:assert/strict';
import { derivedChainKey, derivedChainMoves, derivedChainsOf, derivedLatex, derivedRows, derivedTerms, withRates } from '../src/derivedChains.mjs';

// The pendulum's rod as the engine reports it: x² + y² − L² = 0, its rate, and the level finding the tension T (state 5).
const pendulumIssue = {
    code: 'constraintIndexReduced',
    derivedChains: [{
        label: "Bob's rod condition", ownerKind: 'node', ownerId: '1', conditionId: '41', stateId: '5',
        levels: [
            { mathJson: JSON.stringify(['Add', ['Power', 's1', 2], ['Power', 's2', 2], ['Negate', ['Power', 'p9', 2]]]), shownMathJson: JSON.stringify(['Add', ['Power', 's1', 2], ['Power', 's2', 2], ['Negate', ['Power', 'p9', 2]]]), moves: ['1', '2'] },
            { mathJson: JSON.stringify(['Add', ['Multiply', ['Multiply', 2, 's1'], 's3'], ['Multiply', ['Multiply', 2, 's2'], 's4']]), shownMathJson: JSON.stringify(['Add', ['Multiply', ['Multiply', 2, 's1'], 's3'], ['Multiply', ['Multiply', 2, 's2'], 's4']]), moves: ['3', '4'] },
            { mathJson: JSON.stringify(['Add', ['Multiply', 2, 's3', 's3'], ['Multiply', ['Multiply', 2, 's1'], ['Negate', ['Multiply', 's5', 's1']]]]), shownMathJson: JSON.stringify(['Add', ['Multiply', 2, 's3', 's3'], ['Multiply', ['Multiply', 2, 's1'], 'r3']]), moves: [] }
        ],
        rates: [{ stateId: '3', mathJson: JSON.stringify(['Negate', ['Multiply', 's5', 's1']]) }],
        startsNear: ['3']
    }]
};

test('the chains a validation carries are read by key, every id a number', () => {
    const chains = derivedChainsOf([{ code: 'somethingElse', derivedChains: [{}] }, pendulumIssue]);
    assert.deepEqual([...chains.keys()], ['condition:41']);
    const chain = chains.get('condition:41');
    assert.equal(chain.stateId, 5);
    assert.deepEqual(chain.startsNear, [3]);
    assert.deepEqual(derivedChainMoves(chain), [1, 2, 3, 4]);
    assert.equal(derivedChainKey({ ownerKind: 'state', stateId: 7 }), 'balance:7');
});

test('the rates put back give the levels the run keeps, a leading rate that is a sum spliced into the top sum', () => {
    const chain = derivedChainsOf([pendulumIssue]).get('condition:41');
    for (const level of chain.levels) assert.deepEqual(withRates(level.shown, chain.rates, true), level.mathJson);
    // A drive train's speed level: the first term was the rate of w₁, itself a sum, which the engine took into its own sum.
    const rates = [{ stateId: 3, mathJson: ['Add', 'a', ['Negate', 'b']] }];
    assert.deepEqual(withRates(['Add', 'r3', ['Multiply', -2, 'r3']], rates, true), ['Add', 'a', ['Negate', 'b'], ['Multiply', -2, ['Add', 'a', ['Negate', 'b']]]]);
    assert.deepEqual(withRates(['Add', 'r3', 'c'], rates, false), ['Add', ['Add', 'a', ['Negate', 'b']], 'c']);
});

test('each level is a row, kept by correction but the last, typeset with the brackets a reader needs', () => {
    const chain = derivedChainsOf([pendulumIssue]).get('condition:41');
    const names = { s1: 'x', s2: 'y', s3: 'v_x', s4: 'v_y', s5: 'T', p9: 'L', r3: '\\dot{v_x}' };
    const rows = derivedRows(chain, (name) => names[name] ?? name);
    assert.deepEqual(rows.map((row) => [row.order, row.kept]), [[0, true], [1, true], [2, false]]);
    assert.equal(rows[0].latex, 'x^{2}+y^{2}-L^{2}=0');
    assert.equal(rows[1].latex, '2\\cdot x\\cdot v_x+2\\cdot y\\cdot v_y=0');
    assert.equal(rows[2].latex, '2\\cdot v_x\\cdot v_x+2\\cdot x\\cdot \\dot{v_x}=0');
    assert.equal(derivedLatex(['Add', 'x', -3], (name) => name), 'x-3');
    assert.equal(derivedLatex(['Multiply', 'x', -3], (name) => name), 'x\\cdot \\left(-3\\right)');
    assert.equal(derivedLatex(['Divide', 1, ['Power', ['Add', 'x', 1], 2]], (name) => name), '\\frac{1}{\\left(x+1\\right)^{2}}');
});

test('a row is cut into terms a narrow card wraps between, never inside a bracket, a brace or an environment', () => {
    assert.deepEqual(derivedTerms('2\\cdot x\\cdot v_x+2\\cdot y\\cdot v_y=0'), ['2\\cdot x\\cdot v_x', '+2\\cdot y\\cdot v_y', '=0']);
    assert.deepEqual(derivedTerms('x^{2}+y^{-2}-L^{2}=0'), ['x^{2}', '+y^{-2}', '-L^{2}', '=0']);
    assert.deepEqual(derivedTerms('-x\\cdot \\left(a+b\\right)+\\frac{1-c}{d}=-3'), ['-x\\cdot \\left(a+b\\right)', '+\\frac{1-c}{d}', '=-3']);
    assert.deepEqual(derivedTerms('\\left|x-1\\right|+\\left\\lfloor y+1\\right\\rfloor =0'), ['\\left|x-1\\right|', '+\\left\\lfloor y+1\\right\\rfloor ', '=0']);
    assert.deepEqual(derivedTerms('\\begin{cases}a+b&x-1\\\\c&\\text{otherwise}\\end{cases}+1=0'), ['\\begin{cases}a+b&x-1\\\\c&\\text{otherwise}\\end{cases}', '+1', '=0']);
    assert.deepEqual(derivedTerms('x'), ['x']);
    // Put back together, the pieces are the row.
    const latex = '2\\cdot \\mathrm{vx}_{\\mathrm{B}}\\cdot \\mathrm{vx}_{\\mathrm{B}}+2\\cdot x_{\\mathrm{B}}\\cdot \\dot{\\mathrm{vx}}_{\\mathrm{B}}=0';
    assert.equal(derivedTerms(latex).join(''), latex);
    assert.equal(derivedTerms(latex).length, 3);
});

