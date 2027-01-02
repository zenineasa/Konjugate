/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import { snapLayout } from './snapEnvironment.mjs';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { LocalizedError, messagePart, t } from './i18n.mjs';
import { openResult } from './resultFile.mjs';
import { defaultPlaybackSampleLimit } from './resultSession.mjs';
import { encodeEngineInput } from './projectFile.mjs';
import { decodeResultColumns, decodeResultFile, encodeEngineCommand, FramedEngineEventDecoder } from './engineProtocol.mjs';
import { heldUntil, parameterScheduleCommand } from './parameterSchedule.mjs';
import { fitArguments } from './fitArguments.mjs';
import { decodeFittingProgressEvent, decodeFittingReport, decodeInferenceReport, decodeValidationReport, FramedMessageReader } from './reportProtocol.mjs';
import { PluginResolutionError } from './pluginReferences.mjs';
import { fmuRefusalError } from './fmuRefusals.mjs';
import { resolveEnginePath } from './enginePath.mjs';
// A deliberate circular import: postRunStabilityDiagnostics.mjs's own checkSubstepConvergence()
// calls back into this module's runEngine() to drive its substep-doubling search. Safe here
// because both sides only ever use the other's export from inside a function body, never at
// module-top-level evaluation time, which is exactly the shape Node's ESM live-binding
// resolution handles correctly.
import { checkSubstepConvergence } from './postRunStabilityDiagnostics.mjs';
import { liveControlParameterIds } from './sharedParameters.mjs';

// Found in its own module, which the command line's launcher loads without the rest of the app.
export { resolveEnginePath };

// `onToolchainProgress`: how far the engine is in unpacking Konjugate's compiler or Python, for the notice every project window has
// (appEventReader, below); a plugin the engine refuses is thrown as the app's resolver threw it.
export function runEngine(executable, args, environment = {}, signal = null, onToolchainProgress = null) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, {
            env: { ...process.env, ...appEventEnvironment, ...environment },
            stdio: ['ignore', 'ignore', 'pipe'],
            ...(signal ? { signal } : {})
        });
        const events = appEventReader(onToolchainProgress);
        let processError = null;
        child.stderr.on('data', (chunk) => events.append(chunk));
        child.once('error', (error) => { processError = error; });
        child.once('close', (code) => {
            if (processError) reject(processError);
            else if (events.pluginRefusal()) reject(events.pluginRefusal());
            else resolve({ code, diagnostics: events.diagnostics() });
        });
    });
}

// The folders the engine finds installed plugins and Konjugate's toolchains in, and keeps its program builds in (docs/proposals/
// engineCommandLine.md, Folders; `options.folders`: { library, toolchains, cache }, the app's own), and the folder of the project a
// window has open, which a node's file and folder settings are found from first: the arguments every command that reads a model takes.
// A caller that names only the folder installed FMUs are in (options.fmuDirectory, as tests and scripts do) names the library by it: the
// engine finds the FMUs there (engine/src/fmuResolution.cpp; docs/proposals/engineCommandLine.md, stage 5).
export function engineFolderArguments(options) {
    const folders = options?.folders ?? {};
    const library = folders.library ?? options?.fmuDirectory;
    return [
        ...(library ? ['--library', resolve(library)] : []),
        ...(folders.toolchains ? ['--toolchains', folders.toolchains] : []),
        ...(folders.cache ? ['--cache', folders.cache] : []),
        ...(options?.projectDirectory ? ['--project-directory', options.projectDirectory] : [])
    ];
}

// Started by the app, the engine says on standard error, one line of JSON each, how far it is in unpacking a toolchain
// (TOOLCHAIN_PROGRESS), and why it refused a plugin or could not make Konjugate's Python ready (PREPARATION_REFUSED, its code and values),
// which the app says in the person's language.
export const appEventEnvironment = Object.freeze({ KONJUGATE_APP_EVENTS: 'json' });

// The texts of the plugin refusals the app's resolver said (src/pluginResolver.mjs), by the engine's code (engine/src/pluginResolution.cpp).
const pluginRefusalMessages = {
    pluginNotInstalled: ['packages.plugin.notInstalled', 'PLUGIN_NOT_INSTALLED'],
    pluginDisabled: ['packages.plugin.disabled', 'PLUGIN_DISABLED'],
    pluginIncompatible: ['packages.plugin.needsNewerKonjugate', 'PLUGIN_INCOMPATIBLE'],
    pluginProviderMissing: ['packages.plugin.noProvider', 'PLUGIN_PROVIDER_MISSING'],
    pluginEntryMissing: ['packages.plugin.entryMissing', 'PLUGIN_ENTRY_MISSING'],
    pluginSettingMissing: ['packages.plugin.settingMissing', 'PLUGIN_SETTING_MISSING']
};

// A plugin refusal as the app's resolver threw it: its sentence by key for the ones it worded, the engine's English for the rest (as the
// resolver's own were: for a plugin's author), and the code it had (PLUGIN_NOT_INSTALLED, ...).
export function pluginRefusalError({ code, values = {} }, englishMessage) {
    if (code === 'pythonNotPrepared') return new LocalizedError('engine.python.notPrepared', { reason: values.reason ?? englishMessage });
    // A relationship array the engine's preparation cannot read (engine/src/documentPreparation.cpp), as src/relationshipArrays.mjs said it.
    if (code === 'relationshipArrayInvalid') return new LocalizedError('projectFile.document.relationshipArrayInvalid', { name: values.name ?? '?' });
    // An FMU that cannot run, as the app's FMU resolver threw it (src/fmuRefusals.mjs).
    const fmu = fmuRefusalError({ code, values });
    if (fmu) return fmu;
    const upper = code.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
    if (code === 'pluginSettingNotFound') {
        const { variant, ...rest } = values;
        return new PluginResolutionError(messagePart(variant === 'folder' ? 'packages.plugin.settingFolderMissing' : 'packages.plugin.settingFileMissing', rest), 'PLUGIN_SETTING_MISSING');
    }
    const known = pluginRefusalMessages[code];
    return known ? new PluginResolutionError(messagePart(known[0], values), known[1]) : new PluginResolutionError(englishMessage, upper);
}

// Reads the engine's standard error as it comes: its app events handed on or kept, the rest its diagnostics.
export function appEventReader(onToolchainProgress = null) {
    let pending = '';
    let diagnostics = '';
    let refusal = null;
    const line = (text) => {
        if (text.startsWith('TOOLCHAIN_PROGRESS ')) {
            try { onToolchainProgress?.(JSON.parse(text.slice('TOOLCHAIN_PROGRESS '.length))); } catch { /* a line cut short: nothing to show */ }
            return;
        }
        if (text.startsWith('PREPARATION_REFUSED ')) {
            try { refusal = JSON.parse(text.slice('PREPARATION_REFUSED '.length)); } catch { /* the code line before it still says why */ }
            return;
        }
        diagnostics += `${text}\n`;
    };
    return {
        // Returns the text of whole lines that are not events, for a caller that shows it as it comes.
        append(chunk) {
            const before = diagnostics.length;
            pending += chunk;
            const lines = pending.split('\n');
            pending = lines.pop();
            for (const text of lines) line(text);
            return diagnostics.slice(before);
        },
        diagnostics() {
            if (pending) {
                line(pending);
                pending = '';
            }
            return diagnostics.trim();
        },
        // The plugin the engine refused, as the app's resolver threw it, or Konjugate's Python not made ready, as the app said it; null
        // for neither.
        pluginRefusal() {
            if (!refusal) return null;
            const english = this.diagnostics().split('\n').find((text) => /^[A-Z_]+: /.test(text))?.replace(/^[A-Z_]+: /, '') ?? '';
            return pluginRefusalError(refusal, english);
        }
    };
}

// What this specific engine binary actually supports -- e.g. optimizerBackendIds, the set of
// parameter-fitting backends this build was compiled with (see engine/src/main.cpp's
// "capabilities" command). Deliberately not routed through runEngine(): that helper discards
// stdout (its callers all read a --report file instead), but "capabilities" writes its one JSON
// object straight to stdout with no report file involved.
export async function getEngineCapabilities(options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    return new Promise((resolve, reject) => {
        const child = spawn(executable, ['capabilities'], { stdio: ['ignore', 'pipe', 'pipe'], ...(options.signal ? { signal: options.signal } : {}) });
        let stdout = '';
        let diagnostics = '';
        let processError = null;
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', (error) => { processError = error; });
        child.once('close', (code) => {
            if (processError) { reject(processError); return; }
            if (code !== 0) { reject(diagnostics.trim() ? new Error(diagnostics.trim()) : new LocalizedError('engine.process.exited', { code: String(code) })); return; }
            try {
                resolve({ available: true, capabilities: JSON.parse(stdout) });
            } catch (error) {
                reject(new LocalizedError('engine.process.capabilitiesUnreadable', { reason: error.message }));
            }
        });
    });
}

// Whether a tuning objective (the same { expression, variables, constraints } `fitWithEngine` takes as `config.objective`) can be used, and
// if not, why, in the engine's own words: { available, valid, message }. The rules are the engine's alone, so the card can say what is wrong
// as a person writes, with exactly the answer a run would give.
export async function checkObjectiveWithEngine(objective, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateObjective-'));
    try {
        const objectivePath = join(directory, 'objective.json');
        await writeFile(objectivePath, JSON.stringify(objective), 'utf8');
        const stdout = await new Promise((resolve, reject) => {
            const child = spawn(executable, ['check-objective', objectivePath], { stdio: ['ignore', 'pipe', 'pipe'], ...(options.signal ? { signal: options.signal } : {}) });
            let output = '';
            let diagnostics = '';
            child.stdout.on('data', (chunk) => { output += chunk; });
            child.stderr.on('data', (chunk) => { diagnostics += chunk; });
            child.once('error', reject);
            child.once('close', (code) => (code === 0 ? resolve(output) : reject(diagnostics.trim() ? new Error(diagnostics.trim()) : new LocalizedError('engine.process.exited', { code: String(code) }))));
        });
        return { available: true, ...JSON.parse(stdout) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// A version 2 program's command (checkProgram, testProgram, describeProgram): the source and a configuration file the engine reads, its
// answer the JSON report it writes. { available: false } when there is no engine; { available: true, ok: false, problems: [why] } when it stops without
// an answer.
// The engine finds and makes ready the compiler or Python it builds and runs the program with (engine/src/toolchains.cpp), from the
// Settings the app gives it.
async function programCommand(command, { kind, source, ...configuration }, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), `konjugate${command[0].toUpperCase()}${command.slice(1)}-`));
    try {
        const sourcePath = join(directory, kind === 'python' ? 'program.py' : 'program.cpp');
        const configurationPath = join(directory, 'check.json');
        const reportPath = join(directory, 'report.json');
        await writeFile(sourcePath, source, 'utf8');
        const providers = buildProvidersConfiguration({}, options, { nodes: [] });
        await writeFile(configurationPath, JSON.stringify({ kind, providers, ...configuration }), 'utf8');
        const { code, diagnostics } = await runEngine(executable, [command, sourcePath, '--configuration', configurationPath, '--report', reportPath, ...engineFolderArguments(options)],
            {}, options.signal ?? null, options.onToolchainProgress);
        if (code !== 0) return { available: true, ok: false, problems: [diagnostics || t('engine.process.exited', { code: String(code) })] };
        return { available: true, ...JSON.parse(await readFile(reportPath, 'utf8')) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// Test (the code editor's Test; docs/engineCli.md, testProgram): a version 2 program's standard checks (checkProgram's), run by the engine
// through the transport a run uses (a C++ program compiled and loaded in-process, a Python one in its worker), with its inputs by key, and a trace of `steps` steps of
// `stepSize` seconds (0: the clock's period, else 0.01 s) with the inputs held, through the backend and transport a run uses.
// { available: false } when there is no engine; otherwise Check program's answer and { checks: [{ name, passed }], problemDetails:
// [{ message, line, check, step, time }], trace: { stepSize, clocked, rows: [{ step, time, outputs, memory }] } }.
export async function testProgramWithEngine({ kind, source, inputs = {}, time = 0, steps = 0, stepSize = 0 }, options) {
    return programCommand('testProgram', { kind, source, inputs, time, steps, stepSize }, options);
}

// Describe program (the code editor's Ports; docs/engineCli.md, describeProgram): a version 2 program's ports, memory and clock, each with
// the line that declares it, its memory after initialize() at `inputs`, and, for the ports `ports` says are bound
// ({ inputs: { key: unit }, outputs: { key: { unit, rate } } }), the conversion a run applies. { available: false } when there is no
// engine; otherwise { ok, language, program, kind, inputs, outputs, memory, clock, problems: [{ message, line }] }.
export async function describeProgramWithEngine({ kind, source, inputs = {}, ports = {} }, options) {
    return programCommand('describeProgram', { kind, source, inputs, ports }, options);
}

// Describe a node program (docs/engineCli.md, describeNodeProgram; docs/proposals/solverPlugins.md, recommendation 3): an older-format node
// program's ports for its node's settings, the program run from its own file (a plugin's entry, which may import modules beside it).
// { available: false } when there is no engine; otherwise { ok, language, inputs: [{ key, name, unit }], outputs, problems: [{ message, line }] }.
export async function describeNodeProgramWithEngine({ kind, sourcePath, settings = {}, textSettings = [] }, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateDescribeNodeProgram-'));
    try {
        const configurationPath = join(directory, 'describe.json');
        const reportPath = join(directory, 'report.json');
        const providers = buildProvidersConfiguration({}, options, { nodes: [] });
        await writeFile(configurationPath, JSON.stringify({ kind, providers, settings, ...(textSettings.length ? { textSettings } : {}) }), 'utf8');
        const { code, diagnostics } = await runEngine(executable, ['describeNodeProgram', sourcePath, '--configuration', configurationPath, '--report', reportPath, ...engineFolderArguments(options)],
            {}, options.signal ?? null, options.onToolchainProgress);
        if (code !== 0) return { available: true, ok: false, inputs: [], outputs: [], problems: [{ message: diagnostics || t('engine.process.exited', { code: String(code) }), line: null }] };
        return { available: true, ...JSON.parse(await readFile(reportPath, 'utf8')) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// A model as the engine is given it: text as text, and a document (a model too large for one text, sent in parts:
// docs/proposals/largerProjects.md) as a document, which encodeEngineInput writes in the form it fits. Its plugins and its FMUs the engine
// resolves from the library (engine/src/pluginResolution.cpp, stage 3; engine/src/fmuResolution.cpp, stage 5 of
// docs/proposals/engineCommandLine.md).
const documentOf = (content) => (typeof content === 'string' ? JSON.parse(content) : content);

// A run's result as CSV, as the app's Export CSV writes it: the engine's resultCsv (docs/engineCli.md) over the result's file (`resultPath`,
// as the run wrote it) for the project it is a run of (`content`, as a run is given it), the samples up to `endTime`, written to `outputPath`.
export async function exportResultCsvWithEngine({ resultPath, content, endTime = Infinity, outputPath }, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) throw new Error('The engine is not available.'); // i18n-ignore: the window says csvFailed
    const directory = await mkdtemp(join(tmpdir(), 'konjugateCsv-'));
    try {
        const projectPath = join(directory, 'input.kjt');
        await writeFile(projectPath, await encodeEngineInput(content));
        const args = ['resultCsv', resultPath, '--project', projectPath, '--output', outputPath, ...(Number.isFinite(endTime) ? ['--end-time', String(endTime)] : [])];
        const { code, diagnostics } = await runEngine(executable, args);
        if (code !== 0) throw diagnostics.trim() ? new Error(diagnostics.trim()) : new LocalizedError('engine.process.exited', { code: String(code) });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// The project as the engine prepares it to run (its components opened up, its groups taken out, its arrays packed as a file holds them;
// engine/src/documentPreparation.cpp): the document whose nodes and states a run's results are about, for naming them (the MCP server).
export async function preparedWithEngine(content, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return null;
    const directory = await mkdtemp(join(tmpdir(), 'konjugatePrepared-'));
    const inputPath = join(directory, 'input.kjt');
    const outputPath = join(directory, 'prepared.json');
    try {
        await writeFile(inputPath, await encodeEngineInput(content, { formLimits: options?.formLimits }));
        const execution = await runEngine(executable, ['prepare', inputPath, '--output', outputPath, ...engineFolderArguments(options)], {}, options?.signal);
        if (execution.code !== 0) throw new Error(execution.diagnostics || `The engine could not prepare the model (exit ${execution.code}).`); // i18n-ignore: for the MCP server, whose answers are in English
        return JSON.parse(await readFile(outputPath, 'utf8'));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export async function validateWithEngine(content, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateValidation-'));
    const inputPath = join(directory, 'input.kjt');
    const reportPath = join(directory, 'validation.bin');
    try {
        await writeFile(inputPath, await encodeEngineInput(content, { formLimits: options?.formLimits }));
        const execution = await runEngine(executable, ['validate', inputPath, '--report', reportPath, ...engineFolderArguments(options)], {}, options.signal);
        if (execution.code !== 0 && execution.code !== 2) {
            throw execution.diagnostics ? new Error(execution.diagnostics) : new LocalizedError('engine.process.validationExited', { code: String(execution.code) });
        }
        return { available: true, report: decodeValidationReport(await readFile(reportPath)) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// Post-run phase of docs/proposals/numericalStabilityDiagnostics.md's "Check convergence" action
// -- deliberately NOT automatic (see that doc's post-run section): a real substep-doubling search
// against the compiled engine, one to several extra runs per requested node, so this only ever
// happens when a user explicitly asks for it from the stability findings panel, not on every
// result. Thin IPC-boundary wrapper around checkSubstepConvergence() (postRunStabilityDiagnostics.mjs),
// which cannot run in the renderer itself (it needs node:fs/node:child_process, unavailable under
// contextIsolation) -- mirrors validateWithEngine's own resolve-plugins-then-temp-directory shape
// immediately above.
export async function checkSubstepConvergenceWithEngine(content, runConfiguration, nodeIds, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateConvergence-'));
    try {
        const resolvedDocument = documentOf(content);
        const findings = await checkSubstepConvergence({
            executable, document: resolvedDocument, engineArguments: engineFolderArguments(options),
            // Without this, the configured Provider Toolchains interpreter/compiler (and the
            // Python SDK's own PYTHONPATH injection) never reached the engine here -- see
            // buildProvidersConfiguration's own comment for the real handshake failure this caused.
            runConfiguration: { ...runConfiguration, providers: buildProvidersConfiguration(runConfiguration, options, resolvedDocument) },
            nodeIds, directory
        });
        return { available: true, findings };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export async function inferWithEngine(csvContent, config, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateInference-'));
    const inputPath = join(directory, 'series.csv');
    const reportPath = join(directory, 'inference.bin');
    try {
        await writeFile(inputPath, csvContent, 'utf8');
        const args = ['infer', inputPath, '--report', reportPath];
        // Only the flags the caller actually set are passed through -- the engine's own
        // InferenceConfig defaults apply to anything omitted, so a partial config here never
        // silently zeroes out a value the engine would otherwise pick sensibly.
        if (config?.skeletonThreshold !== undefined) args.push('--skeleton-threshold', String(config.skeletonThreshold));
        if (config?.coefficientThreshold !== undefined) args.push('--coefficient-threshold', String(config.coefficientThreshold));
        if (config?.validationFraction !== undefined) args.push('--validation-fraction', String(config.validationFraction));
        if (config?.candidateLags !== undefined) args.push('--lags', config.candidateLags.join(','));
        if (config?.ridgePenalties !== undefined) args.push('--ridge-penalties', config.ridgePenalties.join(','));
        if (config?.candidateDegrees !== undefined) args.push('--degrees', config.candidateDegrees.join(','));
        if (config?.includeInteractionTerms !== undefined) args.push('--include-interaction-terms', String(config.includeInteractionTerms));
        const execution = await runEngine(executable, args, {}, options.signal);
        if (execution.code !== 0) {
            throw execution.diagnostics ? new Error(execution.diagnostics) : new LocalizedError('engine.process.inferenceExited', { code: String(execution.code) });
        }
        return { available: true, report: decodeInferenceReport(await readFile(reportPath)) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// A static fit of a part's runs (docs/proposals/fittedParts.md, Fitting): `csvContent` as fittedSampling.mjs's samplesTable writes it,
// `config` fitTable's configuration (docs/engineCli.md). Returns the engine's report: every output's candidates, best first, and the
// preselected one.
export async function fitTableWithEngine(csvContent, config, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFitTable-'));
    const inputPath = join(directory, 'samples.csv');
    const configurationPath = join(directory, 'fit.json');
    const reportPath = join(directory, 'report.json');
    try {
        await writeFile(inputPath, csvContent, 'utf8');
        await writeFile(configurationPath, JSON.stringify(config));
        const execution = await runEngine(executable, ['fitTable', inputPath, '--configuration', configurationPath, '--report', reportPath], {}, options?.signal);
        if (execution.code !== 0) {
            throw execution.diagnostics ? new Error(execution.diagnostics) : new LocalizedError('engine.process.fitTableExited', { code: String(execution.code) });
        }
        return { available: true, report: JSON.parse(await readFile(reportPath, 'utf8')) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// Digital-twin parameter fitting. The whole optimization loop runs inside the engine binary itself (see
// engine/src/parameterFitting.cpp), so there is one process per fit, not one per trial. While it runs the engine writes a framed
// FittingProgressEvent to stdout after every simulation, which `onProgress` receives, and a person's "stop" reaches it through a
// file it checks between simulations (`requestStop`, handed to `onStart`): it then ends the search and reports the best values it
// found, as if it had finished, unlike aborting the signal, which kills the process and keeps nothing.
//
// `config.objective` ({ expression, direction: 'minimise' | 'maximise', targetTime, timeStep, variables, constraints: [{ expression, relation: '<=' | '>=', limit }] }) replaces the squared error
// against the CSV with an expression of the run (engine/include/fittingObjective.hpp); `csvContent` may then be empty, and only supplies
// columns the expression names. The values in events and in the report are the objective as written, rising when it is maximised.
// The gradient a fit would take, checked (docs/proposals/tuningGradients.md, Accuracy): with the fit's own setup (`config` as fitWithEngine
// takes it, and `config.points`, more points as arrays of values in the tuned parameters' order), at the starting values and each point,
// the engine's { kind, reason, parameterIds, exact, points: [{ values, objective, plainObjective, gradient, differences, finerDifferences, unavailable }] },
// a gradient component null where it is left to differences. Nothing is fitted.
export async function checkGradientWithEngine(content, csvContent, config, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateGradientCheck-'));
    const inputPath = join(directory, 'input.kjt');
    const csvPath = join(directory, 'measured.csv');
    const reportPath = join(directory, 'check.json');
    const checkPointsPath = join(directory, 'points.json');
    try {
        await writeFile(inputPath, await encodeEngineInput(content, { formLimits: options?.formLimits }));
        await writeFile(csvPath, csvContent ?? '', 'utf8');
        await writeFile(checkPointsPath, JSON.stringify(config?.points ?? []), 'utf8');
        const objectivePath = join(directory, 'objective.json');
        if (config?.objective) await writeFile(objectivePath, JSON.stringify(withProgramToolchains(config.objective, options)), 'utf8');
        const configurationPath = join(directory, 'runConfiguration.json');
        await writeFile(configurationPath, JSON.stringify({ providers: buildProvidersConfiguration({}, options, documentOf(content)) }), 'utf8');
        const args = [...fitArguments({ inputPath, csvPath, reportPath, objectivePath, checkPointsPath, configurationPath }, { ...config, gradient: 'check' }), ...engineFolderArguments(options)];
        const execution = await runEngineWithFramedOutput(executable, args, options.signal, () => {}, options.onToolchainProgress);
        if (execution.code !== 0) throw new Error(execution.diagnostics || `The engine stopped with code ${execution.code}.`); // i18n-ignore: a check for tests and scripts, not shown to a person
        return { available: true, ...JSON.parse(await readFile(reportPath, 'utf8')) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export async function fitWithEngine(content, csvContent, config, options) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFitting-'));
    const inputPath = join(directory, 'input.kjt');
    const csvPath = join(directory, 'measured.csv');
    const reportPath = join(directory, 'fitting.bin');
    const stopPath = join(directory, 'stop');
    try {
        await writeFile(inputPath, await encodeEngineInput(content, { formLimits: options?.formLimits }));
        await writeFile(csvPath, csvContent ?? '', 'utf8');
        const objectivePath = join(directory, 'objective.json');
        if (config?.objective) await writeFile(objectivePath, JSON.stringify(withProgramToolchains(config.objective, options)), 'utf8');
        // The toolchains the model's programs and FMUs run with, as a run of the model is given them.
        const configurationPath = join(directory, 'runConfiguration.json');
        await writeFile(configurationPath, JSON.stringify({ providers: buildProvidersConfiguration({}, options, documentOf(content)) }), 'utf8');
        const args = [...fitArguments({ inputPath, csvPath, reportPath, objectivePath, stopPath, progress: true, configurationPath }, config), ...engineFolderArguments(options)];
        options.onStart?.({ requestStop: () => writeFile(stopPath, '') });
        const execution = await runEngineWithFramedOutput(executable, args, options.signal, (message) => options.onProgress?.(decodeFittingProgressEvent(message)), options.onToolchainProgress);
        if (execution.code !== 0 && execution.code !== 1) {
            // Exit code 1 is a completed-but-not-converged fit (see main.cpp's fit branch) --
            // still a real report worth reading back, unlike every other nonzero code here.
            throw execution.diagnostics ? new Error(execution.diagnostics) : new LocalizedError('engine.process.fittingExited', { code: String(execution.code) });
        }
        return { available: true, report: decodeFittingReport(await readFile(reportPath)) };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// An objective written as a program is built and run with the same toolchains as a provider: the Python interpreter and SDK, and
// the C++ compiler and the engine's SDK (include/ and the glue main in src/). The compiler and Python are the engine's to find and make
// ready, as a run's are (engine/src/toolchains.cpp), unless a caller names them (providerToolchains.cpp.compilerPath, .python.interpreterPath).
export function withProgramToolchains(objective, options) {
    if (!objective?.program) return objective;
    return {
        ...objective,
        program: {
            ...objective.program,
            python: { sdkPath: pythonProviderSdkPath(options), ...(options.providerToolchains?.python?.interpreterPath && !options.providerToolchains.settings ? { interpreter: options.providerToolchains.python.interpreterPath } : {}), ...objective.program.python },
            cpp: { sdkPath: cppProviderSdkPath(options), ...(options.providerToolchains?.cpp?.compilerPath && !options.providerToolchains.settings ? { compiler: options.providerToolchains.cpp.compilerPath } : {}), ...objective.program.cpp }
        }
    };
}

// Like runEngine, but reads stdout as framed messages, handing each to `onMessage` as it arrives.
function runEngineWithFramedOutput(executable, args, signal, onMessage, onToolchainProgress = null) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { env: { ...process.env, ...appEventEnvironment }, stdio: ['ignore', 'pipe', 'pipe'], ...(signal ? { signal } : {}) });
        const reader = new FramedMessageReader();
        const events = appEventReader(onToolchainProgress);
        let processError = null;
        child.stdout.on('data', (chunk) => {
            for (const message of reader.append(chunk)) {
                try { onMessage(message); } catch (error) { console.warn('A fitting progress message could not be read.', error); }
            }
        });
        child.stderr.on('data', (chunk) => events.append(chunk));
        child.once('error', (error) => { processError = error; });
        child.once('close', (code) => {
            if (processError) reject(processError);
            else if (events.pluginRefusal()) reject(events.pluginRefusal());
            else resolve({ code, diagnostics: events.diagnostics() });
        });
    });
}

export async function runWithEngine(content, configuration, options) {
    const execution = await startEngineRun(content, configuration, options);
    if (!execution.available) return execution;
    return { available: true, result: await execution.completion };
}

export function normalizePacing(pacing = {}) {
    const mode = pacing.mode ?? 'fastest';
    const ratio = mode === 'realTime' ? 1 : Number(pacing.simulationSecondsPerWallSecond ?? 1);
    if (!['fastest', 'realTime', 'limitedRatio'].includes(mode)) throw new Error('Unsupported simulation pacing mode.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    if (mode === 'limitedRatio' && (!(ratio > 0) || !Number.isFinite(ratio))) {
        throw new Error('Limited simulation pacing requires a finite positive ratio.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    }
    return { mode, simulationSecondsPerWallSecond: ratio };
}

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function cppProviderSdkPath({ applicationPath, resourcesPath, packaged }) {
    // buildCppProvider() expects this to be the engine/ root: it compiles against
    // <sdkPath>/include and links <sdkPath>/src/providerWorker.cpp.
    return join(packaged ? resourcesPath : applicationPath, 'engine');
}

export function pythonProviderSdkPath({ applicationPath, resourcesPath, packaged }) {
    // Put on the provider process's PYTHONPATH; must be the directory containing the
    // konjugate/ package, not the package directory itself.
    return join(packaged ? resourcesPath : applicationPath, 'engine', 'sdk', 'python');
}

// Every command that runs a model or a program writes the `providers` of its configuration here: the engine reads
// providers.{cpp,python}.{sdkPath,compiler,interpreter}, providers.executionMode and providers.buildDirectory from it
// (engine/src/simulationRunner.cpp). Which compiler and Python, made ready when the work needs them, and how programs run, the engine
// decides (engine/src/toolchains.cpp; docs/proposals/engineCommandLine.md, stage 3) from the Settings › Providers choices the app gives it
// as `toolchainSettings` (options.providerToolchains.settings, src/providerToolchainStore.mjs), by the rules the app followed
// (src/konjugateCompiler.mjs chooseCppCompiler, src/pythonToolchain.mjs choosePython): a path set there, else the choice, else
// Konjugate's own when it is carried, else this computer's. A compiler or Python a caller names itself (providerToolchains.cpp.compilerPath,
// .python.interpreterPath, as tests and scripts do, with no Settings), or a run's own, is used as it is.
//
// Without Settings (a caller that gives none, as tests and scripts do), the execution mode is decided here as it always was: the run's
// own, else KONJUGATE_PROVIDER_EXECUTION_MODE, else providerToolchains.executionMode, else in process for a node's C++ program (which
// has no worker process: engine/src/providerRuntime.cpp), else shared memory.
export function buildProvidersConfiguration(configuration, options, document = { nodes: [] }) {
    const toolchains = options?.providerToolchains ?? {};
    // A node's C++ program, or an FMU, which the engine turns into one (engine/src/fmuResolution.cpp) unless its node is switched off.
    const requiresInProcessNodeProvider = document?.nodes?.some?.((node) => node.implementation?.kind === 'cpp' || (node.implementation?.kind === 'fmi' && node.enabled !== false)) ?? false;
    return {
        ...configuration.providers,
        ...(toolchains.settings ? { toolchainSettings: toolchains.settings } : {
            executionMode: configuration.providers?.executionMode
                || process.env.KONJUGATE_PROVIDER_EXECUTION_MODE
                || toolchains.executionMode
                || (requiresInProcessNodeProvider ? 'inProcess' : 'sharedMemoryWorker')
        }),
        cpp: {
            sdkPath: cppProviderSdkPath(options),
            ...(toolchains.cpp?.compilerPath && !toolchains.settings ? { compiler: toolchains.cpp.compilerPath } : {}),
            ...configuration.providers?.cpp
        },
        // In the strict snap, program builds in $SNAP_USER_COMMON, kept across refreshes (src/snapEnvironment.mjs); elsewhere the cache
        // folder the engine is given (--cache), or its own temporary folder.
        ...(snapLayout() && !configuration.providers?.buildDirectory ? { buildDirectory: snapLayout().programBuilds } : {}),
        python: {
            sdkPath: pythonProviderSdkPath(options),
            ...(toolchains.python?.interpreterPath && !toolchains.settings ? { interpreter: toolchains.python.interpreterPath } : {}),
            ...configuration.providers?.python
        }
    };
}

const execute = promisify(execFile);

// A result's file as a project keeps it: one written as it grew is turned into version 2 by the engine, which a Konjugate that does not
// know the newer one opens too.
export async function resultForProject(path, options) {
    const bytes = await readFile(path);
    if (bytes.subarray(0, 4).toString('latin1') !== 'KJR\x03') return bytes;
    const executable = await resolveEnginePath(options);
    if (!executable) throw new LocalizedError('engineUnavailable.simulation');
    const directory = await mkdtemp(join(tmpdir(), 'konjugateResult-'));
    try {
        const output = join(directory, 'result.bin');
        await execute(executable, ['convert', path, '--output', output]);
        return await readFile(output);
    } catch (error) {
        throw new LocalizedError('engine.process.resultsNotPrepared', { reason: String(error.stderr || error.message).trim() }, { cause: error });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// `checkpoints`: 'all' of them in the result, or the 'last' one, for a caller that reads the others from the result it retains.
// `growing`: the result is written as the run goes (docs/resultFileFormat.md, Version 3), and read from its file: what is given of it
// holds some of its samples and its last checkpoint.
// checkpoints: which of the result's checkpoints its snapshots decode, 'last' (what a window continues a run from), 'all' (a launcher's
// baseline, forked from any instant) or 'none' (docs/proposals/largerProjects.md, recommendation 14).
// shape: the finished result of a run without updates as samples (decodeResultFile) or as typed columns (decodeResultColumns, for a caller
// that keeps or writes out the whole result; recommendation 15).
export async function startEngineRun(content, configuration, options, { onUpdate, retainResult = false, checkpoints = 'last', growing = false, shape = 'samples' } = {}) {
    const executable = await resolveEnginePath(options);
    if (!executable) return { available: false };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateRun-'));
    const inputPath = join(directory, 'input.kjt');
    const configurationPath = join(directory, 'runConfiguration.json');
    const outputPath = join(directory, 'simulationResult.bin');
    const jobId = randomUUID();
    const initialPacing = normalizePacing(configuration.pacing);
    const givenDocument = documentOf(content);
    const liveParameterIds = liveControlParameterIds(givenDocument);
    // Its plugins and FMUs, and the compiler and Python its programs need, the engine finds (engine/src/pluginResolution.cpp,
    // engine/src/fmuResolution.cpp, engine/src/toolchains.cpp; docs/proposals/engineCommandLine.md, stages 3 and 5).
    await writeFile(inputPath, await encodeEngineInput(content, { formLimits: options?.formLimits }));
    // An extended run continues another's result (`continuesResultPath`, the main process's own): a copy in this job's folder,
    // so the run it continues can be released at once without taking the file from under the engine.
    const { continuesResultPath, ...engineConfiguration } = configuration;
    let continuesResult;
    if (continuesResultPath) {
        continuesResult = join(directory, 'continuedResult.bin');
        await copyFile(continuesResultPath, continuesResult);
    }
    await writeFile(configurationPath, JSON.stringify({
        ...engineConfiguration,
        ...(continuesResult ? { continuesResult } : {}),
        ...(growing ? { resultVersion: 3 } : {}),
        pacing: initialPacing,
        // During-run phase of docs/proposals/numericalStabilityDiagnostics.md: every interactive
        // run through this app monitors every node by default (Tier 1 is cheap by design
        // specifically so this is affordable -- see that doc's cost-bounding discussion), unless
        // the caller already set its own stabilityMonitoring (e.g. a test wanting a narrower or
        // empty scope). This only applies to this JS-level entry point, not the engine's `run`
        // CLI used directly (tests, scripted/batch use) -- those still default to unmonitored,
        // exactly as engine/src/simulationRunner.cpp itself already does.
        stabilityMonitoring: configuration.stabilityMonitoring ?? { nodeIds: (givenDocument.nodes ?? []).map((node) => node.id) },
        providers: buildProvidersConfiguration(configuration, options, givenDocument)
    }));
    const child = spawn(executable, [
        'run', inputPath,
        '--configuration', configurationPath,
        '--output', outputPath,
        '--control-stream', 'protobuf',
        ...(onUpdate ? ['--event-stream', 'protobuf'] : []),
        ...engineFolderArguments(options)
    ], { env: { ...process.env, ...appEventEnvironment }, stdio: ['pipe', 'pipe', 'pipe'] });
    const appEvents = appEventReader(options.onToolchainProgress);
    let diagnostics = '';
    let lastSnapshotError = null;
    let lastSnapshotKey = '';
    let polling = false;
    let latestSamples = [];
    let protocolStateIds = [];
    let childExited = false;
    let shutdownPromise = null;
    let commandSequence = 0;
    let commandWrite = Promise.resolve();
    let cleaned = false;
    const cleanup = async () => {
        if (cleaned) return;
        cleaned = true;
        await rm(directory, { recursive: true, force: true });
    };
    child.stderr.on('data', (chunk) => {
        const text = appEvents.append(chunk.toString());
        if (!text) return;
        diagnostics += text;
        console.error('[Engine stderr]', text.trim());
    });
    const eventDecoder = new FramedEngineEventDecoder();
    // Why the run stopped, as a code and the values of its sentence (RunFailure, sent before the engine exits), for the run
    // failure panel to say in the person's language (src/runFailure.mjs).
    let runFailure = null;
    const stdoutClosed = new Promise((resolveClosed) => child.stdout.once('close', resolveClosed));
    child.stdout.on('data', (chunk) => {
        try {
            for (const event of eventDecoder.append(chunk)) {
                if (event.runFailure) runFailure = event.runFailure;
                if (event.stateTable) protocolStateIds = event.stateTable;
                if (event.sampleBatch) {
                    const { times, stateCount, values } = event.sampleBatch;
                    if (stateCount !== protocolStateIds.length || values.length !== times.length * stateCount) {
                        throw new Error('The engine returned an inconsistent Protobuf sample batch.'); // i18n-ignore: the engine protocol's own check: a bug if a person ever meets it
                    }
                    latestSamples = times.map((time, sampleIndex) => ({
                        time,
                        states: protocolStateIds.map((stateId, stateIndex) => ({
                            stateId,
                            value: values[sampleIndex * stateCount + stateIndex]
                        }))
                    }));
                }
            }
        } catch (error) {
            diagnostics += `\nENGINE_PROTOCOL_FAILURE: ${error.message}`;
            child.kill('SIGTERM');
        }
    });

    const readSnapshot = async () => {
        if (polling) return null;
        polling = true;
        try {
            // (What is shown of a growing result's run while it goes is in a file of its own beside it.)
            const bytes = await readFile(growing ? `${outputPath}.live` : outputPath);
            let snapshot = !onUpdate && shape === 'columns' ? decodeResultColumns(bytes, { checkpoints }) : decodeResultFile(bytes, { checkpoints, ...(onUpdate ? { maximumSamples: 4000 } : {}) });
            lastSnapshotError = null;
            if (snapshot.snapshotMode === 'live') {
                snapshot = { ...snapshot, samples: latestSamples };
            }
            const key = `${snapshot.lifecycle}:${snapshot.samples?.at(-1)?.time ?? snapshot.availableResultTime}:${snapshot.interventions?.length ?? 0}:${snapshot.pacing?.mode}:${snapshot.pacing?.simulationSecondsPerWallSecond}`;
            if (key !== lastSnapshotKey) {
                lastSnapshotKey = key;
                onUpdate?.(structuredClone(snapshot));
            }
            return snapshot;
        } catch (error) {
            lastSnapshotError = error;
            return null;
        } finally {
            polling = false;
        }
    };
    const readGrown = async () => {
        const reader = await openResult(outputPath);
        try {
            const result = { ...reader.metadata, samples: await reader.readSamples({ maximumSamples: defaultPlaybackSampleLimit }) };
            // A run that ended without saying so stopped at its last sample.
            if (!reader.complete && result.samples.length) {
                const time = result.samples.at(-1).time;
                Object.assign(result, { lifecycle: 'stopped', simulationTime: time, availableResultTime: time, snapshotMode: 'full' });
            }
            return result;
        } finally {
            await reader.close();
        }
    };
    // Without a consumer, nobody needs an in-progress snapshot -- skip the recurring read+decode of
    // the (growing) result file and just decode it once at the end, in finalize below.
    const pollTimer = onUpdate ? setInterval(readSnapshot, 100) : null;

    const completion = new Promise((resolve, reject) => {
        let finalized = false;
        const finalize = async (code, processError = null, signal = null) => {
            if (finalized) return;
            finalized = true;
            childExited = true;
            child.stdin.destroy();
            clearInterval(pollTimer);
            while (polling) await new Promise((resolvePolling) => setTimeout(resolvePolling, 5));
            let result = null;
            try {
                result = growing ? await readGrown() : await readSnapshot();
                if (growing && code === 0) onUpdate?.(structuredClone(result));
            } catch (error) {
                lastSnapshotError = error;
            }
            let failure = processError;
            try {
                if (failure) throw failure;
                diagnostics += appEvents.append('\n');
                if (code !== 0 && appEvents.pluginRefusal()) throw appEvents.pluginRefusal();
                if (code !== 0) {
                    const error = diagnostics.trim() ? new Error(diagnostics.trim())
                        : signal ? new LocalizedError('engine.process.simulationSignal', { signal }) : new LocalizedError('engine.process.simulationExited', { code: String(code) });
                    if (runFailure) error.runFailure = runFailure;
                    throw error;
                }
                if (!result) {
                    throw lastSnapshotError
                        ? new LocalizedError('engine.resultUnreadable', { reason: lastSnapshotError.message })
                        : new LocalizedError('engine.noResult');
                }
            } catch (error) {
                failure = error;
            }
            // What a run that failed had of a growing result, for a caller that keeps results, which then cleans up.
            if (failure && retainResult && growing && result?.samples?.length > 1) failure.partial = result;
            if (failure && !failure.partial || !retainResult) {
                try {
                    await cleanup();
                } catch (error) {
                    failure ??= error;
                }
            }
            if (failure) reject(failure);
            else resolve(result);
        };
        child.once('error', (error) => { void finalize(null, error); });
        // A run that failed said why on its event stream just before it exited: what of it is still in the pipe is read first,
        // for as long as the pipe takes to close, or at most half a second (a program the run started may hold it open).
        child.once('exit', (code, signal) => {
            const read = code === 0 || !onUpdate ? Promise.resolve() : Promise.race([stdoutClosed, new Promise((resolveWait) => setTimeout(resolveWait, 500))]);
            void read.then(() => finalize(code, null, signal));
        });
    });

    // A run that ends closes its end of the pipe: a command written as it finishes fails with EPIPE (ENOTCONN on macOS, where the
    // pipe is a socket pair; or finds the stream already closed). That is the run being over, not a fault, so it is said so, and never left as an 'error' event nobody listens to, which
    // the main process would raise as an uncaught exception.
    const runOver = () => new LocalizedError('engine.process.runOver');
    child.stdin.on('error', () => {});
    const sendCommand = (command) => {
        const frame = encodeEngineCommand(++commandSequence, command);
        // Each command waits for the one before it to be written, whether or not that one could be: a failed write must not fail
        // every command after it with its error.
        commandWrite = commandWrite.catch(() => {}).then(() => new Promise((resolve, reject) => {
            if (childExited || child.stdin.destroyed || child.stdin.writableEnded) {
                reject(runOver());
                return;
            }
            child.stdin.write(frame, (error) => {
                if (!error) resolve();
                else reject(['EPIPE', 'ECONNRESET', 'ENOTCONN', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END'].includes(error.code) ? runOver() : error);
            });
        }));
        commandWrite.catch(() => {});
        return commandWrite;
    };

    const closeCommandStream = async () => {
        await commandWrite.catch(() => {});
        if (!child.stdin.destroyed && !child.stdin.writableEnded) {
            await new Promise((resolve) => child.stdin.end(resolve));
        }
    };

    const awaitExit = async (timeoutMilliseconds) => {
        if (childExited) {
            await completion.catch(() => {});
            return true;
        }
        return Promise.race([
            completion.then(() => true, () => true),
            delay(timeoutMilliseconds).then(() => false)
        ]);
    };

    const shutdown = ({ gracefulTimeoutMilliseconds = 1500, terminationTimeoutMilliseconds = 1000 } = {}) => {
        if (shutdownPromise) return shutdownPromise;
        shutdownPromise = (async () => {
            if (!childExited) {
                await sendCommand({ type: 'setRunState', state: 'stopped' }).catch(() => {});
                await closeCommandStream().catch(() => {});
            }
            if (await awaitExit(gracefulTimeoutMilliseconds)) return;
            child.kill('SIGTERM');
            if (await awaitExit(terminationTimeoutMilliseconds)) return;
            if (!child.kill('SIGKILL') && !childExited) throw new LocalizedError('engine.process.notTerminated');
            await completion.catch(() => {});
        })();
        return shutdownPromise;
    };

    const cancel = () => {
        if (shutdownPromise) return shutdownPromise;
        shutdownPromise = (async () => {
            if (!childExited) {
                child.stdin.destroy();
                child.kill('SIGTERM');
            }
            if (await awaitExit(1000)) return;
            if (!child.kill('SIGKILL') && !childExited) throw new LocalizedError('engine.process.notCancelled');
            await completion.catch(() => {});
        })();
        return shutdownPromise;
    };

    return {
        available: true,
        jobId,
        // The engine's process, for one who watches what it and the programs it starts use (src/processTreeMemory.mjs).
        pid: child.pid,
        completion,
        resultPath: outputPath,
        cleanup,
        setPacing: async (pacing) => {
            const normalized = normalizePacing(pacing);
            await sendCommand({ type: 'setPacing', pacing: normalized });
            return normalized;
        },
        // `applyAt`: carried out when the run reaches that time, as a held parameter change is (a pause held until a time stops the
        // run at exactly that step, however fast it goes).
        setExecutionState: async (executionState, { applyAt } = {}) => {
            if (!['running', 'paused', 'stopped'].includes(executionState)) throw new Error('Unsupported execution state.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            await sendCommand({ type: 'setRunState', state: executionState, ...heldUntil(applyAt) });
            if (executionState === 'stopped' && applyAt === undefined) await closeCommandStream();
            return executionState;
        },
        // `applyAt`: hold the change until the run reaches that time (a run's record sent back to repeat it); otherwise at once.
        setParameterValue: async (parameterId, parameterValue, { applyAt } = {}) => {
            const value = Number(parameterValue);
            if (!liveParameterIds.has(parameterId)) throw new Error('That parameter is not available for live control.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            if (!Number.isFinite(value)) throw new Error('A live parameter value must be finite.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            await sendCommand({ type: 'setParameterValue', parameterId, value, ...heldUntil(applyAt) });
            return { parameterId, value };
        },
        // A recorded, timestamped intervention (see docs/resultExploration.md's "Parameter
        // interventions") rather than an instantaneous override -- appended to the run's active
        // schedule list, not replacing the previous value outright. samples is only meaningful
        // (and required, at least two) for mode "piecewise".
        scheduleParameterValue: async (parameterId, schedule, { applyAt } = {}) => {
            if (!liveParameterIds.has(parameterId)) throw new Error('That parameter is not available for live control.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            await sendCommand({ ...parameterScheduleCommand(parameterId, schedule), ...heldUntil(applyAt) });
            return { parameterId, ...schedule };
        },
        shutdown,
        cancel
    };
}
