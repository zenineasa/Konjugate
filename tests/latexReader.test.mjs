/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's LaTeX reader against its specification (tests/latexReader/spec.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCase } from './latexReader/check.mjs';
import { sections } from './latexReader/spec.mjs';

const r = String.raw;

for (const [title, cases] of sections) {
    test(`the reader: ${title}`, () => {
        const failures = cases.map((item) => [item, checkCase(item)]).filter(([, failure]) => failure);
        assert.equal(failures.length, 0, `${failures.length} of ${cases.length}:\n${failures.slice(0, 40).map(([[latex, names], failure]) => `  ${latex}  [${names}]  ${failure}`).join('\n')}`);
    });
}

// A tuning objective is read with its summaries over the run, then written as the engine's text (src/objectiveText.mjs); null where it
// cannot be an objective.
test('the reader: a tuning objective\'s summaries', async () => {
    const { objectiveCases } = await import('./latexReader/spec.mjs');
    const { latexToObjectiveText } = await import('../src/objectiveText.mjs');
    const failures = [];
    for (const [latex, names, expected] of objectiveCases) {
        const result = latexToObjectiveText(latex, names.split(' ').filter(Boolean));
        if ((result.valid ? result.text : null) !== expected) failures.push(`  ${latex}  [${names}]  expected ${expected}, got ${result.valid ? result.text : result.errors.join(' ')}`);
    }
    assert.equal(failures.length, 0, failures.join('\n'));
});

test('every expression the reader gives is written as LaTeX that reads back as exactly that expression', async () => {
    const { randomExpressions, roundTrip } = await import('./latexReader/roundTrip.mjs');
    const failures = [];
    for (const expression of randomExpressions(20000)) {
        const failure = roundTrip(expression);
        if (failure && failures.length < 10) failures.push(`${JSON.stringify(expression)}\n    as ${failure.latex}\n    reads ${JSON.stringify(failure.result ?? failure.error)}`);
    }
    assert.equal(failures.length, 0, failures.join('\n'));
});

// Renaming rewrites each place a name is read and leaves the rest as typed (src/latexReader.mjs, renameNames).
test('renaming rewrites the names where they stand and nothing else', async () => {
    const { renameNames } = await import('../src/latexReader.mjs');
    const scope = (...symbols) => symbols.map((symbol) => ({ symbol }));
    const to = (...triples) => new Map(triples.map(([from, name, latex]) => [from, { name, latex }]));
    const cases = [
        // Only the name changes: a/b stays a/b, \frac stays \frac, spacing and \left( stay.
        [r`k\cdot(x-y)/2`, to(['x', 'sourceX', r`\mathrm{sourceX}`]), scope('k', 'x', 'y'), r`k\cdot(\mathrm{sourceX}-y)/2`],
        [r`\frac{x}{y}+\left(x\right)`, to(['x', 'q', 'q']), scope('x', 'y'), r`\frac{q}{y}+\left(q\right)`],
        // A run is one name when it is in scope, so its letters are not renamed one by one.
        [r`temperature-t`, to(['t', 'time', r`\mathrm{time}`]), scope('temperature', 't'), r`temperature-\mathrm{time}`],
        // A run of names in scope: each letter is its own name, kept apart once renamed.
        [r`xy^2`, to(['x', 'k', 'k']), scope('x', 'y'), r`k\,y^2`],
        // One character that was a script or an argument without braces gets them.
        [r`x^y+\frac1y`, to(['y', 'sourceY', r`\mathrm{sourceY}`]), scope('x', 'y'), r`x^{\mathrm{sourceY}}+\frac1{\mathrm{sourceY}}`],
        // However a subscripted name is written, it is found: y_B, y_{A}, \mathrm{y}_{\mathrm{B}}.
        [r`y_B-y_{A}+\mathrm{y}_{\mathrm{B}}`, to(['y_B', 'targetY', r`\mathrm{targetY}`], ['y_A', 'sourceY', r`\mathrm{sourceY}`]), scope(),
            r`\mathrm{targetY}-\mathrm{sourceY}+\mathrm{targetY}`],
        [r`\mathrm{sourceY}-\mathrm{targetY}`, to(['sourceY', 'y_A', r`y_{\mathrm{A}}`], ['targetY', 'y', 'y']), scope('sourceY', 'targetY'), r`y_{\mathrm{A}}-y`],
        // A command written in a name's place keeps clear of the letter after it.
        [r`\mathrm{angularVelocity}x`, to(['angularVelocity', 'omega', r`\omega`]), scope('x'), r`\omega x`],
        [r`\sin x\cdot\mathrm{k}`, to(['k', 'g', 'g']), scope('x', 'k'), r`\sin x\cdot g`],
        // A name inside a function's name is no name: \exp has no x to rename, \text{otherwise} no t.
        [r`\exp(t)+\begin{cases}t&t>0\\0&\text{otherwise}\end{cases}`, to(['t', 'time', r`\mathrm{time}`]), scope('t'),
            r`\exp(\mathrm{time})+\begin{cases}\mathrm{time}&\mathrm{time}>0\\0&\text{otherwise}\end{cases}`],
        // Math delimiters stay where they were.
        [r`$x+1$`, to(['x', 'q', 'q']), scope('x'), r`$q+1$`],
        // A subscript written after the superscript (x^2_1) is taken out, the name written where its base stood; unreadable text gives null.
        [r`x^2_1+y`, to(['x_1', 'z', 'z']), scope('x_1', 'y'), r`z^2+y`],
        [r`x+`, to(['x', 'z', 'z']), scope('x'), null]
    ];
    for (const [latex, renames, bindings, expected] of cases) assert.equal(renameNames(latex, renames, bindings), expected, latex);
});

test('renaming any formula the writer writes reads back as the same formula with the names changed', async () => {
    const { randomExpressions, roundTripNames } = await import('./latexReader/roundTrip.mjs');
    const { readLatex, renameNames, writeLatex } = await import('../src/latexReader.mjs');
    const scope = roundTripNames.map((symbol) => ({ symbol }));
    const spellings = [(name) => ({ name: `${name}Q`, latex: `\\mathrm{${name}Q}` }), () => ({ name: 'y_A', latex: 'y_{\\mathrm{A}}' }), () => ({ name: 'q', latex: 'q' }),
        () => ({ name: 'varpi', latex: '\\varpi' })];
    const failures = [];
    let index = 0;
    for (const expression of randomExpressions(3000, 99)) {
        const latex = writeLatex(expression);
        const used = readLatex(latex, scope).symbols;
        if (!used.length) continue;
        // One name to an unused name of each spelling in turn, and the rest left.
        const from = used[index % used.length];
        const rename = spellings[index % spellings.length](from);
        index += 1;
        if (roundTripNames.includes(rename.name)) continue;
        const renamed = (item) => (typeof item === 'string' ? (item === from ? rename.name : item) : Array.isArray(item) ? [item[0], ...item.slice(1).map(renamed)] : item);
        const result = renameNames(latex, new Map([[from, rename]]), scope);
        const again = result === null ? null : readLatex(result, [...scope.filter((binding) => binding.symbol !== from), { symbol: rename.name }]).mathJson;
        if (JSON.stringify(again) !== JSON.stringify(renamed(expression)) && failures.length < 10) failures.push(`${latex}\n    ${from} → ${rename.latex}: ${result}`);
    }
    assert.equal(failures.length, 0, failures.join('\n'));
});

test('the reader never throws, whatever it is given', async () => {
    const { readLatex } = await import('../src/latexReader.mjs');
    const pieces = ['\\', '{', '}', '(', ')', '[', ']', '|', '^', '_', '&', '\\\\', '\\frac', '\\sqrt', '\\left', '\\right', '\\begin{cases}', '\\end{cases}', 'x', '2', '.', ',',
        '-', '+', '=', '<', '\\cdot', '\\sin', '\\mathrm{', '\\text{', ' ', '\\,', '\\over', '\\placeholder{}', 'e', '\\pi', '\\log_', '%', '$', '\'', '!', '\\int', ' ', 'α'];
    let state = 7;
    const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 20000; trial += 1) {
        const latex = Array.from({ length: 1 + Math.floor(random() * 14) }, () => pieces[Math.floor(random() * pieces.length)]).join('');
        const result = readLatex(latex, [{ symbol: 'x' }]);
        assert.equal(typeof result.valid, 'boolean', latex);
        assert.ok(result.valid || result.errors.length > 0, latex);
    }
    for (const value of [undefined, null, 42, {}, [], '\\'.repeat(5000), '{'.repeat(100000)]) assert.equal(readLatex(value, []).valid, false);
});

// Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators): ↗ ↘ ↕ are read only where a reset's condition asks for them,
// one between two sides, and written back as they were read.
test('the reader: a reset condition\'s crossings, read where asked for and written back', async () => {
    const { readLatex, writeLatex } = await import('../src/latexReader.mjs');
    const scope = [{ symbol: 'x' }, { symbol: 'h' }];
    const crossings = { crossings: true };
    // As a reset reads its condition: the condition of a cases expression.
    const condition = (latex, options = {}) => {
        const read = readLatex(r`\begin{cases} 1 & ${latex} \\ 0 & \text{otherwise} \end{cases}`, scope, options);
        return { valid: read.valid, mathJson: read.valid ? read.mathJson[1] : null };
    };
    for (const [latex, expected] of [[r`x\nearrow 1`, ['RisesThrough', 'x', 1]], [r`h \searrow 0`, ['FallsThrough', 'h', 0]], [r`x\updownarrow h`, ['Crosses', 'x', 'h']],
        ['x ↗ 1', ['RisesThrough', 'x', 1]], ['h↘0', ['FallsThrough', 'h', 0]], ['x↕0', ['Crosses', 'x', 0]],
        [r`x\nearrow 1\land h>0`, ['And', ['RisesThrough', 'x', 1], ['Greater', 'h', 0]]]]) {
        const read = condition(latex, crossings);
        assert.deepEqual(read.mathJson, expected, latex);
        assert.deepEqual(condition(writeLatex(read.mathJson), crossings).mathJson, expected, `${latex} written back`);
    }
    // Anywhere else an arrow is not something Konjugate can run; a chain of them names no instant.
    assert.equal(condition(r`x\nearrow 1`).valid, false);
    assert.equal(condition(r`0\nearrow x\nearrow 1`, crossings).valid, false);
    assert.equal(condition(r`0<x\nearrow 1`, crossings).valid, false);
});
