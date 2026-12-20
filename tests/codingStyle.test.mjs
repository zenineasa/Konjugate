/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The parts of docs/codingStyle.md a test can check, so they hold on every push: each source file starts with its copyright line.
// The FMI standard's own headers, which carry their authors' notices, are left out.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('..', import.meta.url);
const thirdParty = /^engine\/include\/(fmi2|fmi3|fmiStandard)\//;

function trackedSources() {
    const listed = execFileSync('git', ['ls-files', '-z', '--', '*.mjs', '*.js', '*.cjs', '*.c', '*.cc', '*.cpp', '*.h', '*.hpp'], { cwd: root, encoding: 'utf8' });
    return listed.split('\0').filter((path) => path && !thirdParty.test(path));
}

function lacksCopyright(text) {
    return !text.slice(0, 400).includes('Copyright ©');
}

test('the copyright line is looked for at the top of a file, not anywhere in it', () => {
    assert.equal(lacksCopyright('/* Copyright © 2026 Zenin Easa Panthakkalakath */\n\nexport {};\n'), false);
    assert.equal(lacksCopyright('#pragma once\n\n// Copyright © 2026 Zenin Easa Panthakkalakath\n'), false);
    assert.equal(lacksCopyright('export {};\n'), true);
    assert.equal(lacksCopyright(`${'// a long comment\n'.repeat(40)}/* Copyright © 2026 */`), true);
});

test('every source file starts with its copyright line', () => {
    const sources = trackedSources();
    assert.ok(sources.length > 500, `Only ${sources.length} source files were found: is git available?`);
    const missing = sources.filter((path) => lacksCopyright(readFileSync(new URL(path, root), 'utf8')));
    assert.deepEqual(missing, [], 'Start each of these with /* Copyright © 2026 Zenin Easa Panthakkalakath */ (docs/codingStyle.md).');
});
