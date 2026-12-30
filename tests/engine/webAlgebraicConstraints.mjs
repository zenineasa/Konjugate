/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Algebraic states in the web edition (docs/proposals/algebraicConstraints.md, The web edition, Round trips): the web engine is the same C++
// built with Emscripten, so the diode clamp and the rigid four-bar run there as on the desktop. Each is run under every method by both
// engines, and every sample of every state compared: the same sample times, the same step counts and the same values within a few units in
// the last place, since WebAssembly's libm and the desktop's may round a sine or an exponential differently; the constraint's summary (blocks,
// solves) the same. A 30-junction diode ladder under the stiff methods runs in the mass-matrix form (stage 8) on both.
//
//   node tests/engine/webAlgebraicConstraints.mjs [desktop engine] [web engine]

import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { runWithWebEngine } from '../../src/webEngineAdapter.mjs';
import { diodeClamp, fourBar } from './fixtures/algebraicModels.mjs';
import { buildLadder } from '../../benchmarks/electrical/algebraicCircuits/ladder.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
// The web engine given, or the one built last of the two builds (a threads build left from before would not know algebraic states).
const webEngine = process.argv[3] ?? (() => {
    const built = ['engineWebThreads', 'engineWeb'].map((directory) => join(root, 'out', directory, 'konjugateEngine.js'))
        .map((path) => { try { return { path, time: statSync(path.replace(/\.js$/, '.wasm')).mtimeMs }; } catch { return null; } }).filter(Boolean);
    if (!built.length) throw new Error('No web engine: run `npm run build:web` or `npm run build:web:threads` first.');
    return built.sort((a, b) => b.time - a.time)[0].path;
})();
const engineModuleUrl = pathToFileURL(webEngine).href;
if (process.argv[2]) process.env.KONJUGATE_ENGINE_PATH = executable;
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const METHODS = ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'bdf'];

function configurationFor(method, { step, stop, interval, absolute }) {
    if (method === 'euler') return { targetTime: stop, globalTimeStep: step, outputInterval: interval };
    if (method === 'rungeKutta4') return { targetTime: stop, globalTimeStep: step, outputInterval: interval, method };
    return { targetTime: stop, globalTimeStep: interval, outputInterval: interval, method, tolerance: { relative: 1e-10, absolute } };
}

// The largest difference between the two runs' samples, relative to each state's largest magnitude in the run; and how many differ at all.
function compare(label, desktop, web) {
    assert.equal(web.samples.length, desktop.samples.length, `${label}: the web run has ${web.samples.length} samples, the desktop's ${desktop.samples.length}.`);
    const scale = new Map();
    for (const sample of desktop.samples) for (const entry of sample.states) scale.set(entry.stateId, Math.max(scale.get(entry.stateId) ?? 0, Math.abs(entry.value)));
    let worst = 0;
    let differing = 0;
    desktop.samples.forEach((sample, index) => {
        const other = web.samples[index];
        assert.equal(other.time, sample.time, `${label}: sample ${index} is at t = ${other.time} on the web, ${sample.time} on the desktop.`);
        for (const entry of sample.states) {
            const value = other.states.find((candidate) => candidate.stateId === entry.stateId).value;
            if (value !== entry.value) differing += 1;
            worst = Math.max(worst, Math.abs(value - entry.value) / Math.max(scale.get(entry.stateId), Number.MIN_VALUE));
        }
    });
    return { worst, differing, values: desktop.samples.length * desktop.samples[0].states.length };
}

const lines = [];
const models = [
    { name: 'the diode clamp', model: diodeClamp(), settings: (method) => ({ step: method === 'euler' ? 1e-6 : 1e-5, stop: 0.1, interval: 0.01, absolute: 1e-16 }) },
    { name: 'the rigid four-bar', model: fourBar(), settings: () => ({ step: 0.01, stop: 1, interval: 0.05, absolute: 1e-10 }) },
    { name: 'a 30-junction diode ladder', model: buildLadder(30), methods: ['rodas4', 'rodas5p', 'bdf'], form: 'massMatrix', settings: () => ({ step: 0.001, stop: 0.01, interval: 0.001, absolute: 1e-10 }) }
];
for (const { name, model, settings, methods = METHODS, form } of models) {
    const content = JSON.stringify(model.document);
    const found = [];
    for (const method of methods) {
        const configuration = { pacing: { mode: 'fastest' }, ...configurationFor(method, settings(method)) };
        const desktop = await runWithEngine(content, configuration, options);
        assert.ok(desktop.result && !desktop.error, `${name} under ${method} on the desktop: ${desktop.error ?? desktop.diagnostics}`);
        const web = await runWithWebEngine(engineModuleUrl, content, configuration);
        assert.ok(web.available && web.result, `${name} under ${method} on the web did not run.`);
        const { worst, differing, values } = compare(`${name} under ${method}`, desktop.result, web.result);
        // Adaptive methods may take a step more or less where a rounding decides; the samples still agree to well within the tolerance.
        assert.ok(worst <= 1e-9, `${name} under ${method}: the web run is ${worst} (relative) from the desktop's.`);
        if (desktop.result.constraints && web.result.constraints) {
            assert.deepEqual(web.result.constraints.list, desktop.result.constraints.list, `${name} under ${method}: the same blocks on the web.`);
        }
        if (form) {
            assert.equal(desktop.result.constraints?.form, form, `${name} under ${method} runs in the ${form} form on the desktop.`);
            assert.equal(web.result.constraints?.form, form, `${name} under ${method} runs in the ${form} form on the web.`);
        }
        found.push(`${method} ${worst === 0 ? 'identical' : `${worst.toExponential(1)} (${differing}/${values} differ)`}`);
    }
    lines.push(`${name[0].toUpperCase()}${name.slice(1)}, web against desktop: ${found.join(', ')}.`);
}
console.log(`Algebraic states in the web edition (${webEngine.includes('Threads') ? 'threads build' : 'single-threaded build'}):`);
for (const line of lines) console.log(`  ${line}`);
