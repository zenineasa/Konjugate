/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Tuning's gradients through Updates (docs/proposals/tuningGradients.md, stage 4's last part): the update phase differentiated as it works
// the Updates out, each term along what it reads, a relationship's through its definitions. Checked with the engine's own gradient check
// (the gradient a fit would take, beside central differences of whole runs at the fit's step and half of it), at three points each, every
// component against the gradient's largest, as a gradient is judged, and each run's objective the same to the bit with sensitivities on:
//   - the PI-controlled room of the controller example, written in equations (examples/pidController/HeatedRoom.kjt, its Konjugate PI node
//     switched on): the command an Update worked out once a step and saturated by min and max, the setpoint one set by a relationship;
//     its heat loss, gain and integral time tuned; within 1e-5 under Euler node by node, Runge–Kutta 4, Dormand–Prince 5(4), Rodas4 and
//     BDF (BDF at a relative tolerance of 1e-11, where its own differences converge);
//   - the quarter car's co-simulation (examples/papers/quarterCarCoSimulation.kjt): Updates set by a relationship with two equations, read
//     a step later by the energy check; its suspension and tyre stiffness and its chassis mass tuned; within 1e-5 under Euler and BDF, and
//     under Runge–Kutta 4 and Dormand–Prince 5(4), which locate its damper's switch, within the 1e-4 the event jumps are checked to once
//     the step resolves it (16 Runge–Kutta 4 steps a global step, Dormand–Prince 5(4) at 1e-9): the jump is the continuous one, which the
//     discrete map approaches as the step shrinks (at the 1 ms step, Runge–Kutta 4 is 1.7e-4 away);
//   - Lorenz-96 (examples/papers/lorenz96Ring.kjt): forty Updates that settle within the step in dependency order, under Dormand–Prince
//     5(4), its forcing and a starting value tuned, within 1e-5; and a ring of two Updates that settle together, differenced, saying so,
//     and the same ring solved at once by Newton (numerics.settleRings "solve"), exact, linear and nonlinear, within 1e-6;
//   - and SLSQP fitting the room's three parameters with exact gradients, against every component differenced: fewer simulations, the
//     same loss.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/updateGradients.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { checkGradientWithEngine, fitWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };
const load = async (path) => JSON.parse(await decodeProjectFile(await readFile(join(root, path))));

function checkPoints(label, check, within) {
    assert.equal(check.kind, 'exact', `${label}: the gradient is ${check.kind} (${check.reason}).`);
    let compared = 0;
    for (const point of check.points) {
        assert.equal(point.unavailable, '', `${label}: no sensitivities at ${point.values}: ${point.unavailable}.`);
        assert.ok(Object.is(point.objective, point.plainObjective), `${label}: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
        const largest = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
        point.values.forEach((value, index) => {
            const fine = point.finerDifferences[index];
            assert.ok(Math.abs(point.differences[index] - fine) / largest < 1e-6, `${label}: the differences of parameter ${index} at ${point.values} have not converged.`);
            const error = Math.abs(point.gradient[index] - fine) / largest;
            assert.ok(error < within, `${label}: parameter ${index} at ${point.values}: exact ${point.gradient[index]}, differences ${fine} (${error.toExponential(2)}).`);
            compared += 1;
        });
    }
    return compared;
}

let compared = 0;
const lines = [];

// The PI-controlled room. In the order the fit tunes them: the heat loss, the gain, the integral time.
const room = async (method, tolerance) => {
    const project = await load('examples/pidController/HeatedRoom.kjt');
    project.nodes.find((node) => node.id === 30).enabled = true;
    if (method) project.runConfigurations[0].method = method;
    if (tolerance) project.runConfigurations[0].tolerance = { relative: tolerance, absolute: 1e-12 };
    const bounds = { 38: [50, 200], 43: [0.1, 2], 47: [100, 2000] };
    for (const node of project.nodes) for (const term of node.sourceTerms ?? []) for (const parameter of term.parameters ?? []) {
        if (bounds[parameter.id]) parameter.tuning = { minimum: bounds[parameter.id][0], maximum: bounds[parameter.id][1] };
    }
    return JSON.stringify(project);
};
const roomObjective = { expression: 'integral((room - 20)^2)', direction: 'minimise', targetTime: 3600, timeStep: 10, variables: [{ name: 'room', kind: 'state', id: 31 }] };
for (const [method, tolerance] of [[null, null], ['rungeKutta4', null], ['dormandPrince54', null], ['rodas4', null], ['bdf', 1e-11]]) {
    const check = await checkGradientWithEngine(await room(method, tolerance), '', { objective: roomObjective, points: [[120, 0.3, 900], [80, 1.2, 300]] }, engineOptions);
    compared += checkPoints(`PI room, ${method ?? 'Euler'}`, check, 1e-5);
}

// The quarter car. In the order the fit tunes them: the suspension stiffness, the tyre stiffness, the chassis mass (all shared).
const quarterCar = async (method, tolerance, steps) => {
    const project = await load('examples/papers/quarterCarCoSimulation.kjt');
    if (method) project.runConfigurations[0].method = method;
    if (steps) project.runConfigurations[0].stepsPerGlobalStep = steps;
    if (tolerance) project.runConfigurations[0].tolerance = { relative: tolerance, absolute: 1e-12 };
    const bounds = { 34: [5000, 30000], 37: [50000, 300000], 40: [200, 800] };
    for (const shared of project.sharedParameters) if (bounds[shared.id]) shared.tuning = { minimum: bounds[shared.id][0], maximum: bounds[shared.id][1] };
    return JSON.stringify(project);
};
const carObjective = { expression: 'integral(position^2) + final(energy)', direction: 'minimise', targetTime: 1, timeStep: 0.001,
    variables: [{ name: 'position', kind: 'state', id: 2 }, { name: 'energy', kind: 'state', id: 11 }] };
for (const [method, tolerance, steps, within] of [[null, null, null, 1e-5], ['bdf', 1e-11, null, 1e-5], ['rungeKutta4', null, 16, 1e-4], ['dormandPrince54', 1e-9, null, 1e-4]]) {
    const check = await checkGradientWithEngine(await quarterCar(method, tolerance, steps), '', { objective: carObjective, points: [[10000, 100000, 300], [25000, 250000, 600]] }, engineOptions);
    compared += checkPoints(`Quarter car, ${method ?? 'Euler'}`, check, within);
}

// Lorenz-96: forty Updates that settle within the step in dependency order (each site's copy of its left neighbour's value), under
// Dormand–Prince 5(4) at the example's tolerance; its forcing (shared) and site 1's starting value tuned.
{
    const project = await load('examples/papers/lorenz96Ring.kjt');
    const forcing = project.sharedParameters.find((shared) => shared.id === 322);
    forcing.mode = 'constant';
    forcing.tuning = { minimum: 4, maximum: 12 };
    project.nodes[0].states[0].tuning = { minimum: 7, maximum: 9 };
    const objective = { expression: 'final(x) + integral(y^2)', direction: 'minimise', targetTime: 0.5, timeStep: 0.01,
        variables: [{ name: 'x', kind: 'state', id: 2 }, { name: 'y', kind: 'state', id: project.nodes[5].states[0].id }] };
    const check = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: [[9, 6], [7.5, 11]] }, engineOptions);
    compared += checkPoints('Lorenz-96, settling Updates', check, 1e-5);
}

// A ring of Updates, two that read each other and settle together (a = b / 2 + c, b = a / 2): differenced, saying why.
{
    const term = (id, state, symbol, mathJson, bindings, parameters = []) => ({
        id, state: symbol, expression: symbol, setsValue: true, expressionModel: { latex: '', output: { stateId: state }, mathJson, bindings }, parameters
    });
    const project = {
        format: 'konjugate', version: 1, metadata: { projectName: 'Ring of Updates' },
        nodes: [{
            id: 1, name: 'Ring', updates: 'settle',
            states: [
                { id: 2, name: 'A', symbol: 'a', initialValue: 0, unit: '', kind: 'update' },
                { id: 3, name: 'B', symbol: 'b', initialValue: 0, unit: '', kind: 'update' },
                { id: 4, name: 'Level', symbol: 'level', initialValue: 1, unit: '', kind: 'rate' }
            ],
            sourceTerms: [
                term(10, 2, 'a', ['Add', ['Divide', 'b', 2], 'c'], [{ kind: 'state', nodeId: 1, stateId: 3, symbol: 'b' }, { kind: 'parameter', parameterId: 11, symbol: 'c' }],
                    [{ id: 11, name: 'C', symbol: 'c', value: 1, unit: '', mode: 'constant', tuning: { minimum: 0.5, maximum: 2 } }]),
                term(12, 3, 'b', ['Divide', 'a', 2], [{ kind: 'state', nodeId: 1, stateId: 2, symbol: 'a' }]),
                { id: 13, state: 'level', expression: '-a level', expressionModel: { latex: '', output: { stateId: 4 }, mathJson: ['Negate', ['Multiply', 'a', 'level']],
                    bindings: [{ kind: 'state', nodeId: 1, stateId: 2, symbol: 'a' }, { kind: 'state', nodeId: 1, stateId: 4, symbol: 'level' }] } }
            ]
        }],
        edges: [], runConfigurations: [{ id: 900, globalTimeStep: 0.01, outputInterval: 0.01 }], activeRunConfigurationId: 900
    };
    const check = await checkGradientWithEngine(JSON.stringify(project), '', {
        objective: { expression: 'final(level)', direction: 'minimise', targetTime: 0.1, timeStep: 0.01, variables: [{ name: 'level', kind: 'state', id: 4 }] }
    }, engineOptions);
    assert.equal(check.kind, 'differences', `Ring of Updates: ${check.kind}.`);
    assert.equal(check.reason, 'updateRing');
    // The same ring solved at once by Newton (numerics.settleRings "solve", docs/proposals/algebraicConstraints.md, stage 6): exact, by the
    // implicit function theorem through the ring; and a nonlinear ring (a = c cos(b) + 0.2, b = a / 2) likewise.
    project.requires = ['solvedSettlingRings'];
    project.nodes[0].numerics = { settleRings: 'solve' };
    const objective = { expression: 'final(level)', direction: 'minimise', targetTime: 0.1, timeStep: 0.01, variables: [{ name: 'level', kind: 'state', id: 4 }] };
    const solved = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: [[1], [1.7]] }, engineOptions);
    compared += checkPoints('Ring of Updates solved at once', solved, 1e-6);
    project.nodes[0].sourceTerms[0].expressionModel.mathJson = ['Add', ['Multiply', 'c', ['Cos', 'b']], 0.2];
    const nonlinear = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: [[0.8], [1.6]] }, engineOptions);
    compared += checkPoints('Nonlinear ring of Updates solved at once', nonlinear, 1e-6);
    lines.push('Rings of Updates solved at once by Newton: exact through the ring by the implicit function theorem, linear and nonlinear, within 1e-6.');
}

// A fit of the room by SLSQP with exact gradients, against every component differenced.
{
    const content = await room(null, null);
    const { report } = await fitWithEngine(content, '', { backend: 'nlopt-slsqp', maxIterations: 300, objective: roomObjective }, engineOptions);
    const { report: differenced } = await fitWithEngine(content, '', { backend: 'nlopt-slsqp', maxIterations: 300, objective: roomObjective, gradient: 'differences' }, engineOptions);
    const { report: bobyqa } = await fitWithEngine(content, '', { backend: 'nlopt-bobyqa', maxIterations: 300, objective: roomObjective }, engineOptions);
    assert.equal(report.gradient, 'exact');
    assert.ok(report.finalLoss <= differenced.finalLoss * (1 + 1e-6), `PI room: SLSQP reached ${report.finalLoss} with exact gradients, ${differenced.finalLoss} by differences.`);
    assert.ok(report.evaluations < differenced.evaluations, `PI room: ${report.evaluations} simulations exact, ${differenced.evaluations} by differences.`);
    lines.push(`PI room fitted by SLSQP: ${report.evaluations} simulations with exact gradients (by differences ${differenced.evaluations}, BOBYQA ${bobyqa.evaluations}), loss ${report.finalLoss.toPrecision(9)} (${differenced.finalLoss.toPrecision(9)}, ${bobyqa.finalLoss.toPrecision(9)}).`);
}

for (const line of lines) console.log(line);
console.log(`Gradients through Updates: ${compared} components agree with differences; a ring of Updates is differenced, saying so.`);
