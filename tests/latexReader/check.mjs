/* Copyright © 2026 Zenin Easa Panthakkalakath */

// One case of the reader's specification checked: null when it holds, else what went wrong.
import assert from 'node:assert/strict';
import { readLatex } from '../../src/latexReader.mjs';

const bindingsOf = (names) => names.split(' ').filter(Boolean).map((symbol) => ({ symbol }));

export function checkCase([latex, names, expected]) {
    const result = readLatex(latex, bindingsOf(names));
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && 'problem' in expected) {
        const kinds = result.problems.map((item) => item.kind);
        if (!kinds.includes(expected.problem)) return `expected a problem of kind ${expected.problem}, got ${result.valid ? `valid ${JSON.stringify(result.mathJson)}` : kinds.join(', ') + ': ' + result.errors.join(' ')}`;
        if (expected.problem === 'unknown' && expected.names.length && JSON.stringify(result.unknownSymbols) !== JSON.stringify(expected.names)) {
            return `expected unknown ${expected.names.join(', ')}, got ${result.unknownSymbols.join(', ')}`;
        }
        return null;
    }
    if (!result.valid) return `expected ${JSON.stringify(expected)}, got ${result.problems.map((item) => `${item.kind}: ${item.message}`).join(' ')}`;
    try {
        assert.deepStrictEqual(result.mathJson, expected);
    } catch {
        return `expected ${JSON.stringify(expected)}, got ${JSON.stringify(result.mathJson)}`;
    }
    return null;
}

