/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Sampling a part with the engine, in the main process (docs/proposals/fittedParts.md, recommendations 4 and 5): each run is the part's
// test bench (src/fittedBench.mjs) run by the engine as any model is, the runs placed by the plan (src/fittedSampling.mjs) and as many at
// once as there are cores, unless asked otherwise; and the fit of the samples by the engine's fitTable.

import { availableParallelism } from 'node:os';
import { fitTableWithEngine, startEngineRun } from './engineAdapter.mjs';
import { benchConfiguration, benchDocument, benchSample } from './fittedBench.mjs';
import { planPoints, runSamples, samplesTable } from './fittedSampling.mjs';
import { watchPeakMemory } from './processTreeMemory.mjs';

// What a part's fitted object says of its ports: input and output units, the outputs to fit, and which output is another's standard
// deviation.
function portsOf(fitted) {
    const inputUnits = Object.fromEntries((fitted.inputs ?? []).map((input) => [input.key, input.unit ?? '']));
    const outputUnits = Object.fromEntries((fitted.outputs ?? []).map((output) => [output.key, output.unit ?? '']));
    const deviations = Object.fromEntries((fitted.outputs ?? []).filter((output) => output.standardDeviation).map((output) => [output.key, output.standardDeviation]));
    return { inputUnits, outputUnits, deviations };
}

// Every input's value for a run: a varied input from the plan's point, a held one at its value.
export function benchValues(fitted, point) {
    const values = {};
    for (const input of fitted.inputs ?? []) values[input.key] = Number.isFinite(point[input.key]) ? point[input.key] : input.value;
    return values;
}

// Runs the plan's runs a part's `fitted` object does not have yet (fitted.samples), at most `concurrency` at once (one per core unless
// said), each finished one to `onSample`; `signal` stops it, keeping what finished. `plan` is fitted.plan: { method, seed, ranges, blocks,
// timeStep, settle }. `options` are the engine's (engineAdapter.mjs). Returns every sample, in the plan's order.
// `measureMemory`: each sample also says the largest memory its run took, in bytes (`peakMemory`), which the dialog reads and does not keep.
export async function samplePart({ document, part, fitted, options, concurrency = availableParallelism(), measureMemory = false, signal = null, onSample = () => {} }) {
    const { inputUnits, outputUnits, deviations } = portsOf(fitted);
    const outputs = [...(fitted.outputs ?? []).map((output) => output.key), ...Object.values(deviations)];
    const plan = fitted.plan;
    const settle = plan.settle?.rule === 'window' ? plan.settle : null;
    const configuration = benchConfiguration({ timeStep: plan.timeStep ?? 1, settle });
    const runBench = async (point) => {
        const bench = benchDocument(document, part, benchValues(fitted, point), { outputs: [...new Set(outputs)], outputUnits, inputUnits });
        const execution = await startEngineRun(JSON.stringify(bench.document), configuration, { ...options, signal });
        if (!execution.available) throw new Error('The engine is not available.'); // i18n-ignore: reported as the run's failure, in the samples
        // The memory the run took, the engine's and its program's processes together, so the dialog can say how many fit at once.
        const memory = measureMemory && execution.pid ? watchPeakMemory(execution.pid) : null;
        const result = await execution.completion.finally(() => memory?.stop());
        const peakMemory = memory ? await memory.stop() : 0;
        const sample = benchSample(result, bench.outputs, settle);
        return peakMemory > 0 ? { ...sample, peakMemory } : sample;
    };
    return runSamples({ points: planPoints(plan), existing: fitted.samples ?? [], runBench, concurrency, signal, onSample, deviations });
}

// The engine's fit of a part's samples: fitTable's report for its outputs, over its varied inputs.
export async function fitPartSamples({ fitted, samples = fitted.samples ?? [], settings = {}, options }) {
    const inputKeys = (fitted.plan?.ranges ?? []).map((range) => range.key);
    const outputKeys = (fitted.outputs ?? []).map((output) => output.key);
    const { csv, deviationColumns } = samplesTable(samples, inputKeys, outputKeys);
    const config = { ...settings, inputs: inputKeys, outputs: outputKeys.map((key) => (deviationColumns[key] ? { key, standardDeviation: deviationColumns[key] } : key)) };
    return fitTableWithEngine(csv, config, options);
}
