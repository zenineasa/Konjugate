/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The growth rate a growth warning gives (docs/proposals/intendedGrowth.md) is the model's own, for the two bundled examples that grow
// on purpose: the Simplest Walker's stance leg, an inverted pendulum, grows at sqrt(cos(theta - gamma)) from its starting values; the
// Phantom Traffic Jam's ring grows as fast as Runge–Kutta 4's amplification per step says, ln(amplification) / step, near the 0.0879
// per second its guide derives by linearising the ring by hand.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/growthRates.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { validateWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };

const argument = (issue, name) => issue.arguments.find((entry) => entry.name === name);
async function growth(example) {
    const content = await decodeProjectFile(await readFile(join(root, 'examples', 'papers', `${example}.kjt`)));
    const { report } = await validateWithEngine(content, engineOptions);
    const issues = report.issues.filter((issue) => issue.code === 'numericsPotentiallyUnstable');
    assert.equal(issues.length, 1, `${example}: one growth warning, not ${issues.length}.`);
    assert.equal(argument(issues[0], 'rated').text, 'true', `${example}: the warning gives its rate.`);
    return { issue: issues[0], document: JSON.parse(content) };
}

const walker = await growth('simplestWalker');
const states = Object.fromEntries(walker.document.nodes[0].states.map((state) => [state.symbol, state.initialValue]));
const slope = walker.document.sharedParameters.find((parameter) => parameter.symbol === 'gamma').value;
const leg = Math.sqrt(Math.cos(states.theta - slope));
const walkerRate = argument(walker.issue, 'growthRate').number;
assert.equal(walkerRate, Number(leg.toPrecision(3)), `The walker grows at ${walkerRate} per second; its stance leg at ${leg}.`);
assert.match(walker.issue.message, new RegExp(`^The model grows at ${walkerRate} per second whatever the step \\('theta' moves fastest\\)`));

const ring = await growth('phantomTrafficJam');
const ringRate = argument(ring.issue, 'growthRate').number;
const perStep = Math.log(argument(ring.issue, 'amplification').number) / argument(ring.issue, 'step').number;
assert.ok(Math.abs(ringRate / perStep - 1) < 0.01, `The ring grows at ${ringRate} per second; Runge–Kutta 4's steps at ${perStep}.`);
assert.ok(Math.abs(ringRate / 0.0879 - 1) < 0.03, `The ring grows at ${ringRate} per second; its guide derives 0.0879.`);
assert.match(ring.issue.message, /^The model grows at [\d.]+ per second whatever the step .*\(With Runge–Kutta 4 at its step of 0\.02 s, an amplification factor of [\d.]+ per step\.\)$/);

console.log(`Growth rates: the walker ${walkerRate} per second (its stance leg ${leg.toFixed(4)}), the ring ${ringRate} per second (Runge–Kutta 4's steps ${perStep.toFixed(4)}).`);
