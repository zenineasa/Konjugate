/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Random expressions of every operation the reader gives, written by writeLatex and read back by readLatex: what comes back must be the
// same expression exactly. The names include every one-letter name, the constants' letters, names the old parser gave meanings of its
// own, Greek names and names with subscripts; the numbers include negatives, negative zero, the tiniest and the largest.
import { readLatex, writeLatex } from '../../src/latexReader.mjs';

export const roundTripNames = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 'pi', 'theta', 'gamma', 'omega', 'Gamma', 'temperature', 'flowRate', 'sX0', 'kT',
    'sin', 'max', 'exp', 'ln', 'log', 'abs', 'sqrt', 'Re', 'Im', 'Half', 'Nothing', 'NaN', 'Infinity', 'ExponentialE', 'otherwise', 'mean', 'erf',
    'x_1', 'T_amb', 'omega_0', 'k1o0i0r0c0', 'dt', 'dx', 'de', 'xe', 'ex'];
const numbers = [0, -0, 1, 2, 3, 10, -1, -2.5, 0.1, 0.000026, 1e-15, 12345678901234, 1e21, -1e-7, 5e-324, 1.7976931348623157e308, Math.E, Math.PI, 0.30000000000000004, 2 ** 53 + 2];

export function randomExpressions(count, seed = 20261202) {
    let state = seed;
    const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
    const pick = (items) => items[Math.floor(random() * items.length)];
    const leaf = () => (random() < 0.6 ? pick(roundTripNames) : pick(numbers));
    const condition = (depth) => {
        const kind = random();
        if (depth <= 0 || kind < 0.55) return [pick(['Less', 'LessEqual', 'Greater', 'GreaterEqual', 'Equal', 'NotEqual']), value(depth - 1), value(depth - 1)];
        if (kind < 0.65) return ['Less', value(depth - 1), value(depth - 1), value(depth - 1)];
        if (kind < 0.85) return [pick(['And', 'Or']), condition(depth - 1), condition(depth - 1)];
        return ['Not', condition(depth - 1)];
    };
    const value = (depth) => {
        if (depth <= 0 || random() < 0.2) return leaf();
        const unary = ['Negate', 'Sqrt', 'Abs', 'Exp', 'Ln', 'Sin', 'Cos', 'Tan', 'Arcsin', 'Arccos', 'Arctan', 'Tanh', 'Sinh', 'Cosh', 'Sec', 'Csc', 'Cot', 'Sign', 'Erf', 'Floor', 'Ceil', 'Arsinh', 'Arcosh', 'Artanh'];
        const kind = random();
        if (kind < 0.3) return [pick(unary), value(depth - 1)];
        if (kind < 0.45) return [pick(['Divide', 'Power', 'Arctan2', 'Log']), value(depth - 1), value(depth - 1)];
        if (kind < 0.7) return [pick(['Add', 'Multiply']), ...Array.from({ length: 2 + Math.floor(random() * 3) }, () => value(depth - 1))];
        if (kind < 0.78) return [pick(['Max', 'Min']), ...Array.from({ length: 2 + Math.floor(random() * 2) }, () => value(depth - 1))];
        if (kind < 0.9) return ['Which', condition(depth - 1), value(depth - 1), 'True', value(depth - 1)];
        return ['Which', condition(depth - 1), value(depth - 1), condition(depth - 1), value(depth - 1), 'True', value(depth - 1)];
    };
    return Array.from({ length: count }, () => value(5));
}

// Null when the expression comes back the same, else what came back.
export function roundTrip(expression) {
    let latex;
    try { latex = writeLatex(expression); } catch (error) { return { latex: null, error: error.message }; }
    const result = readLatex(latex, roundTripNames.map((symbol) => ({ symbol })));
    const same = result.valid && JSON.stringify(result.mathJson, (key, item) => (Object.is(item, -0) ? '-0' : item)) === JSON.stringify(expression, (key, item) => (Object.is(item, -0) ? '-0' : item));
    return same ? null : { latex, result: result.valid ? result.mathJson : result.errors.join(' ') };
}
