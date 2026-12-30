/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simple pendulum at large amplitude: 1 m long, released from rest at 2 rad (about 115°), where sin θ is far from θ. One node.
//     dθ/dt = ω        dω/dt = -(g/L) sin θ
// Reference: the exact solution in Jacobi elliptic functions, θ(t) = 2 asin(k sn(K - ω0 t, k²)), ω(t) = -2 k ω0 cn(K - ω0 t, k²), with
// k = sin(θ0/2), ω0 = √(g/L), K = K(k²) (benchmarks/lib/elliptic.mjs). reference.json holds the same motion from scipy.special.ellipj and
// from solve_ivp (DOP853, rtol 1e-12), which the run checks against.
// Energy per unit mass, E = ½ L² ω² - g L cos θ, is constant; its drift is reported relative to E(0) + g L, the energy above the bottom.
//
// The same pendulum in Cartesian coordinates (examples/cartesianPendulum.kjt, the example as it ships; docs/proposals/algebraicConstraints.md,
// Higher index): x, y, vx, vy Rate states, the rod's force T found, the rod's length the condition x² + y² = L², which Konjugate differentiates
// twice (index 3) and keeps by projection. Its angle atan2(x, −y) and angular velocity (x vy − y vx)/L² against the same exact solution;
// x² + y² − L² and x vx + y vy at every sample; T against m g (3 cos θ − 2 cos θ0), exact along the exact motion; and the same Cartesian
// model simulated by OpenModelica with its own index reduction (benchmarks/reference/openModelicaReferences.mjs, openModelica.json).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateConservative } from '../../lib/conservative.mjs';
import { pendulumMotion, pendulumPeriod } from '../../lib/elliptic.mjs';
import { createModel, negate, parameter, product, quotient, state } from '../../lib/project.mjs';
import { createChecks, engineRun, linePlot, referenceAgreement, referenceData, resultRow, series } from '../../lib/study.mjs';
import { errorMetrics } from '../../lib/metrics.mjs';
import { loadModel, trajectory } from '../../lib/engine.mjs';

export const directory = import.meta.dirname;
export const modelPath = join(directory, 'pendulum.kjt');
export const cartesianPath = join(directory, '..', '..', '..', 'examples', 'cartesianPendulum.kjt');
export const constants = Object.freeze({ gravity: 9.81, length: 1, initialAngle: 2 });

export function build() {
    const model = createModel('Benchmark: pendulum at large amplitude');
    const bob = model.node('Pendulum', { type: 'Pendulum', color: '#5d7885', shape: 'sphere', states: [
        ['angle', 'Angle', constants.initialAngle, 'rad'],
        ['angularVelocity', 'Angular velocity', 0, 'rad/s']
    ] });
    model.sourceTerm(bob, 'angle', 'angularVelocity', { angularVelocity: state(bob, 'angularVelocity') });
    model.sourceTerm(bob, 'angularVelocity', quotient(negate(product('gravity', ['Sin', 'angle'])), 'length'), {
        gravity: parameter('Gravity', constants.gravity, 'm/s²'), angle: state(bob, 'angle'), length: parameter('Length', constants.length, 'm')
    });
    return { document: model.document({ runConfiguration: { name: 'Benchmark', globalTimeStep: 2 ** -10, outputInterval: 2 ** -4 } }), ids: [bob.stateIds.angle, bob.stateIds.angularVelocity] };
}

export const models = { pendulum: () => build().document };

export const reference = (times) => pendulumMotion(constants, times);

const energy = ([angle, angularVelocity]) => 0.5 * constants.length ** 2 * angularVelocity ** 2 - constants.gravity * constants.length * Math.cos(angle);

export const convergenceCase = { title: 'Pendulum (θ0 = 2 rad)', modelPath, stateIds: () => build().ids, reference, unit: 'rad, rad/s' };


const cartesianKey = (variant) => ({ dormandPrince54: 'Adaptive', rodas5p: 'Stiff', rungeKutta4: 'RungeKutta4', bdf: 'Bdf' })[variant.method];

// The Cartesian pendulum example under each method: its angle and angular velocity against the exact solution, its constraints and its
// rod's force; and against OpenModelica.
async function evaluateCartesian({ engine, config, add }) {
    const rows = [];
    const settings = config.cartesian;
    const document = await loadModel(cartesianPath);
    const bob = document.nodes.find((node) => node.name === 'Bob');
    const ids = ['x', 'y', 'vx', 'vy', 'tension'].map((symbol) => bob.states.find((state) => state.symbol === symbol).id);
    const { gravity: g, length: L, initialAngle } = constants;
    const mass = 1;
    const angles = (samples) => {
        let previous = initialAngle;
        return samples.map(([x, y, vx, vy]) => {
            let angle = Math.atan2(x, -y);
            while (angle - previous > Math.PI) angle -= 2 * Math.PI;
            while (previous - angle > Math.PI) angle += 2 * Math.PI;
            previous = angle;
            return [angle, (x * vy - y * vx) / (L * L)];
        });
    };
    const traces = {};
    for (const variant of settings.variants) {
        const run = engineRun(settings.run, variant.globalTimeStep ? { globalTimeStep: variant.globalTimeStep } : {});
        const { globalTimeStep: _step, ...method } = variant;
        const result = await engine.run(cartesianPath, method, run);
        const samples = trajectory(result, ids);
        const exact = reference(result.times);
        const motion = angles(samples);
        const errors = errorMetrics(motion, exact);
        const key = cartesianKey(variant);
        traces[key] = { times: result.times, samples, motion };
        const rod = Math.max(...samples.map(([x, y]) => Math.abs(x * x + y * y - L * L)));
        const along = Math.max(...samples.map(([x, y, vx, vy]) => Math.abs(x * vx + y * vy)));
        const force = Math.max(...samples.map((row, k) => Math.abs(row[4] - mass * g * (3 * Math.cos(exact[k][0]) - 2 * Math.cos(initialAngle)))));
        rows.push(resultRow({ caseName: 'Cartesian pendulum (index 3, reduced): angle and angular velocity against exact', model: 'cartesianPendulum', variant: method, run, errors, work: result.work, unit: 'rad, rad/s',
            note: `x² + y² − L² within ${rod.toExponential(1)} m², x vx + y vy within ${along.toExponential(1)} m²/s, the rod's force within ${force.toExponential(1)} N of m g (3 cos θ − 2 cos θ0)` }));
        add(`cartesianRelativeError${key}`, errors.relativeError, `Cartesian pendulum: its angle and angular velocity against the exact solution, largest error relative to range, ${result.integration?.method ?? variant.method}`);
        add(`cartesianRod${key}`, rod, `Cartesian pendulum: x² + y² − L² at any sample (m²), ${variant.method}`);
        add(`cartesianAlong${key}`, along, `Cartesian pendulum: x vx + y vy, the speed along the rod times its length, at any sample (m²/s), ${variant.method}`);
        add(`cartesianForce${key}`, force / (mass * g), `Cartesian pendulum: the rod's found force against m g (3 cos θ − 2 cos θ0) along the exact motion, relative to m g, ${variant.method}`);
    }
    const openModelicaPath = join(directory, 'openModelica.json');
    const plots = [];
    if (existsSync(openModelicaPath)) {
        const openModelica = JSON.parse(readFileSync(openModelicaPath, 'utf8'));
        const exact = reference(openModelica.times);
        const omMotion = angles(openModelica.states);
        add('openModelicaCartesianExact', errorMetrics(omMotion, exact).relativeError, `OpenModelica (${openModelica.provenance.openModelica}, IDA at ${openModelica.tolerance}, its own index reduction) on the Cartesian pendulum against the exact solution, angle and angular velocity, largest error relative to range`);
        const ours = traces.Adaptive;
        const stride = Math.round(openModelica.times[1] / (ours.times[1] - ours.times[0]));
        const picked = openModelica.times.map((_t, k) => ours.samples[k * stride]);
        if (openModelica.times.some((t, k) => Math.abs(ours.times[k * stride] - t) > 1e-9)) throw new Error('mechanical/pendulum: OpenModelica\'s samples are not at the run\'s.');
        const difference = errorMetrics(picked, openModelica.states);
        rows.push({ ...resultRow({ caseName: 'Cartesian pendulum: Konjugate (Adaptive) against OpenModelica', model: 'cartesianPendulum', variant: settings.variants[0], errors: difference, unit: 'm, m/s, N' }), note: 'x, y, vx, vy and the rod\'s force; OpenModelica\'s own index reduction, IDA at 1e-12' });
        add('openModelicaCartesianAdaptive', difference.relativeError, 'Cartesian pendulum: Konjugate (Adaptive) against OpenModelica, x, y, vx, vy and the rod\'s force, largest difference relative to range');
        plots.push(linePlot({
            id: 'cartesianPendulumAngleError', title: 'Cartesian pendulum: error in the angle', subtitle: 'Konjugate (index reduced, projected) and OpenModelica against the exact solution', xLabel: 'Time (s)', yLabel: '|θ − θ exact| (rad)', logY: true,
            series: [
                series('OpenModelica, IDA 1e-12', 'reference', openModelica.times, omMotion.map((row, k) => Math.max(Math.abs(row[0] - exact[k][0]), 1e-16))),
                ...Object.entries(traces).map(([key, trace]) => {
                    const exactHere = reference(trace.times);
                    return series(`Konjugate, ${key}`, { Adaptive: 'dormandPrince54', Stiff: 'rodas5p', RungeKutta4: 'rungeKutta4', Bdf: 'bdf' }[key], trace.times, trace.motion.map((row, k) => Math.max(Math.abs(row[0] - exactHere[k][0]), 1e-16)));
                })
            ]
        }));
    }
    return { rows, plots };
}

export async function evaluate({ engine, config }) {
    const { add, checks } = createChecks(config.thresholds);
    const { rows, plots } = await evaluateConservative({
        engine, config, add, modelPath, modelName: 'pendulum', stateIds: build().ids, reference, energy,
        energyScale: energy([constants.initialAngle, 0]) + constants.gravity * constants.length, title: 'Pendulum', unit: 'rad, rad/s', plotPrefix: 'pendulum',
        plotUnits: { stateName: 'angle', stateAxis: 'Angle (rad)', energyScaleName: '(E(0) + g L)' }
    });
    const data = referenceData(directory);
    add('referenceAgreementElliptic', data ? referenceAgreement(reference(data.cases.elliptic.times), data.cases.elliptic.states) : NaN,
        'This reference against scipy.special.ellipj (reference.json), largest difference relative to each column\'s magnitude');
    add('referenceAgreementSolveIvp', data ? referenceAgreement(reference(data.cases.solveIvp.times), data.cases.solveIvp.states) : NaN,
        'This reference against SciPy solve_ivp, DOP853 at rtol = atol = 1e-12 (reference.json), relative to each column\'s magnitude: a numerical check, not an exact one');
    const cartesian = await evaluateCartesian({ engine, config, add });
    rows.push(...cartesian.rows);
    plots.push(...cartesian.plots);
    return { rows, checks, plots, notes: ['The Cartesian pendulum is the same motion written in x and y with its rod a condition (examples/cartesianPendulum.kjt): index 3, which Konjugate differentiates and keeps by projection at every accepted step, and OpenModelica reduces with its own dummy derivatives.', `Period at θ0 = ${constants.initialAngle} rad: ${pendulumPeriod(constants).toFixed(6)} s (small-angle formula: ${(2 * Math.PI / Math.sqrt(constants.gravity / constants.length)).toFixed(6)} s).`] };
}
