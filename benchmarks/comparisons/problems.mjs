/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The problems Konjugate is compared on with Julia's DifferentialEquations.jl and OpenModelica (benchmarks/README.md, Comparisons
// with established tools). Each is a committed benchmark's own model, or the scaling benchmark's generated grid, so the equations are the
// ones the accuracy benchmarks check; beside the model, each problem states the same equations in a form the other tools are given
// (`kind` and `parameters`, written out again in juliaRunner.jl and the Modelica models), the samples every tool reports
// at, the states compared, the absolute tolerance of each state relative to the relative tolerance, and the reference the error is
// measured against.
//
// State vectors of the other tools, in order:
//   robertson  [A, B, C]
//   vanDerPol  [x, y]
//   lorenz     [x, y, z]
//   linear     the temperatures (and, for the RC network, the heat lost to ambient Q): x' = A x + b, A given as rows of (column, value)
//   buck       [i, v, E_in, E_loss, E_load]
//   diodeClamp [q, V], V algebraic (a singular mass matrix for Julia)
//   fourBar    [a, b, c], b and c algebraic
//   diodeLadder [q_1 .. q_n, V_1 .. V_n], the junction voltages algebraic
//   cauer      [v1, v2, v3, i1, i2, a1, a2, a3], the nodes' rates a algebraic (the MSL Cauer filter, benchmarks/modelica/standardLibrary)
//
// The last three are the algebraic-constraints checkpoint's (docs/proposals/algebraicConstraints.md, The nested solve under Stiff): Konjugate
// solves its algebraic states by Newton inside each evaluation (state-space form), Julia's Rodas5P and FBDF are given the singular mass
// matrix, OpenModelica tears the constraints and runs DASSL (its default) and IDA. Each lists its own methods (`methods`), stiff ones only.
//
// The error of a run is the suite's relative error (lib/metrics.mjs): for each compared state, its largest difference from the reference
// over the samples divided by the reference's range over them; the largest over the states.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOneNode as robertsonModel, rates as robertsonRates, absoluteTolerances as robertsonAbsolute } from '../chemistry/robertson/problem.mjs';
import { build as vanDerPolModel } from '../oscillators/vanDerPol/problem.mjs';
import { buildOneNode as lorenzModel, constants as lorenzConstants } from '../chaos/lorenz/problem.mjs';
import { build as rcModel, linearSystem as rcSystem, reference as rcReference } from '../thermal/rcNetwork/problem.mjs';
import { constants as switchedConstants, buckSwitchedReference, models as switchedModels } from '../electrical/switchedCircuits/problem.mjs';
import { generateGraph, graphDocument } from '../scaling/graphScalability/graphs.mjs';
import { sampleTimes } from '../lib/engine.mjs';
import { buildLadder, ladder, ladderCapacitance } from '../electrical/algebraicCircuits/ladder.mjs';
import { cauerAlgebraicRates, constants as standardLibraryConstants, exact as standardLibraryExact } from '../modelica/standardLibrary/problem.mjs';
import { diode, diodeClamp as diodeClampModel, diodeReference, fourBar as fourBarModel, linkage, linkageClosedForm } from '../../tests/engine/fixtures/algebraicModels.mjs';

const benchmarks = join(import.meta.dirname, '..');
const committedReference = (path) => JSON.parse(readFileSync(join(benchmarks, path, 'reference.json'), 'utf8'));
// Robertson's samples for the comparisons, made once by robertsonReference.mjs and committed.
export const robertsonReferencePath = join(import.meta.dirname, 'references', 'robertson.json');

// Relative tolerances of every work–precision study, each absolute tolerance this times the state's own scale.
export const tolerances = [1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10];

// Konjugate's methods and their counterparts (README, Comparisons): explicit Runge–Kutta pairs, Rosenbrock and other one-step implicit
// methods, and multistep BDF.
export const families = {
    explicit: { title: 'Explicit Runge–Kutta pairs', konjugate: ['dormandPrince54', 'tsit5'], julia: ['Tsit5', 'DP5'], openmodelica: ['dopri45', 'tsit5'] },
    oneStepImplicit: { title: 'Rosenbrock and implicit Runge–Kutta', konjugate: ['rodas4', 'rodas5p'], julia: ['Rodas4', 'Rodas5P'], openmodelica: ['radauIIA5', 'esdirk4'] },
    multistep: { title: 'Multistep (BDF) and automatic switching', konjugate: ['bdf'], julia: ['FBDF', 'QNDF'], openmodelica: ['ida', 'cvode'] }
};

function stateIdOf(document, nodeName, symbol) {
    const node = document.nodes.find((candidate) => candidate.name === nodeName);
    const found = node?.states.find((candidate) => candidate.symbol === symbol);
    if (!found) throw new Error(`No state ${symbol} on node ${nodeName}.`);
    return found.id;
}

function every(samples, stride, count) {
    return Array.from({ length: count }, (_unused, index) => samples[index * stride]);
}

function robertsonSamples() {
    if (!existsSync(robertsonReferencePath)) return { missing: robertsonReferencePath };
    const { samples, source, checkAgreement, largestRelativeDifferenceFromCommittedCheckpoints, checkpointsCompared } = JSON.parse(readFileSync(robertsonReferencePath, 'utf8'));
    return { samples, source: `comparisons/references/robertson.json: ${source}`, checkAgreement, largestRelativeDifferenceFromCommittedCheckpoints, checkpointsCompared };
}

function robertson() {
    const { document, ids } = robertsonModel();
    const run = { targetTime: 1e11, outputInterval: 1e9 };
    return {
        id: 'robertson', title: 'Robertson chemical kinetics', kind: 'robertson', stiff: true,
        parameters: { ...robertsonRates }, initial: [1, 0, 0], document, stateIds: ids, compared: [0, 1, 2],
        // A and C 1e-4, B 1e-10 of the relative tolerance: at 1e-8, the benchmark's own 1e-12 and 1e-18 (chemistry/robertson).
        absoluteScale: [robertsonAbsolute.a / 1e-8, robertsonAbsolute.b / 1e-8, robertsonAbsolute.c / 1e-8],
        run, times: sampleTimes(run.targetTime, run.outputInterval),
        // No closed form, and chemistry/robertson's committed reference holds only checkpoints: the samples are references/robertson.json,
        // made by robertsonReference.mjs (Julia's Radau IIA of adaptive order with the exact Jacobian at rtol 1e-14, restarted at every
        // sample) and checked there against Radau IIA of order 9 and the committed checkpoints it shares.
        reference: { ...robertsonSamples(), checkpoints: committedReference('chemistry/robertson') },
        skipped: { explicit: 'An explicit method\'s step is held by stability below about 1e-3 s here, so crossing 1e11 s would take on the order of 1e14 steps.' }
    };
}

function vanDerPol() {
    const { document, ids } = vanDerPolModel(1000);
    const run = { targetTime: 3200, outputInterval: 16 };
    const data = committedReference('oscillators/vanDerPol').cases.mu1000;
    return {
        id: 'vanDerPol', title: 'Van der Pol oscillator, μ = 1000', kind: 'vanDerPol', stiff: true,
        parameters: { mu: 1000 }, initial: [2, 0], document, stateIds: ids, compared: [0, 1], absoluteScale: [1, 1],
        run, times: sampleTimes(run.targetTime, run.outputInterval),
        reference: { samples: every(data.states, 32, 201), source: 'oscillators/vanDerPol/reference.json: SciPy Radau with the exact Jacobian at rtol = atol = 1e-12' },
        skipped: { explicit: 'An explicit method\'s step is held by stability near 3.3/μ on the slow flanks, about 2.4 million steps a period; over two periods its cost says nothing about accuracy.' }
    };
}

function lorenz() {
    const { document, ids } = lorenzModel();
    const run = { targetTime: 10, outputInterval: 0.125 };
    const data = committedReference('chaos/lorenz').cases.trajectory;
    return {
        id: 'lorenz', title: 'Lorenz system, first 10 s', kind: 'lorenz', stiff: false,
        parameters: { sigma: lorenzConstants.sigma, rho: lorenzConstants.rho, beta: lorenzConstants.beta }, initial: [lorenzConstants.x, lorenzConstants.y, lorenzConstants.z],
        document, stateIds: ids, compared: [0, 1, 2], absoluteScale: [1e-3, 1e-3, 1e-3],
        run, times: sampleTimes(run.targetTime, run.outputInterval),
        reference: { samples: every(data.states, 8, 81), source: 'chaos/lorenz/reference.json: Taylor series in 70-digit arithmetic' },
        skipped: {}
    };
}

function rcNetwork() {
    const { document, ids } = rcModel();
    const run = { targetTime: 16384, outputInterval: 256 };
    const { matrix, forcing, initial } = rcSystem();
    const times = sampleTimes(run.targetTime, run.outputInterval);
    return {
        id: 'rcNetwork', title: 'Thermal RC network', kind: 'linear', stiff: false,
        parameters: { rows: matrix.map((row) => row.map((value, column) => [column, value]).filter(([, value]) => value !== 0)), forcing },
        initial, document, stateIds: [...ids.temperatures, ids.heatLost], compared: [0, 1, 2, 3, 4],
        // Temperatures near 300 K, the heat lost to ambient up to about 1e7 J.
        absoluteScale: [0.1, 0.1, 0.1, 0.1, 1e3],
        run, times, reference: { samples: rcReference(times), source: 'the exact solution (matrix exponential, thermal/rcNetwork)' }, skipped: {}
    };
}

function grid(size) {
    const runs = { 256: { targetTime: 20, outputInterval: 2 }, 1024: { targetTime: 40, outputInterval: 4 } };
    const run = runs[size];
    const graph = generateGraph('grid', size);
    const { document, stateIds } = graphDocument(graph, { globalTimeStep: run.outputInterval, outputInterval: run.outputInterval });
    const { offsets, neighbours, coefficients, own } = graph.system;
    const rows = Array.from({ length: graph.nodeCount }, (_unused, index) => {
        let diagonal = own[index];
        const row = [];
        for (let position = offsets[index]; position < offsets[index + 1]; ++position) {
            row.push([neighbours[position], coefficients[position]]);
            diagonal -= coefficients[position];
        }
        return [[index, diagonal], ...row].sort((left, right) => left[0] - right[0]);
    });
    const times = sampleTimes(run.targetTime, run.outputInterval);
    return {
        id: `stiffGrid${size}`, title: `Stiff thermal grid, ${graph.nodeCount} nodes`, kind: 'linear', stiff: true, sparse: true,
        parameters: { rows, forcing: new Array(graph.nodeCount).fill(0), side: graph.sides[0] },
        initial: Array.from(graph.initial), document, stateIds, compared: stateIds.map((_id, index) => index),
        // The stiff network benchmark's own absolute tolerance, 1e-9 at a relative 1e-6 (scaling/stiffNetwork).
        absoluteScale: new Array(graph.nodeCount).fill(1e-3),
        run, times, reference: { samples: times.map((time) => Array.from(graph.exact(time))), source: 'the exact solution (three decaying sine modes, scaling/graphScalability)' },
        skipped: {}
    };
}

function buck() {
    const document = switchedModels.buckSwitched();
    const p = switchedConstants.buck;
    const run = { targetTime: 0.0078125, outputInterval: 7.62939453125e-06 };
    const times = sampleTimes(run.targetTime, run.outputInterval);
    const stateIds = [
        stateIdOf(document, 'Inductor', 'current'), stateIdOf(document, 'Output capacitor and load', 'voltage'),
        stateIdOf(document, 'Inductor', 'inputEnergy'), stateIdOf(document, 'Inductor', 'lossEnergy'), stateIdOf(document, 'Output capacitor and load', 'loadEnergy')
    ];
    return {
        id: 'buck', title: 'Switched buck converter, 156 switching periods', kind: 'buck', stiff: false,
        parameters: { ...p }, initial: [0, 0, 0, 0, 0], document, stateIds, compared: [0, 1], absoluteScale: [1e-3, 1e-3, 1e-3, 1e-3, 1e-3],
        run, times,
        reference: { samples: buckSwitchedReference(times).map((sample) => sample.slice(0, 2)), source: 'the exact solution (matrix exponential across every switching interval, electrical/switchedCircuits)' },
        // Konjugate locates each switch from the condition in its equation; Julia is run both with the switch as written in the
        // right-hand side and given the switching instants, which a modeller of a PWM would give it.
        switchingInstants: true, skipped: {}
    };
}

// Konjugate's Stiff methods, Julia's with the mass matrix, OpenModelica's DAE solvers: the methods every algebraic problem is run with.
const algebraicMethods = { konjugate: ['rodas5p', 'bdf'], julia: ['Rodas5P', 'FBDF'], openmodelica: ['dassl', 'ida'] };

function diodeClamp() {
    const { document, charge, voltage } = diodeClampModel();
    const run = { targetTime: 0.1, outputInterval: 0.001 };
    const times = sampleTimes(run.targetTime, run.outputInterval);
    return {
        id: 'diodeClamp', title: 'Diode clamp, the junction algebraic', kind: 'diodeClamp', stiff: true, algebraic: [1], methods: algebraicMethods,
        parameters: { ...diode }, initial: [0, 0], document, stateIds: [charge, voltage], compared: [0, 1], absoluteScale: [1e-5, 1],
        run, times,
        reference: { samples: diodeReference(times).map((sample) => [sample.charge, sample.voltage]), source: 'Runge–Kutta 4 at h = 1e-6 on the charge, the junction by Newton to rounding at every stage (tests/engine/fixtures/algebraicModels.mjs, diodeReference)' },
        skipped: { explicit: 'Julia\'s explicit methods take no mass matrix.' }
    };
}

function fourBar() {
    const { document, a, b, c } = fourBarModel({ offset: 0 });
    const run = { targetTime: 1, outputInterval: 0.01 };
    const times = sampleTimes(run.targetTime, run.outputInterval);
    const start = linkageClosedForm(0);
    return {
        id: 'fourBar', title: 'Rigid four-bar linkage, kinematic', kind: 'fourBar', stiff: false, algebraic: [1, 2], methods: algebraicMethods,
        parameters: { ...linkage }, initial: [0, start.coupler, start.rocker], document, stateIds: [a, b, c], compared: [1, 2], absoluteScale: [1, 1, 1],
        run, times,
        reference: { samples: times.map((time) => { const exact = linkageClosedForm(linkage.omega * time); return [0, exact.coupler, exact.rocker]; }), source: 'the closed form (the intersection of two circles)' },
        skipped: { explicit: 'Julia\'s explicit methods take no mass matrix.' }
    };
}

// The MSL Cauer low-pass filter with its nodes' rates algebraic (benchmarks/modelica/standardLibrary, cauerLowPassAcausal): Kirchhoff's current
// law at each node holds the capacitors' currents C (a_from − a_to), linear in the rates, so a tool solves it at every evaluation in place of
// the hand-inverted capacitance matrix. The reference is its exact solution (the matrix exponential, as the MSL benchmark checks it).
function cauer() {
    const { document, ids, rates } = cauerAlgebraicRates();
    const run = { targetTime: 60, outputInterval: 0.06 };
    const times = sampleTimes(run.targetTime, run.outputInterval);
    return {
        id: 'cauer', title: 'MSL Cauer low-pass filter, the nodes\' rates algebraic', kind: 'cauer', stiff: false, algebraic: [5, 6, 7], methods: algebraicMethods,
        parameters: { ...standardLibraryConstants.cauerLowPass }, initial: new Array(8).fill(0), document, stateIds: [...ids, ...rates], compared: [0, 1, 2, 3, 4],
        absoluteScale: new Array(8).fill(1), run, times,
        reference: { samples: standardLibraryExact.cauerLowPass(times), source: 'the exact solution, by the matrix exponential (benchmarks/modelica/standardLibrary)' },
        skipped: { explicit: 'Julia\'s explicit methods take no mass matrix.' }
    };
}

// The large stiff circuit: a ladder of `size` junctions (electrical/algebraicCircuits/ladder.mjs); its reference, made once by Julia
// (references/diodeLadder<size>.json, diodeLadderReference.mjs). Larger ladders, for measuring how a run grows with the size, are added on
// demand by KONJUGATE_LADDER_SIZES (sizes separated by commas), their references made and read in KONJUGATE_LADDER_REFERENCES (a folder)
// instead of committed.
export const diodeLadderReferencePath = (size) => join(process.env.KONJUGATE_LADDER_REFERENCES || join(import.meta.dirname, 'references'), `diodeLadder${size}.json`);
function diodeLadder(size) {
    const { document, charges, voltages } = buildLadder(size);
    const run = { targetTime: 0.04, outputInterval: 0.001 };
    const path = diodeLadderReferencePath(size);
    const reference = existsSync(path) ? (({ samples, source, checkAgreement }) => ({ samples, source: `comparisons/references/diodeLadder${size}.json: ${source}`, checkAgreement }))(JSON.parse(readFileSync(path, 'utf8'))) : { missing: path };
    return {
        id: `diodeLadder${size}`, title: `Diode ladder, ${size} junctions algebraic`, kind: 'diodeLadder', stiff: true, sparse: true, methods: algebraicMethods,
        algebraic: voltages.map((_id, index) => size + index),
        parameters: { ...ladder, size, capacitances: Array.from({ length: size }, (_unused, index) => ladderCapacitance(index + 1, size)) },
        initial: new Array(2 * size).fill(0), document, stateIds: [...charges, ...voltages], compared: Array.from({ length: 2 * size }, (_unused, index) => index),
        absoluteScale: [...new Array(size).fill(1e-6), ...new Array(size).fill(1)],
        run, times: sampleTimes(run.targetTime, run.outputInterval), reference,
        skipped: { explicit: 'Julia\'s explicit methods take no mass matrix, and the ladder is stiff.' }
    };
}

export function comparisonProblems() {
    const larger = (process.env.KONJUGATE_LADDER_SIZES ?? '').split(',').filter(Boolean).map(Number).filter((size) => size !== 500);
    return [robertson(), vanDerPol(), lorenz(), rcNetwork(), grid(256), grid(1024), buck(), diodeClamp(), fourBar(), cauer(), diodeLadder(500), ...larger.map(diodeLadder)];
}

// What the other tools are given: everything but Konjugate's model.
export function toolSpecification(problem, reference) {
    const { document: _document, stateIds: _stateIds, reference: _reference, ...rest } = problem;
    return { ...rest, reference, tolerances, families };
}
