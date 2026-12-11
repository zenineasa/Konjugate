/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

import { autosaveLookMaximum, autosaveLookMinimum, autosaveLookWait } from '../src/renderer/autosavePacing.mjs';

test('a quick look waits the 5 s poll', () => {
    assert.equal(autosaveLookWait(3), autosaveLookMinimum);
    assert.equal(autosaveLookWait(0), autosaveLookMinimum);
    assert.equal(autosaveLookWait(Number.NaN), autosaveLookMinimum);
    assert.equal(autosaveLookWait(-4), autosaveLookMinimum);
});

test('a slow look waits ten times its cost', () => {
    assert.equal(autosaveLookWait(1200), 12000);
});

test('a very slow look still looks again within 30 s', () => {
    assert.equal(autosaveLookMaximum, 30000);
    assert.equal(autosaveLookWait(2900), 29000);
    assert.equal(autosaveLookWait(3000), 30000);
    assert.equal(autosaveLookWait(60000), 30000);
    assert.equal(autosaveLookWait(Number.POSITIVE_INFINITY), autosaveLookMinimum);
});

test('the web edition paces its autosave with it', async () => {
    const renderer = await readFile(new URL('../src/renderer/renderer.mjs', import.meta.url), 'utf8');
    assert.match(renderer, /import \{ autosaveLookWait \} from '\.\/autosavePacing\.mjs';/);
    assert.match(renderer, /autosaveState\.nextLookAt = Date\.now\(\) \+ autosaveLookWait\(performance\.now\(\) - snapshotStarted\);/);
});
