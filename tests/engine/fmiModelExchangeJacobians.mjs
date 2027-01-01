/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// FMI Model Exchange import, stage 4 (docs/proposals/modelExchange.md): directional derivatives and nominals in the Stiff methods'
// Jacobian, `jacobian: "check"` on them, the stage evaluations made once, and tuning gradients, sensitivities and the stability analysis
// with Model Exchange nodes.
//
//   - The hand-authored Lag FMU (fixtures/fmi2LagModelExchangeFixture.cpp), x' = -k x + u, y = c x + u, its input u bound to a Konjugate
//     state w' = -w and its output read by z' = y: with directional derivatives every Jacobian column is exact (Rodas4, Rodas5P, BDF),
//     without them only the column no FMU unknown depends on; the solution (x = (1 + t) e^-t, z = 7 - (7 + 3t) e^-t) within 1e-7 either
//     way; `jacobian: "check"` finds the FMU's derivative and finite differences agreeing, and a wrong one (derivativeError) at (x, x).
//   - Nominals: a state's nominal of 1e-3 makes its absolute tolerance rtol * 1e-3 (more steps), its own absolute tolerance wins, and a
//     nominal changed at an event (nominalsOfContinuousStatesChanged) is read again there.
//   - Each stage asks the FMU for its derivatives once (counted by the FMU), where stage 1 asked twice with outputs worked out at stages.
//   - The Reference FMUs VanDerPol (FMI 2.0 and 3.0) and Roberts (3.0), which give directional derivatives: their Jacobian at a point
//     against the analytic one (VanDerPol) to 1e-12, the run checked (`jacobian: "check"`) and within 2e-8 of OMSimulator's CVODE.
//   - Gradients and tuning: d(loss)/dp through an ME node under Runge–Kutta 4, Tsit5 and BDF equal central differences; fitting a parameter
//     of a model with the Lag FMU in it gives the value fitted on the same model in equations.
//   - The stability analysis of a run with an ME node: VanDerPol at mu = 1000 under an explicit method is reported stiff.
//
//   node tests/engine/fmiModelExchangeJacobians.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkGradientWithEngine, fitWithEngine, runWithEngine, validateWithEngine } from '../../src/engineAdapter.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { engineOptionsFor, installReferenceFmu } from './fixtures/referenceFmuFidelity.mjs';
import { installDirectionalFeedthrough } from './fixtures/modelExchange/feedthroughDirectional.mjs';
import { installLagFmu } from './fixtures/modelExchange/lagFixture.mjs';

const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const lines = [];
const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchangeJacobians-'));
const options = engineOptionsFor(packages);

let nextId = 1000;
function fmuNode(id, name, { installed, ports }, bind = {}) {
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface: 'modelExchange' });
    const bindings = built.implementation.bindings.flatMap((binding) => {
        const given = bind[binding.key];
        if (!given) return [];
        if (given.sharedParameterId !== undefined) return [{ key: binding.key, kind: 'parameter', sharedParameterId: given.sharedParameterId }];
        return [given.value !== undefined ? { key: binding.key, kind: 'value', value: given.value } : { key: binding.key, kind: 'state', stateId: given.stateId }];
    });
    return { id, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings, providerApiVersion: 1 } };
}

const stateOf = (node, key) => node.implementation.states?.find((entry) => entry.key === key)?.stateId ?? node.implementation.outputs.find((entry) => entry.key === key).stateId;
const valueAt = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;

function project(nodes, edges = [], extra = {}) {
    const exchange = nodes.some((node) => node.implementation?.interface === 'modelExchange');
    return { format: 'konjugate', version: 1, metadata: { projectName: 'Model Exchange Jacobians' }, ...(exchange ? { requires: ['fmiModelExchange'] } : {}), nodes, edges, runConfigurations: [], activeRunConfigurationId: null, ...extra };
}

const term = (id, nodeId, state, stateId, latex, mathJson, bindings, parameters = []) => ({
    id, state, expression: latex, parameters,
    expressionModel: { latex, bindings, output: { stateId }, mathJson }
});
const stateBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });

// z' = y, y read from `sourceNodeId`.
const drivenBy = (id, sourceNodeId, sourceStateId, targetNodeId, targetStateId) => ({
    id, name: 'Reads', source: { nodeId: sourceNodeId, stateId: sourceStateId }, target: { nodeId: targetNodeId, stateId: targetStateId }, directionality: 'directed', equation: 'y', parameters: [],
    equationModel: { latex: 'y', output: { role: 'target', stateId: targetStateId }, mathJson: 'y', bindings: [{ kind: 'state', role: 'source', nodeId: sourceNodeId, stateId: sourceStateId, symbol: 'y' }] }
});

async function run(document, configuration) {
    try {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) return { error: String(outcome.error ?? outcome.diagnostics ?? 'no result') };
        return outcome.result;
    } catch (error) {
        const report = await validateWithEngine(JSON.stringify(document), options).catch(() => null);
        const issues = (report?.report?.issues ?? []).map((issue) => issue.message).join(' ');
        return { error: `${error.message}${issues ? ` ${issues}` : ''}` };
    }
}

async function samplesOf(document, configuration) {
    const result = await run(document, configuration);
    if (result.error) throw new Error(result.error);
    return result;
}

const STOP = 2;
const INTERVAL = 0.125;
const tolerant = (method, tolerance = 1e-10) => ({ targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: tolerance, absolute: tolerance } });

// ---- Lag: x' = -k x + u, y = c x + u, u = w with w' = -w, z' = y ---------------------------------------------------------------------
// k = 1, c = 3, x(0) = 1, w(0) = 1: x = (1 + t) e^-t, z = 7 - (7 + 3t) e^-t.
function lagModel(fmu, bind = {}, { wTolerance } = {}) {
    const W = 21;
    const Z = 22;
    const lag = fmuNode(1, 'Lag', fmu, { u: { stateId: W }, ...bind });
    const other = {
        id: 2, name: 'Around', states: [
            { id: W, name: 'w', symbol: 'w', initialValue: 1, unit: '', ...(wTolerance ? { numerics: { absoluteTolerance: String(wTolerance) } } : {}) },
            { id: Z, name: 'z', symbol: 'z', initialValue: 0, unit: '' }
        ],
        sourceTerms: [term(201, 2, 'w', W, '-w', ['Negate', 'w'], [stateBinding(2, W, 'w')])]
    };
    return { lag, W, Z, document: (extra) => project([lag, other], [drivenBy(30, 1, stateOf(lag, 'y'), 2, Z)], extra) };
}

async function checkLag() {
    const done = [];
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagJacobians-'));
    const calls = join(directory, 'calls.log');
    const previous = process.env.KONJUGATE_FMU_FIXTURE_CALLS;
    process.env.KONJUGATE_FMU_FIXTURE_CALLS = calls;
    try {
        const directional = await installLagFmu(packages, directory, { directional: true });
        const plain = await installLagFmu(packages, directory);
        const exactX = (t) => (1 + t) * Math.exp(-t);
        const exactZ = (t) => 7 - (7 + 3 * t) * Math.exp(-t);

        // Every column exact with directional derivatives, one without; the solution either way; the check agreeing; Lag's own derivatives
        // within their bound at the run's start (the largest mismatch over the derived bound, `ratio`).
        let ratio = 0;
        for (const [fmu, columns, label] of [[directional, 3, 'with directional derivatives'], [plain, 1, 'without']]) {
            const { lag, Z, document } = lagModel(fmu);
            const measured = [];
            for (const method of ['rodas4', 'rodas5p', 'bdf']) {
                const result = await samplesOf(document(), { ...tolerant(method), jacobian: 'check' });
                assert.equal(result.integration.exactColumns, columns, `${method} ${label}: ${result.integration.exactColumns} exact Jacobian columns, not ${columns}.`);
                if (fmu === directional) {
                    const [own] = result.modelExchangeDerivatives;
                    assert.equal(own.differenced, false, `${method} ${label}: Lag's derivatives agree with its differences at the start: ${JSON.stringify(own)}.`);
                    ratio = Math.max(ratio, own.ratio);
                } else {
                    assert.equal(result.modelExchangeDerivatives, undefined, `${method} ${label}: nothing to compare.`);
                }
                const last = result.samples.at(-1);
                const [x, z] = [valueAt(last, stateOf(lag, 'x')), valueAt(last, Z)];
                assert.ok(Math.abs(x - exactX(STOP)) <= 1e-7 && Math.abs(z - exactZ(STOP)) <= 1e-7, `${method} ${label}: x ${x}, z ${z} at t = 2; exactly ${exactX(STOP)}, ${exactZ(STOP)}.`);
                const check = result.integration.jacobianCheck;
                assert.ok(check.checks > 0, `${method} ${label}: the Jacobian was checked.`);
                assert.ok(check.largestDifference <= 1e-5, `${method} ${label}: the exact Jacobian and finite differences differ by ${check.largestDifference} (relative), at ${JSON.stringify(check)}.`);
                measured.push(`${method} ${check.largestDifference.toExponential(1)}`);
            }
            done.push(`Lag ${label}: ${columns} of 3 Jacobian columns exact under Rodas4, Rodas5P and BDF, x and z within 1e-7 of the exact solution; the check's largest relative difference ${measured.join(', ')}${fmu === directional ? `; at the run's start its derivatives' mismatch ${ratio.toExponential(1)} of the derived bound` : ''}.`);
        }

        // A derivative off by less than the differences can tell (d der(x)/dx = -1 off by 3e-7, under ten times the bound the run's start
        // works out) is used, and the check reports it at (x, x); one off by 0.05 % (5e-4) or by 0.5 is found at the run's start and
        // differenced for the whole run (modelExchangeDerivativesDiffer): only the column no FMU unknown depends on exact, the solution as
        // accurate as without directional derivatives.
        {
            const { lag, document } = lagModel(directional, { derivativeError: { value: 3e-7 } });
            const result = await samplesOf(document(), { ...tolerant('rodas5p'), jacobian: 'check' });
            const [own] = result.modelExchangeDerivatives;
            assert.equal(own.differenced, false, `A derivative off by 3e-7 is used: ${JSON.stringify(own)}.`);
            const check = result.integration.jacobianCheck;
            const x = stateOf(lag, 'x');
            assert.ok(check.largestDifference > 3e-8, `A derivative off by 3e-7 is reported by the check: ${JSON.stringify(check)}.`);
            assert.equal(check.rowStateId, x);
            assert.equal(check.columnStateId, x);
            const ratios = [`3e-7 ${own.ratio.toPrecision(2)}`];
            for (const error of [5e-4, 0.5]) {
                const { lag: wrong, Z, document: wrongDocument } = lagModel(directional, { derivativeError: { value: error } });
                const run = await samplesOf(wrongDocument(), tolerant('rodas5p'));
                const [entry] = run.modelExchangeDerivatives;
                assert.equal(entry.differenced, true, `A derivative off by ${error} is differenced: ${JSON.stringify(entry)}.`);
                assert.equal(run.integration.exactColumns, 1, `A derivative off by ${error}: ${run.integration.exactColumns} exact columns.`);
                const finding = run.stabilityFindings.find((item) => item.code === 'modelExchangeDerivativesDiffer');
                assert.ok(finding, `A derivative off by ${error} is said: ${JSON.stringify(run.stabilityFindings)}.`);
                const last = run.samples.at(-1);
                assert.ok(Math.abs(valueAt(last, stateOf(wrong, 'x')) - exactX(STOP)) <= 1e-7 && Math.abs(valueAt(last, Z) - exactZ(STOP)) <= 1e-7, `A derivative off by ${error}: the solution.`);
                ratios.push(`${error} ${entry.ratio.toPrecision(2)}`);
            }
            done.push(`Lag's d der(x)/dx off by 3e-7 used and reported by the check at (x, x) (relative ${check.largestDifference.toExponential(1)}); off by 5e-4 or 0.5 differenced for the run, said, the solution within 1e-7 (mismatch over the derived bound: ${ratios.join(', ')}; the flag at 10).`);
        }

        // Nominals: x's nominal 1e-3 makes its absolute tolerance rtol * 1e-3; its own absolute tolerance wins over the nominal.
        {
            const steps = async (fmu, bind, method, extra) => {
                const { document } = lagModel(fmu, bind);
                const model = document();
                if (extra) model.nodes[0].states = model.nodes[0].states.map((state) => state.id === stateOf(model.nodes[0], 'x') ? { ...state, numerics: { absoluteTolerance: '1e-3' } } : state);
                const result = await samplesOf(model, { targetTime: 10, globalTimeStep: 10, outputInterval: 10, method, tolerance: { relative: 1e-3, absolute: 1e-3 } });
                return result.integration.steps;
            };
            const counted = [];
            for (const method of ['tsit5', 'rodas5p', 'bdf']) {
                const [unit, small, own] = [await steps(plain, {}, method), await steps(plain, { xNominal: { value: 1e-3 } }, method), await steps(plain, { xNominal: { value: 1e-3 } }, method, true)];
                assert.ok(small > unit, `${method}: x's nominal 1e-3 tightens its tolerance (${small} steps, ${unit} with nominal 1).`);
                assert.equal(own, unit, `${method}: x's own absolute tolerance wins over its nominal.`);
                counted.push(`${method} ${unit} -> ${small}`);
            }
            done.push(`A nominal of 1e-3 on Lag's x tightens its absolute tolerance to rtol * 1e-3 (steps ${counted.join(', ')}); its own absolute tolerance wins.`);
        }

        // A nominal changed at a step event is read again there.
        {
            const { document } = lagModel(plain, { stepEventAt: { value: 1 }, nominalAfterEvent: { value: 1e-3 } });
            const result = await samplesOf(document(), tolerant('rodas5p', 1e-6));
            assert.equal(result.modelExchangeEvents?.nominalsChanged, 1, `The nominal changed at the step event is read: ${JSON.stringify(result.modelExchangeEvents)}.`);
            done.push('A nominal changed at a step event (nominalsOfContinuousStatesChanged) is read again there.');
        }

        // Each stage asks the FMU for its derivatives once: Runge–Kutta 4's 4 stages a step, and at each step's end the point the sample
        // shows and the step's start again once the FMU has completed its step (fmi2CompletedIntegratorStep may change its outputs; Lag
        // counts its steps), so 6 a step; at the start one, and five for the stability pass (its outputs at the stages, and central differences
        // by its two inputs). Without the evaluation kept for the same point (as stage 1 ran) it asked 13 times a step.
        {
            const { document } = lagModel(plain);
            await writeFile(calls, '');
            const result = await samplesOf(document(), { targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method: 'rungeKutta4' });
            const derivatives = (await readFile(calls, 'utf8')).split('').filter((call) => call === 'd').length;
            const steps = result.samples.length - 1;
            assert.ok(derivatives <= 6 * steps + 6, `Runge–Kutta 4 asked Lag for its derivatives ${derivatives} times over ${steps} steps (4 stages each).`);
            done.push(`Runge–Kutta 4 asks Lag for its derivatives ${derivatives} times over ${steps} steps of 4 stages (at most 6 a step and 6 at the start; 13 a step as stage 1 ran).`);
        }
        return done;
    } finally {
        if (previous === undefined) delete process.env.KONJUGATE_FMU_FIXTURE_CALLS;
        else process.env.KONJUGATE_FMU_FIXTURE_CALLS = previous;
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- Reference FMUs that give directional derivatives ----------------------------------------------------------------------------------
// VanDerPol (FMI 2.0 and 3.0, mu = 1, x0 = 2, x1 = 0): both columns exact, the check agreeing, and Rodas4 and Rodas5P at 1e-10 within 2e-8
// of OMSimulator's CVODE at 1e-10 (the committed run of tests/engine/fmiModelExchangeImport.mjs; each method's global error is a few 1e-9,
// so they agree to that and not to the bit), BDF within 1e-6 (its order is lower and its error constant larger at the same tolerance).
async function checkVanDerPol() {
    const oms = JSON.parse(await readFile(join(fixtures, 'omsimulatorModelExchange.json'), 'utf8'));
    const done = [];
    for (const fmiVersion of ['2.0', '3.0']) {
        const fmu = await installReferenceFmu(fmiVersion, 'VanDerPol', packages);
        const node = fmuNode(1, 'VanDerPol', fmu);
        const tag = `VanDerPol${fmiVersion[0]}`;
        const cvode = oms.runs.find((entry) => entry.name === tag && entry.solver === 'cvode');
        const measured = [];
        for (const method of ['rodas4', 'rodas5p', 'bdf']) {
            const result = await samplesOf(project([node]), { ...tolerant(method), jacobian: 'check' });
            assert.equal(result.integration.exactColumns, 2, `${tag} ${method}: both Jacobian columns from the FMU's directional derivatives.`);
            const [own] = result.modelExchangeDerivatives;
            assert.equal(own.differenced, false, `${tag} ${method}: its derivatives agree with its differences at the start: ${JSON.stringify(own)}.`);
            const check = result.integration.jacobianCheck;
            assert.ok(check.checks > 0 && check.largestDifference <= 1e-5, `${tag} ${method}: the FMU's derivatives and finite differences differ by ${JSON.stringify(check)}.`);
            const allowed = method === 'bdf' ? 1e-6 : 2e-8;
            let largest = 0;
            for (const state of ['x0', 'x1']) {
                result.samples.forEach((sample, index) => {
                    const other = cvode.values[state][index];
                    const difference = Math.abs(valueAt(sample, stateOf(node, state)) - other) / Math.max(1, Math.abs(other));
                    largest = Math.max(largest, difference);
                    assert.ok(difference <= allowed, `${tag} ${method}: ${state} at t = ${sample.time} is ${valueAt(sample, stateOf(node, state))}, OMSimulator's CVODE ${other}.`);
                });
            }
            measured.push(`${method} check ${check.largestDifference.toExponential(1)}, CVODE ${largest.toExponential(1)}, at the start ${own.ratio.toExponential(1)} of the derived bound`);
        }
        done.push(`${tag}: both Jacobian columns from the FMU's directional derivatives (${measured.join('; ')}).`);
    }
    return done;
}

// Roberts (FMI 3.0): y1' = -0.04 y1 + 1e4 y2 y3, y2' = 0.04 y1 - 1e4 y2 y3 - 3e7 y2^2 with y3 = 1 - y1 - y2 worked out inside the FMU, its
// nominals 1e-4 (y1) and 1e-2 (y2). Its directional derivatives are the partial ones with y3 held (sources/model.c, getPartialDerivative),
// not the total ones the states' derivatives have through y3 = 1 - y1 - y2, so `jacobian: "check"` reports them differing from finite
// differences, which is what the check is for. Against the same equations in Konjugate (Rodas5P at 1e-10, each state's absolute
// tolerance its nominal times 1e-10 in both): within 1e-8 relative, the error control holding the run to its tolerance whatever the
// Jacobian (a Rosenbrock method with an inexact one loses order, not accuracy, at a tolerance).
async function checkRoberts() {
    const fmu = await installReferenceFmu('3.0', 'Roberts', packages);
    const node = fmuNode(1, 'Roberts', fmu);
    const [y1, y2] = [stateOf(node, 'y1'), stateOf(node, 'y2')];
    // Its partial derivatives (y3 = 1 - y1 - y2 held, not followed) differ from its differences far past their bound at the run's start:
    // the run differences Roberts instead (no exact column) and says so.
    const result = await samplesOf(project([node]), tolerant('rodas5p'));
    const [own] = result.modelExchangeDerivatives;
    assert.equal(own.differenced, true, `Roberts's partial derivatives are found at the run's start: ${JSON.stringify(own)}.`);
    assert.equal(result.integration.exactColumns, 0, `Roberts is differenced: ${result.integration.exactColumns} exact columns.`);
    const finding = result.stabilityFindings.find((item) => item.code === 'modelExchangeDerivativesDiffer');
    assert.ok(finding && finding.arguments.some((argument) => argument.name === 'node'), `Roberts's fallback is said, naming the node: ${JSON.stringify(result.stabilityFindings)}.`);
    const third = ['Add', '1', ['Negate', 'a'], ['Negate', 'b']];
    const a = 11;
    const b = 12;
    const bindings = [stateBinding(1, a, 'a'), stateBinding(1, b, 'b')];
    const native = project([{
        id: 1, name: 'Robertson', states: [
            { id: a, name: 'y1', symbol: 'a', initialValue: 1, unit: '', numerics: { absoluteTolerance: '1e-14' } },
            { id: b, name: 'y2', symbol: 'b', initialValue: 0, unit: '', numerics: { absoluteTolerance: '1e-12' } }
        ],
        sourceTerms: [
            term(101, 1, 'a', a, '-0.04a + 10^4 b (1 - a - b)', ['Add', ['Multiply', '-0.04', 'a'], ['Multiply', '10000', 'b', third]], bindings),
            term(102, 1, 'b', b, '0.04a - 10^4 b (1 - a - b) - 3 10^7 b^2', ['Add', ['Multiply', '0.04', 'a'], ['Negate', ['Multiply', '10000', 'b', third]], ['Negate', ['Multiply', '30000000', 'b', 'b']]], bindings)
        ]
    }]);
    // The reference: the same equations at 1e-13. Errors relative to each state's size (y1 about 1, y2 at most 3.65e-5).
    const reference = await samplesOf(native, tolerant('rodas5p', 1e-13));
    const errorOf = (run, first, second) => run.samples.reduce((largest, sample, index) => Math.max(largest,
        Math.abs(valueAt(sample, first) - valueAt(reference.samples[index], a)), Math.abs(valueAt(sample, second) - valueAt(reference.samples[index], b)) / 3.65e-5), 0);
    const inEquations = await samplesOf(native, tolerant('rodas5p'));
    const differenced = await samplesOf(project([node]), { ...tolerant('rodas5p'), jacobian: 'finiteDifference' });
    const [ownError, differencedError, nativeError] = [errorOf(result, y1, y2), errorOf(differenced, y1, y2), errorOf(inEquations, a, b)];
    assert.ok(differencedError <= 1e-8 && nativeError <= 1e-8 && ownError <= 1e-8, `Roberts at 1e-10 differenced at the start ${ownError}, with finite differences ${differencedError}, in equations ${nativeError}, from the equations at 1e-13.`);
    // The fallback is jacobian "finiteDifference" exactly: the same steps, the same numbers.
    assert.equal(result.integration.steps, differenced.integration.steps, `Roberts differenced at the start takes ${result.integration.steps} steps, with jacobian "finiteDifference" ${differenced.integration.steps}.`);
    assert.ok(result.samples.every((sample, index) => sample.states.every((state, position) => Object.is(state.value, differenced.samples[index].states[position].value))), 'Roberts differenced at the start gives the numbers of jacobian "finiteDifference".');
    assert.ok(differenced.integration.steps <= 2 * inEquations.integration.steps, `Roberts with finite differences takes ${differenced.integration.steps} steps, in equations ${inEquations.integration.steps}.`);
    return [`Roberts (FMI 3.0): its partial directional derivatives (y3 held) found at the run's start (mismatch ${own.mismatch.toExponential(1)} relative, ${own.ratio.toExponential(1)} times the derived bound) and differenced for the run, said: Rodas5P at 1e-10 takes ${result.integration.steps} steps, the numbers of jacobian "finiteDifference", within ${ownError.toExponential(1)} of the same equations at 1e-13 (the equations in Konjugate: ${inEquations.integration.steps} steps, ${nativeError.toExponential(1)}).`];
}

// ---- With KONJUGATE_OPENMODELICA_HOME: OpenModelica's Lag, built with directional derivatives and without --------------------------------
// fixtures/modelExchange/Lag.mo (k = 2) built by omc twice: with `-d=-disableDirectionalDerivatives` (providesDirectionalDerivative, its
// state an alias of the output x, worked out at the stages and followed through its chain) and as omc builds by default (dependencies
// only). u reads w' = -w (w(0) = 1) and z' = y, so x = e^-t, y = 4 e^-t, z = 4 (1 - e^-t). Rodas5P and BDF at 1e-10: every column exact
// with directional derivatives, only z's without, the check agreeing, x and z within 1e-7 of the exact solution, and the two builds within
// 1e-8 of each other.
async function checkOpenModelica(home) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateOpenModelicaJacobians-'));
    try {
        const omc = join(home, 'bin', process.platform === 'win32' ? 'omc.exe' : 'omc');
        const build = async (name, flags, version) => {
            const folder = join(directory, name);
            await (await import('node:fs/promises')).mkdir(folder);
            await cp(join(fixtures, 'Lag.mo'), join(folder, 'Lag.mo'));
            await writeFile(join(folder, 'build.mos'), `${flags}loadFile("Lag.mo"); getErrorString();\nbuildModelFMU(Lag, version="2.0", fmuType="me", platforms={"static"}); getErrorString();\n`);
            const built = spawnSync(omc, ['build.mos'], { cwd: folder, encoding: 'utf8' });
            const fmuPath = join(folder, 'Lag.fmu');
            if (built.status !== 0 || !existsSync(fmuPath)) throw new Error(`omc could not build Lag.fmu: ${built.stdout}${built.stderr}`);
            const installed = await installFmuArchive(await readFile(fmuPath), { directory: packages, version, overwrite: true });
            return { installed, ports: await describeInstalledFmuPorts(packages, installed.guid, installed.version) };
        };
        const withDerivatives = await build('directional', 'setCommandLineOptions("-d=-disableDirectionalDerivatives"); ', '2.0.0');
        const plain = await build('plain', '', '2.0.1');
        const ends = [];
        const measured = [];
        const ratios = [];
        for (const [fmu, columns, label] of [[withDerivatives, 3, 'with directional derivatives'], [plain, 1, 'without']]) {
            const { lag, Z, document } = lagModel(fmu);
            for (const method of ['rodas5p', 'bdf']) {
                const result = await samplesOf(document(), { ...tolerant(method), jacobian: 'check' });
                assert.equal(result.integration.exactColumns, columns, `OpenModelica's Lag ${label}, ${method}: ${result.integration.exactColumns} exact columns, not ${columns}.`);
                if (fmu === withDerivatives) {
                    const [own] = result.modelExchangeDerivatives;
                    assert.equal(own.differenced, false, `OpenModelica's Lag ${label}, ${method}: its derivatives agree with its differences at the start: ${JSON.stringify(own)}.`);
                    ratios.push(own.ratio);
                }
                const check = result.integration.jacobianCheck;
                assert.ok(check.largestDifference <= 1e-5, `OpenModelica's Lag ${label}, ${method}: ${JSON.stringify(check)}.`);
                const last = result.samples.at(-1);
                const [x, z] = [valueAt(last, stateOf(lag, 'x')), valueAt(last, Z)];
                assert.ok(Math.abs(x - Math.exp(-STOP)) <= 1e-7 && Math.abs(z - 4 * (1 - Math.exp(-STOP))) <= 1e-7, `OpenModelica's Lag ${label}, ${method}: x ${x}, z ${z}.`);
                if (method === 'rodas5p') ends.push(z);
                measured.push(`${label} ${method} ${check.largestDifference.toExponential(1)}`);
            }
        }
        assert.ok(Math.abs(ends[0] - ends[1]) <= 1e-8, `OpenModelica's Lag with and without directional derivatives: z ${ends[0]} and ${ends[1]}.`);
        return `OpenModelica's Lag (FMI 2.0 ME) built with -d=-disableDirectionalDerivatives: 3 of 3 columns exact, by default: 1 of 3; the check's largest relative difference ${measured.join(', ')}; within 1e-7 of the exact solution and within ${Math.abs(ends[0] - ends[1]).toExponential(1)} of each other; at the run's start its derivatives' mismatch ${Math.max(...ratios).toExponential(1)} of the derived bound.`;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- Gradients and tuning through a Model Exchange node ------------------------------------------------------------------------------
// Lag with its input u reading Damping's mu' = rate (1 - mu) (rate tuned) and Follower's f' = gain (y - f) reading Lag's output y (gain
// tuned), y = 3x + u worked out at the stages: d(loss)/dp for loss = integral((f - 1)^2) + integral((x - 0.8)^2), each exact component
// within a relative 1e-5 of converged central differences (as tests/engine/programGradients.mjs judges them), the objective the same to the
// bit with sensitivities as without. Under Euler node by node, Runge–Kutta 4, Tsit5 and BDF both exact, with Lag's directional derivatives
// and without (central differences of its evaluation); under Rodas5P both differenced (programUnderStiff: a Rosenbrock step would need the
// FMU's second derivatives); Lag's own k tuned is differenced (nodeProgram: an FMU gives no derivatives by its parameters).
function gradientModel(fmu, method, { tuneK = false, lagBind = {}, step } = {}) {
    const MU = 21;
    const F = 31;
    const lag = fmuNode(1, 'Lag', fmu, { u: { stateId: MU }, ...(tuneK ? { k: { sharedParameterId: 90 } } : {}), ...lagBind });
    const y = stateOf(lag, 'y');
    const x = stateOf(lag, 'x');
    const damping = {
        id: 2, name: 'Damping', states: [{ id: MU, name: 'Mu', symbol: 'mu', initialValue: 0.5, unit: '' }],
        sourceTerms: [term(22, 2, 'mu', MU, 'rate (1 - mu)', ['Multiply', 'rate', ['Add', 1, ['Negate', 'mu']]], [stateBinding(2, MU, 'mu'), { kind: 'parameter', parameterId: 23, symbol: 'rate' }],
            [{ id: 23, name: 'Rate', symbol: 'rate', value: 0.5, unit: '1/s', mode: 'constant', tuning: { minimum: 0.05, maximum: 5 } }])]
    };
    const follower = { id: 3, name: 'Follower', states: [{ id: F, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '' }], sourceTerms: [] };
    const edge = {
        id: 40, name: 'Follows', source: { nodeId: 1, stateId: y }, target: { nodeId: 3, stateId: F }, directionality: 'directed', equation: '\\mathrm{gain}\\cdot(\\mathrm{sourceY}-\\mathrm{targetF})',
        equationModel: {
            latex: '', output: { role: 'target', stateId: F }, mathJson: ['Multiply', 'gain', ['Add', 'sourceY', ['Negate', 'targetF']]],
            bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: y, symbol: 'sourceY' }, { kind: 'state', role: 'target', nodeId: 3, stateId: F, symbol: 'targetF' }, { kind: 'parameter', parameterId: 41, symbol: 'gain' }]
        },
        parameters: [{ id: 41, name: 'Gain', symbol: 'gain', value: 2, unit: '1/s', mode: 'constant', tuning: { minimum: 0.1, maximum: 10 } }]
    };
    const configuration = { id: 900, globalTimeStep: step ?? (method === 'euler' ? 0.005 : 0.05), outputInterval: step ?? 0.05, ...(method === 'euler' ? {} : { method }),
        ...(['tsit5', 'bdf', 'rodas5p'].includes(method) ? { tolerance: { relative: 1e-9, absolute: 1e-9 } } : {}) };
    const document = project([lag, damping, follower], [edge], {
        runConfigurations: [configuration], activeRunConfigurationId: 900,
        ...(tuneK ? { sharedParameters: [{ id: 90, name: 'k', symbol: 'k', value: 1, unit: '', mode: 'constant', tuning: { minimum: 0.2, maximum: 5 } }] } : {})
    });
    const objective = { expression: 'integral((follower - 1)^2) + integral((x - 0.8)^2)', direction: 'minimise', targetTime: 3, timeStep: step ?? 0.05,
        variables: [{ name: 'follower', kind: 'state', id: F }, { name: 'x', kind: 'state', id: x }] };
    return { document, objective };
}

function checkPoints(label, check, expectedExact) {
    assert.deepEqual(check.exact, expectedExact, `${label}: exact ${JSON.stringify(check.exact)} (${check.reason}).`);
    let largestError = 0;
    for (const point of check.points) {
        if (expectedExact.some(Boolean)) assert.equal(point.unavailable, '', `${label}: no sensitivities at ${point.values}: ${point.unavailable}.`);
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
            largestError = Math.max(largestError, error);
            assert.ok(error < 1e-5, `${label}: parameter ${index} at ${point.values}: exact ${point.gradient[index]}, differences ${fine} (${error.toExponential(2)}).`);
        });
    }
    return largestError;
}

async function checkGradients() {
    const done = [];
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagGradients-'));
    try {
        const directional = await installLagFmu(packages, directory, { directional: true });
        const plain = await installLagFmu(packages, directory);
        for (const [fmu, label] of [[directional, 'with directional derivatives'], [plain, 'without']]) {
            const measured = [];
            for (const method of ['euler', 'rungeKutta4', 'tsit5', 'bdf']) {
                const { document, objective } = gradientModel(fmu, method);
                // In the order the fit tunes them: the gain, the rate.
                const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5], [0.5, 2]] }, options);
                assert.ok(check.available, 'The engine was not found.');
                measured.push(`${method} ${checkPoints(`Lag ${label}, ${method}`, check, [true, true]).toExponential(1)}`);
            }
            done.push(`Gradients through Lag ${label}: both parameters exact, largest relative error against converged differences ${measured.join(', ')}.`);
        }
        {
            const { document, objective } = gradientModel(directional, 'rodas5p');
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[0.5, 2]] }, options);
            assert.equal(check.reason, 'programUnderStiff', `Rodas5P with a Model Exchange node: ${check.reason}.`);
            checkPoints('Lag under Rodas5P', check, [false, false]);
        }
        {
            const { document, objective } = gradientModel(directional, 'rungeKutta4', { tuneK: true });
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[1, 0.5, 2]] }, options);
            assert.equal(check.reason, 'nodeProgram', `Lag's own k tuned: ${check.reason}.`);
            assert.equal(check.exact.filter(Boolean).length, check.exact.length - 1, `Lag's own k tuned: only k differenced (${JSON.stringify(check.exact)}).`);
        }
        {
            // Lag with an event indicator (installed with { chatter: true }): an event's instant moving with a parameter is not
            // differentiated, so the rate reaching it is differenced (modelExchangeEvents, or modelExchangeDiscrete for its eventsSeen); the gain stays exact.
            const chattering = await installLagFmu(packages, directory, { chatter: true });
            const { document, objective } = gradientModel(chattering, 'rungeKutta4');
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
            // Its eventsSeen is a discrete output the rate reaches too, which the check before the run sees first (modelExchangeDiscrete).
            assert.ok(['modelExchangeEvents', 'modelExchangeDiscrete'].includes(check.reason), `Lag with an event indicator: ${check.reason}.`);
            checkPoints('Lag with an event indicator', check, [true, false]);
        }
        done.push('Rodas5P with a Model Exchange node leaves the gradient to differences (programUnderStiff); Lag\'s own k tuned is differenced (nodeProgram), and the rate reaching an FMU with an event indicator (modelExchangeEvents), the others exact.');

        // Tuning round trip: rate and gain fitted (SLSQP, exact gradient) on the model with Lag in Model Exchange and on the same model in
        // equations (x' = -x + mu, y = 3x + mu) give the same values within 1e-4 relative (each fit stops at its own tolerance).
        const { document, objective } = gradientModel(directional, 'rungeKutta4');
        const fitted = await fitWithEngine(JSON.stringify(document), '', { backend: 'automatic', maxIterations: 300, objective }, options);
        // The same model in equations: Lag's x' = -x + mu beside Damping's mu in one node, and the follower reading 3x + mu (Lag's y as the
        // stages work it out) straight from them.
        const nativeDocument = structuredClone(document);
        const x = stateOf(nativeDocument.nodes[0], 'x');
        delete nativeDocument.requires;
        const damping = nativeDocument.nodes[1];
        nativeDocument.nodes = [{
            id: 1, name: 'Lag', states: [damping.states[0], { id: x, name: 'x', symbol: 'x', initialValue: 1, unit: '' }],
            sourceTerms: [
                { ...damping.sourceTerms[0], expressionModel: { ...damping.sourceTerms[0].expressionModel, bindings: [stateBinding(1, 21, 'mu'), { kind: 'parameter', parameterId: 23, symbol: 'rate' }] } },
                term(101, 1, 'x', x, '-x + mu', ['Add', ['Negate', 'x'], 'mu'], [stateBinding(1, x, 'x'), stateBinding(1, 21, 'mu')])
            ]
        }, nativeDocument.nodes[2]];
        const edge = nativeDocument.edges[0];
        edge.source = { nodeId: 1, stateId: x };
        edge.equation = '\\mathrm{gain}\\cdot(3\\mathrm{sourceX}+\\mathrm{sourceMu}-\\mathrm{targetF})';
        edge.equationModel = {
            latex: '', output: { role: 'target', stateId: 31 }, mathJson: ['Multiply', 'gain', ['Add', ['Multiply', 3, 'sourceX'], 'sourceMu', ['Negate', 'targetF']]],
            bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: x, symbol: 'sourceX' }, { kind: 'state', role: 'source', nodeId: 1, stateId: 21, symbol: 'sourceMu' },
                { kind: 'state', role: 'target', nodeId: 3, stateId: 31, symbol: 'targetF' }, { kind: 'parameter', parameterId: 41, symbol: 'gain' }]
        };
        const native = await fitWithEngine(JSON.stringify(nativeDocument), '', { backend: 'automatic', maxIterations: 300, objective }, options);
        const values = ({ report }) => report.finalParameters.map((entry) => entry.value);
        const [fromFmu, inEquations] = [values(fitted), values(native)];
        fromFmu.forEach((value, index) => {
            assert.ok(Math.abs(value - inEquations[index]) <= 1e-4 * Math.max(Math.abs(inEquations[index]), 1e-3),
                `Tuning round trip: parameter ${index} fitted ${value} with Lag in Model Exchange, ${inEquations[index]} in equations.`);
        });
        assert.equal(fitted.report.gradient, 'exact', `The fit with Lag in Model Exchange took the ${fitted.report.gradient} gradient.`);
        done.push(`Tuning round trip (exact gradient, ${fitted.report.backend}): gain and rate fitted ${fromFmu.map((value) => value.toPrecision(8)).join(', ')} with Lag in Model Exchange in ${fitted.report.evaluations} simulations, ${inEquations.map((value) => value.toPrecision(8)).join(', ')} in equations in ${native.report.evaluations}.`);
        return done;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- What the exact gradient cannot follow through a Model Exchange node, and what it must not lose --------------------------------------
// - Lag's time event (speedUpAt = 0.55, x' = -2 k x + u from then; no FMU event indicator) located at its instant with sensitivities as
//   without, between the global steps of 0.1, under Runge–Kutta 4, Tsit5 and BDF: the objective the same to the bit, both parameters exact.
// - A tuned start of Lag's own state x: the FMU sets its states at its initialization (its own start), and a tuned start of a state Lag
//   reads (Damping's mu, Lag's u): the FMU may work its states out from it there; both differenced (modelExchangeStart).
// - Lag's discrete output held (x at its last event, a sample and hold) in the objective: its jumps are not differentiated, so the rate
//   reaching Lag is differenced (modelExchangeDiscrete); the gain, which does not reach Lag, stays exact.
// - Under Euler node by node a Model Exchange node with a term of its own (z' = -a z + x on a state beside the FMU's): the node is not
//   followed, so a, tuned, is differenced (nodeProgram).
async function checkLimits() {
    const done = [];
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagLimits-'));
    try {
        const plain = await installLagFmu(packages, directory);
        const directional = await installLagFmu(packages, directory, { directional: true });
        const measured = [];
        for (const [fmu, label] of [[directional, 'with directional derivatives'], [plain, 'without']]) {
            for (const method of ['rungeKutta4', 'tsit5', 'bdf']) {
                const { document, objective } = gradientModel(fmu, method, { lagBind: { speedUpAt: { value: 0.55 } }, step: 0.1 });
                const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
                measured.push(`${method} ${label} ${checkPoints(`Lag's time event ${label}, ${method}`, check, [true, true]).toExponential(1)}`);
            }
        }
        done.push(`Lag's time event at 0.55 between global steps of 0.1, located with sensitivities as without (the objective the same to the bit), both parameters exact: ${measured.join(', ')}.`);

        // Lag's d der(x)/dx off by 0.05 % (5e-4): found at each run's start and differenced, so the gradients through Lag stay exact and
        // right (with Lag's wrong derivatives followed they were off by 3.4e-4 relative, said exact, under Runge–Kutta 4 and BDF alike).
        const wrongMeasured = [];
        for (const method of ['rungeKutta4', 'bdf']) {
            const { document, objective } = gradientModel(directional, method, { lagBind: { derivativeError: { value: 5e-4 } } });
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
            wrongMeasured.push(`${method} ${checkPoints(`Lag's derivative off by 5e-4, ${method}`, check, [true, true]).toExponential(1)}`);
        }
        done.push(`Lag's d der(x)/dx off by 5e-4 differenced at each run's start: both gradients exact and right (${wrongMeasured.join(', ')}).`);

        const tunedStart = async (adjust, label) => {
            const { document, objective } = gradientModel(directional, 'rungeKutta4');
            const tuned = adjust(document);
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [] }, options);
            const index = check.parameterIds.indexOf(tuned);
            assert.ok(index >= 0, `${label}: the tuned start is among ${JSON.stringify(check.parameterIds)}.`);
            assert.equal(Boolean(check.exact[index]), false, `${label}: the tuned start is differenced (${JSON.stringify(check.exact)}, ${check.reason}).`);
            assert.equal(check.reason, 'modelExchangeStart', `${label}: ${check.reason}.`);
            assert.equal(check.exact.filter(Boolean).length, check.exact.length - 1, `${label}: only the start differenced (${JSON.stringify(check.exact)}).`);
        };
        await tunedStart((document) => {
            const x = stateOf(document.nodes[0], 'x');
            const state = document.nodes[0].states.find((entry) => entry.id === x);
            state.tuning = { minimum: 0.1, maximum: 5 };
            return x;
        }, "A tuned start of Lag's x");
        await tunedStart((document) => {
            document.nodes[1].states[0].tuning = { minimum: 0.1, maximum: 5 };
            return document.nodes[1].states[0].id;
        }, "A tuned start of Damping's mu, Lag's input");
        done.push("A tuned start of Lag's own state, and of the state its input reads, differenced (modelExchangeStart); the rest exact.");

        {
            const discrete = await installLagFmu(packages, directory, { discrete: true });
            const { document, objective } = gradientModel(discrete, 'rungeKutta4', { lagBind: { speedUpAt: { value: 0.55 } }, step: 0.1 });
            const held = stateOf(document.nodes[0], 'held');
            objective.expression = 'integral((follower - 1)^2) + integral((held - 0.8)^2)';
            objective.variables = [objective.variables[0], { name: 'held', kind: 'state', id: held }];
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[2, 0.5]] }, options);
            assert.equal(check.reason, 'modelExchangeDiscrete', `Lag's discrete output in the objective: ${check.reason}.`);
            checkPoints("Lag's discrete output", check, [true, false]);
            done.push("Lag's discrete output held (sampled at its time event) in the objective: the rate reaching Lag differenced (modelExchangeDiscrete), the gain exact.");
        }

        {
            const { document, objective } = gradientModel(directional, 'euler');
            const lag = document.nodes[0];
            const x = stateOf(lag, 'x');
            const Z = 61;
            lag.states.push({ id: Z, name: 'z', symbol: 'z', initialValue: 0, unit: '' });
            lag.sourceTerms.push(term(62, 1, 'z', Z, '-a z + x', ['Add', ['Negate', ['Multiply', 'a', 'z']], 'x'], [stateBinding(1, Z, 'z'), stateBinding(1, x, 'x'), { kind: 'parameter', parameterId: 63, symbol: 'a' }],
                [{ id: 63, name: 'A', symbol: 'a', value: 1, unit: '1/s', mode: 'constant', tuning: { minimum: 0.1, maximum: 5 } }]));
            objective.expression = 'integral((follower - 1)^2) + integral((z - 0.5)^2)';
            objective.variables = [objective.variables[0], { name: 'z', kind: 'state', id: Z }];
            const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [] }, options);
            const index = check.parameterIds.indexOf(63);
            assert.ok(index >= 0, `Lag's own term: a is among ${JSON.stringify(check.parameterIds)}.`);
            assert.equal(Boolean(check.exact[index]), false, `Lag's own term under Euler: a is differenced (${JSON.stringify(check.exact)}, ${check.reason}).`);
            assert.equal(check.reason, 'nodeProgram', `Lag's own term under Euler: ${check.reason}.`);
            done.push("Under Euler node by node, a Model Exchange node with a term of its own is not followed: that term's parameter differenced (nodeProgram).");
        }
        return done;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- Float32 ports, and a point the run never reaches ----------------------------------------------------------------------------------
// Feedthrough (FMI 3.0) with directional derivatives (fixtures/modelExchange/feedthroughDirectional.mjs), its Float32 continuous input
// reading a (a(0) = 1) and a' = -1000 y from its Float32 continuous output y = a: the Jacobian's one column exact through the Float32 ports
// (d y / d a = 1 from the FMU), so Rodas5P at 1e-6 takes about the steps of a' = -1000 a in equations, not the many of a Jacobian missing it.
// Lag without directional derivatives, x' not a number above x = 1 (nanAbove), from x(0) = 1 and falling: the stability pass at the run's
// start is not made by differences of an FMU the method itself does not difference (they would leave the run's points), so the run runs.
async function checkPortsAndPoints() {
    const done = [];
    const feedthrough = await installDirectionalFeedthrough(packages);
    if (feedthrough.message) {
        done.push(`Feedthrough's Float32 ports skipped: ${feedthrough.message}`);
    } else {
        const A = 71;
        const node = fmuNode(1, 'Feedthrough', feedthrough, { float32ContinuousInput: { stateId: A } });
        const y = stateOf(node, 'float32ContinuousOutput');
        const around = { id: 2, name: 'Around', states: [{ id: A, name: 'a', symbol: 'a', initialValue: 1, unit: '' }], sourceTerms: [] };
        const edge = {
            id: 72, name: 'Decays', source: { nodeId: 1, stateId: y }, target: { nodeId: 2, stateId: A }, directionality: 'directed', equation: '-1000 y', parameters: [],
            equationModel: { latex: '-1000 y', output: { role: 'target', stateId: A }, mathJson: ['Multiply', -1000, 'y'], bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: y, symbol: 'y' }] }
        };
        const configuration = { targetTime: 1, globalTimeStep: 0.125, outputInterval: 0.125, method: 'rodas5p', tolerance: { relative: 1e-6, absolute: 1e-6 } };
        const withFmu = await samplesOf(project([node, around], [edge]), configuration);
        const native = await samplesOf(project([{ ...around, sourceTerms: [term(73, 2, 'a', A, '-1000 a', ['Multiply', -1000, 'a'], [stateBinding(2, A, 'a')])] }]), configuration);
        assert.equal(withFmu.integration.exactColumns, 1, `Feedthrough's Float32 ports: the column exact (${withFmu.integration.exactColumns}).`);
        // Its own derivatives used: the differences through Float32 ports are noisy (the input and output rounded to Float32), which the
        // comparison's bound takes from the evaluations' fourth difference.
        const [own] = withFmu.modelExchangeDerivatives;
        assert.equal(own.differenced, false, `Feedthrough's derivatives agree with its (Float32) differences at the start: ${JSON.stringify(own)}.`);
        assert.ok(withFmu.integration.steps <= 1.5 * native.integration.steps + 2, `Feedthrough's Float32 ports: Rodas5P takes ${withFmu.integration.steps} steps, in equations ${native.integration.steps}.`);
        done.push(`Feedthrough (FMI 3.0) with directional derivatives through Float32 ports: a' = -1000 y, y = a, its column exact; Rodas5P at 1e-6 takes ${withFmu.integration.steps} steps (in equations ${native.integration.steps}); at the run's start its derivative 1 against Float32 differences ${own.differences.toPrecision(6)}, ${own.ratio.toPrecision(2)} of the derived bound.`);
    }
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagPoints-'));
    try {
        const plain = await installLagFmu(packages, directory);
        const steps = [];
        for (const method of ['rungeKutta4', 'tsit5']) {
            const { lag, Z, document } = lagModel(plain, { nanAbove: { value: 1 } });
            const configuration = method === 'rungeKutta4' ? { targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method } : tolerant(method, 1e-8);
            const result = await run(document(), configuration);
            assert.ok(!result.error, `Lag with x' not a number above 1 under ${method}: ${result.error}.`);
            const last = result.samples.at(-1);
            const x = valueAt(last, stateOf(lag, 'x'));
            assert.ok(Math.abs(x - 3 * Math.exp(-STOP)) < 1e-5, `Lag under ${method}: x(2) = ${x}, exactly ${3 * Math.exp(-STOP)}.`);
            assert.ok(Math.abs(valueAt(last, Z) - (7 - 13 * Math.exp(-STOP))) < 1e-5, `Lag under ${method}: z(2) = ${valueAt(last, Z)}.`);
            steps.push(method);
        }
        done.push(`Lag without directional derivatives, x' not a number above 1 from x(0) = 1: ${steps.join(' and ')} run and end at the exact solution; no stability pass by differences at the start.`);
        // With directional derivatives the comparison at the run's start reaches x > 1, where x' is not a number: not comparable, so Lag is
        // differenced for the run (said, modelExchangeDerivativesUnchecked), and the run under Tsit5 runs on as without them.
        const directional = await installLagFmu(packages, directory, { directional: true });
        const { lag, document } = lagModel(directional, { nanAbove: { value: 1 } });
        const result = await run(document(), tolerant('tsit5', 1e-8));
        assert.ok(!result.error, `Lag with directional derivatives and x' not a number above 1 under Tsit5: ${result.error}.`);
        assert.equal(result.modelExchangeDerivatives[0].failed, true, `Lag's comparison failed: ${JSON.stringify(result.modelExchangeDerivatives)}.`);
        assert.ok(result.stabilityFindings.some((finding) => finding.code === 'modelExchangeDerivativesUnchecked'), `Said: ${JSON.stringify(result.stabilityFindings)}.`);
        assert.ok(Math.abs(valueAt(result.samples.at(-1), stateOf(lag, 'x')) - 3 * Math.exp(-STOP)) < 1e-5, 'Lag under Tsit5 after its comparison failed: x(2).');
        done.push('Lag with directional derivatives, x\' not a number at the comparison\'s points: differenced for the run and said; Tsit5 runs on to the exact solution.');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
    return done;
}

// ---- The stability analysis with a Model Exchange node ---------------------------------------------------------------------------------
// The validator cannot judge a model with an FMU in Model Exchange before it runs (its derivatives are the FMU's); the run judges it at
// its start with the FMU's derivatives and words it as the validator does. VanDerPol (FMI 3.0) at mu = 100 from (2, 0): eigenvalues of
// [[0, 1], [-1, -300]], -300.0033 and -0.0033334, so stiff (ratio 9.0e4) under Adaptive, and Runge–Kutta 4 at a step of 0.1 unstable (its
// stable step on the real axis is 2.785 / 300.0033 s, so 11 steps per global step). At mu = 1 under Rodas5P nothing is said.
async function checkStability() {
    const fmu = await installReferenceFmu('3.0', 'VanDerPol', packages);
    const node = fmuNode(1, 'VanDerPol', fmu, { mu: { value: 100 } });
    const adaptive = await samplesOf(project([node]), { targetTime: 0.01, globalTimeStep: 0.01, outputInterval: 0.01, method: 'tsit5', tolerance: { relative: 1e-6, absolute: 1e-6 } });
    const stiff = adaptive.stabilityFindings.find((finding) => finding.code === 'numericsStiffModel');
    assert.ok(stiff, `VanDerPol at mu = 100 under Adaptive is said to be stiff: ${JSON.stringify(adaptive.stabilityFindings)}.`);
    const ratio = stiff.arguments.find((argument) => argument.name === 'ratio')?.number;
    const exactRatio = (150 + Math.sqrt(150 ** 2 - 1)) / (150 - Math.sqrt(150 ** 2 - 1));
    assert.ok(Math.abs(ratio - exactRatio) / exactRatio < 1e-6, `The stiffness ratio is ${ratio}, exactly ${exactRatio}.`);
    const fixed = await samplesOf(project([node]), { targetTime: 0.1, globalTimeStep: 0.1, outputInterval: 0.1, method: 'rungeKutta4' });
    const unstable = fixed.stabilityFindings.find((finding) => finding.code === 'numericsPotentiallyUnstable');
    assert.ok(unstable, `Runge–Kutta 4 at 0.1 on VanDerPol at mu = 100 is said to be unstable: ${JSON.stringify(fixed.stabilityFindings)}.`);
    const required = unstable.arguments.find((argument) => argument.name === 'requiredSteps')?.number;
    assert.equal(required, 11, `It needs ${required} steps per global step.`);
    const quiet = await samplesOf(project([fmuNode(1, 'VanDerPol', fmu)]), tolerant('rodas5p'));
    assert.deepEqual(quiet.stabilityFindings.filter((finding) => finding.code.startsWith('numerics')), [], 'Nothing is said of VanDerPol at mu = 1 under Rodas5P.');
    return [`The stability analysis with an FMU in Model Exchange, at the run's start with its derivatives: VanDerPol at mu = 100 stiff under Adaptive (ratio ${ratio.toPrecision(6)}, exactly ${exactRatio.toPrecision(6)}), Runge–Kutta 4 at 0.1 unstable (${required} steps per global step needed), nothing said at mu = 1 under Rodas5P.`];
}

// KONJUGATE_MODEL_EXCHANGE_JACOBIANS_SECTIONS (names, comma separated) runs only those sections, for work on one of them.
const only = process.env.KONJUGATE_MODEL_EXCHANGE_JACOBIANS_SECTIONS?.split(',');
const section = async (name, body) => {
    if (!only || only.includes(name)) lines.push(...await body());
};
try {
    await section('stability', checkStability);
    await section('gradients', checkGradients);
    await section('limits', checkLimits);
    await section('ports', checkPortsAndPoints);
    await section('lag', checkLag);
    await section('vanDerPol', checkVanDerPol);
    await section('roberts', checkRoberts);
    if (process.env.KONJUGATE_OPENMODELICA_HOME) await section('openModelica', async () => [await checkOpenModelica(process.env.KONJUGATE_OPENMODELICA_HOME)]);
    else if (!only) lines.push('OpenModelica checks skipped: set KONJUGATE_OPENMODELICA_HOME to an OpenModelica installation to run them.');
    console.log(`fmiModelExchangeJacobians: ${only ? `${only.join(', ')} ` : ''}passed.\n  ${lines.join("\n  ")}`);
} finally {
    await rm(packages, { recursive: true, force: true });
}
