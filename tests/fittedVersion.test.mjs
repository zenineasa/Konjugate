/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Making a part's fitted version in the app (docs/proposals/fittedParts.md, stage 4): what the dialog works out without the page, and the
// Run dialog's Parts with a fitted version.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    candidateRows, choiceProblems, coefficientCount, defaultDegree, defaultSettle, estimatedSeconds, fittedObject, fittedUsable, heldOutSummary,
    initialInputChoices, initialOutputChoices, largestDifference, newPlan, plannedRuns, planMatches, residualsByInput, rowsFitted, fitAgainstInput,
    suggestedRunCount, withMoreRuns, withTopUp
} from '../src/fittedVersion.mjs';
import { documentHasFittedVersions, fittedPartsRequirement, withFittedUse } from '../src/fittedParts.mjs';
import { planPoints } from '../src/fittedSampling.mjs';

test('the runs suggested are three for each coefficient of the most flexible candidate tried', () => {
    assert.equal(coefficientCount(1, 4), 5);
    assert.equal(coefficientCount(2, 2), 6);
    assert.equal(coefficientCount(3, 3), 20);
    assert.equal(coefficientCount(6, 2), 28);
    assert.deepEqual([1, 2, 3, 4, 6].map(defaultDegree), [4, 4, 3, 2, 2]);
    assert.equal(suggestedRunCount(1, 4), 15);
    assert.equal(suggestedRunCount(1, 1), 12, 'never fewer than 12');
    assert.equal(suggestedRunCount(3, 3), 60);
    // The second run's time, the runs left spread over the processes.
    assert.equal(estimatedSeconds(10, 25, 4), 70);
    assert.equal(estimatedSeconds(10, 0, 4), 0);
});

test('inputs start from a fit kept, else from the last run\'s range, else held at their value; outputs all ticked at first', () => {
    const ports = { inputs: [{ key: 'u', unit: 'K' }, { key: 'k', unit: '' }], outputs: [{ key: 'y', unit: 'W' }, { key: 'ySd', unit: 'W' }] };
    assert.deepEqual(initialInputChoices(ports, { values: { u: 300, k: 0.2 }, ranges: { u: { minimum: 290, maximum: 900 } } }), [
        { key: 'u', unit: 'K', vary: true, minimum: 290, maximum: 900, value: 300 },
        { key: 'k', unit: '', vary: false, minimum: null, maximum: null, value: 0.2 }
    ]);
    // A range that did not move is no range.
    assert.equal(initialInputChoices(ports, { values: { u: 300 }, ranges: { u: { minimum: 300, maximum: 300 } } })[0].vary, false);
    const fitted = { inputs: [{ key: 'u', minimum: 1, maximum: 2 }, { key: 'k', value: 0.5 }], outputs: [{ key: 'y', standardDeviation: 'ySd' }] };
    assert.deepEqual(initialInputChoices(ports, { fitted, values: { u: 300, k: 0.2 } }).map(({ vary, minimum, maximum, value }) => ({ vary, minimum, maximum, value })), [
        { vary: true, minimum: 1, maximum: 2, value: 300 }, { vary: false, minimum: null, maximum: null, value: 0.5 }]);
    assert.deepEqual(initialOutputChoices(ports).map((output) => output.fit), [true, true]);
    assert.deepEqual(initialOutputChoices(ports, fitted), [{ key: 'y', unit: 'W', fit: true, standardDeviation: 'ySd' }, { key: 'ySd', unit: 'W', fit: false, standardDeviation: '' }]);
});

test('choices that cannot be sampled are named', () => {
    const inputs = [{ key: 'u', vary: true, minimum: 1, maximum: 2 }, { key: 'k', vary: false, value: 0.2 }];
    const outputs = [{ key: 'y', fit: true, standardDeviation: 'ySd' }, { key: 'ySd', fit: false }];
    assert.deepEqual(choiceProblems(inputs, outputs, 12), []);
    assert.deepEqual(choiceProblems([{ ...inputs[0], vary: false, value: 1 }, inputs[1]], outputs, 12).map((problem) => problem.code), ['noInputVaried']);
    assert.deepEqual(choiceProblems([{ ...inputs[0], maximum: 1 }, { ...inputs[1], value: null }], outputs, 12), [{ code: 'range', key: 'u' }, { code: 'heldValue', key: 'k' }]);
    assert.deepEqual(choiceProblems(inputs, [{ key: 'y', fit: true, standardDeviation: 'y' }], 3).map((problem) => problem.code), ['deviation', 'runs']);
    assert.deepEqual(choiceProblems(inputs, [{ ...outputs[0] }, { key: 'ySd', fit: true }], 12), [{ code: 'deviation', key: 'y' }]);
    assert.deepEqual(choiceProblems(inputs, [{ key: 'y', fit: false }], 12).map((problem) => problem.code), ['noOutputFitted']);
});

test('a plan samples the varied inputs, grows by more runs or by runs placed, and is matched by the same ranges', () => {
    const inputs = [{ key: 'u', vary: true, minimum: 0, maximum: 4 }, { key: 'k', vary: false, value: 1 }];
    const plan = newPlan({ inputs, count: 10, timeStep: 0.5, settle: defaultSettle(true, 0.5), maximumDegree: 2 });
    assert.deepEqual(plan.ranges, [{ key: 'u', minimum: 0, maximum: 4 }]);
    assert.deepEqual(plan.settle, { rule: 'window', duration: 50, window: 5, tolerance: 1e-6 });
    assert.deepEqual(defaultSettle(false), { rule: 'none' });
    assert.equal(plannedRuns(plan), 10);
    assert.equal(planPoints(plan).length, 10);
    const grown = withTopUp(withMoreRuns(plan, 5), [{ u: 1 }, { u: 3 }]);
    assert.equal(plannedRuns(grown), 17);
    // The runs made stay where they were: more runs only add to the end.
    assert.deepEqual(planPoints(grown).slice(0, 10), planPoints(plan));
    assert.deepEqual(planPoints(grown).slice(15), [{ u: 1 }, { u: 3 }]);
    assert.ok(planMatches(plan, inputs));
    assert.ok(!planMatches(plan, [{ ...inputs[0], maximum: 5 }, inputs[1]]));
    assert.ok(!planMatches(plan, [inputs[0], { ...inputs[1], vary: true, minimum: 0, maximum: 1 }]));
    assert.ok(!planMatches(null, inputs));
});

// A report as fitTable writes it, for one output over one input.
const samples = [
    { index: 0, inputs: { u: 0 }, outputs: { y: 1 }, settled: true },
    { index: 1, inputs: { u: 1 }, outputs: { y: 3.1 }, settled: true },
    { index: 2, inputs: { u: 2 }, outputs: { y: 4.9 }, settled: true },
    { index: 3, inputs: { u: 3 }, outputs: { y: null }, settled: true },
    { index: 4, inputs: { u: 4 }, outputs: {}, failed: true, settled: false },
    { index: 5, inputs: { u: 5 }, outputs: { y: 11 }, settled: false },
    { index: 6, inputs: { u: 4 }, outputs: { y: 9 }, settled: true }
];
const report = {
    reportVersion: 1, rows: 7, folds: 5, seed: 1, inputs: ['u'],
    outputs: [{
        key: 'y', rows: 4, rowsLeftOut: 1, weighted: false, best: 'poly:2', threshold: 0.2, preselected: 'poly:1', curve: { middles: { u: 2 }, points: { u: [0, 2, 4] } },
        candidates: [
            { id: 'poly:2', description: 'degree 2 in u', family: 'polynomial', coefficientCount: 3, coefficients: [], mathJson: ['Add', 1, ['Multiply', 2, 'u'], ['Power', 'u', 2]], score: 0.1, errors: { rms: 0.1, rmsOfSpread: 0.0125 }, signChange: false, heldOutPredictions: [1.1, 3, 5, 8.8] },
            { id: 'poly:1', description: 'degree 1 in u', family: 'polynomial', coefficientCount: 2, coefficients: [], mathJson: ['Add', 1, ['Multiply', 2, 'u']], score: 0.15, errors: { rms: 0.15, rmsOfSpread: 0.01875 }, signChange: false, heldOutPredictions: [0.9, 3, 5.1, 9.2], fittedValues: [1, 3, 5, 9], curves: { u: [1, 5, 9] } },
            { id: 'logOutput:1', description: 'ln y degree 1', family: 'logOutput', coefficientCount: 2, coefficients: [], mathJson: ['Exp', 'u'], score: 2, errors: { rms: 2, rmsOfSpread: 0.25 }, signChange: true }
        ]
    }]
};

test('the candidates are listed with their counts, flags and whether the runs can tell them from the preselected one', () => {
    const rows = candidateRows(report.outputs[0]);
    assert.deepEqual(rows.map(({ id, coefficientCount: count, preselected, withinNoise, signChange }) => ({ id, count, preselected, withinNoise, signChange })), [
        { id: 'poly:2', count: 3, preselected: false, withinNoise: true, signChange: false },
        { id: 'poly:1', count: 2, preselected: true, withinNoise: true, signChange: false },
        { id: 'logOutput:1', count: 2, preselected: false, withinNoise: false, signChange: true }
    ]);
});

test('the residuals are of the runs the fit read, in its order, against each input', () => {
    assert.deepEqual(rowsFitted(samples, ['u'], 'y').map((sample) => sample.index), [0, 1, 2, 6]);
    const residuals = residualsByInput(samples, ['u'], report.outputs[0], report.outputs[0].candidates[1]);
    assert.deepEqual(residuals.u.map((point) => point.x), [0, 1, 2, 4]);
    assert.deepEqual(residuals.u.map((point) => Number(point.residual.toFixed(6))), [-0.1, -0.1, 0.2, 0.2]);
    assert.equal(residualsByInput(samples, ['u'], report.outputs[0], report.outputs[0].candidates[2]), null, 'none without its predictions');
    // A weighted fit reads only the runs with a standard deviation above 0.
    const weighted = samples.map((sample, index) => ({ ...sample, standardDeviations: { y: index === 1 ? 0 : 0.1 } }));
    assert.deepEqual(rowsFitted(weighted, ['u'], 'y', true).map((sample) => sample.index), [0, 2, 6]);
});

test('the fit chart pairs each run the fit read with the fit at it, draws the curve when one input varies, and needs the candidate\'s values', () => {
    const output = report.outputs[0];
    const chart = fitAgainstInput(samples, ['u'], output, output.candidates[1], 'u');
    assert.deepEqual(chart.runs, [{ x: 0, value: 1, deviation: null, fitted: 1 }, { x: 1, value: 3.1, deviation: null, fitted: 3 }, { x: 2, value: 4.9, deviation: null, fitted: 5 }, { x: 4, value: 9, deviation: null, fitted: 9 }]);
    assert.deepEqual(chart.line, { x: [0, 2, 4], y: [1, 5, 9] });
    assert.equal(fitAgainstInput(samples, ['u'], output, output.candidates[2], 'u'), null, 'none without its values');
    assert.equal(fitAgainstInput(samples, ['u'], output, output.candidates[1], 'w'), null, 'none against an input not varied');
    // Two inputs varied: no curve, since the runs do not lie along one; the fit is shown at each run instead.
    const two = samples.map((sample) => ({ ...sample, inputs: { ...sample.inputs, w: 1 } }));
    const twoReport = { ...output, curve: { middles: { u: 2, w: 1 }, points: { u: [0, 2, 4], w: [1, 1, 1] } } };
    const twoChart = fitAgainstInput(two, ['u', 'w'], twoReport, { ...output.candidates[1], curves: { u: [1, 5, 9], w: [5, 5, 5] } }, 'u');
    assert.equal(twoChart.line, null);
    assert.deepEqual(twoChart.runs.map((run) => run.fitted), [1, 3, 5, 9]);
    // Weighted: each run carries its standard deviation.
    const weighted = samples.map((sample) => ({ ...sample, standardDeviations: { y: 0.1 } }));
    assert.deepEqual(fitAgainstInput(weighted, ['u'], { ...output, weighted: true }, output.candidates[1], 'u').runs.map((run) => run.deviation), [0.1, 0.1, 0.1, 0.1]);
});

test('the fitted object keeps the chosen equation, its errors, the candidates and the runs, and the part says live until changed', () => {
    const inputs = [{ key: 'u', unit: 'K', vary: true, minimum: 0, maximum: 4 }, { key: 'k', unit: '', vary: false, value: 0.2 }];
    const outputs = [{ key: 'y', unit: 'W', fit: true, standardDeviation: '' }];
    const plan = newPlan({ inputs, count: 7 });
    const toLatex = (mathJson) => JSON.stringify(mathJson);
    const fitted = fittedObject({ inputs, outputs, plan, samples, report, toLatex });
    assert.equal(fitted.use, 'live');
    assert.equal(fitted.outsideRange, undefined, 'warn, the default, is not written');
    assert.deepEqual(fitted.inputs, [{ key: 'u', unit: 'K', minimum: 0, maximum: 4 }, { key: 'k', unit: '', value: 0.2 }]);
    const [output] = fitted.outputs;
    assert.equal(output.candidate, 'poly:1', 'the preselected one, unless another is chosen');
    assert.deepEqual(output.equation, { latex: toLatex(report.outputs[0].candidates[1].mathJson), mathJson: report.outputs[0].candidates[1].mathJson });
    assert.deepEqual(output.fit, { rows: 4, rowsLeftOut: 1, weighted: false, best: 'poly:2', threshold: 0.2, preselected: 'poly:1', folds: 5, seed: 1 });
    assert.equal(output.candidates.length, 3);
    assert.ok(output.candidates.every((candidate) => !('heldOutPredictions' in candidate) && !('fittedValues' in candidate) && !('curves' in candidate) && typeof candidate.latex === 'string'));
    assert.equal(fitted.samples, samples);
    assert.equal(fitted.plan, plan);
    assert.ok(fittedUsable(fitted));
    assert.deepEqual(heldOutSummary(fitted), { relative: 0.01875 });
    // Another chosen; the part's use and source kept; outside the range said when it is not warn.
    const again = fittedObject({ previous: { ...fitted, use: 'fitted', source: { konjugate: '3.0.0' } }, inputs, outputs, outsideRange: 'stop', plan, samples, report, choices: { y: 'poly:2' }, toLatex });
    assert.equal(again.outputs[0].candidate, 'poly:2');
    assert.equal(again.use, 'fitted');
    assert.deepEqual(again.source, { konjugate: '3.0.0' });
    assert.equal(again.outsideRange, 'stop');
    // Runs kept without a fit: no equation, not usable; a fit kept before stays when there is no new report.
    const runsOnly = fittedObject({ inputs, outputs, plan, samples });
    assert.deepEqual(runsOnly.outputs, [{ key: 'y', unit: 'W' }]);
    assert.ok(!fittedUsable(runsOnly));
    assert.deepEqual(fittedObject({ previous: fitted, inputs, outputs, plan, samples }).outputs[0].equation, output.equation);
    // Weighted: the standardised error is said.
    assert.deepEqual(heldOutSummary({ outputs: [{ errors: { standardisedRms: 1.2, rmsOfSpread: 0.1 }, fit: { weighted: true } }] }), { standardised: 1.2 });
    assert.equal(heldOutSummary({ outputs: [{ key: 'y' }] }), null);
});

test('the largest difference between two runs, and when', () => {
    assert.deepEqual(largestDifference([0, 1, 2, 3], [1, 2, 3, 4], [1, 2.5, 2.2, 4]), { difference: -0.7999999999999998, time: 2 });
    assert.equal(largestDifference([], [], []), null);
});

// A model with a node program fitted and a relationship fitted but not usable (no equation), for the Run dialog's override.
function project(use) {
    const equation = { latex: '2u', mathJson: ['Multiply', 2, 'u'] };
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, ...(use === 'fitted' ? { requires: ['other', fittedPartsRequirement] } : { requires: ['other'] }),
        nodes: [
            { id: 1, name: 'A', states: [], sourceTerms: [{ id: 5, implementation: { kind: 'python', source: '', fitted: { use: 'live', inputs: [], outputs: [{ key: 'r', equation }] } } }] },
            { id: 2, name: 'B', states: [], sourceTerms: [], implementation: { kind: 'python', source: '', fitted: { use, inputs: [{ key: 'u', minimum: 0, maximum: 1 }], outputs: [{ key: 'y', equation }] } } }
        ],
        edges: [{ id: 3, source: { nodeId: 1 }, target: { nodeId: 2 }, implementation: { kind: 'python', source: '', fitted: { use: 'live', inputs: [], outputs: [{ key: 'f' }] } } }]
    };
}

test('Parts with a fitted version runs every part as it says, fitted where it can be, or live; requires follows', () => {
    const live = project('live');
    assert.equal(withFittedUse(live, 'asSaid'), live, 'as each part says: the document as it is');
    const fitted = withFittedUse(live, 'fitted');
    assert.equal(fitted.nodes[1].implementation.fitted.use, 'fitted');
    assert.equal(fitted.nodes[0].sourceTerms[0].implementation.fitted.use, 'fitted');
    assert.equal(fitted.edges[0].implementation.fitted.use, 'live', 'a relationship with no equation stays live');
    assert.deepEqual(fitted.requires, ['other', fittedPartsRequirement]);
    assert.equal(live.nodes[1].implementation.fitted.use, 'live', 'the document itself is not changed');
    const backToLive = withFittedUse(project('fitted'), 'live');
    assert.ok([backToLive.nodes[1], backToLive.nodes[0].sourceTerms[0], backToLive.edges[0]].every((entry) => entry.implementation.fitted.use === 'live'));
    assert.deepEqual(backToLive.requires, ['other']);
    // One part alone, as Compare live and fitted runs it.
    const one = withFittedUse(live, 'fitted', { kind: 'ownPart', nodeId: 1, termId: 5 });
    assert.equal(one.nodes[0].sourceTerms[0].implementation.fitted.use, 'fitted');
    assert.equal(one.nodes[1].implementation.fitted.use, 'live');
    const noRequires = withFittedUse({ ...project('fitted'), requires: [fittedPartsRequirement] }, 'live');
    assert.equal(noRequires.requires, undefined, 'an empty requires is left out');
    assert.ok(documentHasFittedVersions(live));
    assert.ok(!documentHasFittedVersions({ nodes: [{ implementation: { fitted: { outputs: [{ key: 'y' }] } } }], edges: [] }));
});
