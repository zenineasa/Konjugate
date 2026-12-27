/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the web edition says a linked example needs the desktop app for (docs/proposals/openExampleLinks.md, "Examples that need the
// desktop").

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { listExampleFiles } from '../src/exampleCatalog.mjs';
import { exampleNeedCodes, exampleNeeds } from '../src/exampleNeeds.mjs';
import { decodeProjectFile } from '../src/projectFile.mjs';

const examplesDirectory = new URL('../examples/', import.meta.url).pathname;

test('an FMU, a C++ program or a twin anywhere in a model is found, in the order they are said', () => {
    const fmuNode = { id: 'a', implementation: { kind: 'fmi', fmuId: 'bouncingBall' } };
    const cppEdge = { id: 'e', provider: { kind: 'cpp', source: 'double f();', providerApiVersion: 2 } };
    assert.deepEqual(exampleNeeds({ nodes: [fmuNode] }), ['fmu']);
    assert.deepEqual(exampleNeeds({ nodes: [], edges: [cppEdge] }), ['cppProgram']);
    assert.deepEqual(exampleNeeds({ subsystemDefinitions: [{ id: 's', nodes: [{ implementation: { kind: 'fmi', fmuSha256: 'ab' } }] }] }), ['fmu']);
    assert.deepEqual(exampleNeeds({ twin: { source: { kind: 'mqtt' } }, edges: [cppEdge], nodes: [fmuNode] }), ['fmu', 'cppProgram', 'liveTwin']);
});

test('what the web edition runs needs nothing, and a declared need is kept only when it is one', () => {
    assert.deepEqual(exampleNeeds({ nodes: [{ implementation: { kind: 'python', source: 'def f(): pass' } }, { kind: 'fmi' }] }), []);
    assert.deepEqual(exampleNeeds({ twin: {} }), []);
    assert.deepEqual(exampleNeeds(null), []);
    assert.deepEqual(exampleNeeds({}, ['assistant', 'gamepad']), ['assistant']);
    const looped = { kind: 'cpp', source: '' };
    looped.self = looped;
    assert.deepEqual(exampleNeeds({ nodes: [looped] }), ['cppProgram']);
    assert.deepEqual([...exampleNeedCodes], ['fmu', 'cppProgram', 'liveTwin', 'assistant']);
});

test('among the bundled examples only the Lorenz-96 ring needs the desktop (its twin), and the manifest declares only known needs', async () => {
    const found = {};
    for (const file of await listExampleFiles(examplesDirectory)) {
        const needs = exampleNeeds(JSON.parse(await decodeProjectFile(await readFile(join(examplesDirectory, file)))));
        if (needs.length) found[file] = needs;
    }
    assert.deepEqual(found, { 'papers/lorenz96Ring.kjt': ['liveTwin'] });
    const manifest = JSON.parse(await readFile(join(examplesDirectory, 'manifest.json'), 'utf8'));
    for (const entry of manifest.examples) for (const code of entry.needs ?? []) assert.ok(exampleNeedCodes.includes(code), `${entry.id}: "${code}"`);
});

test('an FMU or a C++ program with a fitted version needs nothing: the web edition runs the fitted version in its place', () => {
    const fitted = { use: 'live', inputs: [], outputs: [{ key: 'y', equation: { latex: '1', mathJson: 1 } }] };
    const model = { nodes: [{ implementation: { kind: 'fmi', fmuId: 'g', fitted } }, { implementation: { kind: 'cpp', source: 'x', fitted } }] };
    assert.deepEqual(exampleNeeds(model), []);
    model.nodes[0].implementation.fitted = { ...fitted, outputs: [{ key: 'y' }] };
    assert.deepEqual(exampleNeeds(model), ['fmu'], 'A fit with no equation yet does not stand in.');
});
