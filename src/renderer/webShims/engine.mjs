/* Copyright © 2026 Zenin Easa Panthakkalakath */

// window.engine for the web shell (docs/proposals/webEdition.md, phase 3) -- composes phase 2's
// one-shot operations (unchanged) with webEngineLiveShim.mjs's batch-run-as-live-job surface,
// assembled into the exact method set src/preload.mjs exposes on the desktop.

import { t } from '../../i18n.mjs';
import { resolvePluginReferences } from './packages.mjs';
import {
    describeProgramWithWebEngine, testProgramWithWebEngine, fitWithWebEngine, getWebEngineCapabilities, checkSubstepConvergenceWithWebEngine,
    inferWithWebEngine, runWithWebEngine, validateWithWebEngine
} from '../../webEngineAdapter.mjs';
import {
    cancelWebEngineRun, onWebEngineComplete, onWebEngineError, onWebEngineUpdate,
    readWebEngineResultPartSeries, readWebEngineResultSample, readWebEngineResultSeries, releaseWebEngineResult,
    setWebEngineLiveExecutionState, setWebEngineLivePacing, setWebEngineLiveParameterValue, scheduleWebEngineLiveParameterValue,
    startWebEngineLiveRun
} from '../../webEngineLiveShim.mjs';

// Relative to this file's own served location -- see scripts/buildWebShell.mjs, which mirrors
// src/'s directory layout under out/webShell/ and copies out/engineWeb/konjugateEngine.{js,wasm}
// to out/webShell/engine/.
const engineModuleUrl = new URL('../../engine/konjugateEngine.js', import.meta.url).href;

// A run started here monitors every node during the run unless its caller set its own stabilityMonitoring, as the desktop's
// engineAdapter.mjs does for every run it starts (docs/proposals/numericalStabilityDiagnostics.md): without it the engine watches
// nothing, and a run in the web edition found no growth.
function withStabilityMonitoring(content, configuration) {
    if (configuration?.stabilityMonitoring) return configuration;
    const document = typeof content === 'string' ? JSON.parse(content) : content;
    return { ...configuration, stabilityMonitoring: { nodeIds: (document.nodes ?? []).map((node) => node.id) } };
}

export default {
    capabilities: () => getWebEngineCapabilities(engineModuleUrl),
    // Each call that takes a model has the plugin providers it names resolved to their source first, as the desktop does before the engine.
    validate: async (content) => validateWithWebEngine(engineModuleUrl, await resolvePluginReferences(content)),
    infer: (csv, config) => inferWithWebEngine(engineModuleUrl, csv, config),
    fit: async (content, csv, config) => fitWithWebEngine(engineModuleUrl, await resolvePluginReferences(content), csv, config),
    // The web engine reports a fit only when it ends: there is no progress to show and nothing to stop part way.
    onFitProgress: () => {},
    stopFit: async () => false,
    checkObjective: async () => ({ available: false }),
    // An objective written as a program runs in a process of its own: a desktop feature.
    testObjective: async () => ({ available: false, reason: t('webEdition.objectiveTestDesktop') }),
    // Check program, from the code editor (docs/programs.md, "Testing a program"): the same engine code the desktop runs, in WebAssembly.
    // The code editor's Test: the program's standard checks and a trace of its steps, the same engine code the desktop runs.
    testProgram: ({ kind, source, inputs, time, steps, stepSize }) => testProgramWithWebEngine(engineModuleUrl, { kind, source, inputs: inputs ?? {}, time: time ?? 0, steps: steps ?? 0, stepSize: stepSize ?? 0 }),
    // The code editor's Ports: the program's ports, memory and clock as the engine reads them.
    describeProgram: ({ kind, source, inputs }) => describeProgramWithWebEngine(engineModuleUrl, { kind, source, inputs: inputs ?? {} }),
    // A web page cannot start a program of its own: an objective written as a program is a desktop feature.
    programObjectives: false,
    // A web page cannot keep an engine running or read a file as it grows: the live twin is a desktop feature for now.
    liveTwin: { available: false, onEvent: () => {}, pathForFile: () => null },
    discardFit: async () => false,
    checkSubstepConvergence: () => checkSubstepConvergenceWithWebEngine(),
    run: async (content, configuration) => runWithWebEngine(engineModuleUrl, await resolvePluginReferences(content), configuration),
    start: async (content, configuration) => {
        const resolved = await resolvePluginReferences(content);
        return startWebEngineLiveRun(engineModuleUrl, resolved, withStabilityMonitoring(resolved, configuration));
    },
    setPacing: (jobId, pacing) => setWebEngineLivePacing(jobId, pacing),
    setExecutionState: (jobId, executionState, options) => setWebEngineLiveExecutionState(jobId, executionState, options),
    setParameterValue: (jobId, parameterId, value, options) => setWebEngineLiveParameterValue(jobId, parameterId, value, options),
    scheduleParameterValue: (jobId, parameterId, schedule, options) => scheduleWebEngineLiveParameterValue(jobId, parameterId, schedule, options),
    readResultSeries: (jobId, signalIds, options) => readWebEngineResultSeries(jobId, signalIds, options),
    readResultPartSeries: (jobId, parts, options) => readWebEngineResultPartSeries(jobId, parts, options),
    readResultSample: (jobId, time) => readWebEngineResultSample(jobId, time),
    releaseResult: (jobId) => releaseWebEngineResult(jobId),
    cancel: (jobId) => cancelWebEngineRun(jobId),
    onUpdate: (callback) => onWebEngineUpdate(callback),
    onComplete: (callback) => onWebEngineComplete(callback),
    onError: (callback) => onWebEngineError(callback)
};
