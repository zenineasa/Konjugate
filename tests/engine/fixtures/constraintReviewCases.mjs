/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The third review of the instant system (2026-12-30): each case a model that went wrong at f5bd02eb and what it must give now. Run by
// tests/engine/algebraicConstraints.mjs, each case returning its line for the suite's summary (and throwing when it fails).
//
//   1. A residual's slope falling a millionfold at a Min kink between the last accepted point and the solution: the iterate is accepted on
//      a correction measured through the factorisation and its contraction, not on a residual weighed by the old slope.
//   2. A restore whose re-solve fails changes nothing: the session runs on as if it had never been asked.
//   3. Two algebraic states joined stiffly: Runge–Kutta 4 keeps its order 4, and the error-controlled methods find them within tolerance.
//   4. A part with a condition beside a diode's exponential: a jump is followed by the damped search, not first by a stage's undamped one.
//   5. A later block's part that is not a number at an earlier block's guess, in the same node: the run starts.
//   6. A reset at an event inside a global step reads the algebraic states at the event.
//   7. A program term onto an algebraic state runs (registered with the provider runtime), and the stiff methods' time derivative takes it in.
//   8. A hysteresis: the start value chooses the branch however the condition is spelled, and a session's state given back runs on as the
//      first pass did.
//   9. A start guess whose full Newton step leaves a logarithm's domain is backtracked, not refused.
//  10. Euler, node by node: a reset at a global step's start is followed by the algebraic states found again.
//
// Every equation that is not a balance is a condition on its node, its state found (docs/proposals/algebraicConstraints.md, Conditions and
// found states); the balances of currents (cases 3 and 4) and the sum a program term adds to (case 7) stay balances.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { runWithEngine } from '../../../src/engineAdapter.mjs';
import { EngineSession } from '../../../src/engineSession.mjs';
import { cases, createModel, difference, negate, parameter, product, quotient, state, sum, time } from '../../../benchmarks/lib/project.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;
const exp = (value) => value.toExponential(1);

async function run(document, configuration) {
    try {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) return { error: String(outcome.error ?? outcome.diagnostics ?? 'no result') };
        return outcome.result;
    } catch (error) {
        return { error: error.message };
    }
}

async function samplesOf(document, configuration, label) {
    const result = await run(document, configuration);
    if (result.error) throw new assert.AssertionError({ message: `${label}: ${result.error}` });
    return result;
}

const tolerances = (method, relative, absolute) => (method === 'euler' ? {} : method === 'rungeKutta4' ? { method } : { method, tolerance: { relative, absolute } });

// 1. x' = 1 from 999.99; 0 = x - Min(1000 w, 1000 + 0.001 (w - 1)): w = x / 1000 up to x = 1000, then w = 1 + (x - 1000) / 0.001.
async function kink() {
    const model = createModel('Kink');
    const node = model.node('Node', { states: [['x', 'X', 999.99, ''], ['w', 'W', 0.99999, '', 'found']] });
    model.sourceTerm(node, 'x', 1, {});
    model.condition(node, 'kink', 'x', ['Min', product(1000, 'w'), sum(1000, product(0.001, difference('w', 1)))], { x: state(node, 'x'), w: state(node, 'w') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.001, outputInterval: 0.001 } });
    const exact = (x) => (x <= 1000 ? x / 1000 : 1 + (x - 1000) / 0.001);
    const found = [];
    for (const method of ['dormandPrince54', 'tsit5', 'rodas5p', 'bdf', 'rungeKutta4', 'euler']) {
        const result = await samplesOf(document, { targetTime: 0.03, globalTimeStep: 0.001, outputInterval: 0.001, ...tolerances(method, 1e-3, 1e-6) }, `The kink under ${method}`);
        let worst = 0;
        for (const sample of result.samples) {
            const x = valueAt(sample, node.stateIds.x);
            worst = Math.max(worst, Math.abs(valueAt(sample, node.stateIds.w) - exact(x)) / (1e-6 + 1e-3 * Math.abs(exact(x))));
        }
        assert.ok(worst <= 1, `The kink under ${method}: w is ${worst} times its tolerance off the equation's solution at a sample.`);
        found.push(`${method} ${exp(worst)}`);
    }
    return `1. A residual's slope falling a millionfold at a Min kink: w within its tolerance at every sample (error / tolerance: ${found.join(', ')}).`;
}

// 2. 0 = x - w², x' = 1. Back at t = 0.5 with x = -0.05 there is no w: refused, and the session runs on from t = 1 as one never asked.
async function refusedRestore() {
    const model = createModel('Root');
    const node = model.node('Node', { states: [['x', 'X', 1, ''], ['w', 'W', 1, '', 'found']] });
    model.sourceTerm(node, 'x', 1, {});
    model.condition(node, 'root', 'x', product('w', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    for (const method of ['euler', 'rungeKutta4', 'dormandPrince54']) {
        const configuration = { globalTimeStep: 0.1, outputInterval: 0.1, checkpointInterval: 0.1, ...tolerances(method, 1e-6, 1e-9) };
        const onward = async (restore) => {
            const session = await EngineSession.start(JSON.stringify(document), configuration, options);
            try {
                await session.advanceTo(1, { takeCheckpoints: true });
                if (restore) {
                    await assert.rejects(session.restoreCheckpoint(0.5, [{ stateId: node.stateIds.x, value: -0.05 }]), `${method}: a restore leaving w without a value is refused.`);
                    const given = session.stateIds.map((id) => (id === node.stateIds.x ? -0.05 : 1));
                    await assert.rejects(session.restoreState(0.5, given, []), `${method}: so is a state given back without one.`);
                }
                return (await session.advanceTo(1.3)).samples.map((sample) => [sample.time, ...sample.values]);
            } finally {
                await session.close();
            }
        };
        assert.deepEqual(await onward(true), await onward(false), `${method}: after the refused restores the session runs on as one never asked.`);
    }
    return '2. A restore whose search for the algebraic states fails (restoreCheckpoint with a state replaced, restoreState) changes nothing: Euler, Runge–Kutta 4 and Dormand–Prince run on to the bit as a session never asked.';
}

// 3. x' = 1, y' = V2; 0 = (x - V1) - 1000 (V1 - V2), 0 = 1000 (V1 - V2) - 0.001 V2³ (a source through 1 S, a 1 mΩ joint, a weak load).
export function stiffPair() {
    const G = 1000;
    const g = 1e-3;
    const model = createModel('Stiff pair');
    const node = model.node('Node', { states: [['x', 'X', 1, ''], ['a', 'V1', 1, '', 'algebraic'], ['b', 'V2', 1, '', 'algebraic'], ['y', 'Y', 0, '']] });
    model.sourceTerm(node, 'x', 1, {});
    model.sourceTerm(node, 'y', 'b', { b: state(node, 'b') });
    model.sourceTerm(node, 'a', difference(difference('x', 'a'), product(G, difference('a', 'b'))), { x: state(node, 'x'), a: state(node, 'a'), b: state(node, 'b') });
    model.sourceTerm(node, 'b', difference(product(G, difference('a', 'b')), product(g, 'b', 'b', 'b')), { a: state(node, 'a'), b: state(node, 'b') });
    const exactB = (x) => {
        let b = x;
        for (let i = 0; i < 100; i++) b -= (x - b - g * b ** 3 * (1 + 1 / G)) / (-1 - 3 * g * b * b * (1 + 1 / G));
        return b;
    };
    // y(T) = the integral of V2(x(t)), x = 1 + t, by Simpson's rule on 20000 intervals.
    const yExact = (T) => {
        const n = 20000;
        const h = T / n;
        let total = 0;
        for (let i = 0; i <= n; i++) total += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * exactB(1 + i * h);
        return (total * h) / 3;
    };
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }), ids: node.stateIds, exactB, yExact };
}

async function stiffCoupling() {
    const { document, ids, exactB, yExact } = stiffPair();
    const reference = yExact(4);
    // Runge–Kutta 4 at steps 0.8 to 0.025: of order 4 with the solve's tolerance tight (constraints.tolerance 1e-14) all the way, and at
    // its own (relative 1e-10) down to the floor that tolerance sets, y being the integral of V2 over 4 s.
    const study = async (constraints) => {
        const errors = [];
        for (const step of [0.8, 0.4, 0.2, 0.1, 0.05, 0.025]) {
            const result = await samplesOf(document, { targetTime: 4, globalTimeStep: step, outputInterval: 4, method: 'rungeKutta4', ...(constraints ? { constraints } : {}) },
                `The stiff pair under Runge–Kutta 4 at h = ${step}`);
            errors.push(Math.abs(valueAt(result.samples.at(-1), ids.y) - reference));
        }
        return { errors, orders: errors.slice(1).map((error, index) => Math.log2(errors[index] / error)) };
    };
    const tight = await study({ tolerance: 1e-14 });
    for (const [index, order] of tight.orders.entries()) {
        assert.ok(order >= 3.8, `The stiff pair under Runge–Kutta 4, solved to 1e-14: order ${order} from h = ${0.8 / 2 ** index} (errors ${tight.errors.map(exp)}).`);
    }
    const own = await study();
    assert.ok(own.orders[0] >= 3.8, `The stiff pair under Runge–Kutta 4: order ${own.orders[0]} from h = 0.8 (errors ${own.errors.map(exp)}).`);
    for (const [index, error] of own.errors.entries()) {
        if (index >= 3) assert.ok(error <= 2e-9, `The stiff pair under Runge–Kutta 4 at h = ${0.8 / 2 ** index}: y is ${error} off, beyond the floor the solve's tolerance sets (errors ${own.errors.map(exp)}).`);
    }
    const orders = tight.orders;
    const errors = tight.errors;
    const found = [];
    for (const [method, relative, absolute] of [['dormandPrince54', 1e-6, 1e-9], ['dormandPrince54', 1e-8, 1e-11], ['tsit5', 1e-6, 1e-9], ['rodas5p', 1e-6, 1e-9], ['bdf', 1e-6, 1e-9]]) {
        const result = await samplesOf(document, { targetTime: 4, globalTimeStep: 0.5, outputInterval: 0.5, method, tolerance: { relative, absolute } }, `The stiff pair under ${method}`);
        let worst = 0;
        for (const sample of result.samples) {
            const expected = exactB(valueAt(sample, ids.x));
            worst = Math.max(worst, Math.abs(valueAt(sample, ids.b) - expected) / (absolute + relative * Math.abs(expected)));
        }
        // The solve's own threshold is a hundredth of the step's tolerance (Newton blocks, Converged): within a tenth of it, with room.
        assert.ok(worst <= 0.1, `The stiff pair under ${method} at ${relative}: V2 is ${worst} times the tolerance off at a sample.`);
        found.push(`${method} ${relative} ${exp(worst)}`);
    }
    return `3. Two algebraic states joined stiffly (1 mΩ between them): Runge–Kutta 4 of order ${orders.map((order) => order.toFixed(2)).join(', ')} from h = 0.8 to 0.025 solved to 1e-14 (errors ${errors.map(exp).join(', ')}), at its own tolerance within 2e-9 from h = 0.1 down (${own.errors.slice(3).map(exp).join(', ')}); V2 at samples within a tenth of the tolerance (error / tolerance: ${found.join(', ')}).`;
}

// 4. A diode at a junction fed through 1 kΩ from a live source moved from -5 V to 5 V: v = 0.69254 V, with or without a part with a
//    condition that never holds (v > 0.9).
function diodeJump(conditional) {
    const model = createModel('Diode jump');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['v', 'V', -5, 'V', 'algebraic']] });
    model.sourceTerm(node, 'x', 1, {});
    model.sourceTerm(node, 'v', difference(quotient(difference('source', 'v'), 1000), product(1e-14, difference(['Exp', quotient('v', 0.025852)], 1))),
        { source: parameter('Source', -5, 'V'), v: state(node, 'v') });
    if (conditional) model.sourceTerm(node, 'v', negate(cases(['Greater', 'v', 0.9], product(1e-3, difference('v', 0.9)), 'True', 0)), { v: state(node, 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const source = document.nodes[0].sourceTerms[1].parameters[0];
    Object.assign(source, { mode: 'live', control: { minimum: -10, maximum: 10, step: 0.1 } });
    return { document, source, v: node.stateIds.v };
}

async function conditionalJump() {
    const found = [];
    for (const method of ['rungeKutta4', 'dormandPrince54', 'rodas5p']) {
        const after = [];
        for (const conditional of [false, true]) {
            const { document, source, v } = diodeJump(conditional);
            const session = await EngineSession.start(JSON.stringify(document), { globalTimeStep: 0.1, outputInterval: 0.1, ...tolerances(method, 1e-6, 1e-9) }, options);
            try {
                await session.advanceTo(1);
                await session.run([{ type: 'setParameterValue', parameterId: source.id, value: 5 }]);
                const reply = await session.advanceTo(1.2);
                after.push(reply.samples.map((sample) => sample.values[session.stateIds.indexOf(v)]));
            } catch (error) {
                throw new assert.AssertionError({ message: `The diode's source moved under ${method}, ${conditional ? 'with' : 'without'} a part with a condition: ${error.message}` });
            } finally {
                await session.close();
            }
        }
        for (const [index, value] of after[1].entries()) {
            assert.ok(Math.abs(value - after[0][index]) <= 1e-9, `${method}: the part with a condition that never holds changes v (${after[1]} against ${after[0]}).`);
        }
        found.push(`${method} ${after[1][0].toFixed(5)} V`);
    }
    return `4. A live source moved from -5 V to 5 V across a diode with a part with a condition beside it: found by the damped search after the jump, as without the part (${found.join(', ')}).`;
}

// 5. a: 0 = 4 + x - a, its start guess -1; b: 0 = sqrt(a) - b, in the same node. sqrt(a) is no number at a's guess, which b's block alone reads.
async function laterBlockPart() {
    const model = createModel('Two blocks');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['a', 'A', -1, '', 'found'], ['b', 'B', 1, '', 'found']] });
    model.sourceTerm(node, 'x', 1, {});
    model.condition(node, 'shift', 'a', sum(4, 'x'), { x: state(node, 'x'), a: state(node, 'a') });
    model.condition(node, 'root', 'b', ['Sqrt', 'a'], { a: state(node, 'a'), b: state(node, 'b') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const found = [];
    for (const method of ['rungeKutta4', 'dormandPrince54', 'rodas5p']) {
        const result = await samplesOf(document, { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, ...tolerances(method, 1e-8, 1e-10) }, `Two blocks in one node under ${method}`);
        for (const sample of result.samples) {
            const x = sample.time;
            assert.ok(Math.abs(valueAt(sample, node.stateIds.a) - (4 + x)) <= 1e-8 && Math.abs(valueAt(sample, node.stateIds.b) - Math.sqrt(4 + x)) <= 1e-8,
                `Two blocks in one node under ${method}: a, b at t = ${x}.`);
        }
        found.push(method);
    }
    return `5. A later block's part that is no number at an earlier block's start guess, in the same node, is not evaluated by the earlier block's search: the run starts (${found.join(', ')}).`;
}

// 6. x' = 1, 0 = 10 x - w; resets "when x > 0.55: z := w" and "r := x". At the event w = 5.5.
async function resetAtEvent() {
    const found = [];
    for (const interval of [0.5, 0.1]) {
        const model = createModel('Reset reads an algebraic state');
        const node = model.node('Node', { states: [['x', 'X', 0, ''], ['w', 'W', 0, '', 'found'], ['z', 'Z', 0, ''], ['r', 'R', 0, '']] });
        model.sourceTerm(node, 'x', 1, {});
        model.sourceTerm(node, 'z', 0, {});
        model.sourceTerm(node, 'r', 0, {});
        model.condition(node, 'tenfold', 'w', product(10, 'x'), { x: state(node, 'x'), w: state(node, 'w') });
        model.reset(node, 'z', ['Greater', 'x', 0.55], 'w', { x: state(node, 'x'), w: state(node, 'w') });
        model.reset(node, 'r', ['Greater', 'x', 0.55], 'x', { x: state(node, 'x') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: interval, outputInterval: interval } });
        for (const method of ['rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas5p', 'bdf']) {
            const result = await samplesOf(document, { targetTime: 1, globalTimeStep: interval, outputInterval: interval, ...tolerances(method, 1e-8, 1e-10) }, `A reset reading w under ${method}`);
            const last = result.samples.at(-1);
            const r = valueAt(last, node.stateIds.r);
            const z = valueAt(last, node.stateIds.z);
            assert.ok(Math.abs(r - 0.55) <= 1e-8, `${method}, global step ${interval}: r := x at the event (${r}).`);
            assert.ok(Math.abs(z - 10 * r) <= 1e-8, `${method}, global step ${interval}: z := w reads w at the event, 10 x = ${10 * r} (${z}).`);
        }
        found.push(interval);
    }
    return `6. A reset at an event inside a global step (global steps ${found.join(' and ')}) reads the algebraic state at the event (z := w = 5.5), under Runge–Kutta 4, Dormand–Prince, Tsit5, Rodas5P and BDF.`;
}

// 7. x' = z - x, 0 = sin(5t) - z + P with P = 0.5 x a Python term onto z: x = (0.5 sin 5t - 5 cos 5t + 5 e^(-t/2)) / 25.25.
const halfSource = `from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort


class Half(RelationshipProvider):
    def describe(self):
        return RelationshipDescription("review.half", "Half", [ScalarPort("x", "X", "")], ScalarPort("value", "Value", ""))

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient(0.5 * inputs["x"])
`;

async function programPart() {
    const model = createModel('Program part');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
    model.sourceTerm(node, 'x', difference('z', 'x'), { z: state(node, 'z'), x: state(node, 'x') });
    model.sourceTerm(node, 'z', difference(['Sin', product(5, 't')], 'z'), { t: time, z: state(node, 'z') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.5, outputInterval: 0.5 } });
    document.nodes[0].sourceTerms.push({ id: 9001, state: 'z', expression: '', implementation: { kind: 'python', providerApiVersion: 1, source: halfSource,
        bindings: [{ key: 'x', kind: 'state', stateId: node.stateIds.x }], output: { key: 'value', stateId: node.stateIds.z } } });
    const exact = (t) => (0.5 * Math.sin(5 * t) - 5 * Math.cos(5 * t) + 5 * Math.exp(-0.5 * t)) / 25.25;
    const found = [];
    for (const [method, jacobian] of [['dormandPrince54'], ['rungeKutta4'], ['rodas4'], ['rodas5p'], ['bdf'], ['rodas5p', 'finiteDifference']]) {
        const configuration = { targetTime: 4, globalTimeStep: method === 'rungeKutta4' ? 0.01 : 0.5, outputInterval: 0.5, ...tolerances(method, 1e-8, 1e-10), ...(jacobian ? { jacobian } : {}) };
        const result = await samplesOf(document, configuration, `A program term onto z under ${method}`);
        let worst = 0;
        for (const sample of result.samples) worst = Math.max(worst, Math.abs(valueAt(sample, node.stateIds.x) - exact(sample.time)));
        assert.ok(worst <= 1e-6, `A program term onto z under ${method}${jacobian ? ` (${jacobian})` : ''}: x is ${worst} off.`);
        found.push(`${method}${jacobian ? ' differenced' : ''} ${exp(worst)}`);
    }
    return `7. A Python term onto an algebraic state runs, its part differenced: x against the exact solution (${found.join(', ')}).`;
}

// 8. x' = 0.1 from -1; 0 = x - w + (w > 0 ? 2 : 0): for -2 < x < 0 both w = x and w = x + 2 hold, and the start value chooses.
function hysteresis({ start, x0 = -1, rate = 0.1, mirrored = false }) {
    const model = createModel('Hysteresis');
    const node = model.node('Node', { states: [['x', 'X', x0, ''], ['w', 'W', start, '', 'found']] });
    model.sourceTerm(node, 'x', rate, {});
    const branch = mirrored ? cases(['Less', 'w', 0], 0, 'True', 2) : cases(['Greater', 'w', 0], 2, 'True', 0);
    model.condition(node, 'branch', 'w', sum('x', branch), { x: state(node, 'x'), w: state(node, 'w') });
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }), ids: node.stateIds };
}

async function startChoosesBranch() {
    const methods = ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas5p', 'bdf'];
    for (const mirrored of [false, true]) {
        for (const start of [1, -1]) {
            const { document, ids } = hysteresis({ start, mirrored });
            for (const method of methods) {
                const result = await samplesOf(document, { targetTime: 0.3, globalTimeStep: 0.1, outputInterval: 0.1, ...tolerances(method, 1e-8, 1e-10) }, `The hysteresis under ${method}`);
                for (const sample of result.samples) {
                    const x = valueAt(sample, ids.x);
                    const expected = start > 0 ? x + 2 : x;
                    assert.ok(Math.abs(valueAt(sample, ids.w) - expected) <= 1e-8,
                        `The hysteresis${mirrored ? ' (spelled w < 0)' : ''} started at w = ${start} under ${method}: w = ${valueAt(sample, ids.w)} at t = ${sample.time}, the branch it started on gives ${expected}.`);
                }
            }
        }
    }
    // A session's own state of t = 0.5 given back after it went past the switch (t = 1.5) runs on as its first pass did.
    const { document, ids } = hysteresis({ start: -1.5, x0: -1.5, rate: 1 });
    for (const method of ['rungeKutta4', 'dormandPrince54', 'rodas5p']) {
        const session = await EngineSession.start(JSON.stringify(document), { globalTimeStep: 0.1, outputInterval: 0.1, checkpointInterval: 0.1, ...tolerances(method, 1e-8, 1e-10) }, options);
        try {
            const w = session.stateIds.indexOf(ids.w);
            const first = await session.advanceTo(2, { takeCheckpoints: true });
            const reference = first.samples.filter((sample) => sample.time > 0.55 && sample.time < 0.95).map((sample) => sample.values[w]);
            const at = await session.restoreCheckpoint(0.5, []);
            await session.advanceTo(2);
            await session.restoreState(at.time, at.values, at.providerStates);
            const again = (await session.advanceTo(0.9)).samples.map((sample) => sample.values[w]);
            assert.equal(again.length, reference.length);
            for (const [index, value] of again.entries()) {
                assert.ok(Math.abs(value - reference[index]) <= 1e-9, `${method}: the state of t = 0.5 given back runs on as the first pass (w ${again} against ${reference}).`);
            }
        } finally {
            await session.close();
        }
    }
    return '8. A hysteresis (0 = x - w + (w > 0 ? 2 : 0)): the start value chooses the branch, however the condition is spelled, under every method; a session\'s state given back after it went past the switch runs on as its first pass (Runge–Kutta 4, Dormand–Prince, Rodas5P).';
}

// 9. x' = 1 from -3; 0 = x - ln w (w = e^-3): from the start guesses 0.5 and 5 the full Newton step leaves ln's domain.
async function domainBacktrack() {
    for (const guess of [0.06, 0.5, 5]) {
        const model = createModel('Logarithm');
        const node = model.node('Node', { states: [['x', 'X', -3, ''], ['w', 'W', guess, '', 'found']] });
        model.sourceTerm(node, 'x', 1, {});
        model.condition(node, 'logarithm', ['Ln', 'w'], 'x', { x: state(node, 'x'), w: state(node, 'w') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        const result = await samplesOf(document, { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, method: 'rungeKutta4' }, `ln w = x from the start guess ${guess}`);
        const w = valueAt(result.samples[0], node.stateIds.w);
        assert.ok(Math.abs(w - Math.exp(-3)) <= 1e-9, `ln w = x from the start guess ${guess}: w(0) = ${w}.`);
    }
    // No start guess helps when the equation has no solution at all: refused at the start by name, not as a part that gave no number.
    const model = createModel('No logarithm');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['w', 'W', 5, '', 'found']] });
    model.sourceTerm(node, 'x', 1, {});
    model.condition(node, 'logarithm', sum(['Ln', 'w'], ['Sqrt', negate('w')]), 0, { w: state(node, 'w') });
    const refused = await run(model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }), { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, method: 'rungeKutta4' });
    assert.match(refused.error ?? '', /Node's logarithm condition/, `An equation with no number anywhere near its guess is refused naming its condition (${refused.error}).`);
    return '9. A start guess whose full Newton step leaves a logarithm\'s domain (0 = x - ln w from w = 0.5 and 5) is backtracked to w = e^-3; an equation with no number near its guess is refused naming its condition.';
}

// 10. Euler, node by node: x' = 1, an Update u = t, 0 = 10 x - w, y' = w, and a reset "when u > 0.25: x := x + 1", which an Update makes
//     true at a global step's start. The algebraic state is found again after it, so the step from t = 0.3 reads w = 13, not w = 3.
async function eulerBoundaryReset() {
    const model = createModel('Reset at a global step');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['u', 'U', 0, '', 'update'], ['w', 'W', 0, '', 'found'], ['y', 'Y', 0, '']] });
    model.sourceTerm(node, 'x', 1, {});
    model.sourceTerm(node, 'u', 't', { t: time });
    model.condition(node, 'tenfold', 'w', product(10, 'x'), { x: state(node, 'x'), w: state(node, 'w') });
    model.sourceTerm(node, 'y', 'w', { w: state(node, 'w') });
    model.reset(node, 'x', ['Greater', 'u', 0.25], sum('x', 1), { u: state(node, 'u'), x: state(node, 'x') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const result = await samplesOf(document, { targetTime: 0.5, globalTimeStep: 0.1, outputInterval: 0.1 }, 'Euler with a reset at a global step');
    // Euler's y_{n+1} = y_n + h w_n, w_n = 10 x_n: 0, 0.1, 0.3 by t = 0.3; from t = 0.3, x = 1.3 (w = 13) and 1.4 (w = 14).
    const expected = new Map([[0.3, 0.3], [0.4, 1.6], [0.5, 3.0]]);
    for (const sample of result.samples) {
        const want = [...expected].find(([at]) => Math.abs(at - sample.time) < 1e-9)?.[1];
        if (want === undefined) continue;
        assert.ok(Math.abs(valueAt(sample, node.stateIds.y) - want) <= 1e-12, `Euler with a reset at a global step: y(${sample.time}) = ${valueAt(sample, node.stateIds.y)}, Euler's ${want}.`);
    }
    return '10. Euler, node by node: a reset firing at a global step\'s start (made true by an Update) is followed by the algebraic states found again, so the nodes read them consistent through the step.';
}

export const constraintReviewCases = [
    ['1', kink], ['2', refusedRestore], ['3', stiffCoupling], ['4', conditionalJump], ['5', laterBlockPart], ['6', resetAtEvent], ['7', programPart],
    ['8', startChoosesBranch], ['9', domainBacktrack], ['10', eulerBoundaryReset]
];
