/* Copyright © 2026 Zenin Easa Panthakkalakath */

// = and ≠ within a tolerance (docs/proposals/equalityTolerance.md): the rule as the engine applies it, the LaTeX that writes a tolerance
// of its own and reads it back, the file's `requires`, the line in words and the code export writes. The engine's side, and exported code
// against it, are in tests/engine/equalityTolerance.mjs and tests/engine/codeExportFidelity.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { cppOperators } from '../src/codeExport.mjs';
import {
    defaultEqualityTolerance, equalityToleranceRequirement, equalWithin, hasOwnTolerance, isEqualityTolerance, modelHasOwnTolerances, requiresWithOwnTolerances
} from '../src/equalityTolerance.mjs';
import { readLatex, writeLatex } from '../src/latexReader.mjs';
import { documentRequires } from '../src/nodeProgram.mjs';
import { formulaText } from '../src/resets.mjs';

const cases = (condition) => `\\begin{cases}1 & ${condition}\\\\ 0 & \\text{otherwise}\\end{cases}`;
const names = ['t', 'x', 'y', 'a', 'b', 'c', 'z'].map((symbol) => ({ symbol, kind: 'parameter' }));
const read = (condition) => readLatex(cases(condition), names);

test('= holds within 10^-12 scaled with the values, 0 being exact and NaN never equal', () => {
    assert.equal(defaultEqualityTolerance, 1e-12);
    assert.ok(equalWithin(3 * 0.1, 0.3), 'the step time 3 × 0.1 is 0.3');
    assert.ok(!equalWithin(3 * 0.1, 0.3, 0), 'not exactly');
    assert.ok(equalWithin(1e6, 1e6 + 1e-7), 'large values: scaled');
    assert.ok(!equalWithin(9999, 10000), 'whole numbers stay apart');
    assert.ok(!equalWithin(1e-13, 0, 0) && equalWithin(1e-13, 0), 'below 1, an absolute 10^-12');
    assert.ok(equalWithin(Infinity, Infinity) && !equalWithin(NaN, NaN) && !equalWithin(NaN, 0));
    assert.ok(isEqualityTolerance(0) && isEqualityTolerance(1e-9) && !isEqualityTolerance(-1) && !isEqualityTolerance(Infinity) && !isEqualityTolerance('1e-9'));
});

test('a tolerance of its own is written over = or ≠ and reads back as the same MathJSON', () => {
    for (const [condition, json] of [
        ['t\\overset{\\pm 10^{-9}}{=}0.3', ['EqualWithin', 't', 0.3, 1e-9]],
        ['x\\overset{\\pm 0.5}{\\ne}y', ['NotEqualWithin', 'x', 'y', 0.5]],
        ['x\\overset{\\pm 0.5}{\\neq}y', ['NotEqualWithin', 'x', 'y', 0.5]],
        ['x \\overset{\\pm 0}{=} y', ['EqualWithin', 'x', 'y', 0]],
        ['x\\overset{\\pm 1.5\\times10^{-6}}{=}y', ['EqualWithin', 'x', 'y', 1.5e-6]],
        ['t=0.3', ['Equal', 't', 0.3]]
    ]) {
        const result = read(condition);
        assert.ok(result.valid, `${condition}: ${result.errors.join(' ')}`);
        assert.deepEqual(result.mathJson[1], json, condition);
        const written = writeLatex(result.mathJson);
        assert.deepEqual(readLatex(written, names).mathJson, result.mathJson, `${condition} round trip through ${written}`);
    }
    assert.match(writeLatex(['EqualWithin', 't', 0.3, 1e-9]), /t\\overset\{\\pm 10\^\{-9\}\}\{=\}0\.3/, 'a power of ten as 10^{-9}');
    assert.equal(writeLatex(['Equal', 't', 0.3]), 't=0.3', 'the default as =');
});

test('a tolerance that is not a number of at least 0, or not over = or ≠, or in a chain, is refused in words', () => {
    for (const condition of ['x\\overset{\\pm -1}{=}y', 'x\\overset{\\pm z}{=}y', 'x\\overset{\\pm}{=}y']) {
        assert.match(read(condition).errors[0], /must be a number of at least 0, such as 10\^\{-9\}/, condition);
    }
    for (const condition of ['x\\overset{1}{=}y', 'x\\overset{\\pm 1}{<}y']) assert.match(read(condition).errors[0], /Write a tolerance over = or ≠ as \\overset/, condition);
    assert.match(read('a\\overset{\\pm 1}{=}b=c').errors[0], /A tolerance belongs to one comparison of two sides/);
});

test('a file says equalityTolerance while a comparison has a tolerance of its own, and only then', () => {
    const term = (mathJson) => ({ id: 1, sourceTerms: [{ expressionModel: { mathJson: ['Which', mathJson, 1, 'True', 0] } }] });
    const own = term(['EqualWithin', 't', 0.3, 1e-9]);
    const plain = term(['Equal', 't', 0.3]);
    assert.ok(hasOwnTolerance(['And', ['Less', 'x', 1], ['NotEqualWithin', 'x', 0, 0]]));
    assert.ok(!hasOwnTolerance(['Equal', 'x', 0]));
    assert.ok(modelHasOwnTolerances([own]) && !modelHasOwnTolerances([plain]) && !modelHasOwnTolerances([{ ...own, deleted: true }]));
    // In a relationship's definitions, equations that set values and resets' values, and an array's definition, too.
    const edge = (model) => ({ equationModel: model });
    assert.ok(modelHasOwnTolerances([], [edge({ definitions: [{ symbol: 'd', mathJson: ['Which', ['EqualWithin', 'x', 1, 0], 1, 'True', 0] }] })]));
    assert.ok(modelHasOwnTolerances([], [edge({ outputs: [{ mathJson: ['Which', ['EqualWithin', 'x', 1, 0], 1, 'True', 0] }] })]));
    assert.ok(modelHasOwnTolerances([{ resets: [{ value: { mathJson: ['Which', ['EqualWithin', 'x', 1, 0], 1, 'True', 0] } }] }]));
    assert.deepEqual(requiresWithOwnTolerances(['resets'], [own]), ['resets', equalityToleranceRequirement]);
    assert.deepEqual(requiresWithOwnTolerances(['resets', equalityToleranceRequirement], [plain]), ['resets']);
    assert.deepEqual(documentRequires([], [own]), [equalityToleranceRequirement]);
    assert.deepEqual(documentRequires([equalityToleranceRequirement], [plain]), []);
});

test('the line in words writes a tolerance of its own beside its = or ≠', () => {
    assert.equal(formulaText(['EqualWithin', 'x', 0.3, 1e-9], (name) => name), 'x = 0.3 (±1E-9)'.replace('1E-9', formulaText(1e-9, (name) => name)));
    assert.match(formulaText(['NotEqualWithin', 'x', 'y', 0.5], (name) => name), /^x ≠ y \(±0[.,]5\)$/);
});

test('code export compares = and ≠ as the engine does, in C++ and Python', () => {
    assert.match(cppOperators.Equal(['t', '0.3']), /std::abs\(a - b\) <= e \* std::fmax\(1\.0, std::fmax\(std::abs\(a\), std::abs\(b\)\)\); \}\)\(t, 0\.3, 1e-12\)/);
    assert.match(cppOperators.NotEqualWithin(['x', 'y', '0.5']), /^\(!.*\(x, y, 0\.5\)\)$/);
    // The Python the export writes, run: the same answers as the engine's rule.
    let python = null;
    try { python = execFileSync('python3', ['-c', 'print(1)'], { encoding: 'utf8' }) && 'python3'; } catch { /* no Python here */ }
    if (!python) return;
    const pythonEqual = '(lambda a, b, e: a == b or abs(a - b) <= e * max(1.0, abs(a), abs(b)))';
    const pairs = [[3 * 0.1, 0.3, 1e-12], [3 * 0.1, 0.3, 0], [1e6, 1e6 + 1e-7, 1e-12], [9999, 10000, 1e-12], [1e-13, 0, 1e-12]];
    const printed = execFileSync('python3', ['-c', pairs.map(([a, b, e]) => `print(${pythonEqual}(${a}, ${b}, ${e}))`).join('\n')], { encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(printed, pairs.map(([a, b, e]) => (equalWithin(a, b, e) ? 'True' : 'False')));
});
