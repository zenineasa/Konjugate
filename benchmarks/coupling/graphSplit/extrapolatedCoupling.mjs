/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The extrapolated-coupling study (docs/proposals/integrators.md, Extrapolated coupling: the study): whether reading other nodes linearly
// extrapolated over the global step, instead of held at the step's start, is worth building as a node-by-node option. Not part of the
// accuracy suite and not a product feature: it measures a prototype (coSimulation.mjs), checked first against the engine.
//
//   npm run benchmark:extrapolatedCoupling [-- --engine <path> --json <file>]
//
// It measures, against the exact solution, held (the engine's snapshot) and extrapolated coupling node by node and Runge–Kutta 4 on the
// whole model, on
//   - graphSplit as committed: three damped masses, coupling springs of 2 N/m;
//   - a stiffly coupled variant: coupling springs of 200 N/m, each with a damper of 20 N s/m beside it (problem.mjs, stiffCoupling);
//   - an undamped variant, graphSplit without its dampers to the ground, whose nodes can be integrated with Verlet, where extrapolation
//     makes node by node second order throughout, and its energy over long runs;
//   - the quarter-car co-simulation example (examples/papers/quarterCarCoSimulation.kjt, Sadjina et al. 2017), whose two simulators
//     exchange the chassis speed and the suspension force as Updates;
// the error and its order in the global step H, the coupling error alone (against the one-node model at the same small step), the
// work to reach an error, and the first step at which each scheme grows without end, from the spectral radius of the map one global step
// applies (all three problems are linear).

import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { affineSolution } from '../../lib/linearAlgebra.mjs';
import { createEngine, repositoryRoot, resolveEngineExecutable, sampleTimes, trajectory } from '../../lib/engine.mjs';
import { errorMetrics, observedOrder } from '../../lib/metrics.mjs';
import { encodeProjectFile } from '../../../src/projectFile.mjs';
import { buildMonolithic, buildSplit, constants, initialState, monolithicPath, neighbours, reference, splitPath, stiffCoupling, systemMatrix } from './problem.mjs';
import { firstInstability, rungeKutta4, rungeKutta4Matrix, runCoSimulation, spectralRadius, stepMatrix } from './coSimulation.mjs';

const option = (name) => { const index = process.argv.indexOf(name); return index === -1 ? null : process.argv[index + 1]; };
const weak = { stiffness: constants.couplingStiffness, damping: 0 };
const undamped = { stiffness: constants.couplingStiffness, damping: 0, groundDamping: false };
const variants = { committed: weak, stiff: stiffCoupling, undamped };

// graphSplit node by node: node i reads its neighbours' displacement and speed (signals 2j and 2j + 1).
function graphModel(coupling, { substeps, integration = 'explicit' }) {
    const perNode = Array.isArray(substeps) ? substeps : constants.masses.map(() => substeps);
    return {
        nodes: constants.masses.map((properties, index) => ({
            initial: [properties.initialDisplacement, 0], substeps: perNode[index], integration, reads: neighbours(index).flatMap((other) => [2 * other, 2 * other + 1]),
            rate(x, inputs, state) {
                let force = -properties.groundStiffness * x[0] - (coupling.groundDamping === false ? 0 : properties.damping * x[1]);
                for (let read = 0; read < inputs.length; read += 2) force += coupling.stiffness * (inputs[read] - x[0]) + coupling.damping * (inputs[read + 1] - x[1]);
                const acceleration = force / properties.mass;
                if (state === undefined) return [x[1], acceleration];
                return state === 0 ? x[1] : acceleration;
            }
        })),
        signals: constants.masses.flatMap((_properties, index) => [{ node: index, value: (x) => x[0] }, { node: index, value: (x) => x[1] }])
    };
}
// The one-node model, explicit Euler at H / n: what the split model would give with no coupling error.
function monolithicModel(coupling, substeps) {
    const matrix = systemMatrix(coupling);
    return { nodes: [{ initial: initialState(), substeps, integration: 'explicit', reads: [], rate: (y) => matrix.map((row) => row.reduce((sum, value, column) => sum + value * y[column], 0)) }], signals: [] };
}
const linearRate = (matrix, forcing = matrix.map(() => 0)) => (y) => matrix.map((row, index) => row.reduce((sum, value, column) => sum + value * y[column], forcing[index]));

// The quarter car as the example draws it: S1 the chassis (z, v), reading the force; S2 the suspension and wheel (zc, zw, vw), reading
// the speed u. At each step's end u takes S1's new speed and the force is worked out from S2's new states and the u of the step's start,
// as the engine evaluates Updates.
const car = { mc: 400, mw: 40, kc: 15000, kw: 150000, dc: 1000, road: 0.1 };
// forceFromNewSpeed: work the force out from the new u instead, removing the Updates' one-step lag (not what the engine does).
function quarterCarModel({ road = car.road, chassisSubsteps = 1, wheelSubsteps = 10, forceFromNewSpeed = false } = {}) {
    return {
        nodes: [
            { initial: [0, 0], substeps: chassisSubsteps, integration: 'explicit', reads: [1], rate: (x, [force]) => [x[1], -force / car.mc] },
            { initial: [0, 0, 0], substeps: wheelSubsteps, integration: 'explicit', reads: [0], rate: (x, [u]) => [u, x[2], (car.kw * (road - x[1]) + car.kc * (x[0] - x[1]) + car.dc * (u - x[2])) / car.mw] }
        ],
        signals: [{ node: 0, value: (x) => x[1] }, { node: 1, value: (x, next, before) => car.kc * (x[0] - x[1]) + car.dc * ((forceFromNewSpeed ? next[0] : before[0]) - x[2]) }],
        signalsInitial: [0, 0]
    };
}
const carMatrix = [[0, 1, 0, 0], [-car.kc / car.mc, -car.dc / car.mc, car.kc / car.mc, car.dc / car.mc], [0, 0, 0, 1], [car.kc / car.mw, car.dc / car.mw, -(car.kc + car.kw) / car.mw, -car.dc / car.mw]];
const carForcing = [0, 0, 0, car.kw * car.road / car.mw];
const carPower = ([zc, vc, zw, vw]) => vc * (car.kc * (zc - zw) + car.dc * (vc - vw));
// The undamped variant's energy: the masses' motion, the springs to the ground and the coupling springs.
const energyOf = (y) => constants.masses.reduce((sum, properties, index) => sum + 0.5 * properties.mass * y[2 * index + 1] ** 2 + 0.5 * properties.groundStiffness * y[2 * index] ** 2, 0)
    + 0.5 * constants.couplingStiffness * ((y[0] - y[2]) ** 2 + (y[2] - y[4]) ** 2);

const run = { targetTime: 16, outputInterval: 0.125 };
const steps = [2 ** -4, 2 ** -5, 2 ** -6, 2 ** -7, 2 ** -8];
const stiffSteps = [2 ** -5, 2 ** -6, 2 ** -7, 2 ** -8, 2 ** -9];
const exponential = (value) => value.toExponential(2);
const lines = [];
const print = (line = '') => { lines.push(line); console.log(line); };
const table = (header, rows) => { print(`| ${header.join(' | ')} |`); print(`| ${header.map(() => '---').join(' | ')} |`); rows.forEach((row) => print(`| ${row.join(' | ')} |`)); print(); };
const results = {};

// 1. The prototype, held, is the engine; its Runge–Kutta 4 is the engine's.
const work = mkdtempSync(join(tmpdir(), 'konjugate-extrapolated-'));
try {
    const engine = createEngine(resolveEngineExecutable(option('--engine')), work);
    const stiffPaths = {};
    for (const [name, build] of [['split', buildSplit], ['monolithic', buildMonolithic]]) {
        stiffPaths[name] = join(work, `stiff-${name}.kjt`);
        writeFileSync(stiffPaths[name], await encodeProjectFile(`${JSON.stringify(build(stiffCoupling).document, null, 4)}\n`));
    }
    const validation = [];
    for (const [variant, path, ids] of [['committed', splitPath, buildSplit().ids], ['stiff', stiffPaths.split, buildSplit(stiffCoupling).ids]]) {
        for (const [H, substeps, integration] of [[2 ** -5, 1, 'explicit'], [2 ** -5, 4, 'explicit'], [2 ** -6, 16, 'explicit'], [2 ** -6, 8, 'semiImplicit']]) {
            const engineRun = trajectory(await engine.run(path, { integration, substeps }, { globalTimeStep: H, ...run }), ids);
            const prototype = runCoSimulation(graphModel(variants[variant], { substeps, integration }), { H, ...run, coupling: 'held' }).map((row) => row.slice(0, 6));
            validation.push([`graphSplit ${variant}, ${integration}, H = 2^${Math.log2(H)}, n = ${substeps}`, exponential(errorMetrics(prototype, engineRun).maxAbsError)]);
        }
        const rungeKutta = trajectory(await engine.run(path, { method: 'rungeKutta4' }, { globalTimeStep: 2 ** -6, ...run }), ids);
        validation.push([`graphSplit ${variant}, Runge–Kutta 4 (engine on the three-node model), H = 2^-6`, exponential(errorMetrics(rungeKutta4(linearRate(systemMatrix(variants[variant])), initialState(), { H: 2 ** -6, ...run }), rungeKutta).maxAbsError)]);
    }
    const undampedPath = join(work, 'undamped-split.kjt');
    writeFileSync(undampedPath, await encodeProjectFile(`${JSON.stringify(buildSplit(undamped).document, null, 4)}\n`));
    for (const [H, substeps] of [[2 ** -5, 1], [2 ** -5, 4], [2 ** -6, 16]]) {
        const engineRun = trajectory(await engine.run(undampedPath, { integration: 'verlet', substeps }, { globalTimeStep: H, ...run }), buildSplit(undamped).ids);
        const prototype = runCoSimulation(graphModel(undamped, { substeps, integration: 'verlet' }), { H, ...run, coupling: 'held' }).map((row) => row.slice(0, 6));
        validation.push([`graphSplit undamped, verlet, H = 2^${Math.log2(H)}, n = ${substeps}`, exponential(errorMetrics(prototype, engineRun).maxAbsError)]);
    }
    const longVerlet = trajectory(await engine.run(undampedPath, { integration: 'verlet', substeps: 1 }, { globalTimeStep: 2 ** -5, targetTime: 1000, outputInterval: 100 }), buildSplit(undamped).ids);
    results.engineVerletEnergy = longVerlet.map((row) => energyOf(row) / energyOf(initialState()));
    const carRun = trajectory(await engine.run(join(repositoryRoot, 'examples/papers/quarterCarCoSimulation.kjt'), {}, { globalTimeStep: 0.001, targetTime: 4, outputInterval: 0.001 }), [2, 3, 7, 8, 9, 5, 6]);
    const carPrototype = runCoSimulation(quarterCarModel(), { H: 0.001, targetTime: 4, outputInterval: 0.001, coupling: 'held' });
    validation.push(['quarter car as committed, H = 1 ms, 4 s (states in m, m/s; force in N)', exponential(errorMetrics(carPrototype, carRun).maxAbsError)]);
    print('## Validation: the prototype held against the engine');
    print();
    table(['Run', 'Largest difference'], validation);
    results.validation = validation;
} finally {
    rmSync(work, { recursive: true, force: true });
}

// 2. Error against the exact solution, and the work it costs.
for (const [variant, coupling, Hs] of [['committed', weak, steps], ['stiff', stiffCoupling, stiffSteps]]) {
    const exact = reference(sampleTimes(run.targetTime, run.outputInterval), coupling);
    const error = (samples) => errorMetrics(samples.map((row) => row.slice(0, 6)), exact).relativeError;
    const columns = [];
    for (const substeps of [4, 16, 256]) {
        for (const scheme of ['held', 'extrapolated']) {
            columns.push({ label: `${scheme}, n = ${substeps}`, errors: Hs.map((H) => error(runCoSimulation(graphModel(coupling, { substeps }), { H, ...run, coupling: scheme }))) });
        }
    }
    columns.push({ label: 'Runge–Kutta 4, whole model', errors: Hs.map((H) => error(rungeKutta4(linearRate(systemMatrix(coupling)), initialState(), { H, ...run }))) });
    print(`## graphSplit ${variant}: error against the exact solution (relative to range), and its order`);
    print();
    table(['Scheme', ...Hs.map((H) => `H = 2^${Math.log2(H)}`), 'Order (finest halving)'], columns.map(({ label, errors }) => [label, ...errors.map(exponential), observedOrder(Hs, errors).finest.toFixed(2)]));

    // The coupling error alone: the split model against the one-node model at the same small step H / n.
    const couplingRows = [];
    for (const substeps of [4, 16, 256]) {
        for (const scheme of ['held', 'extrapolated']) {
            const errors = Hs.map((H) => {
                const split = runCoSimulation(graphModel(coupling, { substeps }), { H, ...run, coupling: scheme }).map((row) => row.slice(0, 6));
                const one = runCoSimulation(monolithicModel(coupling, substeps), { H, ...run, coupling: 'held' });
                return errorMetrics(split, one).relativeError;
            });
            couplingRows.push([`${scheme}, n = ${substeps}`, ...errors.map(exponential), observedOrder(Hs, errors).finest.toFixed(2)]);
        }
    }
    print(`## graphSplit ${variant}: the coupling error alone (against one node at H / n), and its order`);
    print();
    table(['Scheme', ...Hs.map((H) => `H = 2^${Math.log2(H)}`), 'Order (finest halving)'], couplingRows);

    // Work to reach an error: the fewest node evaluations per simulated second (each node's rates once) over H = 2^-3 ... 2^-10 and,
    // node by node, n = 1 ... 1024 substeps; and the synchronisations per second that choice takes.
    const grid = Array.from({ length: 8 }, (_unused, index) => 2 ** -(3 + index));
    const candidates = { held: [], extrapolated: [], rungeKutta4: [] };
    for (const H of grid) {
        for (let substeps = 1; substeps <= 1024; substeps *= 2) {
            for (const scheme of ['held', 'extrapolated']) {
                const value = error(runCoSimulation(graphModel(coupling, { substeps }), { H, ...run, coupling: scheme }));
                candidates[scheme].push({ error: value, evaluations: 3 * substeps / H, synchronisations: 1 / H, H, substeps });
            }
        }
        candidates.rungeKutta4.push({ error: error(rungeKutta4(linearRate(systemMatrix(coupling)), initialState(), { H, ...run })), evaluations: 4 * 3 / H, synchronisations: 4 / H, H });
    }
    const cheapest = (scheme, target) => candidates[scheme].filter((candidate) => candidate.error <= target).sort((a, b) => a.evaluations - b.evaluations)[0];
    const describe = (choice) => (choice ? `${Math.round(choice.evaluations).toLocaleString('en')} (H = 2^${Math.log2(choice.H)}${choice.substeps ? `, n = ${choice.substeps}` : ''})` : 'not reached');
    print(`## graphSplit ${variant}: node evaluations per simulated second to reach an error`);
    print();
    table(['Error at most', 'Held', 'Extrapolated', 'Runge–Kutta 4, whole model'], [1e-1, 1e-2, 1e-3, 1e-4].map((target) => [exponential(target), describe(cheapest('held', target)), describe(cheapest('extrapolated', target)), describe(cheapest('rungeKutta4', target))]));
}

// 2b. Verlet nodes on the undamped variant: the error, the work, and the energy over long runs.
{
    const Hs = [2 ** -3, 2 ** -4, 2 ** -5, 2 ** -6, 2 ** -7, 2 ** -8];
    const exact = reference(sampleTimes(run.targetTime, run.outputInterval), undamped);
    const error = (samples) => errorMetrics(samples.map((row) => row.slice(0, 6)), exact).relativeError;
    const rows = [];
    for (const substeps of [1, 16]) {
        for (const scheme of ['held', 'extrapolated']) {
            const errors = Hs.map((H) => error(runCoSimulation(graphModel(undamped, { substeps, integration: 'verlet' }), { H, ...run, coupling: scheme })));
            rows.push([`Verlet, ${scheme}, n = ${substeps}`, ...errors.map(exponential), observedOrder(Hs, errors).finest.toFixed(2)]);
        }
    }
    const rungeKuttaErrors = Hs.map((H) => error(rungeKutta4(linearRate(systemMatrix(undamped)), initialState(), { H, ...run })));
    rows.push(['Runge–Kutta 4, whole model', ...rungeKuttaErrors.map(exponential), observedOrder(Hs, rungeKuttaErrors).finest.toFixed(2)]);
    print('## graphSplit undamped, Verlet nodes: error against the exact solution (relative to range), and its order');
    print();
    table(['Scheme', ...Hs.map((H) => `H = 2^${Math.log2(H)}`), 'Order (finest halving)'], rows);

    // Work: a Verlet substep evaluates each node's rates about once (the speeds' at its middle; the positions' at its end serve the next).
    const grid = Array.from({ length: 9 }, (_unused, index) => 2 ** -(3 + index));
    const candidates = { held: [], extrapolated: [], rungeKutta4: [] };
    for (const H of grid) {
        for (let substeps = 1; substeps <= 64; substeps *= 2) {
            for (const scheme of ['held', 'extrapolated']) candidates[scheme].push({ error: error(runCoSimulation(graphModel(undamped, { substeps, integration: 'verlet' }), { H, ...run, coupling: scheme })), evaluations: 3 * substeps / H, H, substeps });
        }
        candidates.rungeKutta4.push({ error: error(rungeKutta4(linearRate(systemMatrix(undamped)), initialState(), { H, ...run })), evaluations: 12 / H, H });
    }
    const cheapest = (scheme, target) => candidates[scheme].filter((candidate) => candidate.error <= target).sort((a, b) => a.evaluations - b.evaluations)[0];
    const describe = (choice) => (choice ? `${Math.round(choice.evaluations).toLocaleString('en')} (H = 2^${Math.log2(choice.H)}${choice.substeps ? `, n = ${choice.substeps}` : ''})` : 'not reached');
    print('## graphSplit undamped, Verlet nodes: node evaluations per simulated second to reach an error');
    print();
    table(['Error at most', 'Held', 'Extrapolated', 'Runge–Kutta 4, whole model'], [1e-1, 1e-2, 1e-3, 1e-4].map((target) => [exponential(target), describe(cheapest('held', target)), describe(cheapest('extrapolated', target)), describe(cheapest('rungeKutta4', target))]));

    const energyRows = [];
    const initialEnergy = energyOf(initialState());
    for (const H of [2 ** -3, 2 ** -5]) {
        for (const targetTime of [100, 1000, 10000]) {
            const ratio = (samples) => (energyOf(samples.at(-1).slice(0, 6)) / initialEnergy).toPrecision(4);
            energyRows.push([`2^${Math.log2(H)}`, `${targetTime} s`,
                ...['held', 'extrapolated'].map((scheme) => ratio(runCoSimulation(graphModel(undamped, { substeps: 1, integration: 'verlet' }), { H, targetTime, outputInterval: targetTime, coupling: scheme }))),
                ratio(rungeKutta4(linearRate(systemMatrix(undamped)), initialState(), { H, targetTime, outputInterval: targetTime }))]);
        }
        energyRows.push([`2^${Math.log2(H)}`, 'growth a step (spectral radius − 1)',
            ...['held', 'extrapolated'].map((scheme) => exponential(spectralRadius(stepMatrix(graphModel(undamped, { substeps: 1, integration: 'verlet' }), H, scheme)) - 1)),
            exponential(spectralRadius(rungeKutta4Matrix(systemMatrix(undamped), H)) - 1)]);
    }
    print('## graphSplit undamped, Verlet nodes with one substep: energy over its initial value');
    print();
    table(['H', 'After', 'Held', 'Extrapolated', 'Runge–Kutta 4, whole model'], energyRows);
    print(`The engine itself, Verlet held, H = 2^-5, one substep: energy over its initial value every 100 s to 1,000 s: ${results.engineVerletEnergy.map((value) => value.toPrecision(4)).join(', ')}.`);
    print();
}

// 3. Multi-rate: one node takes many substeps, the others one.
{
    const exact = reference(sampleTimes(run.targetTime, run.outputInterval));
    const rows = [];
    for (const substeps of [[1, 16, 1], [16, 1, 16], [1, 256, 1], [16, 16, 16]]) {
        for (const scheme of ['held', 'extrapolated']) {
            rows.push([`${scheme}, n = ${substeps.join(', ')}`, ...steps.map((H) => exponential(errorMetrics(runCoSimulation(graphModel(weak, { substeps }), { H, ...run, coupling: scheme }).map((row) => row.slice(0, 6)), exact).relativeError))]);
        }
    }
    print('## graphSplit committed, multi-rate: error against the exact solution with different substeps per node');
    print();
    table(['Scheme, substeps per node', ...steps.map((H) => `H = 2^${Math.log2(H)}`)], rows);
}

// 4. Stability: the first global step at which some mode grows, each node's own substep kept at most 2^-11 s so only the coupling
// limits it.
{
    const resolved = (H) => Math.max(1, Math.ceil(H * 2048));
    const rows = [];
    const cases = [
        ['graphSplit committed (springs 2 N/m)', weak],
        ['graphSplit stiff (springs 200 N/m, dampers 20 N s/m)', stiffCoupling],
        ['stiff dampers alone (20 N s/m)', { stiffness: 0, damping: 20 }],
        ['stiff springs alone (200 N/m)', { stiffness: 200, damping: 0 }]
    ];
    const describe = ({ stableBelow, stableAgain }) => (stableBelow === Infinity ? 'stable at every step to 4 s' : `${stableBelow.toPrecision(3)} s${stableAgain ? `, stable again from ${stableAgain.toPrecision(2)} s` : ''}`);
    for (const [label, coupling] of cases) {
        const limits = ['held', 'extrapolated'].map((scheme) => firstInstability((H) => spectralRadius(stepMatrix(graphModel(coupling, { substeps: resolved(H) }), H, scheme)) < 1, { low: 2 ** -10, high: 4 }));
        const rungeKutta = firstInstability((H) => spectralRadius(rungeKutta4Matrix(systemMatrix(coupling), H)) < 1, { low: 2 ** -10, high: 4 });
        rows.push([label, ...limits.map(describe), describe(rungeKutta)]);
    }
    for (const [label, options] of [['quarter car as committed (S1 1 substep, S2 10)', {}], ['quarter car, S1 10 substeps', { chassisSubsteps: 10 }]]) {
        const limits = ['held', 'extrapolated'].map((scheme) => firstInstability((H) => spectralRadius(stepMatrix(quarterCarModel({ road: 0, ...options }), H, scheme, { exclude: [0] })) < 1, { low: 1e-4, high: 0.2, relativeWidth: 1e-4 }));
        const rungeKutta = firstInstability((H) => spectralRadius(rungeKutta4Matrix(carMatrix, H)) < 1, { low: 1e-4, high: 0.2, relativeWidth: 1e-4 });
        rows.push([label, ...limits.map(describe), describe(rungeKutta)]);
    }
    print('## The first global step at which a run grows without end');
    print();
    table(['Model', 'Held', 'Extrapolated', 'Runge–Kutta 4, whole model'], rows);
}

// 5. The quarter car: the power the chassis passes to the suspension, its mean error over 4 s against the one model's exact solution
// (the example's measure: 0.121, 1.23 and 14.5 W held at 0.1, 1 and 10 ms), and the largest error in the states; then with both
// simulators taking substeps of 1 µs, so that what is left is the coupling's error alone.
{
    const rows = [];
    for (const H of [1e-4, 1e-3, 1e-2]) {
        const times = sampleTimes(4, H);
        const exact = affineSolution(carMatrix, carForcing, [0, 0, 0, 0], times);
        const power = exact.map(carPower);
        const meanPowerError = (values) => values.reduce((sum, value, index) => sum + Math.abs(value - power[index]), 0) / values.length;
        const stateError = (samples) => Math.max(...samples.map((row, index) => Math.max(...row.map((value, state) => Math.abs(value - exact[index][state])))));
        const row = [`${H * 1000} ms`];
        const resolved = { chassisSubsteps: Math.round(H / 1e-6), wheelSubsteps: Math.round(H / 1e-6) };
        const unlagged = { ...resolved, forceFromNewSpeed: true };
        for (const [options, scheme] of [[{}, 'held'], [{}, 'extrapolated'], [{ chassisSubsteps: 10 }, 'extrapolated'], [resolved, 'held'], [resolved, 'extrapolated'], [unlagged, 'held'], [unlagged, 'extrapolated']]) {
            const samples = runCoSimulation(quarterCarModel(options), { H, targetTime: 4, outputInterval: H, coupling: scheme });
            row.push(`${meanPowerError(samples.map((sample) => sample[1] * sample[6])).toPrecision(3)} W, ${exponential(stateError(samples.map((sample) => [sample[0], sample[1], sample[3], sample[4]])))}`);
        }
        const whole = rungeKutta4(linearRate(carMatrix, carForcing), [0, 0, 0, 0], { H, targetTime: 4, outputInterval: H });
        row.push(`${exponential(meanPowerError(whole.map(carPower)))} W, ${exponential(stateError(whole))}`);
        rows.push(row);
    }
    print('## Quarter car: mean error in the power the chassis passes to the suspension, and the largest error in a state (m, m/s)');
    print();
    table(['Macro step', 'Held (as committed)', 'Extrapolated', 'Extrapolated, S1 10 substeps', 'Held, both substeps 1 µs', 'Extrapolated, both substeps 1 µs', 'Held, 1 µs, no Update lag', 'Extrapolated, 1 µs, no Update lag', 'Runge–Kutta 4, one model'], rows);
}

const json = option('--json');
if (json) writeFileSync(json, `${JSON.stringify({ lines }, null, 2)}\n`);
