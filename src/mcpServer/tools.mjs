/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The tools of Konjugate's MCP server (docs/proposals/mcpServer.md, "The tools"): a few large ones, each taking a whole step of the
// work. Stage 2: while the app is open, the projects in its windows are models too, by the window's id ("w3", from list_app_projects),
// reached through src/mcpServer/appLink.mjs; a change to one is a proposal the person applies, and show, get_selection and fork_run
// point at it and branch its run. A change is a list of operations in the assistant's format (schemas/assistantOperations.schema.json), applied and
// checked as the assistant panel applies and checks one; a run returns a summary, and its values only as asked. Programs, FMUs,
// plugins, live sessions and encrypted projects are left out ("What stage 1 leaves out").
//
// What the tools say is English, for the agent; the names the person gave pass through as written.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { readFileAtMost } from '../readFileAtMost.mjs';
import { basename, dirname, join, relative } from 'node:path';
import { applyAssistantProposal, assistantComponentEntry, assistantContextBudget, focusAssistantSummary, summarizeDocumentForAssistant } from '../assistantOperations.mjs';
import { modelFingerprint } from '../scenarios.mjs';
import { assistantRulesText } from '../assistantCoverage.mjs';
import { applyRootPortSignals } from '../components.mjs';
import { algebraicStatesRequirement, markAlgebraicStates } from '../algebraicStates.mjs';
import { engineDocument } from '../edgeGroups.mjs';
import { issueMessage, findingMessage } from '../engineMessages.mjs';
import { fitWithEngine, resultForProject, startEngineRun, validateWithEngine } from '../engineAdapter.mjs';
import { exampleIdFromFileName, listExampleFiles } from '../exampleCatalog.mjs';
import { exampleAppLinkUrl, exampleLinkUrl } from '../exampleLink.mjs';
import { exampleNeeds } from '../exampleNeeds.mjs';
import { integrationMethods } from '../integrationMethods.mjs';
import { nativePartsOf } from '../nativeParts.mjs';
import { fmiModelExchangeRequirement, settlingNodeProgramsRequirement } from '../nodeProgram.mjs';
import { describeModelDiff, diffIsEmpty, diffModels } from '../modelDiff.mjs';
import { decodeProjectBundle, encodeProjectFile, sha256Hex } from '../projectFile.mjs';
import { confirmedFindingsOnceCompleted } from '../stabilityFindingGroups.mjs';
import { resetCrossingsRequirement, resetsRequirement } from '../resets.mjs';
import { equalityToleranceRequirement } from '../equalityTolerance.mjs';
import { fittedPartsRequirement } from '../fittedParts.mjs';
import { solvedSettlingRingsRequirement } from '../ratesAndUpdates.mjs';
import { maximumFileBytes } from './workspace.mjs';
import { executionProjectDocument } from '../subsystems.mjs';
import { arrayParameterIds, arrayTuningVariables, fileFormOfHeld, withArrayLiveLinked, heldRelationshipArrays, relationshipArraysRequirement, withArrayTuningLinked } from '../relationshipArrays.mjs';
import { modelRelationships } from '../modelRelationships.mjs';
import { ToolInputError } from './protocol.mjs';
import { appNotOpen } from './appLink.mjs';

// What a run may ask, so an agent's slip (a step of a nanosecond over a day) cannot hold the computer: steps of the run, samples
// kept, and the time it may take.
export const runLimits = Object.freeze({ steps: 20_000_000, samples: 200_000, wallSeconds: 60 });
// What a fit may ask: simulations, time, and measured data given as text rather than as a file.
export const fitLimits = Object.freeze({ simulations: 5000, seconds: 600, csvBytes: 2 * 1024 * 1024 });
// The most points read_results returns at once.
export const readLimit = 1000;
// Runs kept for read_results and save_model; the oldest is let go first.
const keptRuns = 8;

const offeredMethods = integrationMethods.filter((method) => method.offered !== false).map((method) => method.id);
// Adaptive, as the Run dialog calls it.
const defaultMethod = 'dormandPrince54';

// The document as the engine runs it, prepared as the engine prepares the project it is given (docs/proposals/engineCommandLine.md,
// stage 2): a component's ports, subsystems opened up, relationship groups taken out, and every relationship array packed as a file holds
// it, which the engine expands itself, so no member is made here however many an array has (docs/relationshipArrays.md). Only to name
// the states and nodes of a run's results (entityIndex): the engine is given the project as it is.
// An array's live parameter linked first to the shared parameter the engine changes for every member.
export const executionDocument = (document) => engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(document))));

const emptyModel = () => ({
    format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: []
});

// Said after a model is described, where an agent decides whether to change it or ask (src/assistantCoverage.mjs, 'acting').
export const actingNote = 'Next: when the request has one natural reading in this model, make the change and say in one sentence how you read it, so the person can correct it. Ask, naming the choices, only when the readings would build materially different models or a value the change needs is missing.';

// Why stage 1 will not take a model, or null: native code (a program, an FMU, a plugin) is the person's whole computer in an agent's
// hands, and a live twin's connection is the desktop's.
// The features a model may require by name that this Konjugate's engine knows (engine/src/wholeModelIntegration.cpp, checkRequiredFeatures):
// a model requiring another was written by a newer Konjugate, and its numbers would not be what it means.
// fmiModelExchange is known too: a model needing it has an FMU node, which stage 1 refuses as native code (unsupportedReason), not by the name.
export const knownRequirements = Object.freeze([settlingNodeProgramsRequirement, resetsRequirement, resetCrossingsRequirement, relationshipArraysRequirement, equalityToleranceRequirement, fittedPartsRequirement,
    fmiModelExchangeRequirement, algebraicStatesRequirement, solvedSettlingRingsRequirement]);

// `native: false` leaves native code to the caller: a project open in the app runs its programs and FMUs there, once the person agrees
// (stage 3).
export function unsupportedReason(document, { native = true } = {}) {
    const unknown = (Array.isArray(document.requires) ? document.requires : []).filter((name) => !knownRequirements.includes(name));
    if (unknown.length) return `it requires ${unknown.map((name) => `"${name}"`).join(' and ')}, which this version of Konjugate does not know; it needs a newer Konjugate`;
    const needs = exampleNeeds(document);
    if (native && needs.includes('fmu')) return 'it holds an FMU, which runs native code';
    let program = null;
    const seen = new Set();
    const walk = (value) => {
        if (program || !value || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (Array.isArray(value)) return value.forEach(walk);
        if (value.implementation && typeof value.implementation === 'object') program = value.implementation.kind ?? 'program';
        Object.values(value).forEach(walk);
    };
    if (native) walk([document.nodes, document.edges, document.subsystemDefinitions, (document.relationshipArrays ?? []).map((record) => record.definition)]);
    if (program) return `it holds a ${program === 'cpp' ? 'C++' : program === 'python' ? 'Python' : program} program, which runs as code`;
    if (needs.includes('liveTwin')) return 'it is a live twin, whose connection only the app makes';
    return null;
}

// Where nodes an agent added without a position go (docs/proposals/mcpServer.md, "Where new nodes go"): in columns by the relationships
// between them, a source left of what it reaches, each column top to bottom in the order they were added, to the right of the nodes the
// model had. The spacing is the assistant's grid's (src/assistantOperations.mjs, defaultPosition). A cycle is broken where it is met.
export function layOutNewNodes(document, newIds) {
    const placed = new Set(newIds.map(String));
    if (!placed.size) return;
    const incoming = new Map([...placed].map((id) => [id, []]));
    // A relationship array's members between new nodes count as relationships would (docs/relationshipArrays.md): made only for those.
    for (const edge of [...(document.edges ?? []), ...modelRelationships(document).between(placed)]) {
        const source = String(edge.source?.nodeId);
        const target = String(edge.target?.nodeId);
        if (placed.has(target) && placed.has(source) && source !== target) incoming.get(target).push(source);
    }
    // Each node once all it is reached from is placed; when only a cycle is left, the one added first goes next, a column right of what
    // of its sources is placed.
    const column = new Map();
    const order = (document.nodes ?? []).map((node) => String(node.id)).filter((id) => placed.has(id));
    while (column.size < order.length) {
        const waiting = order.filter((id) => !column.has(id));
        const id = waiting.find((candidate) => incoming.get(candidate).every((source) => column.has(source))) ?? waiting[0];
        column.set(id, Math.max(-1, ...incoming.get(id).filter((source) => column.has(source)).map((source) => column.get(source))) + 1);
    }
    const columnOf = (id) => column.get(id);
    const others = (document.nodes ?? []).filter((node) => !placed.has(String(node.id)) && Array.isArray(node.position));
    const left = others.length ? Math.max(...others.map((node) => node.position[0])) + 3.6 : 0;
    const top = others.length ? Math.max(...others.map((node) => node.position[1])) : 0;
    const rows = new Map();
    for (const node of document.nodes ?? []) {
        const id = String(node.id);
        if (!placed.has(id)) continue;
        const at = columnOf(id);
        const row = rows.get(at) ?? 0;
        rows.set(at, row + 1);
        node.position = [left + at * 3.6, top - row * 3.2, 0];
    }
}

// Each entity's name, for a problem or a value: a state as "Node › State".
function entityIndex(document) {
    const names = new Map();
    const states = new Map();
    for (const node of document.nodes ?? []) {
        names.set(String(node.id), `node “${node.name}”`);
        for (const state of node.states ?? []) {
            names.set(String(state.id), `state “${node.name} › ${state.name}”`);
            states.set(String(state.id), { id: state.id, node: node.name, name: state.name, symbol: state.symbol, unit: state.unit ?? '' });
        }
        for (const term of node.sourceTerms ?? []) {
            names.set(String(term.id), `source term of “${node.name}” on ${term.state}`);
            for (const parameter of term.parameters ?? []) names.set(String(parameter.id), `parameter “${parameter.name}” of “${node.name}”`);
        }
        for (const condition of node.conditions ?? []) {
            names.set(String(condition.id), `condition “${condition.name}” of “${node.name}”`);
            for (const parameter of condition.parameters ?? []) names.set(String(parameter.id), `parameter “${parameter.name}” of “${node.name}”`);
        }
    }
    for (const edge of document.edges ?? []) {
        names.set(String(edge.id), `relationship “${edge.name}”`);
        for (const parameter of edge.parameters ?? []) names.set(String(parameter.id), `parameter “${parameter.name}” of “${edge.name}”`);
    }
    for (const parameter of document.sharedParameters ?? []) names.set(String(parameter.id), `shared parameter “${parameter.name}”`);
    return { names, states };
}

// The engine's problems, each with the entity it is about, as the assistant panel lists them.
// A run's stability findings as the app lists them (src/stabilityFindingGroups.mjs): once the run has completed, an early growth finding
// (a state's change grew a few steps running, as anything does as it starts to move) only on a node some confirming check also flagged.
// A run that stopped keeps them all, for what grew until it stopped.
export function reportedFindings(findings, lifecycle) {
    const all = findings ?? [];
    return !lifecycle || lifecycle === 'completed' ? confirmedFindingsOnceCompleted(all) : all;
}

function problemLines(issues, document) {
    const { names } = entityIndex(document);
    // A member of a relationship array, named as the app names it, by its array's numbering (docs/relationshipArrays.md).
    const relationships = modelRelationships(document);
    const nameOf = (id) => names.get(id) ?? (() => { const member = /^\d+$/.test(id) ? relationships.memberEdge(Number(id)) : null; return member ? `relationship “${member.name}”` : undefined; })();
    const lines = new Set();
    for (const issue of issues.filter((item) => item.severity === 'error')) {
        const name = nameOf(String(issue.location?.entityId ?? ''));
        lines.add(name ? `${name}: ${issueMessage(issue)}` : issueMessage(issue));
    }
    return [...lines];
}

const round = (value) => (Number.isFinite(value) ? Number(value.toPrecision(6)) : value);
const withUnit = (value, unit) => (unit ? `${round(value)} ${unit}` : String(round(value)));

// A run's states, summarised: final, lowest, highest, mean (over time, by the trapezoid rule), and when the extremes came.
export function summarizeSamples(samples, states) {
    const byState = new Map();
    for (let index = 0; index < samples.length; index += 1) {
        const { time, states: values } = samples[index];
        const previousTime = index ? samples[index - 1].time : time;
        for (const { stateId, value } of values) {
            let entry = byState.get(stateId);
            if (!entry) byState.set(stateId, entry = { min: value, minTime: time, max: value, maxTime: time, area: 0, previous: value, nonFinite: false });
            if (!Number.isFinite(value)) entry.nonFinite = true;
            if (value < entry.min) Object.assign(entry, { min: value, minTime: time });
            if (value > entry.max) Object.assign(entry, { max: value, maxTime: time });
            entry.area += (time - previousTime) * (entry.previous + value) / 2;
            entry.previous = value;
            entry.final = value;
        }
    }
    const span = samples.length > 1 ? samples.at(-1).time - samples[0].time : 0;
    return [...byState].map(([stateId, entry]) => {
        const state = states.get(String(stateId));
        return {
            stateId, node: state?.node ?? null, state: state?.name ?? null, symbol: state?.symbol ?? null, unit: state?.unit ?? '',
            final: round(entry.final), min: round(entry.min), minTime: round(entry.minTime), max: round(entry.max), maxTime: round(entry.maxTime),
            mean: round(span > 0 ? entry.area / span : entry.final), ...(entry.nonFinite ? { nonFinite: true } : {})
        };
    });
}

// A state's values between two times, at most `points` of them: as they are when there are few enough, otherwise a low and a high for
// each stretch, so a spike between two kept points is never lost.
export function thinSamples(samples, stateId, { from = -Infinity, to = Infinity, points = 200 } = {}) {
    const series = [];
    for (const sample of samples) {
        if (sample.time < from || sample.time > to) continue;
        const value = sample.states.find((entry) => entry.stateId === stateId)?.value;
        if (value !== undefined) series.push([sample.time, value]);
    }
    if (series.length <= points) return { values: series.map(([time, value]) => ({ time: round(time), value: round(value) })) };
    const buckets = Math.max(1, Math.floor(points / 2));
    const size = series.length / buckets;
    const stretches = [];
    for (let bucket = 0; bucket < buckets; bucket += 1) {
        const part = series.slice(Math.floor(bucket * size), Math.floor((bucket + 1) * size));
        if (!part.length) continue;
        let low = part[0];
        let high = part[0];
        for (const point of part) {
            if (point[1] < low[1]) low = point;
            if (point[1] > high[1]) high = point;
        }
        stretches.push({ from: round(part[0][0]), to: round(part.at(-1)[0]), low: round(low[1]), high: round(high[1]) });
    }
    return { stretches, samplesInRange: series.length };
}

// What a fit may tune in a document (docs/projectSchema.md): a relationship's or a source term's own parameter, a shared parameter
// (one value however many link to it), and a state's initial value. A parameter linked to a shared one is tuned through it. Each
// entry points into `document`: `holder` carries `tuning`, `key` is the field holding the value.
export function tuningTargets(document) {
    const targets = [];
    const parameter = (owner, item) => {
        if (item.sharedParameterId !== undefined) return;
        targets.push({ id: item.id, label: `${owner} › ${item.name}`, symbol: item.symbol, unit: item.unit ?? '', holder: item, key: 'value', live: item.mode === 'live' });
    };
    for (const shared of document.sharedParameters ?? []) targets.push({ id: shared.id, label: `shared › ${shared.name}`, symbol: shared.symbol, unit: shared.unit ?? '', holder: shared, key: 'value', live: shared.mode === 'live' });
    for (const node of document.nodes ?? []) {
        for (const term of node.sourceTerms ?? []) for (const item of term.parameters ?? []) parameter(node.name, item);
        for (const item of (node.conditions ?? []).flatMap((condition) => condition.parameters ?? [])) parameter(node.name, item);
        for (const state of node.states ?? []) targets.push({ id: state.id, label: `${node.name} › ${state.name} (initial value)`, symbol: state.symbol, unit: state.unit ?? '', holder: state, key: 'initialValue', live: false });
    }
    for (const edge of document.edges ?? []) for (const item of edge.parameters ?? []) parameter(edge.name, item);
    // A relationship array's own parameter: one value for every member (docs/relationshipArrays.md, Tuning; Live controls), named "array:symbol",
    // or, a live control, by the id the engine changes it by (withArrayLiveLinked).
    const arrayIds = arrayParameterIds(document);
    for (const record of modelRelationships(document).arrays) {
        for (const item of record.definition.parameters ?? []) {
            if (item.sharedParameterId !== undefined || record.perMember?.parameters?.[item.symbol] !== undefined) continue;
            const live = item.mode === 'live';
            targets.push({ id: live ? arrayIds.get(`${record.id}:${item.symbol}`) : `${record.id}:${item.symbol}`, label: `${record.name} › ${item.name ?? item.symbol} (every member)`, symbol: item.symbol, unit: item.unit ?? '', holder: item, key: 'value', live, arrayId: record.id });
        }
    }
    return targets;
}

const numberOf = (value) => (value && typeof value === 'object' && typeof value.toNumber === 'function' ? value.toNumber() : Number(value));

// The run settings the agent ran with, as the model's active ones under the name "Agent run" (one such, replaced each time).
export function setAgentRunConfiguration(document, configuration) {
    const configurationId = document.runConfigurations?.find((item) => item.name === 'Agent run')?.id
        ?? Math.max(0, ...(JSON.stringify(document).match(/"id":\d+/g) ?? []).map((match) => Number(match.slice(5)))) + 1;
    document.runConfigurations = [...(document.runConfigurations ?? []).filter((item) => item.id !== configurationId), { ...configuration, name: 'Agent run', id: configurationId }];
    document.activeRunConfigurationId = configurationId;
}

const activeRunConfiguration = (document) => document.runConfigurations?.find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0] ?? null;

// The last time in a measured CSV (its first column), for a fit of a model that has no run settings of its own.
function lastMeasuredTime(csv) {
    const lines = csv.trim().split(/\r?\n/);
    for (let index = lines.length - 1; index > 0; index -= 1) {
        const time = Number(lines[index].split(/[,;\t]/)[0]);
        if (Number.isFinite(time)) return time;
    }
    return null;
}

const modelArgument = { type: 'string', description: 'The model\'s id, as new_model or open_model returned it, or a project open in Konjugate by its window\'s id ("w3"), as list_app_projects returns it.' };
const projectArgument = { type: 'string', description: 'The project open in Konjugate, by its window\'s id ("w3"), as list_app_projects returns it.' };
// A project open in a window of the app, rather than a model of the server's own.
const isAppModel = (id) => /^w\d+$/.test(String(id ?? ''));
const appOnly = (tool) => `${tool} works on a project open in Konjugate, by its window's id ("w3") from list_app_projects; this is a model of the server's own. Save it and open_in_app it first.`;
// How long a proposal may wait for the person before the agent hears that it still waits; progress keeps the client from giving up.
const proposalTickMs = 10000;

// `workspace`: from openWorkspace. `engineOptions`: how the engine is found (src/engineAdapter.mjs, resolveEnginePath).
// `examplesDirectory`: the bundled examples; `schemaPath`: the change format's schema. `openFile(path)`: hands a file to the operating
// system (tests give their own); null where there is no app to open it in (bin/konjugate-mcp.mjs), and open_in_app says so.
// `appLink`: the way to the app open on this computer (src/mcpServer/appLink.mjs), or null where there is none.
export function createTools({ workspace, engineOptions, examplesDirectory, schemaPath = new URL('../../schemas/assistantOperations.schema.json', import.meta.url), openFile = openWithSystem, appLink = null }) {
    const models = new Map();
    // The projects open in the app, as last read: the document, and the run the server made of it (read_results reads it).
    const appModels = new Map();
    const runs = new Map();
    let nextModel = 1;
    let nextRun = 1;

    const model = (id) => {
        const found = models.get(id);
        if (!found) throw new ToolInputError(`There is no model "${id}". The models open now: ${[...models.keys()].join(', ') || 'none'}; start one with new_model or open_model, or find the projects open in Konjugate with list_app_projects.`);
        return found;
    };
    const appRequest = (method, params, options) => {
        if (!appLink?.available) throw new ToolInputError(appLink?.unavailable ?? appNotOpen);
        return appLink.request(method, params, options);
    };
    // The project open in a window, read again each time: the person may have changed it since.
    async function appModel(id, { signal } = {}) {
        const described = await appRequest('describe', { window: id }, { signal });
        const entry = appModels.get(id) ?? { id, app: true, file: null, seenDocument: null, lastRun: null };
        Object.assign(entry, { document: described.document, title: described.title, appFile: described.file, shownRun: described.result, components: described.components ?? [], fmus: described.fmus ?? [] });
        appModels.set(id, entry);
        return entry;
    }
    const anyModel = (id, options) => (isAppModel(id) ? appModel(id, options) : model(id));
    // The component files in Konjugate's folder (a .kjt with a `component` block, docs/subsystems.md), which placeComponent may place in
    // a model of the server's own, by `file:<name>`, linked to the file as Component from file… links it (its hash and time as the app
    // reads them). Read without counting as opened here; one that cannot be read (with a password) is left out.
    async function workspaceComponents(entry) {
        const offered = new Map();
        const kjt = new Set(['.kjt']);
        const here = entry?.file ? await workspace.resolvePath(entry.file, kjt).catch(() => null) : null;
        for (const name of await workspace.list(kjt, { limit: 100 })) {
            try {
                const path = await workspace.resolvePath(name, kjt);
                if (path === here) continue;
                // No larger than a file this server reads (workspace.read).
                const read = await readFileAtMost(path, maximumFileBytes, () => null);
                if (!read) continue;
                const { bytes, info } = read;
                const bundle = await decodeProjectBundle(bytes);
                const document = heldRelationshipArrays(bundle.document ?? JSON.parse(bundle.content));
                if (document?.format !== 'konjugate' || !document.component) continue;
                const link = {
                    kind: 'file', fileName: name, path, ...(here ? { relativePath: relative(dirname(here), path).split(/[\\/]/).join('/') } : {}),
                    sha256: sha256Hex(bundle.content ?? JSON.stringify(document)), savedAt: info.mtime.toISOString()
                };
                offered.set(`file:${name}`, { name: document.component.name ?? name, document, link });
            } catch {
                // Not a project this server can read: not offered.
            }
        }
        return offered;
    }
    // Native code in a project the person opened runs only when they run it, in the app (stage 3 asks before an agent may).
    const refuseAppNativeCode = (entry, doing) => {
        const refused = unsupportedReason(entry.document);
        if (refused) throw new ToolInputError(`The server cannot ${doing} "${entry.title}", because ${refused}. run_model runs it in Konjugate, once the person has seen its code and agreed; the person fits it there.`);
    };
    // A change to a project open in the app: a proposal in its assistant panel, answered once the person applies or discards it.
    async function proposeToApp(id, { operations, summary }, { signal, progress }) {
        progress(0, undefined, 'Waiting for the person to apply or discard the change in Konjugate');
        const started = Date.now();
        const ticker = setInterval(() => progress(Math.round((Date.now() - started) / 1000), undefined, 'Waiting for the person to apply or discard the change in Konjugate'), proposalTickMs);
        try {
            return await appRequest('propose', { window: id, operations, ...(summary ? { summary } : {}) }, { signal });
        } finally {
            clearInterval(ticker);
        }
    }
    // A run kept for read_results and save_model, the oldest let go past keptRuns; returns its id.
    const keepRun = (entry, fields) => {
        const runId = `r${nextRun++}`;
        runs.set(runId, { id: runId, model: entry.id, document: structuredClone(entry.document), ...fields });
        for (const old of [...runs.values()].slice(0, Math.max(0, runs.size - keptRuns))) {
            runs.delete(old.id);
            void old.cleanup?.().catch(() => {});
        }
        entry.lastRun = runId;
        return runId;
    };
    // A project open in the app that holds programs or FMUs (stage 3): run in its window, as the person's own run, once the person has
    // seen each program and FMU and agreed. The window asks, and answers with the run's samples when it ends; they are kept as any run is.
    async function runInApp(entry, { duration, step, outputInterval, method }, { signal, progress }) {
        if (duration !== undefined && !(duration > 0 && Number.isFinite(duration))) throw new ToolInputError('"duration" must be a positive number of seconds.');
        const asking = 'Waiting for the person to agree in Konjugate to run the project\'s programs and FMUs';
        progress(0, undefined, asking);
        const started = Date.now();
        let said = asking;
        const ticker = setInterval(() => progress(Math.round((Date.now() - started) / 1000), undefined, said), proposalTickMs);
        let ran;
        try {
            ran = await appRequest('run', { window: entry.id, ...(duration !== undefined ? { duration } : {}) }, {
                signal, onProgress: (message) => { said = message; progress(Math.round((Date.now() - started) / 1000), undefined, message); }
            });
        } finally {
            clearInterval(ticker);
        }
        const samples = (ran.times ?? []).map((time, index) => ({ time, states: ran.stateIds.map((stateId, column) => ({ stateId, value: ran.values[index][column] })) }));
        const { states, names } = entityIndex(executionDocument(entry.document));
        const summary = summarizeSamples(samples, states);
        // As the app lists them once a run has completed: an early growth finding only where a confirming check also flagged its node.
        const findings = reportedFindings(ran.findings, ran.lifecycle).map((finding) => {
            const about = names.get(String(finding.stateId)) ?? names.get(String(finding.nodeId));
            return `${about ? `${about}: ` : ''}${findingMessage(finding)}${Number.isFinite(finding.globalTime) ? ` (at t = ${round(finding.globalTime)} s)` : ''}`;
        });
        const configuration = { name: 'The person\'s run settings', ...ran.configuration };
        const runId = keepRun(entry, { samples, states, configuration });
        const lines = summary.map((item) => `${item.node} › ${item.state} (${item.symbol}): final ${withUnit(item.final, item.unit)}; lowest ${withUnit(item.min, item.unit)} at ${item.minTime} s; highest ${withUnit(item.max, item.unit)} at ${item.maxTime} s; mean ${withUnit(item.mean, item.unit)}${item.nonFinite ? '; reached a value that is not a finite number' : ''}`);
        const notTaken = [['step', step], ['output_interval', outputInterval], ['method', method]].filter(([, value]) => value !== undefined).map(([name]) => `"${name}"`);
        const notes = [
            ran.lifecycle && ran.lifecycle !== 'completed' ? `It stopped at ${round(ran.end)} s (${ran.lifecycle}).` : '',
            ran.thinned ? `${samples.length} of the run's ${ran.kept} samples came back here, evenly spaced, the last always; the person sees them all in Konjugate.` : '',
            notTaken.length ? `In Konjugate a run takes the project's own run settings, so ${notTaken.join(' and ')} ${notTaken.length === 1 ? 'was' : 'were'} not used; the person changes them in the Run dialog.` : ''
        ].filter(Boolean).join(' ');
        return {
            text: `Run ${runId} of "${entry.title}", in Konjugate after the person agreed: ${round(ran.end)} s with ${configuration.method ?? 'the project\'s method'}, step ${configuration.globalTimeStep ?? '?'} s, ${samples.length} samples. The run is shown in its window.${notes ? ` ${notes}` : ''}\n- ${lines.join('\n- ')}${findings.length ? `\nStability findings:\n- ${findings.join('\n- ')}` : '\nNo stability findings.'}`,
            structured: { run: runId, model: entry.id, configuration, inApp: true, lifecycle: ran.lifecycle ?? null, states: summary, findings }
        };
    }
    const run = (id) => {
        const found = runs.get(id);
        if (!found) throw new ToolInputError(`There is no run "${id}". Runs kept now: ${[...runs.keys()].join(', ') || 'none'}; only the last ${keptRuns} are kept.`);
        return found;
    };
    const addModel = (document, fields) => {
        const id = `m${nextModel++}`;
        models.set(id, { id, document, file: null, seenDocument: null, lastRun: null, ...fields });
        return models.get(id);
    };
    const counts = (document) => {
        const states = document.nodes.reduce((total, node) => total + (node.states?.length ?? 0), 0);
        const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
        return `${count(document.nodes.length, 'node')}, ${count(modelRelationships(document).count(), 'relationship')}, ${count(states, 'state')}`;
    };

    async function exampleFiles() {
        return listExampleFiles(examplesDirectory).catch(() => []);
    }

    // change_model on a project in the app: checked here first as the server checks its own models (the format, and where new nodes
    // go), then proposed; the app's engine checks it again before the person sees it.
    function prepareForApp(entry, operations) {
        let prepared;
        try {
            // Only to place new nodes: the app checks the proposal itself, with its own component name and block.
            // A value's source is checked by the app against the document's text; here it is taken as given, only to place the nodes.
            prepared = applyAssistantProposal(entry.document, { responseKind: 'proposal', proposalVersion: 1, operations }, {
                keepComponentBlock: true, documents: entry.document?.documents ?? [], acceptUncited: operations.map((_, index) => index)
            });
        } catch (error) {
            if (error.name === 'AssistantProposalError') throw new ToolInputError(`Nothing was proposed. ${error.message}`);
            throw error;
        }
        const unplaced = operations.filter((operation) => operation.kind === 'addNode' && operation.position === undefined && operation.ref)
            .map((operation) => prepared.temporaryReferences[operation.ref]).filter((nodeId) => nodeId !== undefined);
        layOutNewNodes(prepared.document, unplaced);
        return operations.map((operation) => {
            const nodeId = operation.kind === 'addNode' && operation.position === undefined && operation.ref ? prepared.temporaryReferences[operation.ref] : undefined;
            const position = nodeId === undefined ? null : prepared.document.nodes.find((node) => node.id === nodeId)?.position;
            return position ? { ...operation, position } : operation;
        });
    }

    async function changeAppModel(id, operations, summary, { signal, progress }) {
        if (operations.some((operation) => operation?.kind === 'setProgram')) {
            throw new ToolInputError('setProgram is not available to agents: a program runs as code on the person\'s computer. Write the behaviour as equations, or ask the person to write the program in the app.');
        }
        const entry = await appModel(id, { signal });
        // A component of the app's library is the app's to place: the server holds what the app offers (describe_model), not the
        // components themselves, so such a proposal goes to the app as it is, which checks it as it checks any.
        // So is an FMU of the app's library, which the server knows only by what describe_model gives of it.
        const placed = operations.some((operation) => (operation?.kind === 'placeComponent' && operation.component !== undefined) || operation?.kind === 'addFmuNode')
            ? operations : prepareForApp(entry, operations);
        const outcome = await proposeToApp(id, { operations: placed, summary }, { signal, progress });
        if (!outcome?.applied) {
            return {
                text: `The person did not apply the change to "${entry.title}"${outcome?.reason ? `: ${outcome.reason}` : '; they discarded it'}. The project is as it was. Ask them what they want instead.`,
                structured: { model: id, applied: false, ...(outcome?.reason ? { reason: outcome.reason } : {}) }
            };
        }
        return {
            text: `The person applied the change to "${entry.title}":\n- ${(outcome.changes ?? []).join('\n- ')}\nIds of the new entities, by ref: ${JSON.stringify(outcome.references ?? {})}`,
            structured: { model: id, applied: true, changes: outcome.changes ?? [], references: outcome.references ?? {} }
        };
    }

    const tools = [];

    tools.push({
        name: 'new_model',
        title: 'New model',
        description: 'Start a model: an empty one, or a copy of one of Konjugate\'s bundled examples by its id (such as "bouncingBall"). Returns the model\'s id, which the other tools take. Call it with list_examples true to see the examples.',
        inputSchema: {
            type: 'object', additionalProperties: false,
            properties: {
                example: { type: 'string', description: 'A bundled example\'s id, such as "bouncingBall" or "papers/braessPowerGrid". Leave out for an empty model.' },
                list_examples: { type: 'boolean', description: 'Only list the bundled examples\' ids and start nothing.' }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        async handler({ example, list_examples: list }) {
            if (list) {
                const ids = (await exampleFiles()).map(exampleIdFromFileName);
                return { text: `Bundled examples (${ids.length}): ${ids.join(', ')}.`, structured: { examples: ids } };
            }
            if (example === undefined) {
                const created = addModel(emptyModel());
                return { text: `Started an empty model, ${created.id}. Add to it with change_model; read the resource konjugate://rules/equations first.`, structured: { model: created.id } };
            }
            const fileName = (await exampleFiles()).find((name) => exampleIdFromFileName(name) === example.replace(/\.kjt$/, ''));
            if (!fileName) throw new ToolInputError(`There is no bundled example "${example}". Call new_model with list_examples true to see them.`);
            const bundle = await decodeProjectBundle(await readFile(join(examplesDirectory, fileName)));
            // Held as the app holds it (docs/relationshipArrays.md): its arrays packed, without the sentinel a file carries.
            const document = heldRelationshipArrays(bundle.document ?? JSON.parse(bundle.content));
            const refused = unsupportedReason(document);
            if (refused) throw new ToolInputError(`The example "${example}" is not available to agents, because ${refused}. Open it in the Konjugate app instead: ${exampleAppLinkUrl(fileName)}`);
            const created = addModel(document, { example: exampleIdFromFileName(fileName) });
            const links = { app: exampleAppLinkUrl(fileName), web: exampleLinkUrl(fileName) };
            return {
                text: `Started ${created.id}, a copy of the example "${created.example}" (${counts(document)}). Describe it with describe_model. The person can open the original in the app with ${links.app}, or read about it at ${links.web}.`,
                structured: { model: created.id, example: created.example, links }
            };
        }
    });

    tools.push({
        name: 'open_model',
        title: 'Open a model file',
        description: 'Open a Konjugate project (.kjt) from Konjugate\'s folder. For a file already opened or saved here, also says what changed in it since, for example after the person edited it in the app.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['file'],
            properties: { file: { type: 'string', description: 'The file\'s name in Konjugate\'s folder, such as "tank.kjt".' } }
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ file }) {
            const { name, bytes } = await workspace.read(file, new Set(['.kjt']));
            let bundle;
            try {
                bundle = await decodeProjectBundle(bytes);
            } catch (error) {
                if (error.code === 'DECRYPTION_FAILED') throw new ToolInputError(`"${name}" is protected by a password. An agent never handles a project's password: the person opens it in the app.`);
                throw new ToolInputError(`"${name}" is not a Konjugate project this version can read: ${error.message}`);
            }
            // Held as the app holds it (docs/relationshipArrays.md): its arrays packed, without the sentinel a file carries.
            const document = heldRelationshipArrays(bundle.document ?? JSON.parse(bundle.content));
            if (document.format !== 'konjugate' || document.version !== 1) throw new ToolInputError(`"${name}" is not a Konjugate project this version can read.`);
            const refused = unsupportedReason(document);
            if (refused) throw new ToolInputError(`"${name}" cannot be opened here, because ${refused}. The person can open it in the app.`);
            const existing = [...models.values()].find((entry) => entry.file === name);
            if (existing) {
                const diff = diffModels(existing.seenDocument ?? existing.document, document);
                const unsaved = existing.seenDocument && JSON.stringify(existing.seenDocument) !== JSON.stringify(existing.document);
                Object.assign(existing, { document, seenDocument: structuredClone(document), lastRun: null, openedAsComponent: Boolean(document.component) });
                const lines = describeModelDiff(diff);
                return {
                    text: `Opened "${name}" again as ${existing.id} (${counts(document)}). ${diffIsEmpty(diff) ? 'It has not changed since it was last read or saved here.' : `Since it was last read or saved here:\n- ${lines.join('\n- ')}`}${unsaved ? '\nChanges made here and not saved were replaced by the file.' : ''}`,
                    structured: { model: existing.id, file: name, changes: lines }
                };
            }
            // A component file keeps its component block with its last port gone, as the app keeps it (removeRootPort's keepBlock).
            const created = addModel(document, { file: name, seenDocument: structuredClone(document), openedAsComponent: Boolean(document.component) });
            return { text: `Opened "${name}" as ${created.id} (${counts(document)}).`, structured: { model: created.id, file: name } };
        }
    });

    tools.push({
        name: 'describe_model',
        title: 'Describe a model',
        description: 'The model\'s nodes, states (with units and initial values), source terms, relationships, equations, parameters, subsystems and the states it offers outside as ports, with their ids, as JSON, and the components that may be placed in it (component files in Konjugate\'s folder, or for a project open in Konjugate the person\'s library), and for a project open in Konjugate the FMUs of the person\'s library it may make nodes of. A large model is described in full only around the nodes "focus" names.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: modelArgument,
                focus: { type: 'string', description: 'For a large model: words naming what matters now, such as "the battery and its cooling".' }
            }
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ model: id, focus = '' }, { signal }) {
            const entry = await anyModel(id, { signal });
            const focused = focusAssistantSummary(summarizeDocumentForAssistant(entry.document, { modelFingerprint: modelFingerprint(entry.document) }), { request: focus, budget: assistantContextBudget.online });
            // What may be placed in it: the app's library for a project open there, the folder's component files for the server's own.
            const components = entry.app ? entry.components ?? [] : [...await workspaceComponents(entry)].map(([componentId, offered]) => assistantComponentEntry(componentId, offered.document));
            // And for a project open in the app, the FMUs of the person's library it may make a node of.
            const fmus = entry.app ? entry.fmus ?? [] : [];
            const summary = { ...focused, ...(components.length ? { components } : {}), ...(fmus.length ? { fmus } : {}) };
            // A project in the app says which it is, and the run the person has on screen (show and fork_run use its time).
            const described = entry.app ? { project: { window: id, title: entry.title, file: entry.appFile, shownRun: entry.shownRun ?? null }, ...summary } : summary;
            return { text: JSON.stringify(described), structured: described, note: actingNote };
        }
    });

    tools.push({
        name: 'change_model',
        title: 'Change a model',
        description: 'Apply a list of operations to the model, all or none: add nodes, states, source terms, relationships, parameters and resets, set equations, group nodes into subsystems, place components, offer states outside as ports, set the run settings and schedules, write a relationship once for many pairs of nodes (relationship arrays), update or remove entities; for a project open in Konjugate only, write programs (C++ or Python) and make nodes from the FMUs of the person\'s library. The format is the resource konjugate://schema/operations; equations follow konjugate://rules/equations. New entities get a "ref" the later operations use. Checked by Konjugate\'s engine before it is kept: if anything is wrong nothing changes, and the problems come back, each naming what it is about, to fix and send again. For a project open in Konjugate ("w3"), the change is shown to the person as a proposal in the assistant panel, and this returns once they apply or discard it, saying which.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model', 'operations'],
            properties: {
                model: modelArgument,
                operations: { type: 'array', items: { type: 'object' }, description: 'The operations, in order, as in konjugate://schema/operations (each with "kind").' },
                summary: { type: 'string', description: 'For a project open in Konjugate: one sentence the person reads above the changes, in their language.' }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        async handler({ model: id, operations, summary }, { signal, progress }) {
            if (isAppModel(id)) return changeAppModel(id, operations, summary, { signal, progress });
            const entry = model(id);
            if (operations.some((operation) => operation?.kind === 'setProgram')) {
                throw new ToolInputError('setProgram is not available to agents: a program runs as code on the person\'s computer. Write the behaviour as equations, or ask the person to write the program in the app.');
            }
            // A program or an FMU runs as native code on the person's computer: it is written only into a project open in Konjugate, where
            // the person reads it in the proposal before applying it, and agrees before it runs.
            const native = operations.find((operation) => operation?.kind === 'writeProgram' || operation?.kind === 'addFmuNode');
            // A value's source names one of the documents a project in Konjugate points to, and is checked there against the document.
            const valueKinds = new Set(['addState', 'addParameter', 'addSharedParameter', 'updateState', 'updateParameter']);
            const sourced = operations.findIndex((operation) => valueKinds.has(operation?.kind) && operation.source !== undefined);
            if (sourced >= 0) {
                throw new ToolInputError(`Operation ${sourced + 1} gives its value a source, and a source names one of the documents a project open in Konjugate points to, where the app checks the quote against the document. Leave source out here, and say where the value came from in the summary${openFile === null ? '' : ', or open the model in Konjugate (open_in_app) and point it at the document there'}.`);
            }
            if (native) {
                throw new ToolInputError(`${native.kind} is available only for a project open in Konjugate, where the person reads the program or FMU in the proposal and agrees before it runs. ${openFile === null ? 'This copy of the server runs without the app, so write the behaviour as equations.' : 'Save this model and open it there (open_in_app), then change it by its window ("w1"), or write the behaviour as equations.'}`);
            }
            let prepared;
            try {
                const components = operations.some((operation) => operation?.kind === 'placeComponent') ? await workspaceComponents(entry) : new Map();
                const here = entry.file ? await workspace.resolvePath(entry.file, new Set(['.kjt'])).catch(() => null) : null;
                prepared = applyAssistantProposal(entry.document, { responseKind: 'proposal', proposalVersion: 1, operations }, {
                    components, here: { path: here ?? undefined },
                    // The name a first port gives the model as a component: its file's, as the app names it.
                    componentName: entry.file ? basename(entry.file).replace(/\.kjt$/i, '') : null, keepComponentBlock: Boolean(entry.openedAsComponent)
                });
            } catch (error) {
                if (error.name === 'AssistantProposalError') throw new ToolInputError(`Nothing was changed. ${error.message}`);
                throw error;
            }
            const unplaced = operations.filter((operation) => operation.kind === 'addNode' && operation.position === undefined && operation.ref)
                .map((operation) => prepared.temporaryReferences[operation.ref]).filter((nodeId) => nodeId !== undefined);
            layOutNewNodes(prepared.document, unplaced);
            const validation = await validateWithEngine(JSON.stringify(prepared.document), engineOptions);
            if (!validation.available) throw new Error('Konjugate\'s engine was not found, so the change could not be checked. Nothing was changed.');
            if (!validation.report.valid) {
                const problems = problemLines(validation.report.issues, prepared.document);
                throw new ToolInputError(`Nothing was changed: the engine found ${problems.length || 'a'} problem${problems.length === 1 ? '' : 's'}. Fix ${problems.length === 1 ? 'it' : 'them'} and send all the operations again.\n- ${(problems.length ? problems : ['The engine refused the model without saying why.']).join('\n- ')}`);
            }
            const references = { ...prepared.temporaryReferences };
            const changes = prepared.changes.map((change) => change.label);
            entry.document = prepared.document;
            entry.lastRun = null;
            return {
                text: `Changed ${id} (${counts(entry.document)}):\n- ${changes.join('\n- ')}\nIds of the new entities, by ref: ${JSON.stringify(references)}`,
                structured: { model: id, changes, references }
            };
        }
    });

    tools.push({
        name: 'run_model',
        title: 'Run a model',
        description: `Simulate the model and return a summary of each state: final, lowest, highest and mean value with its unit, when the extremes came, and the engine's stability findings. Read values over time with read_results. Leave a setting out to use the model's own run settings. A run stops after ${runLimits.wallSeconds} seconds. A project open in Konjugate that holds programs (C++, Python) or FMUs runs in its window instead, with its own run settings and only after the person has seen each program and FMU and agreed; the call waits for them.`,
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: modelArgument,
                duration: { type: 'number', description: 'Simulated time to run, in seconds.' },
                step: { type: 'number', description: 'The step, in seconds (an adaptive method\'s largest).' },
                output_interval: { type: 'number', description: 'Simulated seconds between kept samples.' },
                method: { type: 'string', enum: offeredMethods, description: `The integration method. Default ${defaultMethod} (adaptive).` }
            }
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ model: id, duration, step, output_interval: outputInterval, method }, { signal, progress }) {
            const entry = await anyModel(id, { signal });
            if (entry.app) {
                const refused = unsupportedReason(entry.document, { native: false });
                if (refused) throw new ToolInputError(`The server cannot run "${entry.title}", because ${refused}.`);
                if (nativePartsOf(entry.document).length) return runInApp(entry, { duration, step, outputInterval, method }, { signal, progress });
            }
            if (!entry.document.nodes.length) throw new ToolInputError('The model is empty: add nodes and states with change_model first.');
            const saved = entry.document.runConfigurations?.find((configuration) => configuration.id === entry.document.activeRunConfigurationId)
                ?? entry.document.runConfigurations?.[0] ?? {};
            // With no duration from the call or the run settings, 10 s, unless that is shorter than the step: then 100 steps, as the
            // app's Run until opens at (runUntil in the renderer), so Tank Calibration's 600 s step runs as it does in the app.
            const savedStep = step ?? saved.globalTimeStep;
            const targetTime = duration ?? saved.targetTime ?? (savedStep > 10 ? Number((100 * savedStep).toPrecision(12)) : 10);
            const globalTimeStep = savedStep ?? Math.min(targetTime / 1000, 1);
            const interval = outputInterval ?? saved.outputInterval ?? Math.max(globalTimeStep, targetTime / 1000);
            for (const [name, value] of [['duration', targetTime], ['step', globalTimeStep], ['output_interval', interval]]) {
                if (!(value > 0) || !Number.isFinite(value)) throw new ToolInputError(`"${name}" must be a positive number of seconds.`);
            }
            // A step or an interval longer than the run leaves the engine nothing to do but fail, which it would say less plainly. The
            // duration may be the 10 s taken when neither the call nor the model's run settings give one, while the step is the model's.
            for (const [name, value, given] of [['step', globalTimeStep, step], ['output_interval', interval, outputInterval]]) {
                if (value <= targetTime) continue;
                const durationFrom = duration !== undefined ? '' : saved.targetTime !== undefined ? ', the model\'s run settings\'' : ', taken because neither this call nor the model\'s run settings give one';
                throw new ToolInputError(`The ${name === 'step' ? 'step' : 'output interval'} of ${value} s${given === undefined ? ' (from the model\'s run settings)' : ''} is longer than the ${targetTime} s run${durationFrom}. Give a "duration" of at least ${value} s, or a smaller "${name}".`);
            }
            if (targetTime / globalTimeStep > runLimits.steps) throw new ToolInputError(`A step of ${globalTimeStep} s over ${targetTime} s is more than ${runLimits.steps.toLocaleString('en')} steps. Take a larger step or a shorter run.`);
            if (targetTime / interval > runLimits.samples) throw new ToolInputError(`An output interval of ${interval} s over ${targetTime} s keeps more than ${runLimits.samples.toLocaleString('en')} samples. Take a larger interval.`);
            const configuration = {
                ...Object.fromEntries(Object.entries(saved).filter(([key]) => !['id', 'name'].includes(key))),
                name: 'Agent run', targetTime, globalTimeStep, outputInterval: interval, method: method ?? (saved.method && saved.method !== 'nodeByNode' ? saved.method : defaultMethod)
            };
            const prepared = executionDocument(entry.document);
            const started = Date.now();
            const execution = await startEngineRun(JSON.stringify(entry.document), configuration, engineOptions, { retainResult: true, checkpoints: 'none' });
            if (!execution.available) throw new Error('Konjugate\'s engine was not found, so the model could not be run.');
            progress(0, undefined, 'Running');
            let stoppedBy = null;
            const stop = (reason) => {
                stoppedBy ??= reason;
                void execution.cancel?.().catch(() => {});
            };
            const onAbort = () => stop('cancelled');
            signal.addEventListener('abort', onAbort, { once: true });
            const timer = setTimeout(() => stop('time'), runLimits.wallSeconds * 1000);
            const ticker = setInterval(() => progress(Math.round((Date.now() - started) / 1000), runLimits.wallSeconds, 'Running'), 2000);
            let result;
            try {
                result = await execution.completion;
            } catch (error) {
                await execution.cleanup?.().catch(() => {});
                if (stoppedBy === 'time') throw new ToolInputError(`The run took longer than ${runLimits.wallSeconds} seconds and was stopped. Try a shorter duration, a larger step, or an adaptive method.`);
                if (stoppedBy === 'cancelled') throw new Error('Cancelled.');
                throw new ToolInputError(`The run failed: ${error.message}`);
            } finally {
                clearTimeout(timer);
                clearInterval(ticker);
                signal.removeEventListener('abort', onAbort);
            }
            const wallSeconds = round((Date.now() - started) / 1000);
            const { states, names } = entityIndex(prepared);
            const summary = summarizeSamples(result.samples ?? [], states);
            const findings = reportedFindings(result.stabilityFindings, result.lifecycle).map((finding) => {
                const about = names.get(String(finding.stateId)) ?? names.get(String(finding.nodeId));
                return `${about ? `${about}: ` : ''}${findingMessage(finding)} (at t = ${round(finding.globalTime)} s)`;
            });
            const runId = keepRun(entry, { samples: result.samples ?? [], states, resultPath: execution.resultPath, cleanup: execution.cleanup, configuration });
            const lines = summary.map((item) => `${item.node} › ${item.state} (${item.symbol}): final ${withUnit(item.final, item.unit)}; lowest ${withUnit(item.min, item.unit)} at ${item.minTime} s; highest ${withUnit(item.max, item.unit)} at ${item.maxTime} s; mean ${withUnit(item.mean, item.unit)}${item.nonFinite ? '; reached a value that is not a finite number' : ''}`);
            const stopped = result.lifecycle && result.lifecycle !== 'completed' ? ` It stopped at ${round(result.simulationTime)} s (${result.lifecycle}).` : '';
            return {
                text: `Run ${runId} of ${id}: ${targetTime} s with ${configuration.method}, step ${globalTimeStep} s, ${(result.samples ?? []).length} samples, in ${wallSeconds} s.${stopped}\n- ${lines.join('\n- ')}${findings.length ? `\nStability findings:\n- ${findings.join('\n- ')}` : '\nNo stability findings.'}`,
                structured: { run: runId, model: id, configuration, wallSeconds, lifecycle: result.lifecycle ?? null, states: summary, findings }
            };
        }
    });

    tools.push({
        name: 'read_results',
        title: 'Read a run\'s values',
        description: `A run's values over time for chosen states, between two times, at most "points" values each (up to ${readLimit}). Where there are more, each stretch of time is given as its lowest and highest value, so no peak is lost.`,
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['run', 'states'],
            properties: {
                run: { type: 'string', description: 'The run\'s id, as run_model returned it.' },
                states: { type: 'array', items: { type: ['string', 'integer'] }, description: 'The states: by id, by symbol, or as "Node › State".' },
                from: { type: 'number', description: 'From this time, in seconds.' },
                to: { type: 'number', description: 'To this time, in seconds.' },
                points: { type: 'integer', description: 'At most this many values for each state. Default 100.' }
            }
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ run: id, states: wanted, from, to, points = 100 }) {
            const entry = run(id);
            if (points < 2 || points > readLimit) throw new ToolInputError(`"points" must be between 2 and ${readLimit}.`);
            const known = [...entry.states.values()];
            const series = wanted.map((key) => {
                const text = String(key).trim();
                const state = known.find((item) => String(item.id) === text || item.symbol === text || `${item.node} › ${item.name}` === text || `${item.node} > ${item.name}` === text);
                if (!state) throw new ToolInputError(`The run has no state "${text}". Its states: ${known.map((item) => `${item.node} › ${item.name} (${item.symbol}, id ${item.id})`).join('; ')}.`);
                return { stateId: state.id, node: state.node, state: state.name, unit: state.unit, ...thinSamples(entry.samples, state.id, { from, to, points }) };
            });
            return { text: JSON.stringify({ run: id, timeUnit: 's', series }), structured: { run: id, timeUnit: 's', series } };
        }
    });

    tools.push({
        name: 'fit_model',
        title: 'Fit a model to measured data',
        description: `Tune the model's parameters (or states' initial values) so its run matches measured data, with Konjugate's optimiser. The data is a CSV with a time column (seconds) and one column per measured state, headed by the state's symbol or name. Name what to tune with its bounds; what is already marked for tuning in the model is tuned too. The best values found are kept in the model unless "apply" is false. Stops after max_seconds (default 120, at most ${fitLimits.seconds}) with the best values so far.`,
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: modelArgument,
                data: { type: 'string', description: 'A .csv file in Konjugate\'s folder.' },
                csv: { type: 'string', description: `The measured data as CSV text, in place of "data" (at most ${fitLimits.csvBytes / 1024 / 1024} MB).` },
                tune: {
                    type: 'array', description: 'What to tune: each a parameter or state by id, symbol or "Owner › Name", with the range to search.',
                    items: { type: 'object', properties: { target: { type: ['string', 'integer'] }, minimum: { type: 'number' }, maximum: { type: 'number' } }, required: ['target', 'minimum', 'maximum'] }
                },
                max_simulations: { type: 'integer', description: 'At most this many simulations. Default 200.' },
                max_seconds: { type: 'number', description: 'At most this long, in seconds. Default 120.' },
                apply: { type: 'boolean', description: 'Keep the best values in the model. Default true.' }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        async handler({ model: id, data, csv, tune = [], max_simulations: maxSimulations = 200, max_seconds: maxSeconds = 120, apply = true }, { signal, progress }) {
            const entry = await anyModel(id, { signal });
            if (entry.app) refuseAppNativeCode(entry, 'fit');
            if ((data === undefined) === (csv === undefined)) throw new ToolInputError('Give the measured data either as "data", a .csv file in Konjugate\'s folder, or as "csv" text: one of them.');
            if (csv !== undefined && Buffer.byteLength(csv) > fitLimits.csvBytes) throw new ToolInputError(`The CSV text is more than ${fitLimits.csvBytes / 1024 / 1024} MB; save it as a file in Konjugate's folder and give "data".`);
            const measured = csv ?? (await workspace.read(data, new Set(['.csv']))).bytes.toString('utf8');
            if (!(maxSimulations >= 1 && maxSimulations <= fitLimits.simulations)) throw new ToolInputError(`"max_simulations" must be between 1 and ${fitLimits.simulations}.`);
            if (!(maxSeconds > 0 && maxSeconds <= fitLimits.seconds)) throw new ToolInputError(`"max_seconds" must be above 0 and at most ${fitLimits.seconds}.`);

            const document = structuredClone(entry.document);
            const targets = tuningTargets(document);
            const find = (key) => {
                const text = String(key).trim();
                const matches = targets.filter((target) => String(target.id) === text || target.label === text || target.label.replace(' (initial value)', '') === text || target.label.replace(' › ', ' > ') === text);
                const bySymbol = matches.length ? matches : targets.filter((target) => target.symbol === text && target.key === 'value');
                if (bySymbol.length === 1) return bySymbol[0];
                const list = targets.filter((target) => !target.live).map((target) => `${target.label} (${target.symbol}, id ${target.id})`).join('; ');
                throw new ToolInputError(bySymbol.length ? `"${text}" names several things: give its id. ${list}` : `Nothing to tune is called "${text}". What can be tuned: ${list}.`);
            };
            for (const { target: key, minimum, maximum } of tune) {
                const target = find(key);
                if (target.live) throw new ToolInputError(`${target.label} is a live control, which is not tuned.`);
                if (!(minimum < maximum)) throw new ToolInputError(`The range for ${target.label} needs a minimum below its maximum.`);
                const value = target.holder[target.key];
                if (!(value >= minimum && value <= maximum)) throw new ToolInputError(`${target.label} is ${withUnit(value, target.unit)}, outside the range ${minimum} to ${maximum} given for it; the search starts from its value, so the range must hold it.`);
                target.holder.tuning = { minimum, maximum };
            }
            const tuned = targets.filter((target) => target.holder.tuning);
            if (!tuned.length) throw new ToolInputError('Nothing is marked for tuning. Name what to tune in "tune", each with a minimum and maximum.');
            // A model with no run settings is fitted with Adaptive over the data's time, as run_model would run it.
            if (!activeRunConfiguration(document)) {
                const end = lastMeasuredTime(measured);
                if (!(end > 0)) throw new ToolInputError('The data\'s first column must be the time in seconds, rising from the start.');
                setAgentRunConfiguration(document, { targetTime: end, globalTimeStep: end / 1000, outputInterval: end / 1000, method: defaultMethod });
            }

            let requestStop = null;
            let stopRequested = false;
            const onAbort = () => {
                stopRequested = true;
                void requestStop?.();
            };
            signal.addEventListener('abort', onAbort, { once: true });
            let fit;
            try {
                // An array's parameter linked to a shared parameter of its own for the fit: one variable for every member.
                fit = await fitWithEngine(JSON.stringify(withArrayTuningLinked(document)), measured, { backend: 'automatic', maxIterations: maxSimulations, maxSeconds }, {
                    ...engineOptions,
                    onStart: ({ requestStop: stop }) => {
                        requestStop = stop;
                        if (stopRequested) void stop();
                    },
                    onProgress: (event) => {
                        const best = numberOf(event.bestLoss);
                        progress(numberOf(event.iteration), maxSimulations, `Simulation ${numberOf(event.iteration)}; best error so far ${round(best)}`);
                    }
                });
            } catch (error) {
                throw new ToolInputError(`The fit could not be done: ${error.message}`);
            } finally {
                signal.removeEventListener('abort', onAbort);
            }
            if (!fit.available) throw new Error('Konjugate\'s engine was not found, so the model could not be fitted.');
            const { report } = fit;
            const byId = new Map(tuned.map((target) => [String(target.id), target]));
            // The fit names an array's parameter by the shared parameter it was linked to.
            for (const variable of arrayTuningVariables(document)) {
                const target = tuned.find((item) => item.arrayId === variable.arrayId && item.symbol === variable.symbol);
                if (target) byId.set(String(variable.parameterId), target);
            }
            const values = report.finalParameters.map((item) => {
                const target = byId.get(String(numberOf(item.parameterId)));
                return { id: numberOf(item.parameterId), name: target?.label ?? null, unit: target?.unit ?? '', before: target ? round(target.holder[target.key]) : null, after: round(numberOf(item.value)) };
            });
            if (apply && entry.app) {
                // In the app the values are proposed, as any change to the person's project is.
                const operations = values.filter((value) => value.after !== null).map((value) => {
                    const target = byId.get(String(value.id));
                    if (target?.arrayId !== undefined) return { kind: 'updateArrayParameter', arrayRef: target.arrayId, symbol: target.symbol, value: value.after };
                    return target?.key === 'initialValue' ? { kind: 'updateState', stateRef: value.id, initialValue: value.after } : { kind: 'updateParameter', parameterRef: value.id, value: value.after };
                });
                const outcome = await proposeToApp(id, { operations, summary: `Values fitted to the measured data in ${numberOf(report.evaluations)} simulations` }, { signal, progress });
                fit.appliedInApp = Boolean(outcome?.applied);
            } else if (apply) {
                // The values found go into the model, with the tuning marks the fit was given, as the app's Apply keeps them.
                for (const value of values) {
                    const target = byId.get(String(value.id));
                    if (target && value.after !== null) target.holder[target.key] = value.after;
                }
                entry.document = document;
                entry.lastRun = null;
            }
            const summary = {
                model: id, applied: entry.app ? Boolean(fit.appliedInApp) : apply, converged: Boolean(report.converged), reason: report.terminationReason, stopped: Boolean(report.stopped),
                startError: report.startObjective === null ? null : round(numberOf(report.startObjective)), finalError: round(numberOf(report.finalLoss)),
                simulations: numberOf(report.evaluations), failedSimulations: numberOf(report.failedTrials), seconds: round(numberOf(report.elapsedSeconds)),
                backend: report.backend, values
            };
            const lines = values.map((value) => `${value.name ?? `id ${value.id}`}: ${withUnit(value.before, value.unit)} → ${withUnit(value.after, value.unit)}`);
            const ending = summary.stopped ? 'It was stopped, and these are the best values so far.' : summary.converged ? 'It converged.' : `It ended without converging (${summary.reason}).`;
            return {
                text: `Fitted ${id} in ${summary.simulations} simulations (${summary.seconds} s, ${summary.backend}). ${ending} Squared error ${summary.startError ?? '?'} at the start, ${summary.finalError} at the end.\n- ${lines.join('\n- ')}\n${!apply ? 'The model was not changed.' : entry.app ? (fit.appliedInApp ? 'The person applied the values in Konjugate.' : 'The person did not apply the values; the project is as it was.') : 'The values are kept in the model; run it to compare with the data.'}`,
                structured: summary
            };
        }
    });

    async function save(entry, file, overwrite) {
        const name = file ?? entry.file;
        if (!name) throw new ToolInputError('Give a file name, such as "tank.kjt".');
        const lastRun = entry.lastRun ? runs.get(entry.lastRun) : null;
        const document = structuredClone(entry.document);
        // The run's settings are kept with it, so the app runs the model as it was run here.
        if (lastRun) setAgentRunConfiguration(document, lastRun.configuration);
        // A model that became a component here is named for its file, as the app names it when it saves; a component file keeps its name.
        const fileName = name.endsWith('.kjt') ? name : `${name}.kjt`;
        if (document.component && !entry.openedAsComponent) document.component.name = basename(fileName).replace(/\.kjt$/i, '');
        const result = lastRun ? await resultForProject(lastRun.resultPath, engineOptions) : null;
        // Its arrays written as a file holds them, with the sentinel (fileFormOfHeld), and its algebraic states with theirs (markAlgebraicStates).
        const bytes = await encodeProjectFile(JSON.stringify(markAlgebraicStates(fileFormOfHeld(document))), result ? { result } : {});
        const written = await workspace.write(fileName, bytes, { overwrite, extensions: new Set(['.kjt']) });
        Object.assign(entry, { file: written.name, document, seenDocument: structuredClone(document) });
        return { ...written, withRun: Boolean(result) };
    }

    tools.push({
        name: 'save_model',
        title: 'Save a model',
        description: 'Write the model to a .kjt file in Konjugate\'s folder, with its last run, for the Konjugate app to open. A file that changed since Konjugate last read or saved it (perhaps in the app) is not written over unless "overwrite" is true; ask the person first.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: modelArgument,
                file: { type: 'string', description: 'The file\'s name, such as "tank.kjt". Leave out to save where it was opened or last saved.' },
                overwrite: { type: 'boolean', description: 'Write over a file that changed since it was last read or saved here.' }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
        async handler({ model: id, file, overwrite = false }) {
            if (isAppModel(id)) throw new ToolInputError('That project is open in Konjugate, and the person saves it there. change_model proposes changes to it.');
            const saved = await save(model(id), file, overwrite);
            return { text: `Saved ${id} to ${saved.path}${saved.withRun ? ', with its last run' : ''}.`, structured: { model: id, file: saved.name, path: saved.path, withRun: saved.withRun } };
        }
    });

    tools.push({
        name: 'open_in_app',
        title: 'Open in Konjugate',
        description: 'Save the model, with its last run, and open it in the Konjugate desktop app for the person to see and change. After they change and save it there, open_model reads it back and says what they changed.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: modelArgument,
                file: { type: 'string', description: 'The file\'s name, if it has not been saved yet, such as "tank.kjt".' },
                overwrite: { type: 'boolean', description: 'Write over a file that changed since it was last read or saved here.' }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
        async handler({ model: id, file, overwrite = false }) {
            // No app to open it in (bin/konjugate-mcp.mjs): nothing is saved, so the agent is not told it opened.
            if (openFile === null) throw new ToolInputError(appLink?.unavailable ?? appNotOpen);
            if (isAppModel(id)) throw new ToolInputError('That project is already open in Konjugate. show points at its parts there.');
            const entry = model(id);
            const saved = await save(entry, file ?? entry.file ?? `${id}.kjt`, overwrite);
            await openFile(saved.path);
            return {
                text: `Saved ${id} to ${saved.path} and asked the system to open it in Konjugate. If the person changes it there, they save it, and open_model "${saved.name}" reads their changes back.`,
                structured: { model: id, file: saved.name, path: saved.path }
            };
        }
    });

    tools.push({
        name: 'list_app_projects',
        title: 'Projects open in Konjugate',
        description: 'The projects open in the Konjugate app on this computer, one for each window, with the run the person has on screen. Each window\'s id ("w3") is a model id the other tools take: describe_model, change_model (a proposal the person applies), run_model, read_results, fit_model, show, get_selection and fork_run. A project marked confidential is named only once the person agreed to show it to you.',
        inputSchema: { type: 'object', additionalProperties: false, properties: {} },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler(_args, { signal }) {
            if (!appLink?.available || !(await appLink.reachable())) return { text: appLink?.unavailable ?? appNotOpen, structured: { open: false, projects: [] } };
            const { projects } = await appLink.request('projects', {}, { signal });
            const line = (project) => `${project.window}: ${project.title === null ? 'a confidential project (describe_model asks the person to show it to you)' : `"${project.title}"${project.file ? ` (${project.file})` : ' (not saved to a file)'}`}${project.focused ? ', in front' : ''}${project.unsaved ? ', with unsaved changes' : ''}${project.result ? `; a run is shown, at ${project.result.time} s of ${project.result.end} s${project.result.running ? ', still running' : ''}` : ''}`;
            return {
                text: projects.length ? `Projects open in Konjugate:\n- ${projects.map(line).join('\n- ')}` : 'Konjugate is open with no project window.',
                structured: { open: true, projects }
            };
        }
    });

    tools.push({
        name: 'show',
        title: 'Show in Konjugate',
        description: 'Point at parts of a project open in Konjugate while you explain: selects the nodes and relationships, frames them on the canvas, opens the card of a single one (with its plots when a run is shown), and moves the shown run to a time. Changes nothing in the model.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model'],
            properties: {
                model: projectArgument,
                entities: { type: 'array', items: { type: 'integer' }, description: 'Ids of nodes and relationships, as describe_model gives them.' },
                time: { type: 'number', description: 'Move the shown run to this time, in seconds.' },
                open_card: { type: 'boolean', description: 'Open the card of a single node or relationship. Default true.' }
            }
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ model: id, entities = [], time, open_card: open = true }, { signal }) {
            if (!isAppModel(id)) throw new ToolInputError(openFile === null ? (appLink?.unavailable ?? appNotOpen) : appOnly('show'));
            if (!entities.length && time === undefined) throw new ToolInputError('Give "entities" to point at, a "time" to move the shown run to, or both.');
            const shown = await appRequest('show', { window: id, entities, ...(time !== undefined ? { time } : {}), open }, { signal });
            const at = shown.result ? ` The shown run is at ${shown.result.time} s.` : '';
            return { text: `Shown in Konjugate: ${shown.shown.nodes} node(s), ${shown.shown.relationships} relationship(s).${at}`, structured: { model: id, ...shown } };
        }
    });

    tools.push({
        name: 'get_selection',
        title: 'What the person selected',
        description: 'What the person has selected on the canvas of a project open in Konjugate, and, when a run is shown, the time it is at and the selected nodes\' values then. Use it when they say "this one" or "here".',
        inputSchema: { type: 'object', additionalProperties: false, required: ['model'], properties: { model: projectArgument } },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        async handler({ model: id }, { signal }) {
            if (!isAppModel(id)) throw new ToolInputError(openFile === null ? (appLink?.unavailable ?? appNotOpen) : appOnly('get_selection'));
            const selection = await appRequest('selection', { window: id }, { signal });
            const value = (item) => `${item.node} › ${item.state}: ${withUnit(item.value, item.unit)}`;
            const parts = [
                selection.nodes.length ? `Selected nodes: ${selection.nodes.map((node) => `"${node.name}" (id ${node.id})`).join(', ')}.` : '',
                selection.relationship ? `Selected relationship: "${selection.relationship.name}" (id ${selection.relationship.id}).` : '',
                !selection.nodes.length && !selection.relationship ? 'Nothing is selected.' : '',
                selection.result ? `A run is shown, at ${selection.result.time} s of ${selection.result.end} s${selection.result.branch ? ` (${selection.result.branch})` : ''}${selection.values?.length ? `; values then:\n- ${selection.values.map(value).join('\n- ')}` : '.'}` : 'No run is shown.'
            ];
            return { text: parts.filter(Boolean).join(' '), structured: { model: id, ...selection } };
        }
    });

    tools.push({
        name: 'fork_run',
        title: 'Fork the shown run',
        description: 'Branch the run shown in a project open in Konjugate at a time, with live parameters changed, and run the branch there; the person compares the branches in Konjugate\'s branches panel. Returns when the branch has run, with each state\'s final value. Call it once for each what-if ("three valve sizes" is three forks). The model itself is not changed. Only a live parameter (mode "live") can change in a fork, as in the person\'s own Fork: to vary a constant one, first propose making it live with change_model (updateParameter with "mode": "live"), and once the person has applied it and run the model again, fork that run.',
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['model', 'values'],
            properties: {
                model: projectArgument,
                time: { type: 'number', description: 'Fork at this time of the shown run, in seconds. Default: the time it is shown at.' },
                values: {
                    type: 'array', description: 'The live parameters to change in the branch, each by id, symbol or "Owner › Name", with its new value in the parameter\'s unit.',
                    items: { type: 'object', properties: { parameter: { type: ['string', 'integer'] }, value: { type: 'number' } }, required: ['parameter', 'value'] }
                }
            }
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        async handler({ model: id, time, values }, { signal, progress }) {
            if (!isAppModel(id)) throw new ToolInputError(openFile === null ? (appLink?.unavailable ?? appNotOpen) : appOnly('fork_run'));
            const entry = await appModel(id, { signal });
            const parameters = tuningTargets(entry.document).filter((target) => target.key === 'value');
            const resolved = values.map(({ parameter, value }) => {
                const text = String(parameter).trim();
                const matches = parameters.filter((target) => String(target.id) === text || target.label === text || target.label.replace(' › ', ' > ') === text || target.symbol === text);
                if (matches.length !== 1) {
                    const list = parameters.map((target) => `${target.label} (${target.symbol}, id ${target.id})`).join('; ');
                    throw new ToolInputError(matches.length ? `"${text}" names several parameters: give its id. ${list}` : `There is no parameter "${text}". Parameters: ${list}.`);
                }
                if (!matches[0].live) throw new ToolInputError(`${matches[0].label} is a constant, and only live parameters change in a fork. Propose making it live first: change_model with { "kind": "updateParameter", "parameterRef": ${matches[0].id}, "mode": "live" }; once the person applies it and runs the model again, fork that run.`);
                return { parameter: matches[0].id, value, label: matches[0].label, unit: matches[0].unit, before: matches[0].holder.value };
            });
            progress(0, undefined, 'Forking the run in Konjugate');
            const forked = await appRequest('fork', { window: id, ...(time !== undefined ? { time } : {}), values: resolved.map(({ parameter, value }) => ({ parameter, value })) }, {
                signal, onProgress: (message) => progress(0, undefined, message)
            });
            const changed = resolved.map((item) => `${item.label}: ${withUnit(item.before, item.unit)} → ${withUnit(item.value, item.unit)}`);
            const finals = (forked.final ?? []).map((item) => `${item.node} › ${item.state}: ${withUnit(item.value, item.unit)}`);
            return {
                text: `Forked the run of "${entry.title}" at ${round(forked.forkTime)} s${forked.branch ? ` as "${forked.branch}"` : ''}, with ${changed.join('; ') || 'nothing changed'}. It ran to ${forked.end} s (${forked.lifecycle ?? 'ended'}). Final values:\n- ${finals.join('\n- ')}\nThe person compares the branches in Konjugate's branches panel.`,
                structured: { model: id, ...forked, changed: resolved.map(({ parameter, label, unit, before, value }) => ({ parameter, label, unit, before, value })) }
            };
        }
    });

    const resources = [
        {
            uri: 'konjugate://rules/equations', name: 'equation-rules', title: 'How equations are written',
            description: 'How a model is read and changed: the LaTeX equations Konjugate accepts and the symbols each may use, relationship arrays and relationships with several equations, Rates and Updates, resets and kicks, and where new nodes go. Read before writing equations.',
            mimeType: 'text/plain', read: async () => `MODEL CONTEXT in these rules is the model's description describe_model gives.\n\n${assistantRulesText({ audience: 'mcp' })}`
        },
        {
            uri: 'konjugate://schema/operations', name: 'operation-schema', title: 'The change format',
            description: 'The JSON Schema of the operations change_model takes (the "operations" of a proposal).',
            mimeType: 'application/schema+json', read: () => readFile(schemaPath, 'utf8')
        }
    ];

    const close = async () => {
        for (const entry of runs.values()) await entry.cleanup?.().catch(() => {});
        runs.clear();
        appLink?.close();
    };

    return { tools, resources, close };
}

// The operating system's own way to open a file: Konjugate opens a .kjt when it is installed.
export function openWithSystem(path) {
    const [command, args] = process.platform === 'darwin' ? ['open', [path]]
        : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', path]]
            : ['xdg-open', [path]];
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: 'ignore', detached: process.platform !== 'win32' });
        child.once('error', (error) => reject(new Error(`The file could not be opened: ${error.message}`)));
        child.once('spawn', () => {
            child.unref();
            resolve();
        });
    });
}
