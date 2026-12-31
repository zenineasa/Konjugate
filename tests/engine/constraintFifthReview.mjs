/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The fifth review of algebraic constraints (2026-12-31): each case a model that went wrong at 98b3da68, through the engine and, where the
// engine's behaviour has an export twin, through the exported C++, Python, Co-Simulation and Model Exchange code. Each case returns its line
// and throws when it fails. KONJUGATE_REVIEW_ONLY=1,4 runs only the cases named.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { startEngineRun } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { parameterScheduleCommand } from '../../src/parameterSchedule.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { createModel, difference, parameter, product, state, sum } from '../../benchmarks/lib/project.mjs';
import { term } from './fixtures/reducedModels.mjs';
import { root, run as execute } from './fixtures/multiplyAddRounding.mjs';

const main = import.meta.url === pathToFileURL(process.argv[1]).href;
if (main && process.argv[2]) process.env.KONJUGATE_ENGINE_PATH = process.argv[2];
const { exportsMatch, fmpyScript, removeReviewWork } = await import('./constraintFourthReview.mjs');
const work = await mkdtemp(join(tmpdir(), 'konjugateFifthReview-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: work, disabledFmuKeys: [] };
const only = (process.env.KONJUGATE_REVIEW_ONLY ?? '').split(',').filter(Boolean);
const exp = (value) => value.toExponential(1);
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;

// The run's result, or { error, code } when the engine stops.
async function run(document, configuration = {}) {
    try {
        const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...(document.runConfigurations?.[0] ?? {}), ...configuration }, options, { onUpdate: () => {} });
        return await execution.completion;
    } catch (error) {
        return { error: error.message, code: error.runFailure?.code, arguments: error.runFailure?.arguments };
    }
}
async function samplesOf(document, configuration, label) {
    const result = await run(document, configuration);
    if (result.error) throw new assert.AssertionError({ message: `${label}: ${result.error}` });
    return result;
}
function configured(document, extra) {
    const copy = structuredClone(document);
    copy.runConfigurations[0] = { ...copy.runConfigurations[0], ...extra };
    return copy;
}
const sampleAt = (result, time) => result.samples.find((sample) => Math.abs(sample.time - time) <= 1e-9);
let built = 0;
const python = process.env.PYTHON || 'python3';
const fmpyInterpreter = process.env.KONJUGATE_FMPY_PYTHON || python;
// A Python helper given one JSON job, its JSON result read back (FMPy's interpreter unless another is named).
async function pythonJob(script, job, interpreter = fmpyInterpreter) {
    built += 1;
    const jobPath = join(work, `job${built}.json`);
    const outPath = join(work, `out${built}.json`);
    await writeFile(jobPath, JSON.stringify(job));
    const done = await execute(interpreter, [interpreter === python ? '-E' : '-I', script, jobPath, outPath]);
    if (done.code !== 0) throw new Error(`${script} failed: ${done.output.slice(0, 2000)}`);
    return JSON.parse(await readFile(outPath, 'utf8'));
}
async function fmuFile(bytes) {
    built += 1;
    const path = join(work, `model${built}.fmu`);
    await writeFile(path, bytes);
    return path;
}

// ---- A junction with two switched parts, the second turned by the first -----------------------------------------------------------------
// A junction v tied to a capacitor q (q' = v - q) through 1 Ω, fed through 1 Ω from a source of 2.5 V while `driver` is above 0.55 and 1 V
// before, and clamped above 1.2 V (a part -10 (v - 1.2) while v > 1.2):
//   0 = (driver > 0.55 ? 2.5 : 1) - v - (v > 1.2 ? 10 (v - 1.2) : 0) - (v - q).
// Before the flip v = (1 + q) / 2 < 0.65, the clamp off; once the feed turns, v on the feed's new branch alone, (2.5 + q) / 2 > 1.2, turns the
// clamp on: v = (14.5 + q) / 12. Both latches turn at the same instant, the second by the solution the first gives (a cascading relatch).
// `driver`: 'update', an Update u set at each global step's end from a clock c (c' = 1), so u passes 0.55 at t = 0.6; 'parameter', a
// parameter p (live), stepped from 0 to 1 by the run's caller.
export const clampAt = 1.2;
export function switchedClamp({ driver = 'update' } = {}) {
    const model = createModel('Switched clamp');
    const source = driver === 'update'
        ? model.node('Source', { states: [['c', 'Clock', 0, 's'], ['u', 'U', 0, 's', 'update']] })
        : model.node('Source', { states: [['c', 'Clock', 0, 's']] });
    model.sourceTerm(source, 'c', 1, {});
    if (driver === 'update') model.sourceTerm(source, 'u', 'c', { c: state(source, 'c') });
    const junction = model.node('Junction', { position: [2, 0, 0], states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const capacitor = model.node('Capacitor', { position: [2, 2, 0], states: [['q', 'Charge', 0, 'C']] });
    model.edge('R', junction, capacitor, 'q', difference('a', 'b'), { a: state(junction, 'v'), b: state(capacitor, 'q') }, { twoWay: true });
    const feedUses = driver === 'update' ? { u: state(source, 'u'), v: state(junction, 'v') } : { u: parameter('P', 0, ''), v: state(junction, 'v') };
    const feed = model.edge('Feed', source, junction, 'v', difference(['Which', ['Greater', 'u', 0.55], 2.5, 'True', 1], 'v'), feedUses);
    model.sourceTerm(junction, 'v', ['Negate', ['Which', ['Greater', 'v', clampAt], product(10, sum('v', -clampAt)), 'True', 0]], { v: state(junction, 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    // The Update settles within the step (code export writes once-per-step Updates under Euler, node by node, alone, so far).
    if (driver === 'update') document.nodes.find((node) => node.name === 'Source').updates = 'settle';
    const p = driver === 'parameter' ? document.edges.find((edge) => edge.id === feed.id).parameters[0] : null;
    if (p) Object.assign(p, { mode: 'live', control: { minimum: 0, maximum: 1, step: 0.1 } });
    return { document, c: source.stateIds.c, u: source.stateIds.u, v: junction.stateIds.v, q: capacitor.stateIds.q, p: p?.id };
}
// The junction's residual at a sample, the feed on the branch `on` gives, and whether the clamp holds there.
function clampResidual(v, q, on) {
    return Math.abs((on ? 2.5 : 1) - v - (v > clampAt ? 10 * (v - clampAt) : 0) - (v - q));
}

// ---- 1. A Model Exchange FMU at a global step whose Update turns a part with a condition --------------------------------------------------
// The switched clamp's FMU driven step by step on the engine's states (Runge–Kutta 4): at t = 0.6 the step's Update sets u = c = 0.6, which
// turns the feed, and the voltage found on the feed's new branch turns the clamp. The engine finds v again with the conditions read again
// until they agree (resolveConstraintsAfterJump), both latches turned; the FMU must too, at the step's event: v and the point it keeps on
// both new branches, not on the branches it held (or with the feed turned alone).
async function modelExchangeUpdateFlip() {
    const made = switchedClamp();
    const document = configured(made.document, { method: 'rungeKutta4', targetTime: 1 });
    const result = await samplesOf(document, {}, 'The switched clamp under Runge–Kutta 4');
    const engineAt = (time, id) => valueAt(sampleAt(result, time), id);
    const v6 = engineAt(0.6, made.v);
    assert.ok(v6 > clampAt && clampResidual(v6, engineAt(0.6, made.q), true) <= 1e-12, `The engine's switched clamp at t = 0.6: v = ${v6} (not on both new branches).`);
    const lines = [];
    for (const fmiVersion of ['2.0', '3.0']) {
        const bytes = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
        // Each global step's end on the engine's continuous states there (the clock, the charge), the step's event taken, then v read.
        const ops = [{ op: 'start' }];
        for (let step = 1; step <= 7; step += 1) {
            const time = Number((step * 0.1).toFixed(10));
            ops.push({ op: 'time', value: time }, { op: 'states', values: [engineAt(time, made.c), engineAt(time, made.q)] }, { op: 'completed' },
                { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names: ['Junction.Voltage', 'Source.U'] });
        }
        const records = await fmpyScript(bytes, ops);
        const failed = records.find((record) => record?.error);
        assert.ok(!failed, `The switched clamp's Model Exchange FMU (FMI ${fmiVersion}): ${failed?.error}.`);
        // Seven records a step after the start's: its reading is the seventh.
        const read = (step) => records[step * 7];
        let worst = 0;
        for (let step = 1; step <= 7; step += 1) {
            const time = Number((step * 0.1).toFixed(10));
            const [v, u] = read(step);
            const gap = Math.abs(v - engineAt(time, made.v));
            assert.ok(gap <= 1e-10, `The switched clamp's Model Exchange FMU (FMI ${fmiVersion}) after the step's event at t = ${time}: v = ${v} (u = ${u}), the engine ${engineAt(time, made.v)} (on the feed's new branch alone ${(2.5 + engineAt(time, made.q)) / 2}, on the old ${(1 + engineAt(time, made.q)) / 2}).`);
            worst = Math.max(worst, gap);
        }
        lines.push(`FMI ${fmiVersion} ${exp(worst)}`);
    }
    return `1. A Model Exchange FMU at a global step whose Update turns the feed, and the voltage found turns the clamp: v after each step's event as the engine's (v(0.6) = ${v6.toFixed(6)}, both latches turned): ${lines.join(', ')}.`;
}

// ---- 2. The standalone exports and the Co-Simulation FMU at a global step whose Update turns a part with a condition -----------------------
// The same model, every whole-model method: at t = 0.6 the engine finds v on both new branches (resolveConstraintsAfterJump after the
// Updates, the clamp turned by the voltage the feed's new branch gives). The C++ program must match it to the bit, the Python one within
// rounding, the Co-Simulation FMU to the bit under Runge–Kutta 4 (within 1e-9 under the adaptive methods, whose host sums its time step by
// step where the engine multiplies; BDF, whose step sizes those ulps move, left to the programs): found again with the conditions read again,
// not merely solved again with the latches held.
async function standaloneUpdateFlip() {
    const lines = [];
    for (const [method, form] of [['rungeKutta4'], ['dormandPrince54'], ['rodas5p'], ['bdf'], ['rodas5p', 'massMatrix'], ['bdf', 'massMatrix']]) {
        const made = switchedClamp();
        const document = configured(made.document, { method, targetTime: 1, tolerance: { relative: 1e-9, absolute: 1e-11 }, ...(form ? { constraints: { form } } : {}) });
        const result = await samplesOf(document, {}, `The switched clamp under ${method}`);
        const at = sampleAt(result, 0.6);
        const v6 = valueAt(at, made.v);
        assert.ok(v6 > clampAt && clampResidual(v6, valueAt(at, made.q), true) <= 1e-9, `The engine's switched clamp under ${method}${form ? ` (${form})` : ''} at t = 0.6: v = ${v6}.`);
        const stiff = ['rodas5p', 'bdf'].includes(method);
        lines.push(`${method}${form ? ` (${form})` : ''}: ${await exportsMatch(document, `The switched clamp under ${method}${form ? ` (${form})` : ''}`, { pythonBound: stiff ? 1e-6 : 1e-9, fmu: method !== 'bdf', fmuBound: method === 'rungeKutta4' ? 0 : 1e-9 })}`);
    }
    return `2. The exports at a global step whose Update turns the feed and the voltage found turns the clamp, both latches turned at t = 0.6 as the engine turns them: ${lines.join('; ')}.`;
}

// ---- 3. The mass-matrix form when a live parameter turns a part with a condition, the second turned by the solution --------------------------
// The switched clamp fed while a live parameter p is above 0.55, stepped from 0 to 1 at t = 0.6 by a session (as a slider or a schedule does).
// The mass-matrix form must turn both latches as the state-space form does (the clamp by the voltage the feed's new branch gives), and run as it.
async function sessionRows(document, configuration, commandsAt) {
    const made = document;
    const session = await EngineSession.start(JSON.stringify(made), configuration, options);
    try {
        await commandsAt(session);
        const reply = await session.advanceTo(1);
        return { stateIds: session.stateIds, samples: reply.samples };
    } finally {
        await session.close().catch(() => {});
    }
}
async function parameterFlipMassMatrix() {
    const lines = [];
    const ways = [
        ['set at t = 0.6', (made) => async (session) => { await session.advanceTo(0.6); await session.run([{ type: 'setParameterValue', parameterId: made.p, value: 1 }]); }],
        ['a step scheduled for t = 0.6', (made) => (session) => session.run([parameterScheduleCommand(made.p, { mode: 'step', startTime: 0.6, duration: 0, baseValue: 0, targetValue: 1 })])],
        ['a step scheduled at t = 0.6 from then on', (made) => async (session) => { await session.advanceTo(0.6); await session.run([parameterScheduleCommand(made.p, { mode: 'step', startTime: 0, duration: 0, baseValue: 0, targetValue: 1 })]); }]
    ];
    for (const method of ['rodas5p', 'rodas4', 'bdf']) {
        for (const [label, commands] of ways) {
            const runs = {};
            for (const form of ['stateSpace', 'massMatrix']) {
                const made = switchedClamp({ driver: 'parameter' });
                runs[form] = { made, ...(await sessionRows(made.document, { globalTimeStep: 0.1, outputInterval: 0.1, method, tolerance: { relative: 1e-9, absolute: 1e-11 }, constraints: { form } }, commands(made))) };
            }
            const { made } = runs.massMatrix;
            const index = (form, id) => runs[form].stateIds.indexOf(id);
            let gap = 0;
            let residual = 0;
            for (const [position, sample] of runs.massMatrix.samples.entries()) {
                const v = sample.values[index('massMatrix', made.v)];
                const q = sample.values[index('massMatrix', made.q)];
                if (sample.time >= 0.6 - 1e-9) residual = Math.max(residual, clampResidual(v, q, true));
                const other = runs.stateSpace.samples[position];
                gap = Math.max(gap, Math.abs(v - other.values[index('stateSpace', runs.stateSpace.made.v)]), Math.abs(q - other.values[index('stateSpace', runs.stateSpace.made.q)]));
            }
            assert.ok(residual <= 1e-8, `The switched clamp under ${method} (mass-matrix form), p ${label}: a sample from t = 0.6 on off both new branches by ${residual}.`);
            assert.ok(gap <= 1e-7, `The switched clamp under ${method}, p ${label}: the mass-matrix form ${gap} off the state-space form.`);
            lines.push(`${method} ${label}: residual ${exp(residual)}, forms ${exp(gap)} apart`);
        }
    }
    // The export twin: the Co-Simulation FMU given p = 1 by its host before the step from t = 0.6 finds v again with the conditions read
    // again (resolveConstraintsAfterJump at its next doStep), in the mass-matrix form as in the state-space form.
    const fmu = [];
    for (const form of ['stateSpace', 'massMatrix']) {
        const made = switchedClamp({ driver: 'parameter' });
        const document = configured(made.document, { method: 'rodas5p', targetTime: 1, tolerance: { relative: 1e-9, absolute: 1e-11 }, constraints: { form } });
        const reference = await sessionRows(document, { globalTimeStep: 0.1, outputInterval: 0.1, method: 'rodas5p', tolerance: { relative: 1e-9, absolute: 1e-11 }, constraints: { form } },
            async (session) => { await session.advanceTo(0.6); await session.run([{ type: 'setParameterValue', parameterId: made.p, value: 1 }]); });
        const ran = await pythonJob(join(import.meta.dirname, 'fixtures', 'constraintExport', 'fmpyCoSimulation.py'), { fmu: await fmuFile(await generateFmuPackage(document, { modelName: 'M', engineOptions: options })), step: 0.1, stop: 1, changes: [{ time: 0.6, name: 'u', value: 1 }] });
        let gap = 0;
        ran.time.forEach((time, position) => {
            const sample = reference.samples.find((entry) => Math.abs(entry.time - time) <= 1e-9);
            if (!sample) return;
            gap = Math.max(gap, Math.abs(ran.values['Junction.Voltage'][position] - sample.values[reference.stateIds.indexOf(made.v)]));
        });
        assert.ok(gap <= 1e-9, `The switched clamp's Co-Simulation FMU (${form}), p (its input u) set to 1 at t = 0.6: ${gap} off the engine's session.`);
        fmu.push(`${form} ${exp(gap)}`);
    }
    return `3. A live parameter turning the feed, the voltage found turning the clamp, in the mass-matrix form as in the state-space form: ${lines.join('; ')}; the Co-Simulation FMU given p = 1 (its input u) at t = 0.6 ${fmu.join(', ')} off the engine.`;
}

// ---- 4. A level whose states every lower level moves already ---------------------------------------------------------------------------
// Rate states x, y, w and found states u, m: x' = y, y' = u, w' = m, with x = sin t (index 3: x - sin t and y - cos t derived, u = -sin t
// kept) and y - w = 0 (index 2: y - w derived, u - m = 0 kept). Level 0 holds x - sin t and y - w and moves x, y, w; level 1 holds y - cos t
// alone, reading only y, which level 0 reads already. Moved on its own, y goes onto cos t and y - w, met at level 0, is broken. Projected with
// the lower level held (y and w moved together along y - w = 0), both are met: from (0, 1.5, 1.5), y and w starting near, the start (0, 1, 1);
// after a kick y += 0.1 once a clock k (k' = 1) passes 0.025, back on both. (The review's model, x = 1 and w' = 2u with u the only found state, has two conditions for
// one found state: refused, conditionsTooMany. A second found state keeps its levels; the time keeps y and w off zero, where a relative
// comparison of the exports would measure rounding alone.)
export function levelFallback({ start = { x: 0, y: 1, w: 1 }, startsNear = [], kick = false, method = 'rungeKutta4' } = {}) {
    const s = { x: 11, y: 12, w: 13, u: 14, m: 15, k: 16 };
    const bindings = ['x', 'y', 'w', 'u', 'm'].map((symbol) => ({ kind: 'state', stateId: s[symbol], symbol }));
    const rate = (symbol, name) => ({ id: s[symbol], name, symbol, initialValue: start[symbol], unit: 'm', kind: 'rate', ...(startsNear.includes(symbol) ? { initialValueFixed: false } : {}) });
    const body = {
        id: 1, name: 'Body', position: [0, 0, 0], appearance: { type: 'primitive', shape: 'sphere', color: '#2f6970' },
        states: [rate('x', 'X'), rate('y', 'Y'), rate('w', 'W'),
            { id: s.u, name: 'U', symbol: 'u', initialValue: 0, unit: 'm/s^2', kind: 'found' }, { id: s.m, name: 'M', symbol: 'm', initialValue: 0, unit: 'm/s', kind: 'found' },
            ...(kick ? [{ id: s.k, name: 'Clock', symbol: 'k', initialValue: 0, unit: 's', kind: 'rate' }] : [])],
        sourceTerms: [term(31, 'x', s.x, 'y', 'y', bindings), term(32, 'y', s.y, 'u', 'u', bindings), term(33, 'w', s.w, 'm', 'm', bindings),
            ...(kick ? [term(34, 'k', s.k, '1', 1, [])] : [])],
        conditions: [
            { id: 41, name: 'Track', left: { latex: 'x', mathJson: 'x' }, right: { latex: '\\sin t', mathJson: ['Sin', 't'] }, bindings: [bindings[0], { kind: 'time', symbol: 't' }], parameters: [] },
            { id: 42, name: 'Tie', left: { latex: 'y-w', mathJson: ['Add', 'y', ['Negate', 'w']] }, right: { latex: '0', mathJson: 0 }, bindings: [bindings[1], bindings[2]], parameters: [] }
        ],
        ...(kick ? { resets: [{ id: 51, state: 'y', stateId: s.y, when: { latex: 'k > 0.025', mathJson: ['Greater', 'k', 0.025] }, value: { latex: 'y + 0.1', mathJson: ['Add', 'y', 0.1] },
            bindings: [{ kind: 'state', stateId: s.k, symbol: 'k' }, bindings[1]] }] } : {})
    };
    const document = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates', ...(kick ? ['resets'] : [])], nodes: [body], edges: [],
        runConfigurations: [{ id: 9999999, name: 'Run', method, globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 0.1 }], activeRunConfigurationId: 9999999 };
    return { document, ...s };
}
async function levelHeldBelow() {
    const lines = [];
    // The largest violation of x = sin t, y = cos t and y = w at a sample.
    const met = (sample, made) => Math.max(Math.abs(valueAt(sample, made.x) - Math.sin(sample.time)), Math.abs(valueAt(sample, made.y) - Math.cos(sample.time)), Math.abs(valueAt(sample, made.y) - valueAt(sample, made.w)));
    for (const method of ['rungeKutta4', 'dormandPrince54', 'nodeByNode', 'rodas5p', 'bdf']) {
        // The start, y and w starting near.
        const near = levelFallback({ start: { x: 0, y: 1.5, w: 1.5 }, startsNear: ['y', 'w'], method });
        const started = await samplesOf(near.document, {}, `The level held below, started near, under ${method}`);
        const first = met(started.samples[0], near);
        assert.ok(first <= 1e-12, `The level held below, started near (0, 1.5, 1.5), under ${method}: the start ${JSON.stringify([near.x, near.y, near.w].map((id) => valueAt(started.samples[0], id)))} meets x = sin t, y = cos t and y = w only to ${first}.`);
        // The kick, projected after the reset.
        const kicked = levelFallback({ kick: true, method });
        const result = await samplesOf(kicked.document, {}, `The kicked level held below under ${method}`);
        let worst = 0;
        for (const sample of result.samples) worst = Math.max(worst, met(sample, kicked));
        // Within the method's error between projections (each made once a correction passes the solve's threshold); the kick's 0.1 not
        // left in y - w.
        assert.ok(worst <= 1e-5, `The kicked level held below under ${method}: a sample off x = sin t, y = cos t, y = w by ${worst}.`);
        lines.push(`${method} start ${exp(first)}, kicked ${exp(worst)}`);
    }
    // The exports project as the engine does (the Co-Simulation FMU within 1e-9: the model reads the time, which its host sums step by step;
    // an FMU writes resets under Euler, node by node, alone).
    const exported = [];
    for (const method of ['rungeKutta4', 'nodeByNode']) {
        exported.push(`${method} started near: ${await exportsMatch(levelFallback({ start: { x: 0, y: 1.5, w: 1.5 }, startsNear: ['y', 'w'], method }).document, `The level held below, started near, under ${method}`, { fmuBound: 1e-9 })}`);
        exported.push(`${method} kicked: ${await exportsMatch(levelFallback({ kick: true, method }).document, `The kicked level held below under ${method}`, { fmuBound: 1e-9, fmu: method === 'nodeByNode' })}`);
    }
    return `4. A level whose states lower levels move already projected with them held (largest violation of x = sin t, y = cos t, y = w: ${lines.join('; ')}); exported ${exported.join('; ')}.`;
}

// ---- 5. The mass-matrix form's exact Jacobian at a schedule's corner a rounding from a global step's end ---------------------------------
// A junction 0 = p (1 - v) - (v - q) tied to a capacitor q' = (v - q) / 2, p a shared parameter whose stored schedule steps from 0.3 to 1.5
// a rounding after t = 0.5 (`after`) or before it: the residuals read the schedule on the global step's side of the corner (residualTime),
// and the exact Jacobian's algebraic rows (whose v column is -(p + 1)) must read it there too, or they differentiate the residual on the
// corner's other side. Under jacobian "check" the exact Jacobian is held against differences of the residuals the method uses.
export function scheduledConductance(corner) {
    const model = createModel('Scheduled conductance');
    const junction = model.node('Junction', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const capacitor = model.node('Capacitor', { position: [3, 0, 0], states: [['q', 'Charge', 0, 'C']] });
    model.sourceTerm(junction, 'v', product('p', difference(1, 'v')), { v: state(junction, 'v'), p: parameter('P', 0.3, '') });
    model.edge('Resistor', junction, capacitor, 'q', product(0.5, difference('a', 'b')), { a: state(junction, 'v'), b: state(capacitor, 'q') }, { twoWay: true });
    model.edge('Leak', capacitor, junction, 'v', difference('b', 'a'), { a: state(junction, 'v'), b: state(capacitor, 'q') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    document.sharedParameters = [{ id: 900, name: 'P', symbol: 'p', value: 0.3, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 0.3], [corner, 1.5], [2, 1.5]] } }];
    document.nodes[0].sourceTerms[0].parameters.find((item) => item.symbol === 'p').sharedParameterId = 900;
    return { document, v: junction.stateIds.v, q: capacitor.stateIds.q };
}
async function jacobianAtCorner() {
    const lines = [];
    for (const method of ['rodas5p', 'rodas4', 'bdf']) {
        for (const [label, corner] of [['a rounding after t = 0.5', 0.5 + 1e-12], ['a rounding before t = 0.5', 0.5 - 1e-12]]) {
            const made = scheduledConductance(corner);
            const checked = await samplesOf(configured(made.document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 }, constraints: { form: 'massMatrix' }, jacobian: 'check' }), {}, `The scheduled conductance under ${method}, its corner ${label}`);
            assert.equal(checked.constraints?.form, 'massMatrix', `The scheduled conductance under ${method}: run in ${checked.constraints?.form}.`);
            const check = checked.integration.jacobianCheck;
            assert.ok(check && check.largestDifference <= 1e-5, `The scheduled conductance under ${method}, its corner ${label}: the exact Jacobian ${JSON.stringify(check)} off differences of the residuals.`);
            lines.push(`${method} ${label} ${exp(check.largestDifference)} (${check.checks} checks)`);
        }
    }
    // The exports' exact Jacobians read the corner as the engine's does: the C++ program to the bit, the Python one and the Co-Simulation FMU
    // (whose host sums its time step by step) within rounding.
    const exported = [];
    for (const method of ['rodas5p', 'bdf']) {
        const document = configured(scheduledConductance(0.5 + 1e-12).document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 }, constraints: { form: 'massMatrix' } });
        exported.push(`${method}: ${await exportsMatch(document, `The scheduled conductance under ${method} (mass-matrix form)`, { pythonBound: 1e-9, fmu: method !== 'bdf', fmuBound: 1e-9 })}`);
    }
    return `5. The mass-matrix form's exact Jacobian at a schedule's corner a rounding from a global step's end, against differences: ${lines.join(', ')}; exported ${exported.join('; ')}.`;
}

// ---- 6. A project whose own component block alone solves its rings at once ---------------------------------------------------------------
// Pump's flow set from Tank's head and back, both settling; the project's component block (a component file opened as a project, or a project
// made a component) says numerics.settleRings "solve", nothing else does. Every path that writes the file's requires must keep
// solvedSettlingRings: the canvas's save (documentRequires given the component block, as src/renderer/renderer.mjs serializes it), the
// assistant's and MCP's changes (which work requires out again after a program or an FMU changes), and the component file made from the
// project (projectComponentDocument), as componentDocumentOf already does for a subsystem saved.
function componentRing() {
    const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0.2, unit: '', kind: 'update' });
    const edge = (id, name, [from, readId, symbol], [to, setId], mathJson) => ({ id, name, directionality: 'directed', source: { nodeId: from, stateId: readId }, target: { nodeId: to, stateId: setId }, parameters: [],
        equationModel: { bindings: [{ symbol, kind: 'state', role: 'source', nodeId: from, stateId: readId }], outputs: [{ role: 'target', stateId: setId, mathJson, setsValue: true }] } });
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['solvedSettlingRings'], runConfigurations: [],
        nodes: [
            { id: 1, name: 'Pump', position: [-2, 0, 0], states: [update(11, 'Flow', 'flow')], sourceTerms: [], updates: 'settle' },
            { id: 2, name: 'Tank', position: [2, 0, 0], states: [update(21, 'Head', 'head')], sourceTerms: [], updates: 'settle' },
            { id: 3, name: 'Heater', position: [0, 3, 0], states: [{ id: 31, name: 'Heat', symbol: 'heat', initialValue: 0, unit: 'J' }],
                sourceTerms: [{ id: 32, state: 'heat', expression: '-heat', expressionModel: { latex: '-heat', output: { stateId: 31 }, bindings: [{ kind: 'state', stateId: 31, symbol: 'heat' }], mathJson: ['Negate', 'heat'] } }] }
        ],
        edges: [edge(5, 'Fill', [1, 11, 'flow'], [2, 21], 'flow'), edge(6, 'Back pressure', [2, 21, 'head'], [1, 11], ['Multiply', 0.5, 'head'])],
        component: { name: 'Loop', ports: [{ key: 'head', stateId: 21, direction: 'out' }], numerics: { settleRings: 'solve' } }
    };
}
async function componentBlockRings() {
    const { documentRequires } = await import('../../src/nodeProgram.mjs');
    const { applyAssistantProposal } = await import('../../src/assistantOperations.mjs');
    const { projectComponentDocument } = await import('../../src/components.mjs');
    const says = (requires) => (requires ?? []).includes('solvedSettlingRings');
    const lines = [];
    // Each path checked on its own, every failure said together.
    const problems = [];
    const check = (ok, message) => { if (!ok) problems.push(message); };
    // The canvas's save: its subsystems and its own component block, as serializeModelParts passes them.
    const project = componentRing();
    check(says(documentRequires(project.requires, project.nodes, () => null, project.edges, [project.component])), 'documentRequires given the component block drops solvedSettlingRings.');
    const renderer = await readFile(join(root, 'src', 'renderer', 'renderer.mjs'), 'utf8');
    const save = renderer.split('\n').find((line) => line.includes('rootPortRequires(documentRequires(model.requires, visibleNodes'));
    check(/\[\.\.\.liveSubsystems\(\), component\]/.test(save ?? ''), `The canvas's save does not give documentRequires the project's component block: ${save?.trim().slice(0, 400)}`);
    lines.push('the canvas\'s save');
    // The assistant (and MCP, through the same operations) writing a program, which works requires out again.
    const termSource = 'from konjugate.v2 import Input, Output, Relationship\n\n\nclass Loss(Relationship):\n    heat = Input("J")\n    loss = Output("J/s")\n\n    def evaluate(self, t, x):\n        return -0.2 * x.heat\n';
    const changed = applyAssistantProposal(componentRing(), { proposalVersion: 1, operations: [{ kind: 'writeProgram', termRef: 32, language: 'python', source: termSource, inputs: [{ key: 'heat', stateRef: 31 }] }] }).document;
    check(says(changed.requires), `The assistant's program change drops solvedSettlingRings: ${JSON.stringify(changed.requires)}.`);
    lines.push('the assistant\'s and MCP\'s changes');
    // The component file made from the project, even from a file that had lost it.
    const lost = componentRing();
    delete lost.requires;
    check(says(projectComponentDocument(lost).requires), `The component file made from the project does not say solvedSettlingRings: ${JSON.stringify(projectComponentDocument(lost).requires)}.`);
    const plain = componentRing();
    delete plain.component.numerics;
    plain.requires = ['solvedSettlingRings'];
    check(!says(projectComponentDocument(plain).requires), 'A component file whose project no longer solves its rings still says solvedSettlingRings.');
    lines.push('the component file made from it');
    assert.equal(problems.length, 0, problems.join(' '));
    return `6. A project whose component block alone solves its rings at once keeps solvedSettlingRings through ${lines.join(', ')}.`;
}

const cases = [['1', modelExchangeUpdateFlip], ['2', standaloneUpdateFlip], ['3', parameterFlipMassMatrix], ['4', levelHeldBelow], ['5', jacobianAtCorner], ['6', componentBlockRings]];
let failed = 0;
for (const [name, check] of main ? cases : []) {
    if (only.length && !only.includes(name)) continue;
    try {
        console.log(`ok - ${await check()}`);
    } catch (error) {
        failed += 1;
        console.log(`not ok - case ${name}: ${error.message}`);
    }
}
if (main) {
    await rm(work, { recursive: true, force: true });
    await removeReviewWork();
}
if (main && failed) {
    console.log(`${failed} case(s) failed.`);
    process.exit(1);
}
