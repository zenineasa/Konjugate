/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Ratchet on fixed-time waits in the interaction suite: a new check should wait for a condition with waitFor (or
// waitForStableRect, settle, waitForCanvasAtRest) instead of sleeping. Counted as a fixed-time wait, whatever the delay is
// written as (a number, a variable, an expression):
//   - a promise resolved by a timer: setTimeout(resolve, …), setTimeout(r, …), setTimeout(() => resolve(…), …);
//   - each call of a sleep helper the file defines (`const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))`)
//     or imports from another scanned file; the timer inside the helper's own definition is not counted again;
//   - node:timers/promises waits: its setTimeout (under any name it is imported as) and scheduler.wait.
// Timers that reject (time limits) and zero-delay clicks are not waits and are not counted.
// Scanned: the interaction runner, the drivers that start it, and every file under tests/ they import, followed transitively.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve as resolvePath } from 'node:path';
import test from 'node:test';

// Exact count of fixed-time waits per scanned file (today's baseline). A file that is not listed is allowed none.
const fixedWaitsAllowed = {
    'tests/interactionRunner.mjs': 85,
    'tests/drivers/electronWindowDriver.mjs': 9,
    'tests/drivers/offScreenWindows.mjs': 1,
    'tests/drivers/playwrightWebDriver.mjs': 1,
    'tests/fixtures/fakeOllama.mjs': 1,
    'tests/engine/fixtures/downloadVerified.mjs': 1
};

const entryPoints = [
    'tests/interactionRunner.mjs',
    'tests/drivers/electronWindowDriver.mjs',
    'tests/drivers/offScreenWindows.mjs',
    'tests/drivers/playwrightWebDriver.mjs'
];

const rootDirectory = join(import.meta.dirname, '..');
const testsDirectory = join(rootDirectory, 'tests');

const resolverNames = '(?:resolve|res|r|done|wake|next)';
const helperDefinitionPatterns = [
    // const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));  (also async, or a block body returning it)
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:\{\s*return\s+)?new\s+Promise\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*setTimeout\s*\(\s*(?:\2\s*,|\(\s*\)\s*=>\s*\{?\s*\2\s*\()/g,
    // function pause(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{\s*return\s+new\s+Promise\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*setTimeout\s*\(\s*(?:\2\s*,|\(\s*\)\s*=>\s*\{?\s*\2\s*\()/g
];
const timerWaitPatterns = [
    new RegExp(`setTimeout\\s*\\(\\s*${resolverNames}\\s*[,)]`, 'g'),
    new RegExp(`setTimeout\\s*\\(\\s*(?:\\(\\s*\\)|_)\\s*=>\\s*\\{?\\s*${resolverNames}\\s*\\(`, 'g'),
    // Any other resolver name, when the promise is made on the same line.
    /new\s+Promise\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*(setTimeout)\s*\(\s*(?:\1\s*[,)]|\(\s*\)\s*=>\s*\{?\s*\1\s*\()/g
];
const timersPromisesSpecifier = String.raw`['"](?:node:)?timers/promises['"]`;

function lineOf(source, index) {
    let line = 1;
    for (let at = source.indexOf('\n'); at !== -1 && at < index; at = source.indexOf('\n', at + 1)) line++;
    return line;
}

function escapeName(name) {
    return name.replace(/\$/g, '\\$');
}

function sleepHelperDefinitions(source) {
    const definitions = [];
    for (const pattern of helperDefinitionPatterns) {
        for (const match of source.matchAll(pattern)) {
            definitions.push({ name: match[1], start: match.index, end: match.index + match[0].length });
        }
    }
    return definitions;
}

function importedNames(source) {
    const names = new Set();
    for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g)) {
        for (const part of match[1].split(',')) {
            const [, local] = part.trim().match(/(?:[\w$]+\s+as\s+)?([\w$]+)$/) ?? [];
            if (local) names.add(local);
        }
    }
    return names;
}

// Every fixed-time wait in a source, as { line, what }. helperNames: sleep helpers defined in other scanned files.
export function fixedTimeWaits(source, { helperNames = new Set() } = {}) {
    const definitions = sleepHelperDefinitions(source);
    const insideDefinition = (index) => definitions.some(({ start, end }) => index >= start && index < end);
    const positions = new Map();
    const add = (index, what) => {
        if (!insideDefinition(index) && !positions.has(index)) positions.set(index, what);
    };

    for (const pattern of timerWaitPatterns) {
        for (const match of source.matchAll(pattern)) {
            const index = match[2] ? match.index + match[0].indexOf(match[2]) : match.index;
            add(index, 'a promise resolved by a timer');
        }
    }

    const imported = importedNames(source);
    const helpers = new Set(definitions.map(({ name }) => name));
    for (const name of helperNames) if (imported.has(name)) helpers.add(name);
    for (const name of helpers) {
        for (const match of source.matchAll(new RegExp(`(?<![\\w$.])${escapeName(name)}\\s*\\(`, 'g'))) {
            add(match.index, `a call of the sleep helper ${name}()`);
        }
    }

    const timerNames = new Set();
    const schedulerNames = new Set();
    const namespaces = new Set();
    const namedImports = [
        ...source.matchAll(new RegExp(String.raw`import\s*\{([^}]*)\}\s*from\s*${timersPromisesSpecifier}`, 'g')),
        ...source.matchAll(new RegExp(String.raw`\{([^}]*)\}\s*=\s*await\s+import\s*\(\s*${timersPromisesSpecifier}\s*\)`, 'g'))
    ];
    for (const match of namedImports) {
        for (const part of match[1].split(',')) {
            const [, imported, local] = part.trim().match(/^([\w$]+)(?:\s*(?:as|:)\s*([\w$]+))?$/) ?? [];
            if (imported === 'setTimeout') timerNames.add(local ?? imported);
            if (imported === 'scheduler') schedulerNames.add(local ?? imported);
        }
    }
    for (const match of source.matchAll(new RegExp(String.raw`import\s*\*\s*as\s+([\w$]+)\s+from\s*${timersPromisesSpecifier}`, 'g'))) {
        namespaces.add(match[1]);
    }
    for (const match of source.matchAll(new RegExp(String.raw`(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+import\s*\(\s*${timersPromisesSpecifier}\s*\)`, 'g'))) {
        namespaces.add(match[1]);
    }
    const timerCalls = [
        ...[...timerNames].map((name) => `(?<![\\w$.])${escapeName(name)}\\s*\\(`),
        ...[...schedulerNames].map((name) => `(?<![\\w$.])${escapeName(name)}\\s*\\.\\s*wait\\s*\\(`),
        ...[...namespaces].map((name) => `(?<![\\w$.])${escapeName(name)}\\s*\\.\\s*(?:setTimeout|scheduler\\s*\\.\\s*wait)\\s*\\(`)
    ];
    for (const call of timerCalls) {
        for (const match of source.matchAll(new RegExp(call, 'g'))) add(match.index, 'a node:timers/promises wait');
    }

    return [...positions].sort(([a], [b]) => a - b).map(([index, what]) => ({ line: lineOf(source, index), what }));
}

// The scanned files: the entry points and every file under tests/ they import, followed transitively.
async function scannedFiles() {
    const sources = new Map();
    const pending = entryPoints.map((path) => join(rootDirectory, path));
    while (pending.length) {
        const path = pending.pop();
        if (sources.has(path)) continue;
        const source = await readFile(path, 'utf8');
        sources.set(path, source);
        for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
            const target = resolvePath(dirname(path), match[1]);
            if (target.startsWith(`${testsDirectory}/`) && /\.m?js$/.test(target) && existsSync(target)) pending.push(target);
        }
    }
    return sources;
}

test('every form of fixed-time wait is counted, and timers that reject or click are not', () => {
    const count = (source) => fixedTimeWaits(source).length;
    assert.equal(count('await new Promise((resolve) => setTimeout(resolve, 500));'), 1);
    assert.equal(count('await new Promise((resolve) => setTimeout(resolve, settleMs));'), 1);
    assert.equal(count(`await new Promise((resolve) => setTimeout(resolve, kind === 'cpp' ? 900 : 550));`), 1);
    assert.equal(count('await new Promise((r) => setTimeout(r, 100));'), 1);
    assert.equal(count('await new Promise(wakeUp => setTimeout(wakeUp, 100));'), 1);
    assert.equal(count('await new Promise((resolve) => setTimeout(() => resolve(null), 5000));'), 1);
    assert.equal(count('const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));\nawait pause(200);\nawait pause(50);'), 2);
    assert.equal(count('function nap(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }\nawait nap(5);'), 1);
    assert.equal(count(`import { setTimeout as delay } from 'node:timers/promises';\nawait delay(100);`), 1);
    assert.equal(count(`import { scheduler } from 'timers/promises';\nawait scheduler.wait(100);`), 1);
    assert.equal(count(`const { setTimeout: later } = await import('node:timers/promises');\nawait later(10);`), 1);
    assert.equal(count(`import * as timers from 'node:timers/promises';\nawait timers.setTimeout(10);`), 1);
    assert.equal(fixedTimeWaits(`import { sleep } from './helpers.mjs';\nawait sleep(10);`, { helperNames: new Set(['sleep']) }).length, 1);
    assert.equal(count('const timer = setTimeout(() => reject(new Error(\'too slow\')), 20000);'), 0);
    assert.equal(count('if (button) setTimeout(() => button.click(), 0);'), 0);
    assert.equal(count('const pausedTraceLength = 3; somePause(10); report.pause(10);'), 0);
});

test('the interaction suite adds no new fixed-time waits, and an allowance is lowered when waits are removed', async () => {
    const sources = await scannedFiles();
    const helperNames = new Set();
    for (const source of sources.values()) for (const { name } of sleepHelperDefinitions(source)) helperNames.add(name);

    for (const relativePath of Object.keys(fixedWaitsAllowed)) {
        assert.ok(sources.has(join(rootDirectory, relativePath)), `${relativePath} is in fixedWaitsAllowed but no longer part of the interaction suite: remove it from tests/interactionSleeps.test.mjs.`);
    }
    for (const [path, source] of sources) {
        const relativePath = relative(rootDirectory, path).split('\\').join('/');
        const allowed = fixedWaitsAllowed[relativePath] ?? 0;
        const waits = fixedTimeWaits(source, { helperNames });
        const listed = waits.map(({ line, what }) => `  line ${line}: ${what}`).join('\n');
        assert.ok(
            waits.length <= allowed,
            `${relativePath} has ${waits.length} fixed-time waits, past its allowance of ${allowed}. Wait for a condition with waitFor (or waitForStableRect, settle, waitForCanvasAtRest) instead of sleeping for a fixed time:\n${listed}`
        );
        assert.equal(
            waits.length,
            allowed,
            `${relativePath} now has ${waits.length} fixed-time waits, below its allowance of ${allowed}: lower fixedWaitsAllowed['${relativePath}'] in tests/interactionSleeps.test.mjs to ${waits.length} so the ratchet stays tight.`
        );
    }
});
