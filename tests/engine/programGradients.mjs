/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Tuning's gradients in models with programs and FMUs (docs/proposals/tuningGradients.md, stage 4): a tuned parameter whose influence never
// reaches anything a program or an FMU reads keeps its exact gradient from the run's sensitivities; one whose influence does is left to
// whole-run differences; the fit says "mixed" and how many of how many were exact. Checked with the engine's own gradient check (the
// gradient a fit would take, beside central differences of whole runs at the fit's step and half of it), at three points each:
//   - a version 1 Python program: a relationship from the heater into Tank Calibration's tank, reading the heater's heat flow; the tank's
//     heat loss coefficient and capacitance never reach it (exact), the heater's time constant does (differences);
//   - the FMI Reference FMU Feedthrough (2.0): its continuous input bound to a state that relaxes towards 1 at a tuned rate (differences),
//     and a state following the FMU's continuous output at a tuned gain, which no input of the FMU reads (exact);
//   - and a fit of each by the automatic choice: of the measurements by Levenberg–Marquardt, a differenced parameter's column of the
//     residuals' Jacobian by differences at the points it accepts, in fewer simulations than BOBYQA; of an objective by SLSQP, the exact
//     components from the sensitivities and the rest differenced, in fewer simulations than with every component differenced; to the same
//     loss.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/programGradients.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { checkGradientWithEngine, fitWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { installReferenceFmu } from './fixtures/referenceFmuFidelity.mjs';
import { document as programDocument } from './fixtures/programModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const baseOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };
const python = ['python3', 'python'].find((candidate) => spawnSync(candidate, ['--version']).status === 0);

// Each exact component within a relative 1e-5 of the converged differences (of the gradient's largest, as a gradient is judged), each
// differenced one given as none (null), the differences themselves converged; the label as expected; and the objective the same to the bit
// with sensitivities as without.
function checkPoints(label, check, expectedExact) {
    assert.deepEqual(check.exact, expectedExact, `${label}: exact ${JSON.stringify(check.exact)}.`);
    const exactCount = expectedExact.filter(Boolean).length;
    assert.equal(check.kind, exactCount === expectedExact.length ? 'exact' : exactCount ? 'mixed' : 'differences', `${label}: kind ${check.kind}.`);
    let compared = 0;
    for (const point of check.points) {
        if (exactCount) assert.equal(point.unavailable, '', `${label}: no sensitivities at ${point.values}: ${point.unavailable}.`);
        // Working the sensitivities out (calling a program again among them) changes nothing the run does.
        assert.ok(Object.is(point.objective, point.plainObjective), `${label}: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
        const largest = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
        point.values.forEach((value, index) => {
            const fine = point.finerDifferences[index];
            assert.ok(Math.abs(point.differences[index] - fine) / largest < 1e-5, `${label}: the differences of parameter ${index} at ${point.values} have not converged.`);
            if (!expectedExact[index]) {
                assert.equal(point.gradient[index], null, `${label}: parameter ${index} should be left to differences.`);
                return;
            }
            const error = Math.abs(point.gradient[index] - fine) / largest;
            assert.ok(error < 1e-5, `${label}: parameter ${index} at ${point.values}: exact ${point.gradient[index]}, differences ${fine} (${error.toExponential(2)}).`);
            compared += 1;
        });
    }
    return compared;
}

// Tank Calibration with its heater's heat flow relaxing towards 1000 W at a tuned time constant, and a version 1 Python program adding a
// share of it to the tank: the program reads the heat flow, which the time constant moves and the tank's parameters do not.
async function tankWithProgram() {
    const project = JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', 'tankCalibration.kjt'))));
    const heater = project.nodes.find((node) => node.id === 3);
    heater.states[0].initialValue = 400;
    heater.sourceTerms = [{
        id: 60, state: 'qDot', expression: '(1000 - qDot) / tau',
        expressionModel: {
            latex: '', output: { stateId: 4 }, mathJson: ['Divide', ['Add', 1000, ['Negate', 'qDot']], 'tau'],
            bindings: [{ kind: 'state', nodeId: 3, stateId: 4, symbol: 'qDot' }, { kind: 'parameter', parameterId: 61, symbol: 'tau' }]
        },
        parameters: [{ id: 61, name: 'Time constant', symbol: 'tau', value: 3000, unit: 's', mode: 'constant', tuning: { minimum: 500, maximum: 10000 } }]
    }];
    project.edges.push({
        id: 70, name: 'Extra heat', source: { nodeId: 3, stateId: 4 }, target: { nodeId: 1, stateId: 2 }, directionality: 'directed', equation: '',
        parameters: [],
        implementation: {
            kind: 'python', providerApiVersion: 1,
            source: [
                'from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort',
                '',
                'class ExtraHeat(RelationshipProvider):',
                '    def describe(self):',
                '        return RelationshipDescription("extraHeat", "Extra heat", [ScalarPort("heat", "heat", "W")], ScalarPort("warming", "warming", "K/s"))',
                '',
                '    def evaluate(self, context, inputs, outputs):',
                '        outputs.add_gradient(0.25 * inputs["heat"] / 300000.0)',
                ''
            ].join('\n'),
            bindings: [{ key: 'heat', kind: 'state', nodeId: 3, stateId: 4 }],
            output: { role: 'target', key: 'warming', stateId: 2 }
        }
    });
    return project;
}
const tankObjective = { expression: 'integral((tank - 330)^2)', direction: 'minimise', targetTime: 48 * 600, timeStep: 600, variables: [{ name: 'tank', kind: 'state', id: 2 }] };


let compared = 0;
const lines = [];

// 1. A version 1 program.
if (python) {
    const project = JSON.stringify(await tankWithProgram());
    // In the order the fit tunes them: the shared capacitance, the heat loss coefficient, the time constant.
    const check = await checkGradientWithEngine(project, '', { objective: tankObjective, points: [[200000, 30, 1500], [450000, 8, 7000]] }, baseOptions);
    assert.ok(check.available, 'The engine was not found.');
    assert.equal(check.reason, 'termProgram', `Version 1 program: the differenced parameter's reason is ${check.reason}.`);
    compared += checkPoints('Version 1 program', check, [true, true, false]);
    // Fitted to Tank Calibration's measurements by the automatic choice: Levenberg–Marquardt, the time constant's column of the residuals'
    // Jacobian by differences at the points it accepts; against BOBYQA, which needs no gradient, and SLSQP with every component differenced.
    const csv = await readFile(join(root, 'examples', 'tankCalibrationMeasured.csv'), 'utf8');
    const events = [];
    const { report } = await fitWithEngine(project, csv, { backend: 'automatic', maxIterations: 300 }, { ...baseOptions, onProgress: (event) => events.push(event) });
    assert.equal(report.backend, 'konjugate-levenberg-marquardt');
    assert.equal(report.backendChoice, 'leastSquaresMixed');
    assert.equal(report.gradient, 'mixed');
    assert.equal(report.gradientReason, 'termProgram');
    assert.equal(Number(report.gradientExactParameters), 2);
    assert.equal(Number(report.gradientParameters), 3);
    assert.equal(events[0].gradient, 'mixed');
    assert.equal(Number(events[0].gradientExactParameters), 2);
    assert.equal(report.evaluations, events.length, `Version 1 program: the report counts ${report.evaluations} simulations, the progress ${events.length}.`);
    const { report: bobyqa } = await fitWithEngine(project, csv, { backend: 'nlopt-bobyqa', maxIterations: 300 }, baseOptions);
    const { report: differenced } = await fitWithEngine(project, csv, { backend: 'nlopt-slsqp', maxIterations: 300, gradient: 'differences' }, baseOptions);
    assert.ok(report.finalLoss <= bobyqa.finalLoss * (1 + 1e-6), `Version 1 program: Levenberg–Marquardt reached ${report.finalLoss}, BOBYQA ${bobyqa.finalLoss}.`);
    assert.ok(report.evaluations < bobyqa.evaluations, `Version 1 program: Levenberg–Marquardt took ${report.evaluations} simulations, BOBYQA ${bobyqa.evaluations}.`);
    lines.push(`Version 1 program: 2 of 3 parameters exact; Levenberg–Marquardt fits the measurements in ${report.evaluations} simulations (BOBYQA ${bobyqa.evaluations}, SLSQP by differences ${differenced.evaluations}), loss ${report.finalLoss.toPrecision(9)} (${bobyqa.finalLoss.toPrecision(9)}, ${differenced.finalLoss.toPrecision(9)}).`);
} else {
    lines.push('Version 1 program: not checked, no Python here.');
}

// 2. The Reference FMU Feedthrough.
{
    const packages = await mkdtemp(join(tmpdir(), 'konjugateProgramGradients-'));
    try {
        const { installed, ports } = await installReferenceFmu('2.0', 'Feedthrough', packages);
        const mu = ports.inputs.find((port) => port.name === 'Float64_continuous_input');
        const x0 = ports.outputs.find((port) => port.name === 'Float64_continuous_output');
        assert.ok(mu && x0, `Feedthrough's ports: ${JSON.stringify(ports)}.`);
        const outputStates = ports.outputs.map((port, index) => ({ id: 200 + index, name: port.name, symbol: `o${index}`, initialValue: 0, unit: '' }));
        const x0State = 200 + ports.outputs.indexOf(x0);
        const project = {
            format: 'konjugate', version: 1, metadata: { projectName: 'Feedthrough, followed' },
            nodes: [
                {
                    id: 1, name: 'Feedthrough', states: outputStates, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [],
                    implementation: {
                        kind: 'fmi', fmuId: installed.guid, fmuVersion: installed.version, providerApiVersion: 1,
                        bindings: [{ key: mu.key, kind: 'state', nodeId: 2, stateId: 21 }],
                        outputs: ports.outputs.map((port, index) => ({ key: port.key, stateId: outputStates[index].id }))
                    }
                },
                {
                    id: 2, name: 'Damping', states: [{ id: 21, name: 'Mu', symbol: 'mu', initialValue: 0.5, unit: '' }],
                    sourceTerms: [{
                        id: 22, state: 'mu', expression: 'rate (1 - mu)',
                        expressionModel: {
                            latex: '', output: { stateId: 21 }, mathJson: ['Multiply', 'rate', ['Add', 1, ['Negate', 'mu']]],
                            bindings: [{ kind: 'state', nodeId: 2, stateId: 21, symbol: 'mu' }, { kind: 'parameter', parameterId: 23, symbol: 'rate' }]
                        },
                        parameters: [{ id: 23, name: 'Rate', symbol: 'rate', value: 0.5, unit: '1/s', mode: 'constant', tuning: { minimum: 0.05, maximum: 5 } }]
                    }]
                },
                {
                    id: 3, name: 'Follower', states: [{ id: 31, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '' }], sourceTerms: []
                }
            ],
            edges: [{
                id: 40, name: 'Follows', source: { nodeId: 1, stateId: x0State }, target: { nodeId: 3, stateId: 31 }, directionality: 'directed',
                equation: '\\mathrm{gain}\\cdot(\\mathrm{sourceX}-\\mathrm{targetFollower})',
                equationModel: {
                    latex: '', output: { role: 'target', stateId: 31 },
                    mathJson: ['Multiply', 'gain', ['Add', 'sourceX', ['Negate', 'targetFollower']]],
                    bindings: [
                        { kind: 'state', role: 'source', nodeId: 1, stateId: x0State, symbol: 'sourceX' },
                        { kind: 'state', role: 'target', nodeId: 3, stateId: 31, symbol: 'targetFollower' },
                        { kind: 'parameter', parameterId: 41, symbol: 'gain' }
                    ]
                },
                parameters: [{ id: 41, name: 'Gain', symbol: 'gain', value: 2, unit: '1/s', mode: 'constant', tuning: { minimum: 0.1, maximum: 10 } }]
            }],
            runConfigurations: [{ id: 900, globalTimeStep: 0.01, outputInterval: 0.01 }],
            activeRunConfigurationId: 900
        };
        const objective = { expression: 'integral((follower - 1)^2) + integral((mu - 0.8)^2)', direction: 'minimise', targetTime: 5, timeStep: 0.01,
            variables: [{ name: 'follower', kind: 'state', id: 31 }, { name: 'mu', kind: 'state', id: 21 }] };
        const options = { ...baseOptions, fmuDirectory: packages, disabledFmuKeys: [] };
        const content = JSON.stringify(project);
        const check = await checkGradientWithEngine(content, '', { objective, points: [[1.5, 0.8], [6, 0.2]] }, options);
        assert.equal(check.reason, 'nodeProgram', `Feedthrough: the differenced parameter's reason is ${check.reason}.`);
        // In the order the fit tunes them: the follower's gain (never read by the FMU), the rate of the state it reads.
        compared += checkPoints('Reference FMU Feedthrough', check, [true, false]);
        // The automatic choice for an objective: SLSQP, the gain's component exact and the rate's differenced; against BOBYQA and SLSQP with
        // every component differenced.
        const { report } = await fitWithEngine(content, '', { backend: 'automatic', maxIterations: 300, objective }, options);
        const { report: bobyqa } = await fitWithEngine(content, '', { backend: 'nlopt-bobyqa', maxIterations: 300, objective }, options);
        const { report: differenced } = await fitWithEngine(content, '', { backend: 'nlopt-slsqp', maxIterations: 300, objective, gradient: 'differences' }, options);
        assert.equal(report.backend, 'nlopt-slsqp');
        assert.equal(report.backendChoice, 'mixedGradient');
        assert.equal(report.gradient, 'mixed');
        assert.equal(Number(report.gradientExactParameters), 1);
        assert.ok(report.finalLoss <= bobyqa.finalLoss * (1 + 1e-6), `Feedthrough: SLSQP reached ${report.finalLoss}, BOBYQA ${bobyqa.finalLoss}.`);
        assert.ok(report.evaluations < differenced.evaluations, `Feedthrough: ${report.evaluations} simulations with the gain exact, ${differenced.evaluations} by differences.`);
        lines.push(`Reference FMU Feedthrough: 1 of 2 parameters exact; SLSQP ${report.evaluations} simulations (BOBYQA ${bobyqa.evaluations}, SLSQP by differences ${differenced.evaluations}), loss ${report.finalLoss.toPrecision(9)} (${bobyqa.finalLoss.toPrecision(9)}, ${differenced.finalLoss.toPrecision(9)}).`);
    } finally {
        await rm(packages, { recursive: true, force: true });
    }
}

// 3. Version 2 programs (stage 4's second part): a pure program's part of the tangent from its own jacobian(), or by a directional
// difference along the sensitivities, inside the run. Conduction from a wall into a room, written as a version 2 Python program reading
// both temperatures and its two parameters (both tuned); the wall's temperature relaxing towards 330 K at a tuned rate, an equation
// whose influence reaches the program's input. Every parameter exact, under Euler node by node, Runge–Kutta 4 and Dormand–Prince 5(4),
// with and without jacobian(); under Rodas4 the program's part of the stiff steps is not differentiated, and the three are differenced;
// a version 2 program with memory (a running mean of its input) leaves the parameters reaching it to differences, the run saying why.
if (python) {
    const conduction = await readFile(join(root, 'examples', 'providers', 'conduction.py'), 'utf8');
    const withJacobian = `${conduction.trimEnd()}

    def jacobian(self, t, x):
        g = x.conductance / x.capacity
        return {("warming", "hot"): g, ("warming", "cold"): -g}
`;
    const remembering = `from konjugate.v2 import Input, Memory, Output, Parameter, Relationship


class Conduction(Relationship):
    hot = Input("K")
    cold = Input("K")
    conductance = Parameter("W/K")
    capacity = Parameter("J/K")
    mean = Memory(310.0)
    warming = Output("K/s")

    def evaluate(self, t, x):
        return x.conductance * (0.5 * (x.hot + x.mean) - x.cold) / x.capacity

    def advance(self, step, x, m):
        m.mean = 0.9 * x.mean + 0.1 * x.hot
`;
    const conductionModel = (source, method) => {
        const project = programDocument('python', source, 'K', 290);
        if (method) project.runConfigurations[0].method = method;
        for (const parameter of project.edges[0].parameters) parameter.tuning = { minimum: 0.5, maximum: 20 };
        project.nodes[0].sourceTerms = [{
            id: 50, state: 'temperature', expression: 'rate (330 - temperature)',
            expressionModel: {
                latex: '', output: { stateId: 11 }, mathJson: ['Multiply', 'rate', ['Add', 330, ['Negate', 'temperature']]],
                bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'temperature' }, { kind: 'parameter', parameterId: 51, symbol: 'rate' }]
            },
            parameters: [{ id: 51, name: 'Rate', symbol: 'rate', value: 0.5, unit: '1/s', mode: 'constant', tuning: { minimum: 0.05, maximum: 5 } }]
        }];
        return JSON.stringify(project);
    };
    const objective = { expression: 'integral((room - 300)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.01, variables: [{ name: 'room', kind: 'state', id: 21 }] };
    // In the order the fit tunes them: the conductance and the capacity (the relationship's), then the wall's rate.
    const points = [[2, 6, 1.5], [9, 1.5, 0.2]];
    for (const [label, source] of [['without jacobian()', conduction], ['with jacobian()', withJacobian]]) {
        for (const method of [null, 'rungeKutta4', 'dormandPrince54']) {
            const check = await checkGradientWithEngine(conductionModel(source, method), '', { objective, points }, baseOptions);
            compared += checkPoints(`Version 2 program ${label}, ${method ?? 'Euler'}`, check, [true, true, true]);
        }
    }
    const stiff = await checkGradientWithEngine(conductionModel(withJacobian, 'rodas4'), '', { objective, points }, baseOptions);
    assert.equal(stiff.reason, 'programUnderStiff', `Version 2 program under Rodas4: ${stiff.reason}.`);
    checkPoints('Version 2 program under Rodas4', stiff, [false, false, false]);
    const memory = await checkGradientWithEngine(conductionModel(remembering, null), '', { objective, points }, baseOptions);
    assert.equal(memory.reason, 'programMemory', `Version 2 program with memory: ${memory.reason}.`);
    checkPoints('Version 2 program with memory', memory, [false, false, false]);
    // A fit of the three by SLSQP with the program's part by directional differences, against every component differenced.
    const { report } = await fitWithEngine(conductionModel(conduction, null), '', { backend: 'automatic', maxIterations: 300, objective }, baseOptions);
    const { report: differenced } = await fitWithEngine(conductionModel(conduction, null), '', { backend: 'nlopt-slsqp', maxIterations: 300, objective, gradient: 'differences' }, baseOptions);
    const { report: bobyqa } = await fitWithEngine(conductionModel(conduction, null), '', { backend: 'nlopt-bobyqa', maxIterations: 300, objective }, baseOptions);
    assert.equal(report.backend, 'nlopt-slsqp');
    assert.equal(report.gradient, 'exact');
    assert.ok(report.finalLoss <= Math.min(differenced.finalLoss, bobyqa.finalLoss) * (1 + 1e-6) + 1e-12, `Version 2 program: SLSQP reached ${report.finalLoss}, by differences ${differenced.finalLoss}, BOBYQA ${bobyqa.finalLoss}.`);
    assert.ok(report.evaluations < differenced.evaluations, `Version 2 program: ${report.evaluations} simulations exact, ${differenced.evaluations} by differences.`);
    lines.push(`Version 2 program: every parameter exact under Euler, Runge–Kutta 4 and Dormand–Prince 5(4), with and without jacobian(); Rodas4 and a program with memory differenced, saying why; SLSQP ${report.evaluations} simulations (by differences ${differenced.evaluations}, BOBYQA ${bobyqa.evaluations}), loss ${report.finalLoss.toPrecision(9)} (${differenced.finalLoss.toPrecision(9)}, ${bobyqa.finalLoss.toPrecision(9)}).`);
}

for (const line of lines) console.log(line);
console.log(`Gradients in models with programs and FMUs: ${compared} exact components within 1e-5 of differences, the rest left to differences.`);
