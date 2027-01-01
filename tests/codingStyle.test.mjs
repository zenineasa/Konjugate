/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The parts of docs/codingStyle.md a test can check, so they hold on every push: each source file starts with its copyright line, and
// a file's notice names the year it last changed. The FMI standard's own headers, which carry their authors' notices, are left out.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import test from 'node:test';
import { copyrightNotice, noticeYears } from '../scripts/copyrightNotice.mjs';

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

// ---- The year of a file's last change, in its notice ----------------------------------------------------------------------------

// Each file's last change, by year: its latest commit's (in the committer's own time zone, as the date was seen where it was made), or
// this year for a file changed and not yet committed, or new.
function lastChangeYears() {
    const years = new Map();
    const log = execFileSync('git', ['log', '--format=@%cd', '--date=format:%Y', '--name-only'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let year = null;
    for (const line of log.split('\n')) {
        if (line.startsWith('@')) year = Number(line.slice(1));
        else if (line && !years.has(line)) years.set(line, year);
    }
    const now = new Date().getFullYear();
    const entries = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).split('\0');
    for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (entry.length < 4) continue;
        if (entry[0] !== 'D' && entry[1] !== 'D') years.set(entry.slice(3), now);
        if (entry[0] === 'R' || entry[0] === 'C') index += 1; // a rename's old path follows it
    }
    return years;
}

// A file's first 400 bytes, where its notice is; '' for one that cannot be read (deleted since).
function head(path) {
    const buffer = Buffer.alloc(400);
    let descriptor;
    try {
        descriptor = openSync(new URL(path, root));
        return buffer.toString('utf8', 0, readSync(descriptor, buffer, 0, 400, 0));
    } catch {
        return '';
    } finally {
        if (descriptor !== undefined) closeSync(descriptor);
    }
}

test('a notice is read for its years, and written for the year a file changes', () => {
    assert.deepEqual(noticeYears('/* Copyright © 2026 Zenin Easa Panthakkalakath */'), { first: 2026, last: 2026 });
    assert.deepEqual(noticeYears('<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->'), { first: 2026, last: 2027 });
    assert.equal(noticeYears('Copyright © 2020 Someone Else'), null);
    assert.equal(copyrightNotice(2026, 2026), 'Copyright © 2026 Zenin Easa Panthakkalakath');
    assert.equal(copyrightNotice(2026, 2027), 'Copyright © 2026-2027 Zenin Easa Panthakkalakath');
    assert.equal(copyrightNotice(2027, 2027), 'Copyright © 2027 Zenin Easa Panthakkalakath');
});

// A shallow clone (CI's checkout) has one commit that seems to change every file, so when each file changed cannot be told there; npm
// test before a commit, with the whole history, checks it.
const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).trim() === 'true';
test('a file\'s copyright notice names the year it last changed', { skip: shallow && 'a shallow clone cannot tell when each file last changed' }, () => {
    const stale = [];
    for (const [path, year] of lastChangeYears()) {
        if (thirdParty.test(path)) continue;
        const years = noticeYears(head(path));
        if (years && (year < years.first || year > years.last)) stale.push(`${path}: changed in ${year}, its notice says ${years.first === years.last ? years.first : `${years.first}-${years.last}`}`);
    }
    assert.deepEqual(stale, [], 'Extend each notice to the year its file changed, as "Copyright © 2026-2027 Zenin Easa Panthakkalakath" (docs/codingStyle.md).');
});
