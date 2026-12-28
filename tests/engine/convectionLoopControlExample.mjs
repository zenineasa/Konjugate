/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Convection Loop Control example does what its guide says (examples/papers/convectionLoopControl.md): the saved file is the one the
// generator writes; chaotic until the controller comes on, then held at the steady counterclockwise flow at the uncontrolled heating; near
// that state it rings and decays as the paper's equation (10) says, its marginal gain at Ra = 50 between −5.5 and −4.7; and with the
// heater's limit it catches the flow from every switch-on moment, where without it it loses some. The flow is chaotic, so the counts that
// depend on its exact path are checked with room, not to the digit: the last bits of arithmetic may differ from one computer to another.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/convectionLoopControlExample.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeProjectFile, encodeProjectFile } from '../../src/projectFile.mjs';
import { convectionLoopProject, exampleRun, rayleigh, switchOn } from '../../scripts/generateConvectionLoopExample.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const steady = Math.sqrt(rayleigh - 1);
const ids = { u: 101, c: 102, s: 103, q: 201 };

const saved = JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', 'papers', 'convectionLoopControl.kjt'))));
assert.deepEqual(saved, JSON.parse(JSON.stringify(convectionLoopProject())), 'The saved example is the one scripts/generateConvectionLoopExample.mjs writes.');

const directory = await mkdtemp(join(tmpdir(), 'konjugateConvectionLoop-'));
function engine(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(diagnostics || `The engine exited with code ${code}.`))));
    });
}
let runs = 0;
async function run(project, targetTime) {
    runs += 1;
    const input = join(directory, `${runs}.kjt`);
    const configuration = join(directory, `${runs}.json`);
    const output = join(directory, `${runs}.bin`);
    await writeFile(input, await encodeProjectFile(JSON.stringify(project)));
    const { globalTimeStep, outputInterval, method } = exampleRun;
    await writeFile(configuration, JSON.stringify({ name: 'Run', targetTime, globalTimeStep, outputInterval, method, execution: { backend: 'serial' } }));
    await engine(['run', input, '--configuration', configuration, '--output', output]);
    return decodeResultFile(await readFile(output), { checkpoints: 'none' }).samples.map((sample) => {
        const value = (id) => sample.states.find((entry) => entry.stateId === id).value;
        return { t: sample.time, u: value(ids.u), c: value(ids.c), s: value(ids.s), q: value(ids.q) };
    });
}
// A copy of the example with the gain held at one value from the start, and the run started where given.
function held(gain, start) {
    const project = convectionLoopProject({ gainSchedule: false });
    project.sharedParameters.find((entry) => entry.symbol === 'gain').value = gain;
    if (start) project.nodes[0].states.forEach((state, index) => { state.initialValue = start[index]; });
    return project;
}
const reversals = (rows) => rows.slice(1).filter((row, index) => Math.sign(row.u) !== Math.sign(rows[index].u)).length;
const lastAway = (rows) => rows.findLast((row) => Math.abs(row.c - steady) > 0.1)?.t ?? 0;
const halfSwing = (rows, from, to) => {
    const values = rows.filter((row) => row.t > from && row.t <= to).map((row) => row.c);
    return (Math.max(...values) - Math.min(...values)) / 2;
};

try {
    // The example as saved: chaotic until 9, then caught and held at the steady flow, at the heating the uncontrolled loop has.
    const example = await run(saved, exampleRun.targetTime);
    const before = example.filter((row) => row.t < switchOn);
    assert.ok(reversals(before) >= 3, `The flow should reverse several times before the controller comes on: ${reversals(before)}.`);
    assert.ok(before.every((row) => row.q === rayleigh), 'With the gain at 0 the heating is Ra.');
    const after = example.filter((row) => row.t >= switchOn);
    assert.ok(after.some((row) => row.q === 0) && after.some((row) => row.q === saved.sharedParameters.find((entry) => entry.symbol === 'heaterLimit').value),
        'Catching the chaotic flow takes the heater to both its limits.');
    const caught = lastAway(example);
    assert.ok(caught > switchOn && caught < 24, `The flow should be caught well before the run ends: last away from the steady state at ${caught}.`);
    const end = example.at(-1);
    assert.ok(Math.abs(end.u - steady) < 1e-3 && Math.abs(end.c - steady) < 1e-3 && Math.abs(end.s + 1) < 1e-3, `The run should end at the steady flow: ${JSON.stringify(end)}.`);
    assert.ok(Math.abs(end.q - rayleigh) < 0.01, `Held there, the heating is back at Ra: ${end.q}.`);

    // Left off, it stays chaotic.
    const free = await run(held(0), 100);
    assert.ok(reversals(free) > 30, `Uncontrolled, the flow should keep reversing: ${reversals(free)} reversals in 100.`);

    // Near the steady state the loop rings as equation (10) says: at K = −35 with eigenvalues −0.657 ± 17.10 i (a period of 0.367).
    const ringing = await run(held(-35, [7.5, 7.5, -1]), 10);
    const peaks = ringing.filter((row, index) => row.t > 1 && index > 0 && index < ringing.length - 1 && row.c > ringing[index - 1].c && row.c > ringing[index + 1].c);
    const period = (peaks.at(-1).t - peaks[0].t) / (peaks.length - 1);
    assert.ok(Math.abs(period - 0.367) < 0.005, `K = −35 should ring with a period of 0.367: ${period}.`);
    const decay = Math.log(halfSwing(ringing, 5, 6) / halfSwing(ringing, 2, 3)) / 3;
    assert.ok(decay < -0.55 && decay > -0.8, `K = −35 should decay at about 0.66 per time unit: ${decay}.`);

    // Either side of the marginal gain, −4.857: a small swing decays at −5.5 and grows at −4.7.
    const margin = {};
    for (const gain of [-5.5, -4.7]) {
        const rows = await run(held(gain, [7.05, 7, -1]), 60);
        margin[gain] = Math.log(halfSwing(rows, 50, 60) / halfSwing(rows, 10, 20)) / 40;
    }
    assert.ok(margin[-5.5] < -0.02, `At K = −5.5 the swing should decay (equation (10): −0.035): ${margin[-5.5]}.`);
    assert.ok(margin[-4.7] > 0.004, `At K = −4.7 the swing should grow (equation (10): +0.009): ${margin[-4.7]}.`);

    // Switched on at each half time unit from 4 to 16, the controller catches the flow every time with the heater's limit, and loses it
    // in some runs without one.
    const moments = Array.from({ length: 25 }, (_, index) => 4 + index / 2);
    let lostWithout = 0;
    for (const at of moments) {
        const limited = await run(convectionLoopProject({ switchAt: at }), at + 25);
        assert.ok(lastAway(limited) < at + 24, `Switched on at ${at}, the controller should catch the flow: last away at ${lastAway(limited)}.`);
        const unlimited = convectionLoopProject({ switchAt: at });
        unlimited.sharedParameters.find((entry) => entry.symbol === 'heaterLimit').value = 1e9;
        unlimited.edges[0].parameters.find((entry) => entry.symbol === 'heaterLimit').value = 1e9;
        const rows = await run(unlimited, at + 25);
        if (lastAway(rows) >= at + 24) lostWithout += 1;
    }
    assert.ok(lostWithout >= 5, `Without the heater's limit the controller should lose the flow in several of the 25 runs: ${lostWithout}.`);
    console.log(`Convection Loop Control: caught at ${caught.toFixed(2)}, period ${period.toFixed(3)}, decay ${decay.toFixed(3)}, at −5.5 ${margin[-5.5].toFixed(4)}, at −4.7 ${margin[-4.7].toFixed(4)}, lost without the limit ${lostWithout} of 25.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
