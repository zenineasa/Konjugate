/* Copyright © 2027 Zenin Easa Panthakkalakath */

// FMUs in the web edition (docs/proposals/engineCommandLine.md, stage 5): the web engine is built without FMI, so an FMU node in use is
// refused by the code FMU_UNAVAILABLE, naming the node and saying where FMUs run, when it is validated and when it is run; a switched-off
// FMU node is left out and the model runs; an FMU node in use as its fitted version runs its fitted equations, as the desktop runs them,
// with no FMU at all.
//
//   node tests/engine/webFmuRefusal.mjs [desktop engine] [web engine]

import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requiresWithFittedParts } from '../../src/fittedParts.mjs';
import { runWithWebEngine, validateWithWebEngine } from '../../src/webEngineAdapter.mjs';

const root = join(import.meta.dirname, '..', '..');
// The web engine given, or the one built last of the two builds.
const webEngine = process.argv[3] ?? (() => {
    const built = ['engineWebThreads', 'engineWeb'].map((directory) => join(root, 'out', directory, 'konjugateEngine.js'))
        .map((path) => { try { return { path, time: statSync(path.replace(/\.js$/, '.wasm')).mtimeMs }; } catch { return null; } }).filter(Boolean);
    if (!built.length) throw new Error('No web engine: run `npm run build:web` or `npm run build:web:threads` first.');
    return built.sort((a, b) => b.time - a.time)[0].path;
})();
const engineModuleUrl = pathToFileURL(webEngine).href;

// A node whose FMU (never installed anywhere) gives the rate of y from v: y' = 2v, v = 1.
function withFmu(change = () => {}) {
    const implementation = {
        kind: 'fmi', fmuId: 'never-installed', fmuVersion: '1.0.0',
        bindings: [{ key: 'v', kind: 'state', stateId: 2 }], outputs: [{ key: 'r', stateId: 3 }]
    };
    const node = {
        id: 1, name: 'Heater FMU', position: [0, 0, 0], sourceTerms: [], implementation,
        states: [{ id: 2, name: 'v', symbol: 'v', initialValue: 1, unit: '' }, { id: 3, name: 'y', symbol: 'y', initialValue: 0, unit: '' }]
    };
    const document = { format: 'konjugate', version: 1, nodes: [node], edges: [] };
    change(node, implementation, document);
    return document;
}
const configuration = { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5, pacing: { mode: 'fastest' } };

// In use: refused, validated or run.
const inUse = JSON.stringify(withFmu());
await assert.rejects(runWithWebEngine(engineModuleUrl, inUse, configuration),
    (error) => /^FMU_UNAVAILABLE: Node 'Heater FMU' runs an FMU, and this engine is built without FMI \(the web edition\)/m.test(error.message));
await assert.rejects(validateWithWebEngine(engineModuleUrl, inUse), (error) => /^FMU_UNAVAILABLE: Node 'Heater FMU'/m.test(error.message));

// Switched off: left out, and the rest runs.
const switchedOff = await runWithWebEngine(engineModuleUrl, JSON.stringify(withFmu((node) => { node.enabled = false; })), configuration);
assert.ok(switchedOff.available && switchedOff.result, 'A switched-off FMU node does not stop the model.');

// In use as its fitted version: y' = 2v, so y = 2t.
const fitted = JSON.stringify(withFmu((node, implementation, document) => {
    implementation.fitted = { use: 'fitted', inputs: [{ key: 'v', unit: '' }], outputs: [{ key: 'r', unit: '', equation: { latex: '2v', mathJson: ['Multiply', 2, 'v'] } }] };
    document.requires = requiresWithFittedParts([], [node]);
}));
const run = await runWithWebEngine(engineModuleUrl, fitted, configuration);
assert.ok(run.available && run.result, 'An FMU node in use as its fitted version runs on the web.');
const last = run.result.samples.at(-1);
assert.equal(last.time, 1);
assert.ok(Math.abs(last.states.find((entry) => entry.stateId === 3).value - 2) < 1e-12, 'y = 2t from the fitted equation.');

console.log('✓ FMUs in the web edition: an FMU node in use refused by FMU_UNAVAILABLE, naming it, when validated and run; a switched-off one left out; one in use as its fitted version run by its equations.');
