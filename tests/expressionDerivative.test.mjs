/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Code export's symbolic differentiation (src/expressionDerivative.mjs), the mirror of the engine's (engine/src/jacobianAssembly.cpp):
// every rule against central differences, its few simplifications, and what it leaves out. That the two give the same arithmetic is
// tests/engine/codeExportFidelity.mjs's (a model using every operation, exported under Rodas4 and BDF, against the engine).

import test from 'node:test';
import assert from 'node:assert/strict';
import { compileExpressionNode } from '../src/codeExport.mjs';
import { differentiateNode } from '../src/expressionDerivative.mjs';

// The error function by its Taylor series, ample for the small arguments below.
function erf(x) {
    let term = x;
    let total = x;
    for (let n = 1; n < 60; n += 1) {
        term *= -x * x / n;
        total += term / (2 * n + 1);
    }
    return 2 / Math.sqrt(Math.PI) * total;
}

// The value of a compiled node, as the engine evaluates it (True is 1, a Which takes its first branch that holds).
function evaluate(node, values) {
    if ('literal' in node) return node.literal;
    if ('boolean' in node) return node.boolean ? 1 : 0;
    if ('symbol' in node) return values[node.symbol];
    const a = node.args.map((argument) => () => evaluate(argument, values));
    switch (node.op) {
        case 'Add': return a.reduce((sum, value) => sum + value(), 0);
        case 'Multiply': return a.reduce((product, value) => product * value(), 1);
        case 'Negate': return -a[0]();
        case 'Divide': return a[0]() / a[1]();
        case 'Power': return a[0]() ** a[1]();
        case 'Sqrt': return Math.sqrt(a[0]());
        case 'Abs': return Math.abs(a[0]());
        case 'Exp': return Math.exp(a[0]());
        case 'Ln': return Math.log(a[0]());
        case 'Log': return a.length === 2 ? Math.log(a[0]()) / Math.log(a[1]()) : Math.log(a[0]());
        case 'Sec': return 1 / Math.cos(a[0]());
        case 'Csc': return 1 / Math.sin(a[0]());
        case 'Cot': return Math.cos(a[0]()) / Math.sin(a[0]());
        case 'Sign': return Math.sign(a[0]());
        case 'Floor': return Math.floor(a[0]());
        case 'Ceil': return Math.ceil(a[0]());
        case 'Erf': return erf(a[0]());
        case 'Sin': return Math.sin(a[0]());
        case 'Cos': return Math.cos(a[0]());
        case 'Tan': return Math.tan(a[0]());
        case 'Arcsin': return Math.asin(a[0]());
        case 'Arccos': return Math.acos(a[0]());
        case 'Arctan': return Math.atan(a[0]());
        case 'Arctan2': return Math.atan2(a[0](), a[1]());
        case 'Tanh': return Math.tanh(a[0]());
        case 'Sinh': return Math.sinh(a[0]());
        case 'Cosh': return Math.cosh(a[0]());
        case 'Arsinh': return Math.asinh(a[0]());
        case 'Arcosh': return Math.acosh(a[0]());
        case 'Artanh': return Math.atanh(a[0]());
        case 'Min': return a.slice(1).reduce((x, value) => { const y = value(); return y < x ? y : x; }, a[0]());
        case 'Max': return a.slice(1).reduce((x, value) => { const y = value(); return x < y ? y : x; }, a[0]());
        case 'Less': return a[0]() < a[1]() ? 1 : 0;
        case 'Greater': return a[0]() > a[1]() ? 1 : 0;
        case 'Which': {
            for (let index = 0; index + 1 < a.length; index += 2) if (a[index]() !== 0) return a[index + 1]();
            return NaN;
        }
        default: throw new Error(`No evaluation for ${node.op}.`);
    }
}

const cases = {
    product: ['Multiply', '-50', 'x', 'y', 'x'],
    sum: ['Add', 'x', ['Negate', 'y'], '3'],
    quotient: ['Divide', ['Exp', ['Negate', 'x']], ['Add', '1', ['Power', 'y', '2']]],
    constantPower: ['Power', 'x', '3'],
    variablePower: ['Power', ['Add', '1', ['Power', 'x', '2']], 'y'],
    root: ['Sqrt', ['Add', 'x', '1']],
    absolute: ['Abs', ['Add', 'y', '-0.5']],
    logarithm: ['Ln', ['Add', '1', 'x']],
    trigonometry: ['Add', ['Sin', 'x'], ['Cos', 'y'], ['Tan', ['Multiply', '0.1', 'x']]],
    inverse: ['Add', ['Arcsin', ['Multiply', '0.1', 'x']], ['Arccos', ['Multiply', '0.1', 'y']], ['Arctan', 'x'], ['Arctan2', 'y', ['Add', 'x', '1']]],
    hyperbolic: ['Add', ['Tanh', ['Multiply', 'x', 'y']], ['Sinh', ['Multiply', '2', 'x']], ['Cosh', ['Negate', 'y']]],
    inverseHyperbolic: ['Add', ['Arsinh', ['Multiply', '3', 'x']], ['Arcosh', ['Add', '1.5', 'y']], ['Artanh', ['Multiply', 'x', 'y']]],
    extremes: ['Add', ['Min', 'x', 'y'], ['Max', ['Multiply', '2', 'x'], 'y']],
    manyExtremes: ['Add', ['Max', 'x', 'y', ['Multiply', '0.5', 'x']], ['Min', 'x', ['Multiply', '2', 'y'], '1']],
    reciprocalTrigonometry: ['Add', ['Sec', ['Multiply', '0.5', 'x']], ['Csc', ['Add', '1', 'y']], ['Cot', ['Add', 'x', '1']]],
    logarithmToABase: ['Log', ['Add', '2', 'x'], ['Add', '3', 'y']],
    steps: ['Add', ['Multiply', ['Sign', ['Add', 'x', '-0.5']], 'y'], ['Floor', ['Multiply', '3', 'x']], ['Ceil', 'y']],
    errorFunction: ['Multiply', ['Erf', ['Multiply', 'x', 'y']], 'x'],
    piecewise: ['Which', ['Greater', 'x', '0.5'], ['Multiply', '-3', 'x', 'y'], 'True', ['Power', 'y', '2']]
};

test('every rule of the exact Jacobian\'s differentiation agrees with central differences', () => {
    for (const [name, mathJson] of Object.entries(cases)) {
        const node = compileExpressionNode(mathJson);
        for (const point of [{ x: 0.8, y: 0.3 }, { x: 0.2, y: 0.7 }]) {
            for (const symbol of ['x', 'y']) {
                const derivative = differentiateNode(node, symbol);
                const h = 1e-6;
                const numeric = (evaluate(node, { ...point, [symbol]: point[symbol] + h }) - evaluate(node, { ...point, [symbol]: point[symbol] - h })) / (2 * h);
                const exact = derivative ? evaluate(derivative, point) : 0;
                assert.ok(Math.abs(exact - numeric) <= 1e-6 * Math.max(1, Math.abs(numeric)), `${name}, d/d${symbol} at ${JSON.stringify(point)}: ${exact} against ${numeric}.`);
            }
        }
    }
});

test('the differentiation drops what is zero, writes no factor of 1, and keeps a Which\'s conditions', () => {
    // A term without the symbol, and a comparison, have no derivative.
    assert.equal(differentiateNode(compileExpressionNode(['Multiply', '2', 'y']), 'x'), null);
    assert.equal(differentiateNode(compileExpressionNode(['Less', 'x', '1']), 'x'), null);
    // d(-50 x y)/dx is -50 y: the derivative 1 is not written.
    assert.deepEqual(differentiateNode(compileExpressionNode(['Multiply', '-50', 'x', 'y']), 'x'), { op: 'Multiply', args: [{ literal: -50 }, { symbol: 'y' }] });
    // A constant exponent is lowered as a literal: d(x^3)/dx = 3 x^2.
    assert.deepEqual(differentiateNode(compileExpressionNode(['Power', 'x', '3']), 'x'),
        { op: 'Multiply', args: [{ literal: 3 }, { op: 'Power', args: [{ symbol: 'x' }, { literal: 2 }] }] });
    // A Which keeps its conditions, a branch without the symbol becoming 0.
    assert.deepEqual(differentiateNode(compileExpressionNode(['Which', ['Greater', 'x', '0'], 'x', 'True', 'y']), 'x'),
        { op: 'Which', args: [{ op: 'Greater', args: [{ symbol: 'x' }, { literal: 0 }] }, { literal: 1 }, { boolean: true }, { literal: 0 }] });
});
