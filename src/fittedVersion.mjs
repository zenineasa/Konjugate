/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Making a part's fitted version in the app (docs/proposals/fittedParts.md, recommendation 7): what Make a fitted version… works out
// from the part and the person's choices, without the page: the inputs and outputs it offers, the runs it suggests, the plan, the
// candidates it lists from fitTable's report, the residuals it charts, and the `fitted` object it keeps. The renderer draws them
// (src/renderer/fittedVersionDialog.mjs); the main process runs the samples and the fit (src/fittedPartsRunner.mjs).

import { partNeedsSettling, partPorts } from './fittedBench.mjs';

// How many coefficients a polynomial of total degree `degree` in `inputs` inputs, with cross terms, has: the most flexible candidate
// fitTable tries at that degree.
export function coefficientCount(inputs, degree) {
    let count = 1;
    for (let index = 1; index <= degree; index += 1) count = (count * (inputs + index)) / index;
    return Math.round(count);
}

// The highest degree offered first: up to 4 for one or two varied inputs, 3 for three, 2 beyond, so the runs it asks for stay within
// reach of a slow part.
export const defaultDegree = (varied) => (varied <= 2 ? 4 : varied === 3 ? 3 : 2);

// At least three runs for each coefficient of the most flexible candidate, and never fewer than 12.
export const suggestedRunCount = (varied, degree) => Math.max(12, 3 * coefficientCount(Math.max(1, varied), degree));

// Seconds the runs left would take, given one run's (the second trial run's, since the first builds a program or an FMU), with
// `concurrency` running at once.
export const estimatedSeconds = (secondsPerRun, runs, concurrency = 1) => Math.ceil(Math.max(0, runs) / Math.max(1, concurrency)) * Math.max(0, secondsPerRun);

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

// The program's inputs and outputs as the dialog lists them, each with its unit when the part declares one: `units` is
// { inputs: { key: unit }, outputs: { key: unit } } (from the program's source, or an FMU's description).
export function dialogPorts(implementation, units = {}) {
    const { inputs, outputs } = partPorts(implementation);
    return {
        inputs: inputs.map((key) => ({ key, unit: units.inputs?.[key] ?? '' })),
        outputs: outputs.map((output) => ({ key: output.key, unit: units.outputs?.[output.key] ?? '' }))
    };
}

// What each input starts as in the dialog: from the part's fitted version when it has one; otherwise varied over the range its bound
// state took in the last run (`ranges`: { key: { minimum, maximum } }) when it took one, and held at its current value (`values`) when not.
export function initialInputChoices(ports, { fitted = null, values = {}, ranges = {} } = {}) {
    return ports.inputs.map(({ key, unit }) => {
        const kept = (fitted?.inputs ?? []).find((input) => input.key === key);
        if (kept) return { key, unit, vary: finite(kept.minimum) && finite(kept.maximum), minimum: kept.minimum ?? null, maximum: kept.maximum ?? null, value: kept.value ?? values[key] ?? 0 };
        const range = ranges[key];
        const spread = range && finite(range.minimum) && finite(range.maximum) && range.maximum > range.minimum;
        return { key, unit, vary: Boolean(spread), minimum: spread ? range.minimum : null, maximum: spread ? range.maximum : null, value: finite(values[key]) ? values[key] : 0 };
    });
}

// Each output ticked to fit, and any other output it names as its standard deviation, from the fitted version when it has one.
export function initialOutputChoices(ports, fitted = null) {
    return ports.outputs.map(({ key, unit }) => {
        const kept = (fitted?.outputs ?? []).find((output) => output.key === key);
        return { key, unit, fit: fitted ? Boolean(kept) : true, standardDeviation: kept?.standardDeviation ?? '' };
    });
}

// What is wrong with the choices, as { code, key } for the page to say (an empty list when they can be sampled): no input varied, a
// range not a number or not below its maximum, a held value not a number, no output fitted, an output that is its own standard deviation
// or a fitted one's, and too few runs for a fit.
export function choiceProblems(inputs, outputs, runs) {
    const problems = [];
    if (!inputs.some((input) => input.vary)) problems.push({ code: 'noInputVaried' });
    for (const input of inputs) {
        if (input.vary && !(finite(input.minimum) && finite(input.maximum) && input.minimum < input.maximum)) problems.push({ code: 'range', key: input.key });
        if (!input.vary && !finite(input.value)) problems.push({ code: 'heldValue', key: input.key });
    }
    const fitted = outputs.filter((output) => output.fit);
    if (!fitted.length) problems.push({ code: 'noOutputFitted' });
    for (const output of fitted) {
        if (output.standardDeviation && (output.standardDeviation === output.key || fitted.some((other) => other.key === output.standardDeviation))) problems.push({ code: 'deviation', key: output.key });
    }
    if (!(Number.isInteger(runs) && runs >= 4)) problems.push({ code: 'runs' });
    return problems;
}

// The settling a part that remembers is run with: `timeStep` seconds a step, `duration` seconds a run, each output averaged over the last
// `window` seconds, whose two halves' averages agree within `tolerance` (relative). A part that keeps nothing needs one step and no settling.
export function defaultSettle(needsSettling, timeStep = 1) {
    return needsSettling ? { rule: 'window', duration: 100 * timeStep, window: 10 * timeStep, tolerance: 1e-6 } : { rule: 'none' };
}

export { partNeedsSettling };

// The plan of a new sampling: a seeded Latin hypercube over the varied inputs, corners first, `count` runs.
export function newPlan({ inputs, count, seed = 1, timeStep = 1, settle = { rule: 'none' }, maximumDegree = 4 }) {
    const ranges = inputs.filter((input) => input.vary).map((input) => ({ key: input.key, minimum: input.minimum, maximum: input.maximum }));
    return { method: 'latinHypercube', seed, ranges, blocks: [{ kind: 'initial', count }], timeStep, settle, maximumDegree };
}

// Whether a plan samples the same inputs over the same ranges as these choices, so its runs may be kept and more added to them.
export function planMatches(plan, inputs) {
    const ranges = inputs.filter((input) => input.vary);
    return Boolean(plan) && plan.ranges.length === ranges.length && plan.ranges.every((range, index) => range.key === ranges[index].key
        && range.minimum === ranges[index].minimum && range.maximum === ranges[index].maximum);
}

// How many runs a plan places.
export const plannedRuns = (plan) => (plan?.blocks ?? []).reduce((sum, block) => sum + (block.kind === 'topUp' ? block.points.length : block.count), 0);

// A plan with `count` more runs spread over the same ranges, or with `points` placed where the fit is least sure.
export const withMoreRuns = (plan, count) => ({ ...plan, blocks: [...plan.blocks, { kind: 'more', count }] });
export const withTopUp = (plan, points) => ({ ...plan, blocks: [...plan.blocks, { kind: 'topUp', points }] });

// The samples a fit reads, in fitTable's order: settled, not failed, every varied input and the output a number, and, when weighted, its
// standard deviation a positive number. fitTable's held-out predictions are of these rows, one each.
export function rowsFitted(samples, inputKeys, outputKey, weighted = false) {
    return (samples ?? []).filter((sample) => sample.settled && !sample.failed && finite(sample.outputs?.[outputKey])
        && inputKeys.every((key) => finite(sample.inputs?.[key]))
        && (!weighted || (finite(sample.standardDeviations?.[outputKey]) && sample.standardDeviations[outputKey] > 0)));
}

// The residuals of a candidate's held-out predictions against each varied input: { [input]: [{ x, residual }] }, or null when the report
// did not keep its predictions.
export function residualsByInput(samples, inputKeys, outputReport, candidate) {
    const predictions = candidate?.heldOutPredictions;
    if (!Array.isArray(predictions)) return null;
    const rows = rowsFitted(samples, inputKeys, outputReport.key, outputReport.weighted);
    if (rows.length !== predictions.length) return null;
    return Object.fromEntries(inputKeys.map((key) => [key, rows.map((sample, index) => ({ x: sample.inputs[key], residual: predictions[index] - sample.outputs[outputReport.key] }))]));
}

// The runs and a candidate's fit against one varied input, for the dialog's chart: each run the fit read, with its standard deviation when
// the fit is weighted, and the fit's value at it; and, when only one input varies, the candidate's curve over it (fitTable's curve
// points and the candidate's curves). { runs: [{ x, value, deviation, fitted }], line: { x, y } | null }, or null when the report did not
// keep the candidate's values.
export function fitAgainstInput(samples, inputKeys, outputReport, candidate, key) {
    const fittedValues = candidate?.fittedValues;
    if (!Array.isArray(fittedValues) || !inputKeys.includes(key)) return null;
    const rows = rowsFitted(samples, inputKeys, outputReport.key, outputReport.weighted);
    if (rows.length !== fittedValues.length) return null;
    const runs = rows.map((sample, index) => ({ x: sample.inputs[key], value: sample.outputs[outputReport.key],
        deviation: outputReport.weighted ? sample.standardDeviations[outputReport.key] : null, fitted: fittedValues[index] }));
    const x = outputReport.curve?.points?.[key];
    const y = candidate.curves?.[key];
    const line = inputKeys.length === 1 && Array.isArray(x) && Array.isArray(y) && x.length === y.length ? { x, y } : null;
    return { runs, line };
}

// The candidates of one output as the dialog lists them, best held-out score first: each with its coefficient count, its errors, whether
// it is preselected, whether it is within the noise of the preselected one (its score within the report's threshold), and whether it
// changes sign where every run has one sign.
export function candidateRows(outputReport) {
    const threshold = outputReport?.threshold;
    return (outputReport?.candidates ?? []).map((candidate) => ({
        id: candidate.id,
        description: candidate.description,
        family: candidate.family,
        coefficientCount: candidate.coefficientCount,
        score: candidate.score,
        errors: candidate.errors,
        signChange: Boolean(candidate.signChange),
        preselected: candidate.id === outputReport.preselected,
        withinNoise: finite(threshold) && finite(candidate.score) && candidate.score <= threshold,
        mathJson: candidate.mathJson
    }));
}

// The candidates kept with a chosen fit, so another can be chosen later without fitting again: the best `limit` and the chosen one, each
// without its held-out predictions, its values at the runs or its curves.
function keptCandidates(outputReport, chosenId, toLatex, limit = 12) {
    const candidates = outputReport.candidates ?? [];
    const kept = candidates.filter((candidate, index) => index < limit || candidate.id === chosenId);
    return kept.map(({ heldOutPredictions: _predictions, fittedValues: _values, curves: _curves, ...candidate }) => ({ ...candidate, latex: safeLatex(toLatex, candidate.mathJson) }));
}

function safeLatex(toLatex, mathJson) {
    try {
        return toLatex ? toLatex(mathJson) : '';
    } catch {
        return '';
    }
}

// The part's `fitted` object from the dialog: its inputs (varied with a range, or held at a value), its outputs (each with the chosen
// candidate's equation and errors, the candidates kept and the fit's summary, when there is a report), the samples and the plan. `use`
// stays what the part said (live for a new one); `source` is what the runs were made from (fittedSource in src/fittedParts.mjs), the
// previous fit's when not given, and a dismissal of the previous fit being out of date is not kept. `report` is fitTable's
// (or null before a fit); `choices` names the candidate chosen for an output ({ key: id }), the preselected one otherwise; `toLatex`
// writes a candidate's MathJSON as LaTeX.
export function fittedObject({ previous = null, inputs, outputs, outsideRange = 'warn', plan, samples = [], report = null, choices = {}, toLatex = null, source = null }) {
    const fittedOutputs = outputs.filter((output) => output.fit).map((output) => {
        const entry = { key: output.key, unit: output.unit ?? '', ...(output.standardDeviation ? { standardDeviation: output.standardDeviation } : {}) };
        const outputReport = (report?.outputs ?? []).find((candidate) => candidate.key === output.key);
        const chosenId = choices[output.key] ?? outputReport?.preselected;
        const chosen = (outputReport?.candidates ?? []).find((candidate) => candidate.id === chosenId);
        if (!chosen) {
            const kept = (previous?.outputs ?? []).find((candidate) => candidate.key === output.key);
            return kept?.equation && !report ? { ...kept, ...entry } : entry;
        }
        return {
            ...entry,
            equation: { latex: safeLatex(toLatex, chosen.mathJson), mathJson: chosen.mathJson },
            candidate: chosen.id,
            errors: chosen.errors,
            fit: { rows: outputReport.rows, rowsLeftOut: outputReport.rowsLeftOut, weighted: Boolean(outputReport.weighted), best: outputReport.best, threshold: outputReport.threshold, preselected: outputReport.preselected, folds: report.folds, seed: report.seed },
            candidates: keptCandidates(outputReport, chosen.id, toLatex)
        };
    });
    // What the runs were made from (fittedSource): given, or the previous fit's. A dismissal of an earlier fit being out of date goes.
    const use = previous?.use ?? 'live';
    source ??= previous?.source ?? null;
    return {
        use,
        ...(outsideRange && outsideRange !== 'warn' ? { outsideRange } : {}),
        inputs: inputs.map((input) => (input.vary
            ? { key: input.key, unit: input.unit ?? '', minimum: input.minimum, maximum: input.maximum }
            : { key: input.key, unit: input.unit ?? '', value: input.value })),
        outputs: fittedOutputs,
        samples,
        plan,
        ...(source ? { source } : {})
    };
}

// Whether a fitted object can be used: every output it fits has an equation.
export const fittedUsable = (fitted) => Boolean(fitted?.outputs?.length) && fitted.outputs.every((output) => output.equation?.mathJson !== undefined);

// The held-out error shown beside Fitted: the largest of its outputs' RMS errors relative to their spread, or, when weighted, of their
// standardised RMS. { relative } or { standardised }, or null when it has none.
export function heldOutSummary(fitted) {
    const errors = (fitted?.outputs ?? []).map((output) => ({ errors: output.errors, weighted: output.fit?.weighted })).filter((entry) => entry.errors);
    if (!errors.length) return null;
    if (errors.some((entry) => entry.weighted)) {
        const values = errors.map((entry) => entry.errors.standardisedRms).filter(finite);
        return values.length ? { standardised: Math.max(...values) } : null;
    }
    const values = errors.map((entry) => entry.errors.rmsOfSpread).filter(finite);
    return values.length ? { relative: Math.max(...values) } : null;
}

// The largest difference between two runs of one state, index-paired: { difference, time } (fitted minus live), or null.
export function largestDifference(times, live, fitted) {
    let best = null;
    times.forEach((time, index) => {
        const difference = fitted[index] - live[index];
        if (finite(difference) && (!best || Math.abs(difference) > Math.abs(best.difference))) best = { difference, time };
    });
    return best;
}

// How many runs to start at once (docs/proposals/fittedParts.md, "Sampling"): one per core, fewer when that many runs of `runBytes` each
// (the memory Time a run measured) would not fit in four fifths of `available` (what the computer could give them now). Answers
// { count, limitedByMemory, fits }, `fits` how many fit by memory (Infinity when either is not known).
export function suggestedConcurrency({ runBytes, available, cores }) {
    const byCores = Math.max(1, Math.floor(cores) || 1);
    if (!(runBytes > 0) || !(available > 0)) return { count: byCores, limitedByMemory: false, fits: Infinity };
    const fits = Math.max(1, Math.floor((available * 0.8) / runBytes));
    return { count: Math.min(byCores, fits), limitedByMemory: fits < byCores, fits };
}
