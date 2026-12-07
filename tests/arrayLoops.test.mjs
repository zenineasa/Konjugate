/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The loop form of a relationship array's members in code export (src/arrayLoops.mjs; docs/relationshipArrays.md, Code and FMU export).
// tests/engine/arrayExportLoops.mjs compiles and runs whole exports.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { loopedLines, resetArrayLoopNames } from '../src/arrayLoops.mjs';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { stripEdgeGroups } from '../src/edgeGroups.mjs';
import { allToAllFireflies, conductionGroup } from './fixtures/relationshipArrayModels.mjs';

const members = (count, line) => Array.from({ length: count }, (_, k) => ({ key: 90000, lines: [line(k)] }));

test('lines of no array, every line of a model without arrays, are written exactly as given', () => {
    const entries = [{ key: null, lines: ['    a = 1;', '    b = 2;'] }, { key: undefined, lines: ['    c = "x";'] }];
    assert.deepEqual(loopedLines(entries, 'cpp'), ['    a = 1;', '    b = 2;', '    c = "x";']);
    assert.deepEqual(loopedLines([], 'python'), []);
});

test('a run of one array\'s members alike but for their numbers is one loop: whole numbers counting up worked out, the rest in tables', () => {
    resetArrayLoopNames();
    const lines = loopedLines([
        { key: null, lines: ['        values[0] = state[0] - 1.0;'] },
        ...members(4, (k) => `        values[${3 + 2 * k}] = snapshot[${[1, 0, 2, 0][k]}] - ${[0.1, 0.2, 0.3, 0.4][k]};`)
    ], 'cpp');
    assert.equal(lines[0], '        values[0] = state[0] - 1.0;');
    assert.ok(lines.includes('        static const std::size_t arrayTable0[4] = {'));
    assert.ok(lines.includes('        static const double arrayTable1[4] = {'));
    assert.ok(lines.includes('            1, 0, 2, 0'));
    assert.ok(lines.includes('        for (std::size_t arrayMember = 0; arrayMember < 4; ++arrayMember) {'));
    assert.ok(lines.includes('            values[(3 + 2 * arrayMember)] = snapshot[arrayTable0[arrayMember]] - arrayTable1[arrayMember];'));
    assert.equal(lines.at(-1), '        }');
});

test('strings that differ keep what they share and put the rest in a table, in C++ and in a Python f-string', () => {
    resetArrayLoopNames();
    const cpp = loopedLines(members(3, (k) => `    if (culprit == ${k}) throw std::runtime_error("Pulses 1–${k + 2}'s reset of x at " + std::to_string(t));`), 'cpp');
    assert.ok(cpp.includes('    static const char* const arrayTable0[3] = {'));
    assert.ok(cpp.includes('        "2", "3", "4"'));
    assert.ok(cpp.some((line) => line.includes('throw std::runtime_error((std::string("Pulses 1–") + arrayTable0[arrayMember] + "\'s reset of x at ") + std::to_string(t));')));
    resetArrayLoopNames();
    const python = loopedLines(members(3, (k) => `        raise RuntimeError(f"Pulses {{${k}}}'s reset at {reset_time} s")`), 'python');
    // The f-string's {{ and }}, a brace each, are never cut: they stay in what the members share.
    assert.ok(python.includes('            "0", "1", "2",'));
    assert.ok(python.some((line) => line.includes('raise RuntimeError(f"Pulses {{{array_table_0[array_member]}}}\'s reset at {reset_time} s")')));
});

test('too few members alike, or members that differ otherwise, are written out one by one, said in a comment', () => {
    const few = loopedLines(members(2, (k) => `    a[${k}] = 1.0;`), 'cpp');
    assert.match(few[0], /Relationship array 90000: too few members alike here for a loop, written out one by one\./);
    assert.deepEqual(few.slice(1), ['    a[0] = 1.0;', '    a[1] = 1.0;']);
    // The third's minus sign is no literal: the run ends before it, and it is written as it is.
    const unlike = loopedLines([...members(3, (k) => `    a[${k}] = 1.0;`), { key: 90000, lines: ['    a[3] = -1.0;'] }], 'cpp');
    assert.ok(unlike.some((line) => line.includes('for (std::size_t arrayMember = 0; arrayMember < 3; ++arrayMember)')));
    assert.ok(unlike.includes('    a[3] = -1.0;'));
});

test('Python f-strings differing inside {...}, mixed or prefixed strings, and C++ prefixed strings are written out one by one', () => {
    const pyEntries = (lines) => lines.map((line) => ({ key: 90000, lines: [`    out.append(${line})`] }));
    const runPy = (lines) => spawnSync(process.env.PYTHON || 'python3', ['-c', ['a, b, c = 1, 2, 3', 'out = []', 'if True:', ...lines, 'print(repr(out))'].join('\n')], { encoding: 'utf8' });

    for (const caseLines of [
        ['f"x={a}"', 'f"x={b}"', 'f"x={c}"'],
        ['f"hello"', '"world"', '"there"'],
        ['r"a\\n"', 'r"b\\n"', 'r"c\\n"'],
        ['b"a"', 'b"b"', 'b"c"'],
        ['rb"a"', 'rb"b"', 'rb"c"']
    ]) {
        resetArrayLoopNames();
        const entries = pyEntries(caseLines);
        const out = loopedLines(entries, 'python');
        assert.match(out[0], /Relationship array 90000: members that differ from one another, written out one by one\./);
        assert.deepEqual(out.slice(1), entries.flatMap((entry) => entry.lines));
        const expanded = runPy(entries.flatMap((entry) => entry.lines));
        if (!expanded.error) assert.equal(runPy(out).stdout, expanded.stdout);
    }

    for (const cppCase of [
        ['L"a"', 'L"b"', 'L"c"'],
        ['u8"a"', '"b"', '"c"']
    ]) {
        resetArrayLoopNames();
        const entries = cppCase.map((literal, k) => ({ key: 90000, lines: [`    s[${k}] = ${literal};`] }));
        const out = loopedLines(entries, 'cpp');
        assert.match(out[0], /Relationship array 90000: members that differ from one another, written out one by one\./);
        assert.deepEqual(out.slice(1), entries.flatMap((entry) => entry.lines));
    }
});

test('a looped Python run gives the expanded lines\' values exactly', () => {
    resetArrayLoopNames();
    const entries = members(5, (k) => `    out.append(${[0.1, 1e-7, 2.5, 0.30000000000000004, 7][k]} * ${k + 1} + ${[3, 1, 4, 1, 5][k]})`);
    const program = (lines) => ['out = []', 'if True:', ...lines, 'print(repr(out))'].join('\n');
    const run = (lines) => spawnSync(process.env.PYTHON || 'python3', ['-c', program(lines)], { encoding: 'utf8' });
    const expanded = run(entries.flatMap((entry) => entry.lines));
    if (expanded.error) return;
    assert.equal(run(loopedLines(entries, 'python')).stdout, expanded.stdout);
});

test('code export writes an array as loops only when its members keep their array\'s id', () => {
    for (const document of [allToAllFireflies(5).arrayed, conductionGroup().arrayed]) {
        for (const kind of ['cpp', 'python']) {
            const looped = generateStandaloneProgram(stripEdgeGroups(document, { keepArrayIds: true }), kind);
            const expanded = generateStandaloneProgram(stripEdgeGroups(document), kind);
            assert.match(looped, /Relationship array 90000: \d+ members/);
            assert.doesNotMatch(expanded, /Relationship array/);
            assert.ok(looped.length < expanded.length);
            // The same at every export: the tables' names start again.
            assert.equal(generateStandaloneProgram(stripEdgeGroups(document, { keepArrayIds: true }), kind), looped);
        }
    }
});
