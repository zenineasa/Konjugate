/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Andrews' squeezing mechanism (examples/andrewsSqueezer.kjt, the example as it ships), the index 3 stress case of Hairer and Wanner
// (Solving Ordinary Differential Equations II, VII.7) as the IVP Test Set writes it: seven bodies in a plane in their angles
// q = (β, Θ, γ, Φ, δ, Ω, ε), q' = v, v' = w, 0 = M(q) w + G(q)ᵀ λ − f(q, v), 0 = g(q), the six loop closures conditions on the angles
// alone, which Konjugate differentiates twice and keeps by projection (docs/proposals/algebraicConstraints.md, Higher index).
// Reference: the test set's solution at t = 0.03 (PSIDE at 1e-14; reference.json). Compared: the seven angles at 0.03 s, as the test set
// measures them (significant correct digits, −log10 of the largest relative error), and their rates; the six closures at every sample,
// written out again here from the test set's g(q).

import { join } from 'node:path';
import { loadModel } from '../../lib/engine.mjs';
import { createChecks, engineRun, linePlot, referenceData, resultRow, series } from '../../lib/study.mjs';

export const directory = import.meta.dirname;
export const modelPath = join(directory, '..', '..', '..', 'examples', 'andrewsSqueezer.kjt');
// The example is benchmarked as it ships: no model of the problem's own.
export const models = {};

const names = ['beta', 'theta', 'gamma', 'phi', 'delta', 'omega', 'epsilon'];
const rate = (name) => `v${name[0].toUpperCase()}${name.slice(1)}`;

// The test set's loop closures g(q) (andrews.f, feval).
function closures([beta, theta, gamma, phi, delta, omega, epsilon]) {
    const rr = 7e-3, d = 28e-3, ss = 35e-3, e = 2e-2, zt = 4e-2, zf = 2e-2, u = 4e-2;
    const xa = -0.06934, ya = -0.00227, xb = -0.03635, yb = 0.03273;
    const crankX = rr * Math.cos(beta) - d * Math.cos(beta + theta);
    const crankY = rr * Math.sin(beta) - d * Math.sin(beta + theta);
    return [
        crankX - ss * Math.sin(gamma) - xb, crankY + ss * Math.cos(gamma) - yb,
        crankX - e * Math.sin(phi + delta) - zt * Math.cos(delta) - xa, crankY + e * Math.cos(phi + delta) - zt * Math.sin(delta) - ya,
        crankX - zf * Math.cos(omega + epsilon) - u * Math.sin(epsilon) - xa, crankY - zf * Math.sin(omega + epsilon) + u * Math.cos(epsilon) - ya
    ];
}

const methodKey = (variant) => ({ dormandPrince54: 'Adaptive', rodas5p: 'Stiff', rungeKutta4: 'RungeKutta4' })[variant.method];

export async function evaluate({ engine, config }) {
    const { add, checks } = createChecks(config.thresholds);
    const rows = [];
    const reference = referenceData(directory);
    const document = await loadModel(modelPath);
    const squeezer = document.nodes[0];
    const id = (symbol) => squeezer.states.find((state) => state.symbol === symbol).id;
    const angleIds = names.map(id);
    const rateIds = names.map((name) => id(rate(name)));
    const traces = [];
    for (const variant of config.variants) {
        const { globalTimeStep, ...method } = variant;
        const run = engineRun(config.run, globalTimeStep ? { globalTimeStep } : {});
        const result = await engine.run(modelPath, method, run);
        const last = result.times.length - 1;
        if (Math.abs(result.times[last] - reference.time) > 1e-12) throw new Error('mechanical/andrewsSqueezer: the run does not end at the reference\'s time.');
        const angles = angleIds.map((stateId) => result.values.get(stateId)[last]);
        const rates = rateIds.map((stateId) => result.values.get(stateId)[last]);
        const relative = angles.map((value, index) => Math.abs(value - reference.angles[index]) / Math.abs(reference.angles[index]));
        const rateRelative = rates.map((value, index) => Math.abs(value - reference.rates[index]) / Math.abs(reference.rates[index]));
        const digits = -Math.log10(Math.max(...relative));
        let closure = 0;
        for (let sample = 0; sample <= last; sample += 1) {
            for (const value of closures(angleIds.map((stateId) => result.values.get(stateId)[sample]))) closure = Math.max(closure, Math.abs(value));
        }
        const key = methodKey(variant);
        traces.push({ key, variant: method, times: result.times, beta: result.values.get(angleIds[0]) });
        rows.push(resultRow({ caseName: 'Andrews\' squeezing mechanism (index 3, reduced): the angles at 0.03 s against the test set', model: 'andrewsSqueezer', variant: method, run, work: result.work,
            errors: { maxAbsError: Math.max(...angles.map((value, index) => Math.abs(value - reference.angles[index]))), relativeError: Math.max(...relative) }, unit: 'rad',
            note: `${digits.toFixed(2)} significant correct digits; the rates within ${Math.max(...rateRelative).toExponential(1)} relative; the loop closures within ${closure.toExponential(1)} m at every sample` }));
        add(`digits${key}`, digits, `Andrews' squeezing mechanism: significant correct digits of the seven angles at 0.03 s against the test set's reference (−log10 of the largest relative error), ${result.integration?.method ?? variant.method}`);
        add(`rates${key}`, Math.max(...rateRelative), `Andrews' squeezing mechanism: the seven angles' rates at 0.03 s against the test set's reference, largest relative error, ${variant.method}`);
        add(`closure${key}`, closure, `Andrews' squeezing mechanism: the six loop closures g(q) at any sample (m), ${variant.method}`);
    }
    return {
        rows, checks,
        plots: [linePlot({ id: 'andrewsBeta', title: 'Andrews\' squeezing mechanism: the crank angle β', subtitle: 'Seven bodies, six loop closures differentiated twice and kept by projection', xLabel: 'Time (s)', yLabel: 'β (rad)',
            series: traces.map((trace) => series(`Konjugate, ${trace.key}`, trace.variant.method, trace.times, trace.beta))
        })],
        notes: [
            'The mechanism is driven by a constant motor torque with nothing to brake it, so it speeds up throughout: the test set\'s interval, 0.03 s, is its benchmark. Over longer runs (from about 0.15 s at a relative tolerance of 1e-10) the instant solve\'s convergence test asks for a residual below what rounding allows at the speeds reached, and the run stops (reported with the examples).',
            'A relative tolerance of 1e-12 stops the same way within the interval (at 0.0165 s), so the methods are compared at 1e-10.'
        ]
    };
}
