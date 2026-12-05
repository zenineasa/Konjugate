/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Tuning's gradients (docs/proposals/tuningGradients.md), on the cases the proposal measured: the DC motor example with its voltage held
// at 12 V, tuned so that its speed holds 20 rad/s with little current.
//   - no simulation runs outside a parameter's bounds and no value outside them is reported (SLSQP on four parameters reported a torque
//     constant of 2.0002 with a maximum of 2, because the best trial was a difference probe);
//   - the trial limit counts every simulation, the gradient's probes included (MMA on six parameters with a limit of 300 ran 3,901), so the
//     limit, the estimate and the progress, which count the engine's simulations, are true;
//   - with the runs' forward sensitivities a gradient search takes one simulation a step: SLSQP fitted four of the motor's parameters in 131
//     simulations and six in 298 (stopped at the limit), where BOBYQA took 123 and 293.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/tuningGradients.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fitWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };

// The motor's parameters in the order the proposal tunes them, with the bounds it gave: winding resistance, winding inductance, the torque
// constant as the motor term and as the generator term read it (each bounded at 2), bearing friction, rotor inertia.
const motorBounds = { 201: [0.5, 8], 202: [0.001, 0.1], 203: [0.05, 2], 204: [0.05, 2], 205: [0.001, 0.5], 206: [0.005, 0.5] };
const motorOrder = [201, 202, 203, 204, 205, 206];
const motor = JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', 'dataSources', 'dcMotor.kjt'))));
const motorProject = (count, method = null) => {
    const project = structuredClone(motor);
    if (method) project.runConfigurations.find((run) => run.id === project.activeRunConfigurationId).method = method;
    project.sharedParameters[0].mode = 'constant';
    project.sharedParameters[0].value = 12;
    const tuned = motorOrder.slice(0, count);
    for (const term of project.nodes[0].sourceTerms) for (const parameter of term.parameters) {
        delete parameter.tuning;
        if (tuned.includes(parameter.id)) parameter.tuning = { minimum: motorBounds[parameter.id][0], maximum: motorBounds[parameter.id][1] };
    }
    return JSON.stringify(project);
};
const objective = {
    expression: 'integral((speed - 20)^2) + integral(current^2)*0.001', direction: 'minimise', targetTime: 2, timeStep: 0.001,
    variables: [{ name: 'speed', kind: 'state', id: 3 }, { name: 'current', kind: 'state', id: 2 }]
};

const fit = async (count, backend, maxIterations, method = null) => {
    const events = [];
    const { report } = await fitWithEngine(motorProject(count, method), '', { backend, maxIterations, objective }, { ...engineOptions, onProgress: (event) => events.push(event) });
    const ids = events[0].parameterIds.map(Number);
    const label = `Motor, ${count} parameters, ${backend}${method ? `, ${method}` : ''}`;
    for (const event of events) event.parameterValues.forEach((value, index) => {
        const [minimum, maximum] = motorBounds[ids[index]];
        assert.ok(value >= minimum && value <= maximum, `${label}: simulation ${event.iteration} ran parameter ${ids[index]} at ${value}, outside ${minimum} to ${maximum}.`);
    });
    for (const { parameterId, value } of report.finalParameters) {
        const [minimum, maximum] = motorBounds[Number(parameterId)];
        assert.ok(value >= minimum && value <= maximum, `${label}: reported parameter ${parameterId} as ${value}, outside ${minimum} to ${maximum}.`);
    }
    // The starting values, then at most the limit; every simulation is one progress event and one evaluation in the report.
    assert.ok(events.length <= maxIterations + 1, `${label}: ran ${events.length} simulations with a limit of ${maxIterations}.`);
    assert.equal(report.evaluations, events.length, `${label}: the report counts ${report.evaluations} simulations, the progress ${events.length}.`);
    return { report, events, label };
};

// 1. The generator term's torque constant at its bound of 2: SLSQP reported 2.0002, a difference probe a step past it.
{
    const { report, events, label } = await fit(4, 'nlopt-slsqp', 300);
    const torque = report.finalParameters.find((entry) => Number(entry.parameterId) === 204).value;
    assert.equal(torque, 2, `${label}: the torque constant should sit on its bound of 2, got ${torque}.`);
    console.log(`${label}: torque constant ${torque} (was 2.0002), ${events.length} simulations, loss ${report.finalLoss.toPrecision(7)}.`);
}

// 2. The limit counts probes: MMA on six parameters with a limit of 300 ran 3,901 simulations.
{
    const { report, events, label } = await fit(6, 'nlopt-mma', 300);
    assert.equal(report.terminationReason, 'maxIterationsReached', `${label}: ${report.terminationReason}.`);
    console.log(`${label}, limit 300: ${events.length} simulations (was 3,901), stopped at the limit.`);
}

// 3. Exact gradients: one simulation a step, no probes, and the loss BOBYQA reaches.
for (const [count, bobyqaLoss] of [[4, 4.495711202538875], [6, 0.9433432927764477]]) {
    const { report, events, label } = await fit(count, 'nlopt-slsqp', 300);
    assert.equal(events.length, report.iterations.length + 1, `${label}: ${events.length} simulations for ${report.iterations.length} steps.`);
    assert.ok(events.length < 60, `${label}: ${events.length} simulations.`);
    assert.ok(report.finalLoss <= bobyqaLoss * (1 + 1e-6), `${label}: loss ${report.finalLoss}, BOBYQA reaches ${bobyqaLoss}.`);
    console.log(`${label}: ${events.length} simulations with exact gradients (was ${count === 4 ? 131 : 298}), loss ${report.finalLoss.toPrecision(7)}.`);
}

// The same under the whole-model methods: SLSQP on four parameters ran 124 to 147 simulations under Runge–Kutta 4, Dormand–Prince 5(4) and
// Tsit5, 125 and 138 under Rodas4 and Rodas5P, and 103 under BDF, where BOBYQA ran about 88.
for (const method of ['rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'bdf']) {
    const { report, events, label } = await fit(4, 'nlopt-slsqp', 300, method);
    assert.equal(events.length, report.iterations.length + 1, `${label}: ${events.length} simulations for ${report.iterations.length} steps.`);
    assert.ok(events.length < 40, `${label}: ${events.length} simulations.`);
    console.log(`${label}: ${events.length} simulations with exact gradients, loss ${report.finalLoss.toPrecision(7)}.`);
}

// 4. A limit smaller than one gradient: the starting values and one step still run, and nothing more.
{
    const { events, label } = await fit(6, 'nlopt-slsqp', 10);
    assert.ok(events.length <= 11, `${label}, limit 10: ${events.length} simulations.`);
    console.log(`${label}, limit 10: ${events.length} simulations.`);
}

// 5. Probes side by side on a model of several nodes (whose runs partition it, and so redirect stdout around METIS), differences asked
// for: every simulation's progress event still arrives, within the bounds, and the fit is the one the Tank Calibration guide describes.
{
    const project = await decodeProjectFile(await readFile(join(root, 'examples', 'tankCalibration.kjt')));
    const csv = await readFile(join(root, 'examples', 'tankCalibrationMeasured.csv'), 'utf8');
    const events = [];
    const { report } = await fitWithEngine(project, csv, { backend: 'nlopt-slsqp', maxIterations: 300, gradient: 'differences' }, { ...engineOptions, onProgress: (event) => events.push(event) });
    assert.ok(events.length > 2 * report.iterations.length, `Tank, SLSQP by differences: ${events.length} simulations for ${report.iterations.length} steps, so probes ran.`);
    assert.equal(events.length, report.evaluations, `Tank, SLSQP: ${events.length} progress events for ${report.evaluations} simulations.`);
    assert.ok(events.length <= 301, `Tank, SLSQP: ${events.length} simulations with a limit of 300.`);
    const capacitance = report.finalParameters.find((entry) => Number(entry.parameterId) === 20).value;
    assert.ok(Math.abs(capacitance / 209000 - 1) < 0.01, `Tank, SLSQP: capacitance ${capacitance}.`);
    console.log(`Tank, SLSQP: ${events.length} simulations, each reported, capacitance ${capacitance.toFixed(0)} J/K.`);
}

// 6. The automatic choice (recommendation 7): Tank Calibration's fit to its measurements by Levenberg–Marquardt with exact gradients, in a
// handful of simulations to BOBYQA's loss (BOBYQA takes 49), the report and the first progress event saying what searched and with which
// gradient, in codes the card says in words.
{
    const project = await decodeProjectFile(await readFile(join(root, 'examples', 'tankCalibration.kjt')));
    const csv = await readFile(join(root, 'examples', 'tankCalibrationMeasured.csv'), 'utf8');
    const events = [];
    const { report } = await fitWithEngine(project, csv, { backend: 'automatic', maxIterations: 300 }, { ...engineOptions, onProgress: (event) => events.push(event) });
    assert.equal(report.backend, 'konjugate-levenberg-marquardt');
    assert.equal(report.backendChoice, 'leastSquares');
    assert.equal(report.gradient, 'exact');
    assert.equal(events[0].backend, 'konjugate-levenberg-marquardt');
    assert.equal(events[0].gradient, 'exact');
    assert.ok(report.evaluations < 15, `Tank, automatic: ${report.evaluations} simulations.`);
    assert.ok(report.finalLoss <= 0.5725295560523179 * (1 + 1e-6), `Tank, automatic: loss ${report.finalLoss}.`);
    console.log(`Tank, automatic: Levenberg–Marquardt, ${report.evaluations} simulations (BOBYQA 49), loss ${report.finalLoss.toPrecision(9)}.`);
}

// 7. A limit passed to SLSQP as a constraint (recommendation 7) when its gradient is exact: the tank's final temperature maximised and its
// highest held to 340 K lands on the limit, inside it, in a few simulations, where the penalty searches settle short of it (COBYLA and BOBYQA,
// 339.97 K in 100 and more) or, with the penalty alone, past it (340.16 K, docs/proposals/parameterTuningObjectives.md).
{
    const project = await decodeProjectFile(await readFile(join(root, 'examples', 'tankCalibration.kjt')));
    const objective = { expression: 'final(tank)', direction: 'maximise', targetTime: 48 * 600, timeStep: 600, variables: [{ name: 'tank', kind: 'state', id: 2 }],
        constraints: [{ expression: 'max(tank)', relation: '<=', limit: 340 }] };
    const { report } = await fitWithEngine(project, '', { backend: 'automatic', maxIterations: 300, objective }, engineOptions);
    assert.equal(report.backend, 'nlopt-slsqp');
    assert.ok(report.finalLimits[0].reached <= 340 && report.finalLimits[0].reached > 339.99, `The limit holds, on it: ${report.finalLimits[0].reached} K.`);
    assert.ok(report.evaluations < 20, `${report.evaluations} simulations.`);
    console.log(`A 340 K limit as an SLSQP constraint: ${report.finalLimits[0].reached.toFixed(4)} K in ${report.evaluations} simulations.`);
}
