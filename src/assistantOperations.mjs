/* Copyright © 2026 Zenin Easa Panthakkalakath */

import {
    arrayFromRelationship, arrayMemberById, arrayMembers, canonicalJson, changeArrayDefinition, definitionEndSymbols, largestArrayId, detachArrayMembers, expandMember, memberCount,
    memberPatterns, relationshipsAlike, separateHeldArray, setArrayMemberParameter, storeHeldAsArray
} from './relationshipArrays.mjs';
import { modelRelationships } from './modelRelationships.mjs';
import { reconcileEquationBindings, timeBinding, validateEquationLatex } from './equationModel.mjs';
import { LocalizedError, messagePart, t } from './i18n.mjs';
import { programSourceVersion } from './providerTemplate.mjs';
import { sourcePorts } from './providerEditor/sourcePorts.mjs';
import { documentRequires, fmiNodeFromPorts, implementationForFile, nodeProgramKeyPattern } from './nodeProgram.mjs';
import { requiresWithOwnTolerances } from './equalityTolerance.mjs';
import { bindPort as bindProgramKey } from './programBinding.mjs';
import { nodeUpdates, sayKinds, saysKinds, sourceTermStateId, stateKinds } from './ratesAndUpdates.mjs';
import { collectEntityIds } from './graphClipboard.mjs';
import {
    describeComponentDocument, exposableParameters, exposeParameter, instanceParameters, instancePorts, linkCycle, migrateLegacySubsystems, placeAnotherInstance,
    placeComponent, setInstanceParameter, syncDefinitions, declareRootPort, removeRootPort, pruneRootPorts, rootPorts, rootPortSignalProblemPart,
    rootPortSignalUnused, setRootPortSignal, rootPortRequires
} from './components.mjs';
import { normalizeSubsystemName, subsystemDeletion } from './subsystems.mjs';
import { distinctPartName } from './boxPorts.mjs';
import {
    integrationMethod, integrationMethodProblemPart, integrationMethods, methodOf, stepsPerGlobalStepOf, stiffJacobians, stiffSolvers,
    toleranceOf, withIntegrationMethod, withStateAbsoluteTolerance
} from './integrationMethods.mjs';
import { scheduleProblem } from './parameterSchedule.mjs';
import { elsewhereTopic } from './assistantCoverage.mjs';
import { checkCitation } from './documentCitations.mjs';
import { modelFingerprint } from './scenarios.mjs';
import { readResetCondition, readResetValue, relationshipResetAdds, relationshipResetCandidates, relationshipResetFromFields, requiresWithResets, resetAdds, resetBindingCandidates, resetFromFields } from './resets.mjs';

export const assistantProposalVersion = 1;
const symbolPattern = /^[a-z][A-Za-z0-9]*$/;
const referencePattern = /^[a-z][A-Za-z0-9]*$/;
const operationKinds = new Set([
    'addNode', 'addState', 'addSourceTerm', 'addEdge', 'addParameter', 'addSharedParameter', 'setEdgeEquation',
    'updateNode', 'updateState', 'updateEdge', 'updateParameter', 'updateArrayParameter', 'removeEntity', 'setProgram', 'addReset', 'updateReset',
    'addSubsystem', 'updateSubsystem', 'placeComponent', 'exposeParameter', 'setPort', 'removePort', 'updateRun', 'storeAsArray', 'separateArray',
    'addFmuNode', 'writeProgram', 'bindPort'
]);

// Relationship arrays the assistant makes (docs/relationshipArrays.md): as many members as a thousand nodes' every pair, and stored back as
// separate relationships only while the model stays one a person can work with relationship by relationship.
const maximumArrayMembers = 1_000_000;
const maximumSeparatedMembers = 10_000;

// Whether a version 2 program is a node's (`Node`) or a relationship's or source term's (`Relationship`), as its class says.
function programClassOf(language, source) {
    const text = String(source ?? '');
    const match = language === 'python'
        ? /^\s*class\s+\w+\s*\(\s*(?:[\w.]+\.)?(Node|Relationship)\s*\)\s*:/m.exec(text)
        : /\bpublic\s+(?:k|konjugate::sdk::v2)::(Node|Relationship)\b/.exec(text);
    return match?.[1] ?? null;
}

// Its message is the English, which is what the model is sent back to fix; the person reads it in their language
// (localizedMessage). In an operation, "Operation 2: …", counted from 1.
export class AssistantProposalError extends LocalizedError {
    constructor(key, values = {}, operationIndex = null) {
        super(...(operationIndex === null ? [key, values] : ['assistant.proposal.inOperation', { operation: operationIndex + 1, problem: messagePart(key, values) }]));
        this.name = 'AssistantProposalError';
        this.operationIndex = operationIndex;
    }
}

function requireText(value, field, operationIndex) {
    if (typeof value !== 'string' || !value.trim()) throw new AssistantProposalError('assistant.proposal.required', { field }, operationIndex);
    return value.trim();
}

// A schedule as a shared parameter keeps it ({ interpolation, samples }), refused with why when the engine would refuse it.
function requireSchedule(value, operationIndex) {
    const problem = scheduleProblem(value);
    if (problem) throw new AssistantProposalError('assistant.proposal.badSchedule', { problem }, operationIndex);
    return { interpolation: value.interpolation, samples: value.samples.map(([time, sampled]) => [time, sampled]) };
}

function requireNumber(value, field, operationIndex) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new AssistantProposalError('assistant.proposal.notFinite', { field }, operationIndex);
    }
    return value;
}

function requireSymbol(value, field, operationIndex) {
    const symbol = requireText(value, field, operationIndex);
    if (!symbolPattern.test(symbol)) {
        throw new AssistantProposalError('assistant.proposal.notIdentifier', { field }, operationIndex);
    }
    return symbol;
}

function defaultPosition(nodeIndex) {
    const column = nodeIndex % 4;
    const row = Math.floor(nodeIndex / 4);
    return [(column - 1.5) * 3.6, -row * 3.2, 0];
}

function projectEntities(document) {
    const entities = new Map();
    for (const configuration of document.runConfigurations ?? []) {
        entities.set(configuration.id, { kind: 'runConfiguration', value: configuration });
    }
    for (const node of document.nodes) {
        entities.set(node.id, { kind: 'node', value: node });
        for (const state of node.states ?? []) entities.set(state.id, { kind: 'state', value: state, parent: node });
        for (const term of node.sourceTerms ?? []) {
            entities.set(term.id, { kind: 'sourceTerm', value: term, parent: node });
            for (const parameter of term.parameters ?? []) entities.set(parameter.id, { kind: 'parameter', value: parameter, parent: term, owner: node });
        }
        // Its resets (docs/projectSchema.md, Resets at events), and their own parameters.
        for (const reset of node.resets ?? []) {
            entities.set(reset.id, { kind: 'reset', value: reset, parent: node });
            for (const parameter of reset.parameters ?? []) entities.set(parameter.id, { kind: 'parameter', value: parameter, parent: reset, owner: node });
        }
        // Its conditions' own parameters (docs/projectSchema.md, Conditions and found states), set as any of the node's parameters is.
        for (const condition of node.conditions ?? []) {
            for (const parameter of condition.parameters ?? []) entities.set(parameter.id, { kind: 'parameter', value: parameter, parent: condition, owner: node });
        }
    }
    // Shared parameters are addressable like any other parameter (a fitted value is applied to one
    // by id); their "owner" for labelling purposes is the project's shared list.
    for (const shared of document.sharedParameters ?? []) {
        entities.set(shared.id, { kind: 'parameter', value: shared, parent: { id: shared.id, name: 'shared parameters' }, shared: true });
    }
    // Subsystems (docs/subsystems.md): a top-level one is an instance of a component definition, each nested one a part of it.
    for (const subsystem of document.subsystems ?? []) entities.set(subsystem.id, { kind: 'subsystem', value: subsystem });
    for (const edge of document.edges) {
        entities.set(edge.id, { kind: 'edge', value: edge });
        for (const parameter of edge.parameters ?? []) entities.set(parameter.id, { kind: 'parameter', value: parameter, parent: edge });
        for (const reset of edge.resets ?? []) entities.set(reset.id, { kind: 'reset', value: reset, parent: edge });
    }
    return entities;
}

// The compact description of the active model that goes to a provider with every request. It lives here, not in
// the renderer, so the assistant evaluation harness (scripts/evalAssistant.mjs) sends providers exactly what the
// panel does.
//
// Besides what exists, it says how each part behaves, so a request can change it rather than only add to it: each
// relationship's equation, the state it writes and its parameters (id, symbol, value, unit); each node's own source terms,
// with their equations and parameters; and the shared parameters. A program (C++ or Python) is named, not sent. An equation
// longer than maximumEquationCharacters is cut, and says so.
const maximumEquationCharacters = 600;
const equationText = (latex) => {
    const text = typeof latex === 'string' ? latex : '';
    return text.length > maximumEquationCharacters ? `${text.slice(0, maximumEquationCharacters)}… (cut)` : text;
};
// A parameter linked to a shared one is described with the shared value and mode, which are what it runs with (its own are
// ignored), and says which it follows, so a change goes to that one.
const parameterSummary = (parameter, sharedById = new Map()) => {
    const shared = parameter.sharedParameterId !== undefined ? sharedById.get(parameter.sharedParameterId) : undefined;
    const mode = shared ? shared.mode : parameter.mode;
    return {
        id: parameter.id, name: parameter.name, symbol: parameter.symbol, value: shared ? shared.value : parameter.value, unit: parameter.unit ?? '',
        ...(mode && mode !== 'constant' ? { mode } : {}),
        ...(parameter.sharedParameterId !== undefined ? { sharedParameterId: parameter.sharedParameterId } : {}),
        ...(parameter.schedule ? { schedule: scheduleSummaryFor(parameter.schedule) } : shared?.schedule ? { scheduled: true } : {}),
        ...sourceSummary(shared ?? parameter)
    };
};
// Where a value was taken from (docs/proposals/assistantDocuments.md): the document by its id and the page; a value changed by hand since
// says so, without them.
const sourceSummary = (holder) => {
    const source = holder?.source;
    if (!source || typeof source !== 'object') return {};
    return { source: source.changedByHand ? { document: source.documentId, changedByHand: true } : { document: source.documentId, page: source.page, ...(source.onPicture ? { onPicture: true } : {}) } };
};
// The documents the person pointed the assistant at (docs/projectSchema.md, `documents`): each by its id, name and number of pages, and
// whether it may go to a hosted model. Konjugate adds what its first page says and the pages a request needs (assistantDocuments.md).
// A document found in a folder the person pointed to (documentFolders) names that folder.
const documentsSummary = (document) => {
    const documents = Array.isArray(document.documents) ? document.documents : [];
    const folders = new Map((Array.isArray(document.documentFolders) ? document.documentFolders : []).map((folder) => [folder?.id, folder?.name]));
    return documents.length ? {
        documents: documents.map((item) => ({
            id: item.id, name: item.name, pages: item.pages, sendTo: item.sendTo === 'hosted' ? 'hosted' : 'local',
            ...(item.folder !== undefined && folders.get(item.folder) ? { folder: folders.get(item.folder) } : {}), ...(item.path ? { path: item.path } : {})
        }))
    } : {};
};
// A shared parameter's schedule (docs/projectSchema.md, `schedule`): its samples as they are, or for a long one how many, the first and the
// last, so a schedule of a year's hours does not fill the model context.
const scheduleSummaryFor = (schedule) => {
    const samples = schedule.samples ?? [];
    return samples.length <= 60 ? { interpolation: schedule.interpolation, samples }
        : { interpolation: schedule.interpolation, count: samples.length, first: samples.slice(0, 10), last: samples.at(-1) };
};
// The active run configuration (docs/projectSchema.md, run configurations): its step, output interval and method, with the method's steps,
// tolerances and Jacobian when they are not their defaults, and how long it runs when it says.
const runSummary = (document) => {
    const configuration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0]
        ?? { globalTimeStep: 0.01, outputInterval: 0.1 };
    return {
        globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, method: methodOf(configuration),
        ...(configuration.stepsPerGlobalStep !== undefined ? { stepsPerGlobalStep: configuration.stepsPerGlobalStep } : {}),
        ...(configuration.tolerance !== undefined ? { tolerance: configuration.tolerance } : {}),
        ...(configuration.jacobian !== undefined ? { jacobian: configuration.jacobian } : {}),
        ...(configuration.targetTime !== undefined ? { targetTime: configuration.targetTime } : {})
    };
};
// What was tried in the live twin's sandbox (docs/projectSchema.md, `scenarios`): each scenario's inputs and when, and whether the model has
// changed since it was tried.
const scenariosSummary = (document, fingerprint = null) => {
    const scenarios = Array.isArray(document.scenarios) ? document.scenarios : [];
    if (!scenarios.length) return {};
    fingerprint ??= modelFingerprint(document);
    return {
        scenarios: scenarios.map((scenario) => ({
            name: scenario.name, startedAt: scenario.startedAt, ranFor: scenario.ranFor,
            tried: (scenario.tried ?? []).slice(0, 20), ...((scenario.tried ?? []).length > 20 ? { triedCount: scenario.tried.length } : {}),
            ...(scenario.modelFingerprint && scenario.modelFingerprint !== fingerprint ? { modelChangedSince: true } : {})
        }))
    };
};
// A program (docs/programs.md) as the model context gives it: its language, how many lines it has, what each port reads, and the state
// each output reaches. Its source is never sent (docs/aiProviderArchitecture.md): the person's code goes to a model only when they ask for
// it to be written in C++ (writeInCpp). An FMU (docs/projectSchema.md, `kind: "fmi"`) by the id the host offers it under, with what
// each input reads (an input not listed keeps the FMU's own start value) and the state each output sets; an installed plugin's provider
// by its plugin.
const bindingSummary = (binding) => ({
    key: binding.key,
    ...(binding.kind === 'state' ? { state: binding.stateId } : binding.kind === 'parameter' ? { parameter: binding.parameterId ?? binding.sharedParameterId } : binding.kind === 'value' ? { value: binding.value } : { reads: binding.kind })
});
export function programSummary(implementation) {
    if (!implementation) return null;
    if (implementation.kind === 'fmi') {
        return {
            fmu: `${implementation.fmuId}@${implementation.fmuVersion}`,
            inputs: (implementation.bindings ?? []).filter((binding) => binding.kind === 'value' || binding.stateId != null || binding.sharedParameterId != null).map(bindingSummary),
            outputs: (implementation.outputs ?? []).map((output) => ({ key: output.key, state: output.stateId }))
        };
    }
    if (implementation.kind === 'plugin') return { plugin: implementation.pluginId, provider: implementation.providerId };
    const source = String(implementation.source ?? '');
    const outputs = implementation.outputs ?? (implementation.output ? [implementation.output] : []);
    return {
        language: implementation.kind, ...(implementation.providerApiVersion === 1 ? { olderFormat: true } : {}),
        lines: source ? source.split('\n').length : 0,
        ...((implementation.bindings ?? []).length ? { reads: implementation.bindings.map(bindingSummary) } : {}),
        outputs: outputs.map((output) => ({ key: output.key, state: output.stateId, ...(output.setsValue ? { setsValue: true } : {}) })),
        ...(implementation.updates === 'settle' ? { updates: 'settle' } : {})
    };
}
// An FMU the assistant may make a node of (one in the person's FMU library, which Add › FMU… and a drop on the canvas fill), as MODEL
// CONTEXT lists it under `fmus`: `id` is what addFmuNode names; each input with its start value (kept when nothing is bound to it) and
// each output, which becomes a state of the node.
export function assistantFmuEntry(id, ports) {
    const number = (value) => (Number.isFinite(value) ? value : undefined);
    return {
        id, name: ports.name ?? id, ...(ports.fmiVersion ? { fmiVersion: ports.fmiVersion } : {}),
        inputs: (ports.inputs ?? []).map((port) => ({
            key: port.key, name: port.name, causality: port.causality, ...(port.unit ? { unit: port.unit } : {}), ...(number(port.start) !== undefined ? { start: port.start } : {}),
            ...(port.causality === 'parameter' && port.variability !== 'tunable' ? { fixed: true } : {}), ...(port.description ? { description: port.description } : {})
        })),
        outputs: (ports.outputs ?? []).map((port) => ({ key: port.key, name: port.name, ...(port.unit ? { unit: port.unit } : {}), ...(port.description ? { description: port.description } : {}) }))
    };
}
// Rates and Updates (docs/projectSchema.md): a state the engine reads as an Update says `kind: "update"`, one found at every instant
// `kind: "algebraic"` and a found one `kind: "found"` (docs/proposals/algebraicConstraints.md; a Rate says nothing, to keep the description short), as the engine reads the file, so a model that says no kinds is described as it runs. A node
// holding an Update says how its Updates are worked out (`updates`, and `updatesLimit` when it is not the default). A
// relationship with several equations lists them (`equations`, and its `definitions`) in place of one equation. A node's and a
// relationship's resets are listed with the state they set (a relationship's with its end, `role`), their condition and value as
// typed, and `adds` for a kick, whose value adds to what the other resets at that instant give rather than setting it. A node's and a
// relationship's conditions, which hold at every instant, are listed with their name and their two sides as typed.
const conditionSummary = (condition, sharedById) => ({
    id: condition.id, name: condition.name, left: equationText(condition.left?.latex), right: equationText(condition.right?.latex),
    ...((condition.parameters ?? []).length ? { parameters: condition.parameters.map((parameter) => parameterSummary(parameter, sharedById)) } : {})
});
const resetSummary = (reset, adds, parameters) => ({
    id: reset.id, ...(reset.role ? { role: reset.role } : {}), state: reset.state, when: equationText(reset.when?.latex), value: equationText(reset.value?.latex),
    ...(reset.fires === 'crosses' ? { fires: 'crosses' } : {}), ...(adds ? { adds: true } : {}), ...(parameters?.length ? { parameters } : {})
});
// `modelFingerprint`, when the host gives it, is the fingerprint its scenarios are compared with (src/scenarios.mjs), of the document as it
// keeps them; else that of `document`.
export function summarizeDocumentForAssistant(document, { modelFingerprint: fingerprint = null } = {}) {
    const sharedById = new Map((document.sharedParameters ?? []).map((parameter) => [parameter.id, parameter]));
    const shared = (document.sharedParameters ?? []).map((parameter) => parameterSummary(parameter));
    // An array's members reach states too: one for each node it touches answers for them all.
    const kinds = stateKinds(document.nodes, [...document.edges, ...modelRelationships(document).representatives()]);
    const explicit = saysKinds(document.nodes);
    const isUpdate = (state) => kinds.get(Number(state.id))?.kind === 'update';
    return {
        format: document.format,
        version: document.version,
        units: document.metadata.units,
        nodes: document.nodes.map((node) => {
            const terms = (node.sourceTerms ?? []).map((term) => ({
                id: term.id, state: term.state,
                ...(term.implementation ? { program: programSummary(term.implementation) } : { equation: equationText(term.expression ?? term.expressionModel?.latex) }),
                ...(term.setsValue ? { setsValue: true } : {}),
                ...((term.parameters ?? []).length ? { parameters: term.parameters.map((parameter) => parameterSummary(parameter, sharedById)) } : {})
            }));
            const holdsUpdate = (node.states ?? []).some(isUpdate);
            const updates = holdsUpdate ? nodeUpdates(node, explicit, document.subsystems ?? []) : null;
            return {
                id: node.id, name: node.name, type: node.type, enabled: node.enabled !== false,
                ...(node.subsystemId != null ? { subsystem: node.subsystemId } : {}),
                ...(Number(node.numerics?.substepsPerGlobalStep) > 1 ? { substepsPerGlobalStep: node.numerics.substepsPerGlobalStep } : {}),
                ...(['semiImplicit', 'verlet'].includes(node.numerics?.integration) ? { integration: node.numerics.integration } : {}),
                states: node.states.map((state) => ({
                    id: state.id, name: state.name, symbol: state.symbol, initialValue: state.initialValue, unit: state.unit,
                    ...(isUpdate(state) ? { kind: 'update' } : ['algebraic', 'found'].includes(kinds.get(Number(state.id))?.kind) ? { kind: kinds.get(Number(state.id)).kind } : {}),
                    ...(state.numerics?.absoluteTolerance !== undefined ? { absoluteTolerance: state.numerics.absoluteTolerance } : {}),
                    ...sourceSummary(state)
                })),
                ...(updates ? { updates: updates.updates, ...(updates.updates === 'settle' && updates.limit !== 1000 ? { updatesLimit: updates.limit } : {}) } : {}),
                ...(terms.length ? { sourceTerms: terms } : {}),
                ...(node.implementation ? { program: programSummary(node.implementation) } : {}),
                ...((node.resets ?? []).length ? { resets: node.resets.map((reset) => resetSummary(reset, resetAdds(node, reset), (reset.parameters ?? []).map((parameter) => parameterSummary(parameter, sharedById)))) } : {}),
                ...((node.conditions ?? []).length ? { conditions: node.conditions.map((condition) => conditionSummary(condition, sharedById)) } : {})
            };
        }),
        // A relationship array (docs/relationshipArrays.md): one relationship written once for many pairs of nodes, said as such.
        ...((document.relationshipArrays ?? []).length ? { relationshipArrays: document.relationshipArrays.map((record) => ({
            id: record.id, name: record.name, pattern: record.members.pattern,
            // How a member is named: member k, in the pattern's order over `nodes` ((1st, 2nd), (1st, 3rd), … for unorderedPairs; every
            // ordered pair, row by row, for orderedPairs), has id first + step·k, and an id of its own written "member+j" is its id + j.
            memberIds: record.memberIds,
            nodes: record.members.pattern === 'pairs' ? undefined : record.members.nodes.list.filter((id) => id != null),
            pairs: record.members.pattern === 'pairs' ? record.members.pairs.filter(([a, b]) => a != null && b != null).length : undefined,
            ...(record.definition.equationModel?.latex ? { equation: equationText(record.definition.equationModel.latex) } : {}),
            ...(record.definition.implementation ? { program: programSummary(record.definition.implementation) } : {}),
            ...((record.definition.resets ?? []).length ? { resets: record.definition.resets.map((reset) => ({ when: reset.when?.latex, value: reset.value?.latex, sets: reset.stateId })) } : {}),
            ...((record.definition.parameters ?? []).length ? { parameters: record.definition.parameters.map((parameter) => parameterSummary(parameter, sharedById)) } : {}),
            ...((record.detached ?? []).length ? { detached: record.detached } : {})
        })) } : {}),
        edges: document.edges.map((edge) => {
            const outputStateId = edge.equationModel?.output?.stateId ?? null;
            const program = programSummary(edge.implementation ?? edge.equationModel?.implementation ?? null);
            const outputs = edge.equationModel?.outputs ?? [];
            const definitions = edge.equationModel?.definitions ?? [];
            const several = !program && outputs.length > 0;
            return {
                id: edge.id, name: edge.name, sourceNodeId: edge.source.nodeId,
                targetNodeId: edge.target.nodeId, directionality: edge.directionality, enabled: edge.enabled !== false,
                ...(program ? { program } : several ? {} : edge.equation ? { equation: equationText(edge.equation) } : {}),
                ...(several ? {
                    ...(definitions.length ? { definitions: definitions.map((definition) => ({ symbol: definition.symbol, equation: equationText(definition.latex) })) } : {}),
                    equations: outputs.map((output) => ({ outputStateId: output.stateId, equation: equationText(output.latex) }))
                } : outputStateId !== null ? { outputStateId } : {}),
                ...((edge.parameters ?? []).length ? { parameters: edge.parameters.map((parameter) => parameterSummary(parameter, sharedById)) } : {}),
                ...((edge.resets ?? []).length ? { resets: edge.resets.map((reset) => resetSummary(reset, relationshipResetAdds(edge, document.nodes, reset))) } : {}),
                ...((edge.conditions ?? []).length ? { conditions: edge.conditions.map((condition) => conditionSummary(condition, sharedById)) } : {})
            };
        }),
        ...(shared.length ? { sharedParameters: shared } : {}),
        ...((document.subsystems ?? []).length ? { subsystems: document.subsystems.map((record) => subsystemSummary(document, record)) } : {}),
        ...(portsSummary(document)),
        run: runSummary(document),
        ...scenariosSummary(document, fingerprint),
        ...documentsSummary(document)
    };
}

// The model's own ports (docs/proposals/rootPorts.md): the states it offers outside, as a component and an FMU export offer them, each
// with its direction, and for an in port with nothing reaching it the start it stays at, or the test signal it follows when the model
// runs on its own.
function portsSummary(document) {
    const ports = rootPorts(document);
    if (!ports.length) return {};
    return {
        ports: ports.map((port) => ({
            state: port.stateId, name: port.name, direction: port.direction,
            ...(port.signal ? { signal: port.signal } : port.direction !== 'out' && !port.reached ? { staysAt: port.startValue } : {})
        }))
    };
}

// A subsystem (docs/subsystems.md): its parent, and for an instance of a component how many instances share its definition, where a
// linked one lives, the states its ports offer and its exposed parameters, each by its key with this instance's value (or the
// shared parameter of the model it follows).
function subsystemSummary(document, record) {
    const definition = (document.subsystemDefinitions ?? []).find((item) => item.id === record.definitionId);
    const base = {
        id: record.id, name: record.name, ...(record.parentSubsystemId != null ? { parent: record.parentSubsystemId } : {}),
        ...(record.updates === 'settle' || record.updates === 'oncePerStep' ? { updates: record.updates } : {}),
        ...(Number.isSafeInteger(record.updatesLimit) && record.updatesLimit > 0 ? { updatesLimit: record.updatesLimit } : {})
    };
    if (!definition) return base;
    const instances = (document.subsystems ?? []).filter((item) => item.definitionId === record.definitionId).length;
    const link = definition.link && !definition.link.editing ? definition.link : null;
    const ports = instancePorts(document, record.id).map((port) => ({ name: port.name, state: port.stateId, direction: port.direction }));
    const parameters = instanceParameters(document, record.id).map((parameter) => ({
        key: parameter.key, name: parameter.name, symbol: parameter.symbol, unit: parameter.unit,
        ...(parameter.boundTo != null ? { sharedParameterId: parameter.boundTo } : { value: parameter.value }),
        ...(parameter.boundTo == null && parameter.value !== parameter.defaultValue ? { defaultValue: parameter.defaultValue } : {})
    }));
    return {
        ...base, ...(instances > 1 ? { instances } : {}),
        ...(link ? { linked: link.kind === 'library' ? `library: ${link.templateName ?? ''}` : `file: ${link.fileName ?? link.path ?? ''}` } : {}),
        ...(ports.length ? { ports } : {}), ...(parameters.length ? { parameters } : {})
    };
}

// A component the assistant may place (from the library, or a component file the host offers), as MODEL CONTEXT lists it under
// `components`: `id` is what placeComponent names, the rest what the review card shows before placing.
export function assistantComponentEntry(id, componentDocument) {
    const described = describeComponentDocument(componentDocument);
    return {
        id, name: described.name ?? id, ...(described.description ? { description: described.description } : {}),
        ...(described.ports.length ? { ports: described.ports.map((port) => ({ name: port.name, unit: port.unit, direction: port.direction })) } : {}),
        ...(described.parameters.length ? { parameters: described.parameters.map((parameter) => ({ key: parameter.key, name: parameter.name, symbol: parameter.symbol, unit: parameter.unit, value: parameter.value })) } : {})
    };
}

// How many characters of model description a request may carry before only part of the model is described in full: a local
// model has a small context window (Ollama runs with 8192 tokens, the instructions take most of it), a hosted one is charged
// for every token it reads.
export const assistantContextBudget = Object.freeze({ local: 6_000, online: 30_000 });

const minorWords = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'onto', 'between', 'node', 'nodes']);
const normalizeWords = (text) => ` ${String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// The words of a name worth matching on their own: not a number, not a short or common word.
const distinctiveWords = (name) => normalizeWords(name).trim().split(' ').filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !minorWords.has(word));
// A phrase is mentioned when it appears in the request as whole words, or as a plural.
const mentionsPhrase = (request, phrase) => {
    const words = normalizeWords(phrase).trim();
    return Boolean(words) && [' ', 's ', 'es '].some((ending) => request.includes(` ${words}${ending}`));
};

// A large model, described only in part (docs/aiProviderArchitecture.md, "Large models"): in full, with their states, the
// nodes and relationships the request names or the canvas selects or the referred proposal touches, and the nodes and
// relationships next to them (an equation reads its endpoints' states); every other node by id, name and type, every other
// relationship by id and endpoints, and those left out entirely when even that is too much. Under `budget` characters the
// summary goes as it is. `selectedIds` and `referenceIds` are entity ids (nodes, relationships or states).
export function focusAssistantSummary(summary, { request = '', selectedIds = [], referenceIds = [], budget = Infinity } = {}) {
    const size = (value) => JSON.stringify(value).length;
    if (size(summary) <= budget) return summary;
    const text = normalizeWords(request);
    const nodes = summary.nodes ?? [];
    const edges = summary.edges ?? [];
    // A word of a name counts alone when it picks out at most two nodes ("battery", not "segment").
    const wordCount = new Map();
    for (const node of nodes) for (const word of new Set(distinctiveWords(node.name))) wordCount.set(word, (wordCount.get(word) ?? 0) + 1);
    const named = (name, counts) => {
        if (mentionsPhrase(text, name)) return true;
        const words = normalizeWords(name).trim().split(' ').filter((word) => !minorWords.has(word));
        if (words.length && words.every((word) => text.includes(` ${word} `) || text.includes(` ${word}s `))) return true;
        return Boolean(counts) && distinctiveWords(name).some((word) => (counts.get(word) ?? 3) <= 2 && (text.includes(` ${word} `) || text.includes(` ${word}s `)));
    };
    const nodeOfState = new Map(nodes.flatMap((node) => (node.states ?? []).map((state) => [String(state.id), String(node.id)])));
    const nodeIds = new Set(nodes.map((node) => String(node.id)));
    const edgeIds = new Set(edges.map((edge) => String(edge.id)));
    const focusNodes = new Set();
    const focusEdges = new Set();
    for (const id of [...selectedIds, ...referenceIds].map(String)) {
        if (nodeIds.has(id)) focusNodes.add(id);
        else if (edgeIds.has(id)) focusEdges.add(id);
        else if (nodeOfState.has(id)) focusNodes.add(nodeOfState.get(id));
    }
    for (const node of nodes) if (named(node.name, wordCount) || (node.type && mentionsPhrase(text, node.type))) focusNodes.add(String(node.id));
    for (const edge of edges) if (edge.name && named(edge.name, null)) focusEdges.add(String(edge.id));
    for (const edge of edges) {
        if (focusEdges.has(String(edge.id))) { focusNodes.add(String(edge.sourceNodeId)); focusNodes.add(String(edge.targetNodeId)); }
    }
    const neighbours = new Set();
    for (const edge of edges) {
        const [source, target] = [String(edge.sourceNodeId), String(edge.targetNodeId)];
        if (focusNodes.has(source) || focusNodes.has(target)) { focusEdges.add(String(edge.id)); neighbours.add(source); neighbours.add(target); }
    }
    // From the richest description to the barest, the first that fits: the focus and its neighbours in full, then the focus
    // alone, then nothing in full (a request about much of the model); within each, other relationships listed, then left
    // out, then other nodes without their types.
    const build = ({ inFull, fullEdges, briefEdges, briefNodeTypes }) => {
        const shownEdges = edges.filter((edge) => briefEdges || fullEdges.has(String(edge.id)));
        const result = {
            ...summary,
            nodes: nodes.map((node) => (inFull.has(String(node.id)) ? node : {
                id: node.id, name: node.name, ...(briefNodeTypes ? { type: node.type } : {}), ...(node.enabled === false ? { enabled: false } : {})
            })),
            edges: shownEdges.map((edge) => (fullEdges.has(String(edge.id)) ? edge : {
                id: edge.id, sourceNodeId: edge.sourceNodeId, targetNodeId: edge.targetNodeId, ...(edge.enabled === false ? { enabled: false } : {})
            }))
        };
        const omitted = edges.length - shownEdges.length;
        result.abridged = {
            note: `This model is large, so only part of it is described in full${inFull.size ? ': the nodes and relationships the request names or the user selected, and those next to them' : ''}. ` // i18n-ignore: told to the model, which reads English
                + `Other nodes are listed by id and name${briefNodeTypes ? ' and type' : ''}, without their states; other relationships ${briefEdges ? 'by id and endpoints only' : 'are left out'}. `
                + 'If the request concerns a node or relationship not described in full, ask a clarification naming it rather than guessing its states.',
            nodesInFull: inFull.size, nodes: nodes.length, relationshipsInFull: fullEdges.size, relationships: edges.length, ...(omitted ? { relationshipsLeftOut: omitted } : {})
        };
        return result;
    };
    const focusOnlyEdges = new Set(edges.filter((edge) => focusNodes.has(String(edge.sourceNodeId)) && focusNodes.has(String(edge.targetNodeId))).map((edge) => String(edge.id)));
    const levels = [
        { inFull: new Set([...focusNodes, ...neighbours]), fullEdges: focusEdges },
        { inFull: focusNodes, fullEdges: focusOnlyEdges },
        { inFull: new Set(), fullEdges: new Set() }
    ];
    let result = null;
    for (const level of levels) {
        if (level !== levels.at(-1) && !level.inFull.size) continue;
        for (const [briefEdges, briefNodeTypes] of [[true, true], [false, true], [false, false]]) {
            result = build({ ...level, briefEdges, briefNodeTypes });
            if (size(result) <= budget) return result;
        }
    }
    return result;
}

// MODEL CONTEXT as a request carries it: the model, described within what `budget` leaves after `extras` (the components and FMUs
// offered, a program's source), which go whole and so take their room first; then the extras. Without this, a long component
// list pushed a local model's request past its window however briefly the model was described.
export function focusAssistantContext(summary, extras = {}, { budget = Infinity, ...options } = {}) {
    const present = Object.fromEntries(Object.entries(extras).filter(([, value]) => value !== undefined && value !== null && !(Array.isArray(value) && !value.length)));
    const room = Object.keys(present).length ? Math.max(0, budget - JSON.stringify(present).length) : budget;
    return { ...focusAssistantSummary(summary, { ...options, budget: room }), ...present };
}

export function validateAssistantProposal(proposal) {
    if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
        throw new AssistantProposalError('assistant.proposal.notObject');
    }
    if (proposal.proposalVersion !== assistantProposalVersion) {
        throw new AssistantProposalError('assistant.proposal.wrongVersion', { field: 'proposalVersion', version: assistantProposalVersion });
    }
    if (!Array.isArray(proposal.operations) || !proposal.operations.length) {
        throw new AssistantProposalError('assistant.proposal.noOperations');
    }
    if (proposal.elsewhere !== undefined) validElsewhereTopics(proposal.elsewhere);
    proposal.operations.forEach((operation, index) => {
        if (!operation || typeof operation !== 'object' || Array.isArray(operation)) {
            throw new AssistantProposalError('assistant.proposal.operationNotObject', {}, index);
        }
        if (!operationKinds.has(operation.kind)) {
            throw new AssistantProposalError('assistant.proposal.unsupportedKind', { kind: operation.kind ?? '' }, index);
        }
        if (operation.ref !== undefined && !referencePattern.test(operation.ref)) {
            throw new AssistantProposalError('assistant.proposal.notReference', { field: 'ref' }, index);
        }
    });
    return true;
}

// A clarification is never applied to the document -- it only ever produces a follow-up prompt
// -- so it deliberately doesn't share validateAssistantProposal's operation-schema checks.
export function validateAssistantClarification(clarification) {
    if (!clarification || typeof clarification !== 'object' || Array.isArray(clarification)) {
        throw new AssistantProposalError('assistant.proposal.clarificationNotObject');
    }
    if (typeof clarification.question !== 'string' || !clarification.question.trim()) {
        throw new AssistantProposalError('assistant.proposal.clarificationNoQuestion');
    }
    if (clarification.suggestions !== undefined) {
        const validSuggestions = Array.isArray(clarification.suggestions) &&
            clarification.suggestions.every((suggestion) => typeof suggestion === 'string' && suggestion.trim());
        if (!validSuggestions) throw new AssistantProposalError('assistant.proposal.notSuggestions', { field: 'suggestions' });
    }
    return true;
}

// What is done in the app and not by the assistant (assistantElsewhere): topics, each one of the list's, none twice.
function validElsewhereTopics(topics) {
    const known = Array.isArray(topics) && topics.length > 0 && topics.length <= 6 && new Set(topics).size === topics.length
        && topics.every((topic) => typeof topic === 'string' && elsewhereTopic(topic));
    if (!known) throw new AssistantProposalError('assistant.proposal.notElsewhereTopics', { topics: JSON.stringify(topics ?? null).slice(0, 200) });
}

// An answer asking for more of the person's documents (docs/proposals/assistantDocuments.md): pages by number of a document, or what to
// look for, in one document or all; one to ten. Never applied: Konjugate sends them and asks again, once.
export function validateAssistantPagesRequest(answer) {
    const pages = answer?.pages;
    const valid = Array.isArray(pages) && pages.length >= 1 && pages.length <= 10 && pages.every((item) => item && typeof item === 'object' && !Array.isArray(item)
        && (item.document === undefined || (Number.isInteger(item.document) && item.document >= 1))
        && ((Number.isInteger(item.page) && item.page >= 1 && item.document !== undefined && item.lookingFor === undefined)
            || (item.page === undefined && typeof item.lookingFor === 'string' && item.lookingFor.trim())));
    if (!valid) throw new AssistantProposalError('assistant.proposal.notPagesRequest', { field: 'pages' });
    return true;
}

// An answer that the request is done in the app: the topics it names, and an optional note. Like a clarification, never applied.
export function validateAssistantElsewhere(answer) {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new AssistantProposalError('assistant.proposal.elsewhereNotObject');
    validElsewhereTopics(answer.topics);
    if (answer.note !== undefined && (typeof answer.note !== 'string' || !answer.note.trim())) {
        throw new AssistantProposalError('assistant.proposal.notNote', { field: 'note' });
    }
    return true;
}

// `options.writeInCpp` ({ programRef }): the request was started from Write it in C++ (docs/proposals/oneCompilerEveryPlatform.md, stage
// 5), so a setProgram operation may give that one program's C++ source. It changes nothing in the model: it is answered in `drafts`
// ([{ programRef, language, source }]), for the code editor's draft, where Test compares it with the Python program; it comes alone.
// Without it, a setProgram is refused.
// A reference to nothing in the document.
function missingReference(document, reference, operationIndex) {
    return new AssistantProposalError('assistant.proposal.noReference', { reference: reference ?? '' }, operationIndex);
}

// The members of relationship arrays the operations name (by a reference to the member, or to one of its parameters), made ready in
// `document`: each detached (an ordinary relationship of the document, as its array gives it), but a member whose parameter only takes a
// new value, which stays its array's. Returns those parameters, by id: { arrayId, memberId, symbol, memberName }.
function arrayMemberReferences(document, operations) {
    const records = document.relationshipArrays ?? [];
    const columns = new Map();
    if (!records.length) return columns;
    const view = modelRelationships(document);
    const detach = new Map();
    const take = (record, member) => detach.set(record.id, [...(detach.get(record.id) ?? []), member.id]);
    const memberParameter = (id) => {
        for (const record of view.arrays) {
            for (const parameter of record.definition.parameters ?? []) {
                const offset = /^member\+([1-9][0-9]*)$/.exec(String(parameter.id ?? ''))?.[1];
                const member = offset ? arrayMemberById(record, id - Number(offset)) : null;
                if (member && view.byId(member.id)) return { record, member, parameter };
            }
        }
        return null;
    };
    const ownIds = new Set(document.edges.map((edge) => edge.id));
    for (const operation of operations) {
        for (const key of ['edgeRef', 'entityRef', 'parameterRef']) {
            const id = typeof operation[key] === 'number' ? operation[key] : Number.isSafeInteger(Number(operation[key])) ? Number(operation[key]) : null;
            if (id === null || ownIds.has(id)) continue;
            const found = view.byId(id);
            if (found) { take(found.record, found.member); continue; }
            const owned = memberParameter(id);
            if (!owned) continue;
            const valueOnly = operation.kind === 'updateParameter' && key === 'parameterRef' && operation.value !== undefined
                && operation.name === undefined && operation.unit === undefined && operation.mode === undefined && owned.parameter.sharedParameterId === undefined;
            if (valueOnly) {
                const nodesById = new Map(document.nodes.map((node) => [node.id, node]));
                columns.set(id, { arrayId: owned.record.id, memberId: owned.member.id, symbol: owned.parameter.symbol, memberName: expandMember(owned.record, owned.member, nodesById).name });
            } else take(owned.record, owned.member);
        }
    }
    // A member the proposal also changes otherwise is detached: its parameter's new value is then that relationship's, not a column's.
    for (const [id, column] of [...columns]) if ((detach.get(column.arrayId) ?? []).includes(column.memberId)) columns.delete(id);
    if (detach.size) {
        const detached = detachArrayMembers(document, detach);
        document.edges = detached.edges;
        document.relationshipArrays = detached.relationshipArrays;
    }
    return columns;
}

export function applyAssistantProposal(projectDocument, proposal, options = {}) {
    validateAssistantProposal(proposal);
    const programOperations = proposal.operations.filter((operation) => operation.kind === 'setProgram');
    if (programOperations.length && !options.writeInCpp) throw new AssistantProposalError('assistant.proposal.programNotAsked');
    if (programOperations.length && programOperations.length !== proposal.operations.length) throw new AssistantProposalError('assistant.proposal.programAlone');
    const drafts = [];
    if (projectDocument?.format !== 'konjugate' || projectDocument.version !== 1 ||
        !Array.isArray(projectDocument.nodes) || !Array.isArray(projectDocument.edges)) {
        throw new AssistantProposalError('assistant.proposal.unsupportedProject');
    }

    const document = structuredClone(projectDocument);
    // The test signals the model used before: one this proposal leaves unused (its port made an output, or its state reached) is refused.
    const signalsUsed = new Set(rootPorts(document).filter((port) => port.signal && !rootPortSignalUnused(port)).map((port) => port.key));
    // A member of a relationship array named by an operation (docs/relationshipArrays.md) is changed as the relationship it is: a new
    // value for one member's parameter is its place in the parameter's column; any other change to a member, or its removal, detaches it
    // first, an ordinary relationship the operation then changes.
    const memberParameters = arrayMemberReferences(document, proposal.operations);
    const entities = projectEntities(document);
    // After every id the document uses (a reset's and anything else with one, not only what an operation can name), a relationship
    // array's members' included (their numbering's, written in no `id` field).
    let nextEntityId = Math.max(0, ...entities.keys(), ...collectEntityIds(document), ...(document.relationshipArrays ?? []).map(largestArrayId)) + 1;
    const usedIds = new Set(collectEntityIds(document));
    // Past any id in use: a component placed brings the ids of its definition's own document, which this counter may reach.
    const idFactory = options.idFactory ?? (() => {
        while (usedIds.has(nextEntityId) || entities.has(nextEntityId)) nextEntityId += 1;
        return nextEntityId++;
    });
    const temporaryReferences = new Map();
    const changes = [];
    let resetsChanged = false;
    let portsChanged = false;
    const signalled = new Set();

    const allocate = (operation, kind, value, parent, operationIndex) => {
        const id = idFactory();
        if (!Number.isSafeInteger(id) || id <= 0) {
            throw new AssistantProposalError('assistant.proposal.idNotInteger', {}, operationIndex);
        }
        if (entities.has(id) || usedIds.has(id)) throw new AssistantProposalError('assistant.proposal.idDuplicate', {}, operationIndex);
        usedIds.add(id);
        if (operation.ref) {
            if (temporaryReferences.has(operation.ref)) {
                throw new AssistantProposalError('assistant.proposal.referenceTaken', { reference: operation.ref }, operationIndex);
            }
            temporaryReferences.set(operation.ref, id);
        }
        value.id = id;
        entities.set(id, { kind, value, parent });
        return id;
    };
    const resolve = (reference, expectedKind, operationIndex) => {
        const key = temporaryReferences.get(reference) ?? reference;
        const entity = entities.get(key);
        if (!entity) throw missingReference(document, reference, operationIndex);
        if (entity.kind !== expectedKind) {
            throw new AssistantProposalError('assistant.proposal.wrongKind', { reference, kind: entity.kind, expected: expectedKind }, operationIndex);
        }
        return entity;
    };
    const ensureUniqueSymbol = (items, symbol, entityName, operationIndex) => {
        if (items.some((item) => item.symbol === symbol)) {
            throw new AssistantProposalError('assistant.proposal.symbolTaken', { name: entityName, symbol }, operationIndex);
        }
    };
    // A parameter of a relationship, a source term or the project, from what the model wrote. One linked to a shared parameter
    // (sharedParameterRef) keeps its own name and symbol, which its equation reads, and takes the shared one's value and mode,
    // which are what the engine uses.
    const buildParameter = (spec, operationIndex, { linkable = true } = {}) => {
        const mode = spec.mode ?? 'constant';
        if (!['constant', 'live'].includes(mode)) throw new AssistantProposalError('assistant.proposal.notMode', { field: 'mode' }, operationIndex);
        const parameter = {
            name: requireText(spec.name, 'name', operationIndex),
            symbol: requireSymbol(spec.symbol, 'symbol', operationIndex),
            value: requireNumber(spec.value, 'value', operationIndex),
            unit: typeof spec.unit === 'string' ? spec.unit.trim() : '',
            mode
        };
        if (linkable && spec.sharedParameterRef !== undefined) {
            const shared = resolve(spec.sharedParameterRef, 'parameter', operationIndex);
            if (!shared.shared) throw new AssistantProposalError('assistant.proposal.notSharedParameter', { reference: String(spec.sharedParameterRef) }, operationIndex);
            parameter.sharedParameterId = shared.value.id;
            parameter.value = shared.value.value;
            parameter.mode = shared.value.mode ?? 'constant';
        }
        return parameter;
    };
    // A value's source (docs/proposals/assistantDocuments.md, decision 3): { document, page, quote }, checked against the document's text
    // (`options.documentText`, a Map of document id → { pages }) before it is kept. Returns null with no source; else { held, citation },
    // `held` true when the citation failed and the value is not to be applied: an update held back unless the person chose it
    // (`options.acceptUncited`, the operations' indices); a value of something new is applied whatever, as it needs one, but without a
    // source. `citation` goes on the change, for the proposal card: the document's name, page, quote, status and what the quote said.
    // A quote read from a picture of a page without text ('onPicture') cannot be checked against text: it is held as a failed one is
    // until the person, having looked at the page, accepts it (or `options.acceptPictures`, every one), and is then kept as a source
    // marked onPicture.
    const accepted = new Set(options.acceptUncited ?? []);
    const citeValue = (operation, operationIndex, value, unit, { adding = false } = {}) => {
        const source = operation.source;
        if (source === undefined) return null;
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw new AssistantProposalError('assistant.proposal.notSource', { field: 'source' }, operationIndex);
        const linked = (options.documents ?? []).find((item) => item.id === source.document);
        if (!linked) throw new AssistantProposalError('assistant.proposal.noDocument', { reference: String(source.document ?? '') }, operationIndex);
        const result = checkCitation({ source, value, unit }, options.documentText?.get?.(linked.id) ?? null);
        const quote = String(source.quote ?? '').trim();
        const found = result.status === 'found';
        // A model that reads no pictures was sent none: a quote it says is on a page without text is not in the document.
        if (result.status === 'onPicture' && options.picturesRead === false) result.status = 'notInDocument';
        const onPicture = result.status === 'onPicture';
        const chosen = accepted.has(operationIndex) || (onPicture && options.acceptPictures === true);
        const citation = { documentId: linked.id, document: linked.name, page: Number(source.page), quote, status: result.status,
            ...(result.from ? { from: result.from } : {}), ...(result.foundOnPage ? { foundOnPage: result.foundOnPage } : {}),
            ...(found ? {} : { operationIndex, chosen, adding }) };
        const record = found ? { documentId: linked.id, page: Number(source.page), quote }
            : onPicture && chosen ? { documentId: linked.id, page: Number(source.page), quote, onPicture: true } : null;
        return { record, held: !found && !adding && !chosen, citation };
    };
    const clearEdgeEquation = (edge) => {
        edge.equation = '';
        edge.equationModel = { latex: '', output: { role: 'target', stateId: edge.target.stateId ?? null }, bindings: [], mathJson: null };
    };
    const changedFields = (before, after) => Object.keys(after)
        .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
        .map((field) => ({ field, before: before[field], after: after[field] }));
    const requireStateKind = (value, operationIndex) => {
        if (value !== 'rate' && value !== 'update') throw new AssistantProposalError('assistant.proposal.notStateKind', { field: 'stateKind' }, operationIndex);
        return value;
    };

    // Rates and Updates (docs/projectSchema.md): one state saying its kind makes the engine read the whole file by other rules
    // (a node then settles its Updates only when it says so), so a proposal that says a kind or a node's updates in a file that
    // says none first makes the file say every kind as the engine reads it now, every node holding an Update settling, as the
    // canvas does: nothing else changes, and the proposal's own changes then mean what they say.
    const asksKinds = proposal.operations.some((operation) => ((operation.kind === 'addState' || operation.kind === 'updateState') && operation.stateKind !== undefined)
        || (operation.kind === 'updateNode' && (operation.updates !== undefined || operation.updatesLimit !== undefined)));
    if (asksKinds && !saysKinds(document.nodes)) {
        // A relationship array's members reach states too: one for each node in each role says them (docs/relationshipArrays.md).
        sayKinds(document.nodes, [...document.edges, ...modelRelationships(document).representatives()]);
        changes.push({ kind: 'sayKinds', action: 'update', label: t('assistant.change.sayKinds') });
    }

    // Resets (docs/projectSchema.md, Resets at events): a node's sets one of its own Rate states and reads its states, its own parameters
    // and the time; a relationship's sets a Rate state of one end and reads both ends' states, in the names its equation uses (sourceV,
    // targetV), its parameters and the time. Built as the canvas builds them (src/resets.mjs), so the file is the one the canvas writes.
    const kindsNow = () => stateKinds(document.nodes, [...document.edges, ...modelRelationships(document).representatives()]);
    const problemText = (read) => (read.problems ?? []).map((problem) => problem.message).filter(Boolean).join(' ') || (read.errors ?? []).join(' ');
    const readReset = (when, value, candidates, operationIndex) => {
        const condition = readResetCondition(when, candidates);
        if (!condition.valid) throw new AssistantProposalError('assistant.proposal.resetConditionInvalid', { problems: problemText(condition) }, operationIndex);
        const becomes = readResetValue(value, candidates);
        if (!becomes.valid) throw new AssistantProposalError('assistant.proposal.resetValueInvalid', { problems: problemText(becomes) }, operationIndex);
    };
    const isRelationship = (owner) => document.edges.includes(owner);
    // A state made an Update (by its kind, or by a term setting its value in a file that says no kinds) while a reset sets it: only a
    // Rate may be reset, so the change is refused, naming what to do, rather than leaving a model validation refuses.
    // The kinds are worked out only for a state a reset sets: in a model with a large relationship array that reads every member.
    const refuseUpdateUnderReset = (state, operationIndex) => {
        const owners = [...document.nodes, ...document.edges];
        if (!owners.some((owner) => (owner.resets ?? []).some((reset) => Number(reset.stateId) === Number(state.id)))) return;
        if (kindsNow().get(Number(state.id))?.kind === 'update') throw new AssistantProposalError('assistant.proposal.updateUnderReset', { symbol: state.symbol }, operationIndex);
    };
    const resetReads = (reset, id) => (reset.bindings ?? []).some((binding) => binding.stateId === id || binding.parameterId === id);
    // A reset reading something taken away no longer reads: its condition and value are left as typed, unread, for validation to
    // name, as a source term's equation is.
    const unreadResets = (owner, id) => {
        for (const reset of owner.resets ?? []) {
            if (!resetReads(reset, id)) continue;
            reset.when = { ...reset.when, mathJson: null };
            reset.value = { ...reset.value, mathJson: null };
            resetsChanged = true;
        }
    };
    // Resets taken away with what they set or read; an owner left with none says nothing.
    const dropResets = (owner, drop) => {
        const kept = (owner.resets ?? []).filter((reset) => {
            if (!drop(reset)) return true;
            entities.delete(reset.id);
            for (const parameter of reset.parameters ?? []) entities.delete(parameter.id);
            resetsChanged = true;
            return false;
        });
        if (kept.length) owner.resets = kept;
        else delete owner.resets;
    };

    // A node taken away, with the relationships at it and their resets; a relationship array keeps its other members, the node a hole in
    // its list (docs/relationshipArrays.md).
    const removeNode = (key) => {
        const node = entities.get(key)?.value ?? document.nodes.find((item) => item.id === key);
        const removedEdges = document.edges.filter((edge) => edge.source.nodeId === key || edge.target.nodeId === key);
        const edgeIds = removedEdges.map((edge) => edge.id);
        document.edges = document.edges.filter((edge) => !edgeIds.includes(edge.id));
        edgeIds.forEach((id) => entities.delete(id));
        removedEdges.flatMap((edge) => edge.parameters ?? []).forEach((parameter) => entities.delete(parameter.id));
        for (const owner of [node, ...removedEdges]) dropResets(owner, () => true);
        for (const item of [...node.states, ...node.sourceTerms, ...node.sourceTerms.flatMap((term) => term.parameters ?? []), ...(node.conditions ?? []).flatMap((condition) => condition.parameters ?? [])]) entities.delete(item.id);
        document.nodes = document.nodes.filter((item) => item.id !== key);
        entities.delete(key);
        for (const record of document.relationshipArrays ?? []) {
            if (record.members.pattern === 'pairs') record.members.pairs = record.members.pairs.map((pair) => pair.map((id) => (id === key ? null : id)));
            else record.members.nodes.list = record.members.nodes.list.map((id) => (id === key ? null : id));
        }
    };

    // Subsystems and components (docs/subsystems.md), changed as the canvas changes them, through src/components.mjs. Every new id
    // comes from the proposal's own (`take`). A change made through a function of src/components.mjs, which returns a new document,
    // is taken in its place (`adopt`), and the entities are found again in it (`refreshEntities`).
    const take = () => {
        const id = idFactory();
        if (!Number.isSafeInteger(id) || id <= 0) throw new AssistantProposalError('assistant.proposal.idNotInteger');
        if (entities.has(id) || usedIds.has(id)) throw new AssistantProposalError('assistant.proposal.idDuplicate');
        usedIds.add(id);
        return id;
    };
    const refreshEntities = () => {
        entities.clear();
        for (const [id, entity] of projectEntities(document)) entities.set(id, entity);
        for (const id of collectEntityIds(document)) usedIds.add(id);
    };
    const adopt = (next) => {
        for (const key of Object.keys(document)) if (!(key in next)) delete document[key];
        Object.assign(document, next);
        refreshEntities();
    };
    const subsystemOf = (id) => (document.subsystems ?? []).find((item) => item.id === id) ?? null;
    const definitionOf = (record) => (document.subsystemDefinitions ?? []).find((item) => item.id === record?.definitionId) ?? null;
    // The instance a place lies in (the subsystem itself, if it is one), or null at the top.
    const owningInstanceId = (subsystemId) => {
        const seen = new Set();
        for (let current = subsystemOf(subsystemId); current && !seen.has(current.id); current = subsystemOf(current.parentSubsystemId)) {
            seen.add(current.id);
            if (current.definitionId != null) return current.id;
        }
        return null;
    };
    const subtreeOf = (subsystemId) => {
        const ids = new Set([subsystemId]);
        for (let grew = true; grew;) {
            grew = false;
            for (const item of document.subsystems ?? []) if (ids.has(item.parentSubsystemId ?? null) && !ids.has(item.id)) { ids.add(item.id); grew = true; }
        }
        return ids;
    };
    const forgetKeys = (value) => {
        if (Array.isArray(value)) value.forEach(forgetKeys);
        else if (value && typeof value === 'object') {
            delete value.definitionKey;
            Object.values(value).forEach(forgetKeys);
        }
    };
    // A node that leaves the instance it was made in (moved out, or its subsystem dissolved) is no longer made from its definition: it
    // loses its keys, as do the relationships at it and a relationship array all of whose nodes leave, as on the canvas.
    const leaveInstance = (nodes) => {
        const ids = new Set(nodes.map((node) => node.id));
        nodes.forEach(forgetKeys);
        document.edges.filter((edge) => ids.has(edge.source.nodeId) || ids.has(edge.target.nodeId)).forEach(forgetKeys);
        for (const record of document.relationshipArrays ?? []) {
            const members = (record.members.pattern === 'pairs' ? record.members.pairs.flat() : record.members.nodes.list).filter((id) => id != null);
            if (record.definitionKey != null && members.length && members.every((id) => ids.has(id))) delete record.definitionKey;
        }
    };
    const separate = (record) => {
        const definition = definitionOf(record);
        const shared = (document.subsystems ?? []).filter((item) => item.definitionId === record.definitionId).length > 1;
        if (!shared && !definition.link) return false;
        const copy = { id: take(), document: structuredClone(definition.document) };
        document.subsystemDefinitions.push(copy);
        record.definitionId = copy.id;
        return true;
    };
    // Instances brought in step with their definitions, as the canvas does after an edit (syncDefinitions): a change inside one is
    // written to its definition and carried to the other instances. A change inside a linked component is refused (it is changed
    // where it lives, and the canvas would put it back), as are two instances of one component changed differently. Run before a
    // function of src/components.mjs, which brings them in step itself, and after the last operation.
    const spread = new Map();
    const settle = () => {
        if (!(document.subsystems ?? []).length && !(document.subsystemDefinitions ?? []).length) return;
        migrateLegacySubsystems(document, { allocateId: take });
        const report = syncDefinitions(document, { allocateId: take });
        if (report.reverted.length) {
            const names = report.reverted.map((id) => `“${subsystemOf(id)?.name ?? id}”`).join(', ');
            const link = definitionOf(subsystemOf(report.reverted[0]))?.link ?? {};
            throw new AssistantProposalError(link.kind === 'library' ? 'assistant.proposal.insideLinkedLibrary' : 'assistant.proposal.insideLinkedFile',
                { names, source: link.templateName ?? link.fileName ?? link.path ?? '' });
        }
        if (report.conflicts.length) {
            const names = (document.subsystems ?? []).filter((item) => report.conflicts.includes(item.definitionId)).map((item) => `“${item.name}”`).join(', ');
            throw new AssistantProposalError('assistant.proposal.instancesDiffer', { names });
        }
        for (const item of report.spread) if (item.others.length) spread.set(item.subsystemId, item.others);
        refreshEntities();
    };
    const requireInstance = (record, operationIndex) => {
        // One grouped earlier in this proposal becomes an instance when it settles, as the canvas makes a plain top-level subsystem one.
        if (record.definitionId == null) {
            settle();
            record = subsystemOf(record.id) ?? record;
        }
        if (record.definitionId == null) throw new AssistantProposalError('assistant.proposal.notInstance', { name: record.name }, operationIndex);
        return record;
    };
    const subsystemName = (value, operationIndex) => normalizeSubsystemName(requireText(value, 'name', operationIndex));
    const requirePosition = (position, operationIndex) => {
        if (!Array.isArray(position) || position.length !== 3 || position.some((item) => !Number.isFinite(item))) {
            throw new AssistantProposalError('assistant.proposal.notPosition', { field: 'position' }, operationIndex);
        }
        return [...position];
    };


    // Programs and FMUs (docs/programs.md): what a writeProgram or bindPort names, and a port of its bound as the code editor's Ports
    // panel binds it (src/programBinding.mjs). A node's program reads any node's state or a shared parameter; a relationship's, its ends'
    // states and its own parameters; a source term's, its node's states and its own parameters; an FMU's input may also be given a value.
    let fmusChanged = false;
    let programsChanged = false;
    const programOwner = (operation, operationIndex) => {
        const given = ['nodeRef', 'edgeRef', 'termRef'].filter((key) => operation[key] !== undefined);
        if (given.length !== 1) throw new AssistantProposalError('assistant.proposal.programTarget', {}, operationIndex);
        if (given[0] === 'nodeRef') {
            const node = resolve(operation.nodeRef, 'node', operationIndex).value;
            return { kind: 'node', value: node, node, name: node.name, focusId: node.id };
        }
        if (given[0] === 'edgeRef') {
            const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
            return { kind: 'edge', value: edge, name: edge.name, focusId: edge.id };
        }
        const term = resolve(operation.termRef, 'sourceTerm', operationIndex);
        return { kind: 'term', value: term.value, node: term.parent, name: `${term.parent.name} · ${term.value.state}`, focusId: term.parent.id };
    };
    // A list of ports, each { key, ... }, each key once.
    const portList = (list, field, operationIndex) => {
        if (list === undefined) return [];
        if (!Array.isArray(list) || list.some((item) => !item || typeof item !== 'object' || typeof item.key !== 'string')) throw new AssistantProposalError('assistant.proposal.notPortList', { field }, operationIndex);
        const keys = list.map((item) => item.key);
        const twice = keys.find((key, index) => keys.indexOf(key) !== index);
        if (twice !== undefined) throw new AssistantProposalError('assistant.proposal.portTwice', { key: twice }, operationIndex);
        return list;
    };
    const fmuPortsOf = (implementation) => options.fmus?.get?.(`${implementation.fmuId}@${implementation.fmuVersion}`)?.ports ?? null;
    const bindProgramPort = (owner, key, spec, operationIndex, declared = null) => {
        const implementation = owner.value.implementation;
        const fmu = implementation?.kind === 'fmi';
        const keys = fmu ? fmuPortsOf(implementation)?.inputs?.map((port) => port.key) ?? null : declared ? declared.inputs.map((port) => port.key) : null;
        if (!nodeProgramKeyPattern.test(key) || (keys && !keys.includes(key))) {
            throw new AssistantProposalError('assistant.proposal.programNoPort', { key, ports: keys?.length ? keys.join(', ') : '—' }, operationIndex);
        }
        let binding = null;
        if (spec !== null) {
            const given = spec && typeof spec === 'object' && !Array.isArray(spec) ? ['stateRef', 'parameterRef', 'value'].filter((field) => spec[field] !== undefined) : [];
            if (given.length !== 1) throw new AssistantProposalError('assistant.proposal.notBinding', { key }, operationIndex);
            if (given[0] === 'value') {
                if (!fmu) throw new AssistantProposalError('assistant.proposal.valueOnlyFmu', { key }, operationIndex);
                binding = { kind: 'value', value: requireNumber(spec.value, `${key}.value`, operationIndex) };
            } else if (given[0] === 'stateRef') {
                const state = resolve(spec.stateRef, 'state', operationIndex);
                const stateId = state.value.id;
                if (owner.kind === 'node') {
                    const own = state.parent.id === owner.value.id;
                    if (!own && state.parent.enabled === false) throw new AssistantProposalError('assistant.proposal.bindingSwitchedOff', { key, node: state.parent.name }, operationIndex);
                    binding = own ? { kind: 'state', stateId } : { kind: 'state', nodeId: state.parent.id, stateId };
                } else if (owner.kind === 'edge') {
                    const role = state.parent.id === owner.value.source.nodeId ? 'source' : state.parent.id === owner.value.target.nodeId ? 'target' : null;
                    if (!role) throw new AssistantProposalError('assistant.proposal.bindingNotEnd', { key, name: owner.name }, operationIndex);
                    binding = { kind: 'state', role, nodeId: state.parent.id, stateId };
                } else {
                    if (state.parent.id !== owner.node.id) throw new AssistantProposalError('assistant.proposal.bindingNotOwnState', { key, node: owner.node.name }, operationIndex);
                    binding = { kind: 'state', stateId };
                }
            } else {
                const parameter = resolve(spec.parameterRef, 'parameter', operationIndex);
                if (owner.kind === 'node') {
                    if (!parameter.shared) throw new AssistantProposalError('assistant.proposal.bindingNotShared', { key }, operationIndex);
                    binding = { kind: 'parameter', sharedParameterId: parameter.value.id };
                } else {
                    if (parameter.parent?.id !== owner.value.id) throw new AssistantProposalError('assistant.proposal.bindingNotOwnParameter', { key, name: owner.name }, operationIndex);
                    binding = { kind: 'parameter', parameterId: parameter.value.id };
                }
            }
        }
        return bindProgramKey(implementation.bindings ?? [], key, binding);
    };

    proposal.operations.forEach((operation, operationIndex) => {
        switch (operation.kind) {
        case 'addNode': {
            const name = requireText(operation.name, 'name', operationIndex);
            const position = operation.position ?? defaultPosition(document.nodes.length);
            if (!Array.isArray(position) || position.length !== 3 || position.some((item) => !Number.isFinite(item))) {
                throw new AssistantProposalError('assistant.proposal.notPosition', { field: 'position' }, operationIndex);
            }
            const allowedShapes = new Set(['box', 'cylinder', 'sphere']);
            const shape = operation.shape ?? 'box';
            if (!allowedShapes.has(shape)) throw new AssistantProposalError('assistant.proposal.notShape', { field: 'shape' }, operationIndex);
            const color = operation.color ?? '#34727a';
            if (!/^#[0-9a-f]{6}$/i.test(color)) throw new AssistantProposalError('assistant.proposal.notHexColor', { field: 'color' }, operationIndex);
            const node = {
                name,
                type: typeof operation.type === 'string' && operation.type.trim() ? operation.type.trim() : t('cards.node.defaultType'),
                numerics: { substepsPerGlobalStep: 1 },
                position: [...position],
                states: [],
                sourceTerms: [],
                appearance: { type: 'primitive', shape, color }
            };
            if (operation.subsystemRef != null) node.subsystemId = resolve(operation.subsystemRef, 'subsystem', operationIndex).value.id;
            allocate(operation, 'node', node, null, operationIndex);
            document.nodes.push(node);
            changes.push({ kind: operation.kind, action: 'add', entityId: node.id, label: `Add node “${name}”` });
            break;
        }
        case 'addState': {
            const node = resolve(operation.nodeRef, 'node', operationIndex).value;
            const symbol = requireSymbol(operation.symbol, 'symbol', operationIndex);
            ensureUniqueSymbol(node.states, symbol, `Node “${node.name}”`, operationIndex);
            const state = {
                name: requireText(operation.name, 'name', operationIndex),
                symbol,
                initialValue: requireNumber(operation.initialValue, 'initialValue', operationIndex),
                unit: typeof operation.unit === 'string' ? operation.unit.trim() : '',
                ...(operation.stateKind !== undefined ? { kind: requireStateKind(operation.stateKind, operationIndex) } : {})
            };
            const cited = citeValue(operation, operationIndex, state.initialValue, state.unit, { adding: true });
            if (cited?.record) state.source = cited.record;
            allocate(operation, 'state', state, node, operationIndex);
            node.states.push(state);
            changes.push({ kind: operation.kind, action: 'add', entityId: state.id, focusEntityId: node.id, label: t('assistant.change.addState', { symbol, node: node.name }), ...(cited ? { citation: cited.citation } : {}) });
            break;
        }
        case 'addSourceTerm': {
            const node = resolve(operation.nodeRef, 'node', operationIndex).value;
            const output = resolve(operation.outputStateRef, 'state', operationIndex);
            if (output.parent !== node) throw new AssistantProposalError('assistant.proposal.outputNotOfNode', {}, operationIndex);
            let term;
            if (operation.implementation) {
                // A programmable source term (in place of an equation) -- see docs/projectSchema.md:
                // "it carries an implementation object (in place of equationModel/expressionModel)
                // and its own top-level expression/equation field is left empty." Used today by the
                // causal-inference input-replay feature (docs/proposals/causalInferenceInputReplay.md),
                // which needs no bound state -- only context.simulationTime -- so bindings stays [].
                const kind = operation.implementation.kind;
                if (kind !== 'cpp' && kind !== 'python') {
                    throw new AssistantProposalError('assistant.proposal.notImplementationKind', { field: 'implementation.kind' }, operationIndex);
                }
                const source = requireText(operation.implementation.source, 'implementation.source', operationIndex);
                term = {
                    state: output.value.symbol,
                    expression: '',
                    implementation: {
                        kind,
                        // The program SDK version the source is written against (a replayed input's is version 2).
                        providerApiVersion: programSourceVersion(kind, source),
                        source,
                        bindings: [],
                        output: { key: 'output', stateId: output.value.id }
                    }
                };
            } else {
                const latex = requireText(operation.latex, 'latex', operationIndex);
                term = { state: output.value.symbol, expression: latex, parameters: [] };
                // Its own parameters, made with it: its equation reads them by symbol, beside its node's states.
                for (const spec of operation.parameters ?? []) {
                    const parameter = buildParameter(spec, operationIndex);
                    ensureUniqueSymbol([...node.states, ...term.parameters], parameter.symbol, `Node “${node.name}”`, operationIndex);
                    allocate({ ref: spec.ref }, 'parameter', parameter, term, operationIndex);
                    entities.get(parameter.id).owner = node;
                    term.parameters.push(parameter);
                }
                const stateBindings = node.states.map((state) => ({
                    kind: 'state', nodeId: node.id, stateId: state.id, symbol: state.symbol, label: state.symbol
                }));
                const parameterBindings = term.parameters.map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol, label: parameter.symbol }));
                const named = [...stateBindings, ...parameterBindings];
                const bindings = [...named, timeBinding(new Set(named.map((binding) => binding.symbol)))];
                const validation = validateEquationLatex(latex, bindings);
                if (!validation.valid) throw new AssistantProposalError('assistant.proposal.equationInvalid', { problems: validation.errors.join(' ') }, operationIndex);
                term.expressionModel = {
                    latex,
                    bindings,
                    output: { stateId: output.value.id },
                    mathJson: validation.mathJson
                };
                if (!term.parameters.length) delete term.parameters;
            }
            // Orthogonal to the equation/implementation choice above -- see docs/projectSchema.md's
            // `setsValue` paragraph. Used by the causal-inference input-replay feature so a marked
            // column's state is recomputed directly from its recorded values every substep, rather
            // than accumulating a derivative from a starting point that has to be exactly right.
            if (operation.setsValue === true) term.setsValue = true;
            allocate(operation, 'sourceTerm', term, node, operationIndex);
            node.sourceTerms.push(term);
            refuseUpdateUnderReset(output.value, operationIndex);
            changes.push({ kind: operation.kind, action: 'add', entityId: term.id, focusEntityId: node.id, label: t('assistant.change.addTerm', { symbol: output.value.symbol }) });
            break;
        }
        case 'addEdge': {
            const source = resolve(operation.sourceNodeRef, 'node', operationIndex).value;
            const target = resolve(operation.targetNodeRef, 'node', operationIndex).value;
            if (source === target) throw new AssistantProposalError('assistant.proposal.edgeSameNode', {}, operationIndex);
            const directionality = operation.directionality ?? 'directed';
            if (!['directed', 'bidirectional'].includes(directionality)) {
                throw new AssistantProposalError('assistant.proposal.notDirectionality', { field: 'directionality' }, operationIndex);
            }
            const edge = {
                name: requireText(operation.name, 'name', operationIndex),
                source: { nodeId: source.id, stateId: source.states[0]?.id ?? '' },
                target: { nodeId: target.id, stateId: target.states[0]?.id ?? '' },
                directionality,
                equation: '',
                equationModel: { latex: '', output: { role: 'target', stateId: null }, bindings: [], mathJson: null },
                parameters: [],
                appearance: { color: '#9c83c4', offset: 0 }
            };
            allocate(operation, 'edge', edge, null, operationIndex);
            document.edges.push(edge);
            changes.push({ kind: operation.kind, action: 'add', entityId: edge.id, label: `Connect “${source.name}” to “${target.name}”` });
            break;
        }
        case 'addParameter': {
            const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
            const parameter = buildParameter(operation, operationIndex);
            const { symbol } = parameter;
            ensureUniqueSymbol(edge.parameters, symbol, `Relationship “${edge.name}”`, operationIndex);
            // A linked parameter's value is its shared parameter's, so its source is the shared one's too.
            if (operation.source !== undefined && parameter.sharedParameterId !== undefined) throw new AssistantProposalError('assistant.proposal.parameterIsShared', { reference: String(parameter.sharedParameterId) }, operationIndex);
            const cited = citeValue(operation, operationIndex, parameter.value, parameter.unit, { adding: true });
            if (cited?.record) parameter.source = cited.record;
            allocate(operation, 'parameter', parameter, edge, operationIndex);
            edge.parameters.push(parameter);
            changes.push({ kind: operation.kind, action: 'add', entityId: parameter.id, focusEntityId: edge.id, label: t('assistant.change.addParameter', { symbol, owner: edge.name }), ...(cited ? { citation: cited.citation } : {}) });
            break;
        }
        case 'addSharedParameter': {
            const parameter = buildParameter(operation, operationIndex, { linkable: false });
            if (operation.schedule !== undefined && operation.schedule !== null) parameter.schedule = requireSchedule(operation.schedule, operationIndex);
            document.sharedParameters ??= [];
            ensureUniqueSymbol(document.sharedParameters, parameter.symbol, 'The shared parameters', operationIndex);
            const cited = citeValue(operation, operationIndex, parameter.value, parameter.unit, { adding: true });
            if (cited?.record) parameter.source = cited.record;
            allocate(operation, 'parameter', parameter, { name: 'shared parameters' }, operationIndex);
            entities.get(parameter.id).shared = true;
            document.sharedParameters.push(parameter);
            changes.push({ kind: operation.kind, action: 'add', entityId: parameter.id, label: t('assistant.change.addSharedParameter', { symbol: parameter.symbol }), ...(cited ? { citation: cited.citation } : {}) });
            break;
        }
        case 'updateNode': {
            const node = resolve(operation.nodeRef, 'node', operationIndex).value;
            const before = structuredClone(node);
            if (operation.name !== undefined) node.name = requireText(operation.name, 'name', operationIndex);
            if (operation.type !== undefined) node.type = requireText(operation.type, 'type', operationIndex);
            if (operation.substepsPerGlobalStep !== undefined) {
                const substeps = requireNumber(operation.substepsPerGlobalStep, 'substepsPerGlobalStep', operationIndex);
                if (!Number.isInteger(substeps) || substeps < 1) throw new AssistantProposalError('assistant.proposal.notPositiveInteger', { field: 'substepsPerGlobalStep' }, operationIndex);
                node.numerics = { ...node.numerics, substepsPerGlobalStep: substeps };
            }
            // How the node's states are stepped together (the Numerics tab's Integration); a node that is a program of its own is stepped explicitly.
            if (operation.integration !== undefined) {
                if (!['explicit', 'semiImplicit', 'verlet'].includes(operation.integration)) throw new AssistantProposalError('assistant.proposal.notIntegration', { field: 'integration' }, operationIndex);
                if (operation.integration !== 'explicit' && node.implementation) throw new AssistantProposalError('assistant.proposal.integrationOfProgram', { name: node.name }, operationIndex);
                if (operation.integration !== 'explicit') node.numerics = { substepsPerGlobalStep: 1, ...node.numerics, integration: operation.integration };
                else if (node.numerics?.integration !== undefined) {
                    node.numerics = { ...node.numerics };
                    delete node.numerics.integration;
                }
            }
            if (operation.shape !== undefined) {
                if (!['box', 'cylinder', 'sphere'].includes(operation.shape)) throw new AssistantProposalError('assistant.proposal.notShape', { field: 'shape' }, operationIndex);
                node.appearance = { type: 'primitive', shape: operation.shape, color: node.appearance?.color ?? '#34727a' };
            }
            if (operation.color !== undefined) {
                if (!/^#[0-9a-f]{6}$/i.test(operation.color)) throw new AssistantProposalError('assistant.proposal.notHexColor', { field: 'color' }, operationIndex);
                node.appearance = { ...node.appearance, color: operation.color };
            }
            if (operation.enabled !== undefined) {
                if (typeof operation.enabled !== 'boolean') throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'enabled' }, operationIndex);
                node.enabled = operation.enabled;
            }
            if (operation.updates !== undefined) {
                if (operation.updates !== 'settle' && operation.updates !== 'oncePerStep') throw new AssistantProposalError('assistant.proposal.notUpdates', { field: 'updates' }, operationIndex);
                node.updates = operation.updates;
            }
            if (operation.updatesLimit !== undefined) {
                const limit = requireNumber(operation.updatesLimit, 'updatesLimit', operationIndex);
                if (!Number.isInteger(limit) || limit < 1) throw new AssistantProposalError('assistant.proposal.notPositiveInteger', { field: 'updatesLimit' }, operationIndex);
                node.updatesLimit = limit;
            }
            // Moved into a subsystem, or to the top (null); one that changes instance leaves the one it was made in.
            if (operation.subsystemRef !== undefined) {
                const target = operation.subsystemRef === null ? null : resolve(operation.subsystemRef, 'subsystem', operationIndex).value.id;
                const from = node.subsystemId ?? null;
                if (target !== from && owningInstanceId(target) !== owningInstanceId(from)) leaveInstance([node]);
                if (target === null) delete node.subsystemId;
                else node.subsystemId = target;
            }
            const fields = changedFields(before, node);
            if ((before.subsystemId ?? null) !== (node.subsystemId ?? null) && !fields.some((item) => item.field === 'subsystemId')) {
                fields.push({ field: 'subsystemId', before: before.subsystemId ?? null, after: null });
            }
            if (!fields.length) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateNode' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: node.id, focusEntityId: node.id, label: `Update node “${before.name}”`, fields });
            break;
        }
        case 'updateState': {
            const entity = resolve(operation.stateRef, 'state', operationIndex);
            const state = entity.value;
            const before = structuredClone(state);
            if (operation.name !== undefined) state.name = requireText(operation.name, 'name', operationIndex);
            if (operation.initialValue !== undefined) state.initialValue = requireNumber(operation.initialValue, 'initialValue', operationIndex);
            if (operation.unit !== undefined) state.unit = String(operation.unit).trim();
            if (operation.stateKind !== undefined) state.kind = requireStateKind(operation.stateKind, operationIndex);
            refuseUpdateUnderReset(state, operationIndex);
            // Its own absolute tolerance, used by Adaptive, Stiff and BDF in place of the run's (the Numerics tab's Absolute tolerance).
            if (operation.absoluteTolerance !== undefined) {
                let value;
                if (operation.absoluteTolerance !== null) {
                    value = requireNumber(operation.absoluteTolerance, 'absoluteTolerance', operationIndex);
                    if (!(value > 0)) throw new AssistantProposalError('assistant.proposal.notPositive', { field: 'absoluteTolerance' }, operationIndex);
                }
                const next = withStateAbsoluteTolerance(state, value);
                if (next.numerics) state.numerics = next.numerics;
                else delete state.numerics;
            }
            // Its initial value's source: kept when the citation holds; a value held back is not changed; any other change of the value or
            // its unit takes the old source away.
            const cited = citeValue(operation, operationIndex, state.initialValue, state.unit);
            if (cited?.held) {
                state.initialValue = before.initialValue;
                state.unit = before.unit;
            } else if (cited?.record) state.source = cited.record;
            else if (state.initialValue !== before.initialValue || state.unit !== before.unit) delete state.source;
            const fields = changedFields(before, state);
            for (const field of Object.keys(before)) if (!(field in state)) fields.push({ field, before: before[field], after: undefined });
            if (!fields.length && !cited?.held) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateState' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: state.id, focusEntityId: entity.parent.id, label: t('assistant.change.updateState', { symbol: state.symbol, owner: entity.parent.name }), fields, ...(cited ? { citation: cited.citation } : {}) });
            break;
        }
        case 'updateEdge': {
            const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
            const before = structuredClone(edge);
            if (operation.name !== undefined) edge.name = requireText(operation.name, 'name', operationIndex);
            if (operation.directionality !== undefined) {
                if (!['directed', 'bidirectional'].includes(operation.directionality)) throw new AssistantProposalError('assistant.proposal.notDirectionality', { field: 'directionality' }, operationIndex);
                edge.directionality = operation.directionality;
            }
            let endpointChanged = false;
            if (operation.sourceNodeRef !== undefined) {
                const source = resolve(operation.sourceNodeRef, 'node', operationIndex).value;
                endpointChanged ||= source.id !== edge.source.nodeId;
                edge.source = { nodeId: source.id, stateId: source.states[0]?.id ?? '' };
            }
            if (operation.targetNodeRef !== undefined) {
                const target = resolve(operation.targetNodeRef, 'node', operationIndex).value;
                endpointChanged ||= target.id !== edge.target.nodeId;
                edge.target = { nodeId: target.id, stateId: target.states[0]?.id ?? '' };
            }
            if (edge.source.nodeId === edge.target.nodeId) throw new AssistantProposalError('assistant.proposal.edgeSameNode', {}, operationIndex);
            // Its equation and its resets read its ends by role (sourceX, targetX) and set a state of one: an end moved, they would read
            // and set another node's, so they go, as the equation does.
            if (endpointChanged) {
                clearEdgeEquation(edge);
                dropResets(edge, () => true);
            }
            if (operation.enabled !== undefined) {
                if (typeof operation.enabled !== 'boolean') throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'enabled' }, operationIndex);
                edge.enabled = operation.enabled;
            }
            const fields = changedFields(before, edge);
            if (!fields.length) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateEdge' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: edge.id, focusEntityId: edge.id, label: `Update relationship “${before.name}”`, fields });
            break;
        }
        case 'updateArrayParameter': {
            // Every member's (docs/relationshipArrays.md): the array's definition changed. Its parameter linked to a shared one takes the
            // shared value; one whose members differ takes the new value for each (its column dropped).
            const record = (document.relationshipArrays ?? []).find((entry) => entry.id === Number(temporaryReferences.get(operation.arrayRef) ?? operation.arrayRef));
            if (!record) throw missingReference(document, operation.arrayRef, operationIndex);
            const parameter = (record.definition.parameters ?? []).find((entry) => entry.symbol === operation.symbol);
            if (!parameter) throw new AssistantProposalError('assistant.proposal.noReference', { reference: `${operation.arrayRef} ${operation.symbol}` }, operationIndex);
            if (parameter.sharedParameterId !== undefined && (operation.value !== undefined || operation.mode !== undefined)) {
                throw new AssistantProposalError('assistant.proposal.parameterIsShared', { reference: String(parameter.sharedParameterId) }, operationIndex);
            }
            const before = structuredClone(parameter);
            const changed = changeArrayDefinition(document, record.id, (definition, next) => {
                const target = definition.parameters.find((entry) => entry.symbol === operation.symbol);
                if (operation.name !== undefined) target.name = requireText(operation.name, 'name', operationIndex);
                if (operation.value !== undefined) {
                    target.value = requireNumber(operation.value, 'value', operationIndex);
                    if (next.perMember?.parameters?.[operation.symbol]) {
                        delete next.perMember.parameters[operation.symbol];
                        if (!Object.keys(next.perMember.parameters).length) delete next.perMember.parameters;
                        if (!Object.keys(next.perMember).length) delete next.perMember;
                    }
                }
                if (operation.unit !== undefined) target.unit = String(operation.unit).trim();
                // A live control: one live value for every member (docs/relationshipArrays.md, Live controls), not fitted.
                if (operation.mode !== undefined) {
                    if (!['constant', 'live'].includes(operation.mode)) throw new AssistantProposalError('assistant.proposal.notMode', { field: 'mode' }, operationIndex);
                    target.mode = operation.mode;
                    if (operation.mode === 'live') delete target.tuning;
                }
            });
            const after = changed.relationshipArrays.find((entry) => entry.id === record.id).definition.parameters.find((entry) => entry.symbol === operation.symbol);
            const fields = changedFields(before, after);
            if (!fields.length && canonicalJson(record) === canonicalJson(changed.relationshipArrays.find((entry) => entry.id === record.id))) {
                throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateArrayParameter' }, operationIndex);
            }
            document.relationshipArrays = changed.relationshipArrays;
            changes.push({ kind: operation.kind, action: 'update', entityId: record.id, focusEntityId: record.id, label: t('assistant.change.updateParameter', { symbol: operation.symbol, owner: record.name }), fields: fields.length ? fields : ['value'] });
            break;
        }
        case 'updateParameter': {
            const column = memberParameters.get(Number(operation.parameterRef));
            if (column) {
                const value = requireNumber(operation.value, 'value', operationIndex);
                document.relationshipArrays = setArrayMemberParameter(document, column.arrayId, column.memberId, column.symbol, value).relationshipArrays;
                changes.push({ kind: operation.kind, action: 'update', entityId: Number(operation.parameterRef), focusEntityId: column.memberId, label: t('assistant.change.updateParameter', { symbol: column.symbol, owner: column.memberName }), fields: ['value'] });
                break;
            }
            const entity = resolve(operation.parameterRef, 'parameter', operationIndex);
            const parameter = entity.value;
            // A linked parameter's value and mode are its shared parameter's; changing its own would change nothing that runs.
            if (parameter.sharedParameterId !== undefined && (operation.value !== undefined || operation.mode !== undefined)) {
                throw new AssistantProposalError('assistant.proposal.parameterIsShared', { reference: String(parameter.sharedParameterId) }, operationIndex);
            }
            const before = structuredClone(parameter);
            if (operation.name !== undefined) parameter.name = requireText(operation.name, 'name', operationIndex);
            if (operation.value !== undefined) parameter.value = requireNumber(operation.value, 'value', operationIndex);
            if (operation.unit !== undefined) parameter.unit = String(operation.unit).trim();
            if (operation.mode !== undefined) {
                if (!['constant', 'live'].includes(operation.mode)) throw new AssistantProposalError('assistant.proposal.notMode', { field: 'mode' }, operationIndex);
                parameter.mode = operation.mode;
            }
            // A shared parameter's value over time, as its card's Schedule sets it: a scheduled parameter is not a fitting target.
            if (operation.schedule !== undefined) {
                if (!entity.shared) throw new AssistantProposalError('assistant.proposal.scheduleNotShared', { symbol: parameter.symbol }, operationIndex);
                if (operation.schedule === null) delete parameter.schedule;
                else {
                    parameter.schedule = requireSchedule(operation.schedule, operationIndex);
                    delete parameter.tuning;
                }
            }
            if (operation.source !== undefined && parameter.sharedParameterId !== undefined) throw new AssistantProposalError('assistant.proposal.parameterIsShared', { reference: String(parameter.sharedParameterId) }, operationIndex);
            const cited = citeValue(operation, operationIndex, parameter.value, parameter.unit);
            if (cited?.held) {
                parameter.value = before.value;
                parameter.unit = before.unit;
            } else if (cited?.record) parameter.source = cited.record;
            else if (parameter.value !== before.value || parameter.unit !== before.unit) delete parameter.source;
            const fields = changedFields(before, parameter);
            for (const field of Object.keys(before)) if (!(field in parameter)) fields.push({ field, before: before[field], after: undefined });
            if (!fields.length && !cited?.held) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateParameter' }, operationIndex);
            const owner = entity.owner ?? entity.parent;
            changes.push({ kind: operation.kind, action: 'update', entityId: parameter.id, focusEntityId: owner.id, label: t('assistant.change.updateParameter', { symbol: parameter.symbol, owner: owner.name }), fields, ...(cited ? { citation: cited.citation } : {}) });
            break;
        }
        case 'removeEntity': {
            const key = temporaryReferences.get(operation.entityRef) ?? operation.entityRef;
            const entity = entities.get(key);
            if (!entity) throw missingReference(document, operation.entityRef, operationIndex);
            if (operation.keepContents !== undefined && entity.kind !== 'subsystem') throw new AssistantProposalError('assistant.proposal.keepContentsOfSubsystem', {}, operationIndex);
            let label;
            let focusEntityId = null;
            if (entity.kind === 'node') {
                focusEntityId = key;
                label = t('assistant.change.removeNode', { node: entity.value.name });
                removeNode(key);
            } else if (entity.kind === 'subsystem') {
                // Dissolved ("keepContents"): its nodes and subsystems go to its parent as they are, made from no definition now. Deleted:
                // with everything in it and the relationships to it, as Delete subsystem does.
                const record = entity.value;
                const parent = record.parentSubsystemId ?? null;
                const inside = subtreeOf(key);
                if (operation.keepContents === true) {
                    label = t('assistant.change.dissolveSubsystem', { name: record.name });
                    leaveInstance(document.nodes.filter((node) => inside.has(node.subsystemId ?? null)));
                    for (const item of document.subsystems) if (item !== record && inside.has(item.id)) delete item.definitionKey;
                    for (const node of document.nodes) {
                        if ((node.subsystemId ?? null) !== key) continue;
                        if (parent === null) delete node.subsystemId;
                        else node.subsystemId = parent;
                    }
                    for (const item of document.subsystems) if (item.parentSubsystemId === key) item.parentSubsystemId = parent;
                    document.subsystems = document.subsystems.filter((item) => item !== record);
                } else {
                    if (operation.keepContents !== undefined && operation.keepContents !== false) throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'keepContents' }, operationIndex);
                    label = t('assistant.change.removeSubsystem', { name: record.name });
                    const plan = subsystemDeletion({ subsystems: document.subsystems, nodes: document.nodes, edges: document.edges, subsystemId: key });
                    plan.nodeIds.forEach(removeNode);
                    document.subsystems = document.subsystems.filter((item) => !inside.has(item.id));
                    inside.forEach((id) => entities.delete(id));
                }
            } else if (entity.kind === 'edge') {
                focusEntityId = key;
                label = `Remove relationship “${entity.value.name}”`;
                entity.value.parameters.forEach((parameter) => entities.delete(parameter.id));
                dropResets(entity.value, () => true);
                document.edges = document.edges.filter((edge) => edge.id !== key);
            } else if (entity.kind === 'state') {
                focusEntityId = entity.parent.id;
                label = t('assistant.change.removeState', { symbol: entity.value.symbol, owner: entity.parent.name });
                entity.parent.states = entity.parent.states.filter((state) => state.id !== key);
                // Every term that writes it, an equation's or a program's.
                const removedTerms = entity.parent.sourceTerms.filter((term) => sourceTermStateId(entity.parent, term) === key);
                removedTerms.forEach((term) => entities.delete(term.id));
                entity.parent.sourceTerms = entity.parent.sourceTerms.filter((term) => !removedTerms.includes(term));
                document.edges.forEach((edge) => {
                    const usesState = edge.source.stateId === key || edge.target.stateId === key || edge.equationModel?.bindings?.some((binding) => binding.stateId === key);
                    if (edge.source.stateId === key) edge.source.stateId = null;
                    if (edge.target.stateId === key) edge.target.stateId = null;
                    if (usesState) clearEdgeEquation(edge);
                });
                // The resets that set it or read it go with it, its node's and any relationship's.
                for (const owner of [entity.parent, ...document.edges]) dropResets(owner, (reset) => Number(reset.stateId) === key || resetReads(reset, key));
            } else if (entity.kind === 'parameter' && entity.shared) {
                // A shared parameter: each parameter linked to it keeps its value, as its own.
                label = t('assistant.change.removeSharedParameter', { symbol: entity.value.symbol });
                document.sharedParameters = (document.sharedParameters ?? []).filter((parameter) => parameter.id !== key);
                const linked = [...document.edges.flatMap((edge) => edge.parameters ?? []), ...(document.relationshipArrays ?? []).flatMap((record) => record.definition.parameters ?? []), ...document.nodes.flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => term.parameters ?? []))];
                for (const parameter of linked.filter((candidate) => candidate.sharedParameterId === key)) {
                    delete parameter.sharedParameterId;
                    parameter.value = entity.value.value;
                    parameter.mode = entity.value.mode ?? 'constant';
                }
            } else if (entity.kind === 'parameter') {
                const owner = entity.owner ?? entity.parent;
                focusEntityId = owner.id;
                label = t('assistant.change.removeParameter', { symbol: entity.value.symbol, owner: owner.name });
                entity.parent.parameters = entity.parent.parameters.filter((parameter) => parameter.id !== key);
                if (entity.parent.equationModel?.bindings?.some((binding) => binding.parameterId === key)) clearEdgeEquation(entity.parent);
                if (entity.parent.expressionModel?.bindings?.some((binding) => binding.parameterId === key)) {
                    entity.parent.expressionModel.mathJson = null;
                }
                // A reset's own parameter, or a relationship's that its resets read.
                const resetOwner = entities.get(entity.parent.id)?.kind === 'reset' ? entities.get(entity.parent.id).parent : entity.parent;
                unreadResets(resetOwner, key);
            } else if (entity.kind === 'reset') {
                focusEntityId = entity.parent.id;
                label = t('assistant.change.removeReset', { symbol: entity.value.state, owner: entity.parent.name });
                dropResets(entity.parent, (reset) => reset.id === key);
            } else {
                focusEntityId = entity.parent.id;
                label = t('assistant.change.removeTerm', { owner: entity.parent.name });
                entity.parent.sourceTerms = entity.parent.sourceTerms.filter((term) => term.id !== key);
            }
            entities.delete(key);
            changes.push({ kind: operation.kind, action: 'remove', entityId: key, focusEntityId, label });
            break;
        }
        case 'setEdgeEquation': {
            const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
            // One equation in place of several would drop the others without a word (and still be a valid model).
            if (edge.equationModel?.outputs?.length) throw new AssistantProposalError('assistant.proposal.edgeHasSeveralEquations', {}, operationIndex);
            const sourceNode = resolve(edge.source.nodeId, 'node', operationIndex).value;
            const targetNode = resolve(edge.target.nodeId, 'node', operationIndex).value;
            const output = resolve(operation.outputStateRef, 'state', operationIndex);
            const outputRole = output.parent === sourceNode ? 'source' : output.parent === targetNode ? 'target' : null;
            if (!outputRole) throw new AssistantProposalError('assistant.proposal.equationOutputNotEndpoint', {}, operationIndex);
            const latex = requireText(operation.latex, 'latex', operationIndex);
            const bindings = reconcileEquationBindings([], sourceNode, targetNode, edge.parameters);
            const validation = validateEquationLatex(latex, bindings);
            if (!validation.valid) throw new AssistantProposalError('assistant.proposal.equationInvalid', { problems: validation.errors.join(' ') }, operationIndex);
            edge.source.stateId ??= sourceNode.states[0]?.id ?? '';
            edge.target.stateId ??= targetNode.states[0]?.id ?? '';
            edge.equation = latex;
            edge.equationModel = {
                latex,
                output: { role: outputRole, stateId: output.value.id },
                bindings,
                mathJson: validation.mathJson
            };
            changes.push({ kind: operation.kind, action: 'update', entityId: edge.id, focusEntityId: edge.id, label: t('assistant.change.defineEquation', { relationship: edge.name }) });
            break;
        }
        case 'addReset': {
            const target = resolve(operation.stateRef, 'state', operationIndex);
            const stateNode = target.parent;
            const symbol = target.value.symbol;
            const when = requireText(operation.when, 'when', operationIndex);
            const value = requireText(operation.value, 'value', operationIndex);
            if (stateNode.implementation) throw new AssistantProposalError('assistant.proposal.resetOfProgramNode', { node: stateNode.name }, operationIndex);
            if (kindsNow().get(Number(target.value.id))?.kind === 'update') throw new AssistantProposalError('assistant.proposal.resetOfUpdate', { symbol }, operationIndex);
            if (operation.edgeRef !== undefined) {
                const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
                const role = edge.source.nodeId === stateNode.id ? 'source' : edge.target.nodeId === stateNode.id ? 'target' : null;
                if (!role) throw new AssistantProposalError('assistant.proposal.resetNotOfEnds', {}, operationIndex);
                // A relationship's reset reads the relationship's parameters: what it names goes there. Added before the reset is read, which
                // is safe because a refusal discards the whole proposal's copy of the model.
                for (const spec of operation.parameters ?? []) {
                    const parameter = buildParameter(spec, operationIndex, { linkable: false });
                    ensureUniqueSymbol(edge.parameters ?? [], parameter.symbol, `Relationship “${edge.name}”`, operationIndex);
                    allocate({ ref: spec.ref }, 'parameter', parameter, edge, operationIndex);
                    edge.parameters = [...(edge.parameters ?? []), parameter];
                }
                const draft = { id: 0, role, stateId: target.value.id };
                readReset(when, value, relationshipResetCandidates(edge, document.nodes, draft), operationIndex);
                allocate(operation, 'reset', draft, edge, operationIndex);
                const { reset } = relationshipResetFromFields(edge, document.nodes, draft, { condition: when, value });
                entities.get(reset.id).value = reset;
                edge.resets = [...(edge.resets ?? []), reset];
                changes.push({ kind: operation.kind, action: 'add', entityId: reset.id, focusEntityId: edge.id, label: t('assistant.change.addReset', { symbol, owner: edge.name }) });
            } else {
                const draft = { id: 0, state: symbol, stateId: target.value.id, parameters: [] };
                for (const spec of operation.parameters ?? []) {
                    const parameter = buildParameter(spec, operationIndex, { linkable: false });
                    ensureUniqueSymbol([...stateNode.states, ...draft.parameters], parameter.symbol, `Node “${stateNode.name}”`, operationIndex);
                    allocate({ ref: spec.ref }, 'parameter', parameter, draft, operationIndex);
                    entities.get(parameter.id).owner = stateNode;
                    draft.parameters.push(parameter);
                }
                readReset(when, value, resetBindingCandidates(stateNode, draft), operationIndex);
                allocate(operation, 'reset', draft, stateNode, operationIndex);
                const reset = resetFromFields(stateNode, draft, { condition: when, value });
                entities.get(reset.id).value = reset;
                for (const parameter of reset.parameters) entities.get(parameter.id).parent = reset;
                stateNode.resets = [...(stateNode.resets ?? []), reset];
                changes.push({ kind: operation.kind, action: 'add', entityId: reset.id, focusEntityId: stateNode.id, label: t('assistant.change.addReset', { symbol, owner: stateNode.name }) });
            }
            resetsChanged = true;
            break;
        }
        case 'updateReset': {
            const entity = resolve(operation.resetRef, 'reset', operationIndex);
            const owner = entity.parent;
            const before = entity.value;
            const when = operation.when !== undefined ? requireText(operation.when, 'when', operationIndex) : before.when?.latex ?? '';
            const value = operation.value !== undefined ? requireText(operation.value, 'value', operationIndex) : before.value?.latex ?? '';
            const relationship = isRelationship(owner);
            // New parameters for what its new text reads: a node's reset keeps its own, a relationship's go to the relationship.
            const added = [];
            for (const spec of operation.parameters ?? []) {
                const parameter = buildParameter(spec, operationIndex, { linkable: false });
                const owned = relationship ? owner.parameters ?? [] : [...owner.states, ...(before.parameters ?? []), ...added];
                ensureUniqueSymbol(owned, parameter.symbol, relationship ? `Relationship “${owner.name}”` : `Node “${owner.name}”`, operationIndex);
                allocate({ ref: spec.ref }, 'parameter', parameter, relationship ? owner : before, operationIndex);
                if (relationship) owner.parameters = [...(owner.parameters ?? []), parameter];
                else {
                    entities.get(parameter.id).owner = owner;
                    added.push(parameter);
                }
            }
            if (added.length) before.parameters = [...(before.parameters ?? []), ...added];
            readReset(when, value, relationship ? relationshipResetCandidates(owner, document.nodes, before) : resetBindingCandidates(owner, before), operationIndex);
            const after = relationship ? relationshipResetFromFields(owner, document.nodes, before, { condition: when, value }).reset : resetFromFields(owner, before, { condition: when, value });
            const fields = changedFields(before, after);
            if (!fields.length) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateReset' }, operationIndex);
            owner.resets = owner.resets.map((reset) => (reset === before ? after : reset));
            entity.value = after;
            for (const parameter of after.parameters ?? []) if (entities.has(parameter.id)) entities.get(parameter.id).parent = after;
            changes.push({ kind: operation.kind, action: 'update', entityId: after.id, focusEntityId: owner.id, label: t('assistant.change.updateReset', { symbol: after.state, owner: owner.name }), fields });
            resetsChanged = true;
            break;
        }
        case 'addSubsystem': {
            const name = subsystemName(operation.name, operationIndex);
            if (!Array.isArray(operation.nodeRefs) || !operation.nodeRefs.length) throw new AssistantProposalError('assistant.proposal.required', { field: 'nodeRefs' }, operationIndex);
            const nodes = [...new Set(operation.nodeRefs.map((reference) => resolve(reference, 'node', operationIndex).value))];
            // In the place they are all in, as Create subsystem groups what is selected in one view.
            const parent = nodes[0].subsystemId ?? null;
            if (nodes.some((node) => (node.subsystemId ?? null) !== parent)) throw new AssistantProposalError('assistant.proposal.subsystemNodesApart', {}, operationIndex);
            const position = [0, 1, 2].map((axis) => nodes.reduce((sum, node) => sum + Number(node.position?.[axis] ?? 0), 0) / nodes.length);
            const record = { id: 0, name, parentSubsystemId: parent, position };
            allocate(operation, 'subsystem', record, null, operationIndex);
            document.subsystems = [...(document.subsystems ?? []), record];
            nodes.forEach((node) => { node.subsystemId = record.id; });
            changes.push({ kind: operation.kind, action: 'add', entityId: record.id, label: t('assistant.change.addSubsystem', { name, count: nodes.length }) });
            break;
        }
        case 'updateSubsystem': {
            const record = resolve(operation.subsystemRef, 'subsystem', operationIndex).value;
            const id = record.id;
            const before = structuredClone(record);
            if (operation.name !== undefined) record.name = subsystemName(operation.name, operationIndex);
            // How the Updates of the nodes inside are worked out, as the card's Updates sets it: null leaves them to each node.
            if (operation.updates !== undefined) {
                if (operation.updates === null) { delete record.updates; delete record.updatesLimit; }
                else if (operation.updates === 'settle') record.updates = 'settle';
                else if (operation.updates === 'oncePerStep') { record.updates = 'oncePerStep'; delete record.updatesLimit; }
                else throw new AssistantProposalError('assistant.proposal.notUpdates', { field: 'updates' }, operationIndex);
            }
            if (operation.updatesLimit !== undefined) {
                if (operation.updatesLimit === null) delete record.updatesLimit;
                else {
                    const limit = requireNumber(operation.updatesLimit, 'updatesLimit', operationIndex);
                    if (!Number.isSafeInteger(limit) || limit < 1) throw new AssistantProposalError('assistant.proposal.notPositiveInteger', { field: 'updatesLimit' }, operationIndex);
                    if (record.updates !== 'settle') throw new AssistantProposalError('assistant.proposal.limitNeedsSettle', { name: record.name }, operationIndex);
                    record.updatesLimit = limit;
                }
            }
            let separated = false;
            if (operation.separate !== undefined) {
                if (operation.separate !== true) throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'separate' }, operationIndex);
                separated = separate(requireInstance(record, operationIndex));
            }
            // Each exposed parameter: its own value, the model's shared parameter it follows, or the component's default.
            if (operation.parameters !== undefined) {
                requireInstance(record, operationIndex);
                if (!Array.isArray(operation.parameters) || !operation.parameters.length) throw new AssistantProposalError('assistant.proposal.required', { field: 'parameters' }, operationIndex);
                settle();
                for (const setting of operation.parameters) {
                    const exposed = instanceParameters(document, id).find((parameter) => parameter.key === setting?.key);
                    if (!exposed) throw new AssistantProposalError('assistant.proposal.notExposed', { key: String(setting?.key ?? ''), name: record.name }, operationIndex);
                    const given = ['value', 'sharedParameterRef', 'default'].filter((field) => setting[field] !== undefined);
                    if (given.length !== 1) throw new AssistantProposalError('assistant.proposal.oneParameterSetting', { key: String(setting.key) }, operationIndex);
                    let value = null;
                    if (setting.value !== undefined) value = requireNumber(setting.value, 'value', operationIndex);
                    else if (setting.sharedParameterRef !== undefined) {
                        const shared = resolve(setting.sharedParameterRef, 'parameter', operationIndex);
                        if (!shared.shared || shared.value.subsystemId === id) throw new AssistantProposalError('assistant.proposal.notSharedParameter', { reference: String(setting.sharedParameterRef) }, operationIndex);
                        value = { sharedParameterId: shared.value.id };
                    } else if (setting.default !== true) throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'default' }, operationIndex);
                    adopt(setInstanceParameter(document, id, setting.key, value, { allocateId: take }));
                }
            }
            const after = subsystemOf(id);
            // A field taken away counts too: an instance's own values all put back leave it no parameterValues.
            const fields = changedFields(before, after);
            for (const field of Object.keys(before)) if (!(field in after)) fields.push({ field, before: before[field], after: undefined });
            if (!fields.length && !separated) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateSubsystem' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: id, label: t('assistant.change.updateSubsystem', { name: before.name }), fields });
            break;
        }
        case 'placeComponent': {
            const sources = ['component', 'instanceOf'].filter((field) => operation[field] !== undefined);
            if (sources.length !== 1) throw new AssistantProposalError('assistant.proposal.placeWhich', {}, operationIndex);
            if (operation.copy !== undefined && typeof operation.copy !== 'boolean') throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'copy' }, operationIndex);
            const name = operation.name === undefined ? null : subsystemName(operation.name, operationIndex);
            const parent = operation.parentSubsystemRef == null ? null : resolve(operation.parentSubsystemRef, 'subsystem', operationIndex).value.id;
            const position = operation.position === undefined ? null : requirePosition(operation.position, operationIndex);
            if (operation.ref !== undefined && temporaryReferences.has(operation.ref)) throw new AssistantProposalError('assistant.proposal.referenceTaken', { reference: operation.ref }, operationIndex);
            let placed;
            if (operation.instanceOf !== undefined) {
                // Another instance of a component already here, beside it, as Place another instance does.
                const original = requireInstance(resolve(operation.instanceOf, 'subsystem', operationIndex).value, operationIndex);
                if (operation.parentSubsystemRef !== undefined && parent !== (original.parentSubsystemId ?? null)) {
                    throw new AssistantProposalError('assistant.proposal.instanceBeside', { name: original.name }, operationIndex);
                }
                settle();
                placed = placeAnotherInstance(document, original.id, { position, allocateId: take });
            } else {
                // One the host offers (MODEL CONTEXT's components): from the library or a component file, linked to it unless a copy.
                const offered = options.components?.get?.(operation.component) ?? null;
                if (!offered) throw new AssistantProposalError('assistant.proposal.componentUnknown', { component: String(operation.component) }, operationIndex);
                const link = operation.copy === true ? null : offered.link ?? null;
                const chain = link ? linkCycle(offered.document, options.here ?? {}, { source: link }) : null;
                if (chain) throw new AssistantProposalError('assistant.proposal.componentContainsThis', { chain: chain.join(' › ') }, operationIndex);
                settle();
                const siblings = document.nodes.filter((node) => (node.subsystemId ?? null) === parent).map((node) => node.position ?? [0, 0, 0]);
                const clear = siblings.length ? [Math.max(...siblings.map((point) => Number(point[0]))) + 4.5, siblings.reduce((sum, point) => sum + Number(point[1]), 0) / siblings.length, 0] : [0, 0, 0];
                placed = placeComponent(document, offered.document, { parentSubsystemId: parent, position: position ?? clear, name: name ?? offered.name ?? null, link, allocateId: take });
            }
            adopt(placed.document);
            const record = subsystemOf(placed.subsystemId);
            // Named as asked, numbered among its siblings as placing numbers it (the library's or a file's was named so already).
            if (name !== null && operation.instanceOf !== undefined) {
                record.name = distinctPartName(name, (document.subsystems ?? [])
                    .filter((item) => item.id !== record.id && (item.parentSubsystemId ?? null) === (record.parentSubsystemId ?? null)).map((item) => item.name));
            }
            if (operation.copy === true && operation.instanceOf !== undefined) separate(record);
            if (operation.ref !== undefined) temporaryReferences.set(operation.ref, record.id);
            changes.push({ kind: operation.kind, action: 'add', entityId: record.id, label: t('assistant.change.placeComponent', { name: record.name }) });
            break;
        }
        case 'updateRun': {
            // The active run configuration, as the Run dialog saves it (withIntegrationMethod): its step and output interval, its method with
            // the method's steps, tolerances and Jacobian, and how long it runs. A model that keeps none is given the app's default first.
            document.runConfigurations = Array.isArray(document.runConfigurations) ? document.runConfigurations : [];
            let configuration = document.runConfigurations.find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations[0];
            const made = !configuration;
            if (made) {
                configuration = { id: take(), name: 'Default', globalTimeStep: 0.01, outputInterval: 0.1 };
                document.runConfigurations.push(configuration);
            }
            document.activeRunConfigurationId = configuration.id;
            const before = structuredClone(configuration);
            const positive = (field) => {
                const value = requireNumber(operation[field], field, operationIndex);
                if (!(value > 0)) throw new AssistantProposalError('assistant.proposal.notPositive', { field }, operationIndex);
                return value;
            };
            let next = { ...configuration };
            if (operation.globalTimeStep !== undefined) next.globalTimeStep = positive('globalTimeStep');
            if (operation.outputInterval !== undefined) next.outputInterval = positive('outputInterval');
            const method = operation.method ?? methodOf(next);
            if (!integrationMethod(method)) throw new AssistantProposalError('assistant.proposal.notMethod', { field: 'method', methods: integrationMethods.map((item) => item.id).join(', ') }, operationIndex);
            const described = integrationMethod(method);
            if (operation.stepsPerGlobalStep !== undefined && !described.stepsPerGlobalStep) throw new AssistantProposalError('assistant.proposal.notForMethod', { field: 'stepsPerGlobalStep', method }, operationIndex);
            if (operation.tolerance !== undefined && !described.tolerance) throw new AssistantProposalError('assistant.proposal.notForMethod', { field: 'tolerance', method }, operationIndex);
            const stiff = stiffSolvers.some((solver) => solver.id === method);
            if (operation.jacobian !== undefined && !stiff) throw new AssistantProposalError('assistant.proposal.notForMethod', { field: 'jacobian', method }, operationIndex);
            if (operation.jacobian !== undefined && !stiffJacobians.some((item) => item.id === operation.jacobian)) {
                throw new AssistantProposalError('assistant.proposal.notJacobian', { field: 'jacobian', jacobians: stiffJacobians.map((item) => item.id).join(', ') }, operationIndex);
            }
            // A method changed keeps the steps and tolerances that go with the new one, as the Run dialog's fields do.
            const steps = operation.stepsPerGlobalStep ?? (operation.method !== undefined && operation.method !== methodOf(configuration) ? 1 : stepsPerGlobalStepOf(next));
            const tolerance = { ...toleranceOf(next), ...(operation.tolerance ?? {}) };
            const problem = integrationMethodProblemPart(method, steps, described.tolerance ? tolerance : undefined);
            if (problem) throw new AssistantProposalError('assistant.proposal.runSettings', { problem }, operationIndex);
            next = withIntegrationMethod(next, method, steps, tolerance, operation.jacobian ?? next.jacobian);
            const ratio = next.outputInterval / next.globalTimeStep;
            if (next.outputInterval < next.globalTimeStep || Math.abs(ratio - Math.round(ratio)) > 1e-9) {
                throw new AssistantProposalError('assistant.proposal.outputIntervalMultiple', { outputInterval: String(next.outputInterval), globalTimeStep: String(next.globalTimeStep) }, operationIndex);
            }
            if (operation.targetTime !== undefined) {
                if (operation.targetTime === null) delete next.targetTime;
                else next.targetTime = positive('targetTime');
            }
            // A run covers at least one global step (targetTimeIsReachable).
            if (next.targetTime !== undefined && next.targetTime - next.globalTimeStep < -next.globalTimeStep * 1e-9) {
                throw new AssistantProposalError('assistant.proposal.runTooShort', { targetTime: String(next.targetTime), globalTimeStep: String(next.globalTimeStep) }, operationIndex);
            }
            Object.keys(configuration).forEach((key) => delete configuration[key]);
            Object.assign(configuration, next);
            const fields = changedFields(before, configuration);
            for (const field of Object.keys(before)) if (!(field in configuration)) fields.push({ field, before: before[field], after: undefined });
            if (!fields.length && !made) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'updateRun' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: configuration.id, label: t('assistant.change.updateRun', { name: configuration.name ?? '' }), fields });
            break;
        }
        case 'setPort': {
            // A state the model offers outside (docs/proposals/rootPorts.md): declared, renamed, its direction, or the test signal an in
            // port follows when the model runs on its own, as the Ports list sets them.
            const state = resolve(operation.stateRef, 'state', operationIndex).value;
            if (operation.direction !== undefined && !['in', 'out', 'both'].includes(operation.direction)) {
                throw new AssistantProposalError('assistant.proposal.notPortDirection', { field: 'direction' }, operationIndex);
            }
            const name = operation.name === undefined ? null : requireText(operation.name, 'name', operationIndex);
            const before = structuredClone(document.component?.ports?.find((port) => port.stateId === state.id) ?? null);
            const declared = declareRootPort(document, {
                stateId: state.id, name, direction: operation.direction ?? null, componentName: options.componentName ?? null
            });
            let next = declared.document;
            if (operation.signal !== undefined) {
                if (operation.signal !== null) {
                    const problem = rootPortSignalProblemPart(operation.signal);
                    if (problem) throw new AssistantProposalError('assistant.proposal.badSignal', { problem }, operationIndex);
                }
                next = setRootPortSignal(next, declared.key, operation.signal);
                signalled.add(declared.key);
            }
            document.component = next.component;
            portsChanged = true;
            const after = document.component.ports.find((port) => port.key === declared.key);
            const port = rootPorts(document).find((item) => item.key === declared.key);
            if (!before) {
                const key = { in: 'assistant.change.portIn', out: 'assistant.change.portOut' }[after.direction] ?? 'assistant.change.portBoth';
                changes.push({ kind: operation.kind, action: 'add', entityId: state.id, label: t(key, { state: state.symbol, port: port.name }) });
                break;
            }
            const fields = changedFields(before, after);
            for (const field of Object.keys(before)) if (!(field in after)) fields.push({ field, before: before[field], after: undefined });
            if (!fields.length) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'setPort' }, operationIndex);
            changes.push({ kind: operation.kind, action: 'update', entityId: state.id, label: t('assistant.change.updatePort', { port: port.name }), fields });
            break;
        }
        case 'removePort': {
            const state = resolve(operation.stateRef, 'state', operationIndex).value;
            const port = rootPorts(document).find((item) => item.stateId === state.id);
            if (!port) throw new AssistantProposalError('assistant.proposal.notPort', { state: state.symbol }, operationIndex);
            const next = removeRootPort(document, port.key, { keepBlock: Boolean(options.keepComponentBlock) });
            if (next.component) document.component = next.component;
            else delete document.component;
            portsChanged = true;
            changes.push({ kind: operation.kind, action: 'remove', entityId: state.id, label: t('assistant.change.removePort', { port: port.name }) });
            break;
        }
        case 'exposeParameter': {
            const record = requireInstance(resolve(operation.subsystemRef, 'subsystem', operationIndex).value, operationIndex);
            const link = definitionOf(record)?.link;
            if (link && !link.editing) throw new AssistantProposalError('assistant.proposal.exposeLinked', { name: record.name }, operationIndex);
            const parameter = resolve(operation.parameterRef, 'parameter', operationIndex).value;
            const { id: subsystemId, name: instanceName } = record;
            settle();
            const target = exposableParameters(document, subsystemId).map((item) => item.target)
                .find((candidate) => (typeof candidate === 'number' ? candidate : candidate.parameterId) === parameter.id);
            if (target === undefined) throw new AssistantProposalError('assistant.proposal.notExposable', { symbol: parameter.symbol, name: instanceName }, operationIndex);
            adopt(exposeParameter(document, subsystemId, target, { allocateId: take }));
            changes.push({ kind: operation.kind, action: 'update', entityId: subsystemId, label: t('assistant.change.exposeParameter', { symbol: parameter.symbol, name: instanceName }) });
            break;
        }
        case 'storeAsArray': {
            // A relationship written once for many pairs of nodes (docs/relationshipArrays.md). Alone, as Store as one array: it and every
            // relationship like it. With nodes (or pairs), it written once for every pair the pattern gives, the array in its place.
            const edge = resolve(operation.edgeRef, 'edge', operationIndex).value;
            const arrayName = operation.name === undefined ? null : requireText(operation.name, 'name', operationIndex);
            const nodesById = new Map(document.nodes.map((node) => [node.id, node]));
            let record;
            let count;
            if (operation.nodeRefs === undefined && operation.pairs === undefined) {
                if (operation.pattern !== undefined) throw new AssistantProposalError('assistant.proposal.patternNeedsNodes', {}, operationIndex);
                const alike = relationshipsAlike(document, edge.id);
                if (alike.length < 2) throw new AssistantProposalError('assistant.proposal.nothingAlike', { name: edge.name }, operationIndex);
                let stored;
                try {
                    stored = storeHeldAsArray(document, alike, { id: take(), ...(arrayName ? { name: arrayName } : {}) });
                } catch (error) {
                    if (!error?.key) throw error;
                    throw new AssistantProposalError('assistant.proposal.notStored', { name: edge.name, reason: messagePart(error.key, error.values) }, operationIndex);
                }
                record = stored.record;
                count = alike.length - (record.detached ?? []).filter((id) => alike.includes(id)).length;
                adopt(stored.document);
            } else {
                if (edge.groupId != null || edge.arrayId != null) throw new AssistantProposalError('assistant.proposal.edgeInGroup', { name: edge.name }, operationIndex);
                const pattern = operation.pattern ?? (operation.pairs !== undefined ? 'pairs' : 'unorderedPairs');
                if (!memberPatterns.includes(pattern)) throw new AssistantProposalError('assistant.proposal.notPattern', { field: 'pattern' }, operationIndex);
                let members;
                if (pattern === 'pairs') {
                    if (operation.nodeRefs !== undefined || !Array.isArray(operation.pairs) || operation.pairs.length < 2) throw new AssistantProposalError('assistant.proposal.pairsNeeded', {}, operationIndex);
                    const seen = new Set();
                    members = {
                        pattern, pairs: operation.pairs.map((pair) => {
                            if (!Array.isArray(pair) || pair.length !== 2) throw new AssistantProposalError('assistant.proposal.pairsNeeded', {}, operationIndex);
                            const ids = pair.map((reference) => resolve(reference, 'node', operationIndex).value.id);
                            if (ids[0] === ids[1]) throw new AssistantProposalError('assistant.proposal.edgeSameNode', {}, operationIndex);
                            if (seen.has(`${ids[0]}>${ids[1]}`)) throw new AssistantProposalError('assistant.proposal.pairTwice', { pair: pair.join(', ') }, operationIndex);
                            seen.add(`${ids[0]}>${ids[1]}`);
                            return ids;
                        })
                    };
                } else {
                    if (operation.pairs !== undefined || !Array.isArray(operation.nodeRefs) || operation.nodeRefs.length < 2) throw new AssistantProposalError('assistant.proposal.nodesNeeded', {}, operationIndex);
                    const list = operation.nodeRefs.map((reference) => resolve(reference, 'node', operationIndex).value.id);
                    if (new Set(list).size !== list.length) throw new AssistantProposalError('assistant.proposal.nodeListedTwice', {}, operationIndex);
                    members = { pattern, nodes: { list } };
                }
                count = memberCount(members);
                if (count > maximumArrayMembers) throw new AssistantProposalError('assistant.proposal.tooManyMembers', { count, limit: maximumArrayMembers }, operationIndex);
                // The relationship itself is one of the pairs, so that none of the model's goes unsaid.
                const isMember = (from, to) => {
                    if (pattern === 'pairs') return members.pairs.some(([a, b]) => a === from && b === to);
                    const place = members.nodes.list.indexOf(from);
                    const otherPlace = members.nodes.list.indexOf(to);
                    return place >= 0 && otherPlace >= 0 && (pattern === 'orderedPairs' || place < otherPlace);
                };
                if (!isMember(edge.source.nodeId, edge.target.nodeId)) throw new AssistantProposalError('assistant.proposal.edgeNotMember', { name: edge.name }, operationIndex);
                // A pair already joined by the same relationship would be joined twice, and act twice.
                const twice = relationshipsAlike(document, edge.id).map((id) => document.edges.find((item) => item.id === id))
                    .find((other) => other && other !== edge && isMember(other.source.nodeId, other.target.nodeId));
                if (twice) throw new AssistantProposalError('assistant.proposal.pairAlreadyJoined', { name: edge.name, other: twice.name }, operationIndex);
                // Its own ids (its parameters', its resets' and theirs) numbered after it, each member's after its own id.
                const ownIds = [];
                const collect = (value, key) => {
                    if (Array.isArray(value)) value.forEach((item) => collect(item, key));
                    else if (value && typeof value === 'object') Object.entries(value).forEach(([name, item]) => collect(item, name));
                    else if (key === 'id' && Number.isSafeInteger(value) && value !== edge.id && !ownIds.includes(value)) ownIds.push(value);
                };
                collect(edge, '');
                const arrayId = take();
                const step = ownIds.length + 1;
                let first = arrayId + 1;
                for (const id of usedIds) if (id >= first) first = id + 1;
                for (const id of entities.keys()) if (typeof id === 'number' && id >= first) first = id + 1;
                const renumbered = new Map([[edge.id, first], ...ownIds.map((id, index) => [id, first + 1 + index])]);
                const renumber = (value, key) => {
                    if (Array.isArray(value)) return value.map((item) => renumber(item, key));
                    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, renumber(item, name)]));
                    return (key === 'id' || (key.endsWith('Id') && !['nodeId', 'stateId', 'sharedParameterId', 'groupId', 'subsystemId', 'definitionId'].includes(key))) && renumbered.has(value) ? renumbered.get(value) : value;
                };
                record = arrayFromRelationship(renumber(edge, ''), nodesById, { id: arrayId, name: arrayName ?? edge.name, members, memberIds: { first, step } });
                // Every node has, in each role it takes, the states the relationship reads there.
                const needed = definitionEndSymbols(record.definition);
                const roles = new Map();
                const note = (id, role) => roles.set(id, new Set([...(roles.get(id) ?? []), role]));
                if (pattern === 'pairs') members.pairs.forEach(([a, b]) => { note(a, 'source'); note(b, 'target'); });
                else members.nodes.list.forEach((id, index, list) => {
                    if (pattern === 'orderedPairs' || index < list.length - 1) note(id, 'source');
                    if (pattern === 'orderedPairs' || index > 0) note(id, 'target');
                });
                for (const [id, taken] of roles) {
                    const node = nodesById.get(id);
                    for (const role of taken) {
                        for (const symbol of needed[role]) {
                            if (!node.states.some((state) => state.symbol === symbol)) throw new AssistantProposalError('assistant.proposal.memberLacksState', { node: node.name, symbol }, operationIndex);
                        }
                    }
                }
                // Past every id the array now uses, for what the proposal makes next.
                nextEntityId = Math.max(nextEntityId, largestArrayId(record) + 1);
                document.edges = document.edges.filter((item) => item !== edge);
                document.relationshipArrays = [...(document.relationshipArrays ?? []), record];
                refreshEntities();
            }
            if (operation.ref) {
                if (temporaryReferences.has(operation.ref)) throw new AssistantProposalError('assistant.proposal.referenceTaken', { reference: operation.ref }, operationIndex);
                temporaryReferences.set(operation.ref, record.id);
            }
            changes.push({ kind: operation.kind, action: 'add', entityId: record.id, label: t('assistant.change.storeAsArray', { name: record.name, count }) });
            break;
        }
        case 'separateArray': {
            const arrayId = Number(temporaryReferences.get(operation.arrayRef) ?? operation.arrayRef);
            const record = (document.relationshipArrays ?? []).find((entry) => entry.id === arrayId);
            if (!record) throw missingReference(document, operation.arrayRef, operationIndex);
            const detached = new Set(record.detached ?? []);
            let count = 0;
            for (const member of arrayMembers(record)) if (!detached.has(member.id)) count += 1;
            if (count > maximumSeparatedMembers) throw new AssistantProposalError('assistant.proposal.tooManyToSeparate', { name: record.name, count, limit: maximumSeparatedMembers }, operationIndex);
            adopt(separateHeldArray(document, arrayId));
            changes.push({ kind: operation.kind, action: 'update', entityId: arrayId, label: t('assistant.change.separateArray', { name: record.name, count }) });
            break;
        }
        case 'addFmuNode': {
            // A node made from an FMU of the person's library, as Add › FMU… makes one (useFmuForNode): a state for each output, set by the
            // FMU, each input keeping the FMU's own start value unless it is bound here.
            const offered = options.fmus?.get?.(operation.fmu) ?? null;
            if (!offered) throw new AssistantProposalError('assistant.proposal.notOfferedFmu', { fmu: String(operation.fmu ?? '') }, operationIndex);
            const position = operation.position === undefined ? defaultPosition(document.nodes.length) : requirePosition(operation.position, operationIndex);
            const node = {
                name: '', type: t('cards.node.defaultType'), numerics: { substepsPerGlobalStep: 1 }, position, states: [], sourceTerms: [],
                appearance: { type: 'primitive', shape: 'box', color: '#34727a' }
            };
            if (operation.subsystemRef != null) node.subsystemId = resolve(operation.subsystemRef, 'subsystem', operationIndex).value.id;
            allocate(operation, 'node', node, null, operationIndex);
            const built = fmiNodeFromPorts(node, { guid: offered.guid, version: offered.version, ports: offered.ports, newId: take, takenNames: document.nodes.map((item) => item.name) });
            node.states = built.states;
            node.implementation = built.implementation;
            node.name = operation.name === undefined ? built.name || offered.ports.name || String(operation.fmu) : distinctPartName(requireText(operation.name, 'name', operationIndex), document.nodes.map((item) => item.name));
            for (const state of node.states) entities.set(state.id, { kind: 'state', value: state, parent: node });
            document.nodes.push(node);
            const owner = { kind: 'node', value: node, node, name: node.name, focusId: node.id };
            for (const spec of portList(operation.inputs, 'inputs', operationIndex)) node.implementation.bindings = bindProgramPort(owner, spec.key, spec, operationIndex);
            // As the file keeps it: an input bound to nothing is left out, and keeps the FMU's start value.
            node.implementation = implementationForFile(node.implementation);
            fmusChanged = true;
            changes.push({ kind: operation.kind, action: 'add', entityId: node.id, label: t('assistant.change.addFmuNode', { node: node.name, fmu: offered.ports.name ?? String(operation.fmu) }) });
            break;
        }
        case 'writeProgram': {
            const owner = programOwner(operation, operationIndex);
            const language = operation.language;
            if (language !== 'cpp' && language !== 'python') throw new AssistantProposalError('assistant.proposal.notImplementationKind', { field: 'language' }, operationIndex);
            requireText(operation.source, 'source', operationIndex);
            const source = operation.source;
            if (programSourceVersion(language, source) !== 2) throw new AssistantProposalError('assistant.proposal.programOlderFormat', {}, operationIndex);
            const programClass = programClassOf(language, source);
            const wanted = owner.kind === 'node' ? 'Node' : 'Relationship';
            if (programClass !== wanted) throw new AssistantProposalError('assistant.proposal.programClass', { wanted, name: owner.name }, operationIndex);
            const declared = sourcePorts(language, source);
            if (!declared.outputs.length) throw new AssistantProposalError('assistant.proposal.programNoOutput', {}, operationIndex);
            const outputKeys = declared.outputs.map((port) => port.key);
            const previous = owner.value.implementation ?? null;
            // Its ports bound as given; a port it no longer declares is not kept.
            const implementation = { kind: language, providerApiVersion: 2, source, bindings: [] };
            const draft = { ...owner, value: { ...owner.value, implementation } };
            for (const spec of portList(operation.inputs, 'inputs', operationIndex)) implementation.bindings = bindProgramPort(draft, spec.key, spec, operationIndex, declared);
            for (const port of declared.inputs) {
                if (port.default === undefined && !implementation.bindings.some((binding) => binding.key === port.key)) {
                    throw new AssistantProposalError('assistant.proposal.programPortUnbound', { key: port.key }, operationIndex);
                }
            }
            const outputSpecs = Object.fromEntries(portList(operation.outputs, 'outputs', operationIndex).map((spec) => [spec.key, spec]));
            for (const key of Object.keys(outputSpecs)) {
                if (!outputKeys.includes(key)) throw new AssistantProposalError('assistant.proposal.programNoPort', { key, ports: outputKeys.join(', ') }, operationIndex);
            }
            if (owner.kind === 'node') {
                const node = owner.value;
                implementation.outputs = outputKeys.map((key) => {
                    const spec = outputSpecs[key];
                    if (!spec) throw new AssistantProposalError('assistant.proposal.programOutputUnset', { key }, operationIndex);
                    const state = resolve(spec.stateRef, 'state', operationIndex);
                    if (state.parent !== node) throw new AssistantProposalError('assistant.proposal.outputNotOfNode', {}, operationIndex);
                    if (spec.setsValue !== undefined && typeof spec.setsValue !== 'boolean') throw new AssistantProposalError('assistant.proposal.notBoolean', { field: `outputs.${key}.setsValue` }, operationIndex);
                    return { key, stateId: state.value.id, ...(spec.setsValue ? { setsValue: true } : {}) };
                });
                // Settling with the Updates around it when its node settles them, as a program made on the node's card does; one the node
                // had keeps what it said.
                const settles = previous && previous.kind !== 'fmi' ? previous.updates === 'settle' : nodeUpdates(node, saysKinds(document.nodes), document.subsystems ?? []).updates === 'settle';
                if (settles) implementation.updates = 'settle';
                node.implementation = implementation;
            } else if (owner.kind === 'edge') {
                const edge = owner.value;
                const sourceNode = resolve(edge.source.nodeId, 'node', operationIndex).value;
                const targetNode = resolve(edge.target.nodeId, 'node', operationIndex).value;
                const outputOf = (reference) => {
                    const state = resolve(reference, 'state', operationIndex);
                    const role = state.parent === targetNode ? 'target' : state.parent === sourceNode ? 'source' : null;
                    if (!role) throw new AssistantProposalError('assistant.proposal.equationOutputNotEndpoint', {}, operationIndex);
                    return { role, stateId: state.value.id };
                };
                if (outputKeys.length === 1) {
                    const reference = outputSpecs[outputKeys[0]]?.stateRef ?? operation.outputStateRef;
                    const reached = reference !== undefined ? outputOf(reference)
                        : edge.equationModel?.output?.stateId != null ? { role: edge.equationModel.output.role ?? 'target', stateId: edge.equationModel.output.stateId }
                            : { role: 'target', stateId: targetNode.states[0]?.id ?? null };
                    if (reached.stateId == null) throw new AssistantProposalError('assistant.proposal.programOutputUnset', { key: outputKeys[0] }, operationIndex);
                    implementation.output = { key: outputKeys[0], ...reached };
                } else {
                    implementation.outputs = outputKeys.map((key) => {
                        if (!outputSpecs[key]) throw new AssistantProposalError('assistant.proposal.programOutputUnset', { key }, operationIndex);
                        return { key, ...outputOf(outputSpecs[key].stateRef) };
                    });
                }
                const first = implementation.output ?? implementation.outputs[0];
                edge.source.stateId ??= sourceNode.states[0]?.id ?? '';
                edge.target.stateId ??= targetNode.states[0]?.id ?? '';
                edge.equation = '';
                edge.equationModel = { latex: '', output: { role: first.role, stateId: first.stateId }, bindings: reconcileEquationBindings([], sourceNode, targetNode, edge.parameters), mathJson: null };
                edge.implementation = implementation;
            } else {
                const term = owner.value;
                if (outputKeys.length !== 1) throw new AssistantProposalError('assistant.proposal.programOneOutput', {}, operationIndex);
                term.expression = '';
                delete term.expressionModel;
                implementation.output = { key: outputKeys[0], stateId: sourceTermStateId(owner.node, term) };
                term.implementation = implementation;
            }
            programsChanged = true;
            changes.push({
                kind: operation.kind, action: previous ? 'update' : 'add', entityId: owner.value.id, focusEntityId: owner.focusId,
                label: t('assistant.change.writeModelProgram', { program: owner.name }), code: { language, source }
            });
            break;
        }
        case 'bindPort': {
            const owner = programOwner(operation, operationIndex);
            const implementation = owner.value.implementation;
            if (!implementation || !['cpp', 'python', 'fmi'].includes(implementation.kind)) throw new AssistantProposalError('assistant.proposal.noProgram', { name: owner.name }, operationIndex);
            const key = requireText(operation.key, 'key', operationIndex);
            if (operation.unbind !== undefined && operation.unbind !== true) throw new AssistantProposalError('assistant.proposal.notBoolean', { field: 'unbind' }, operationIndex);
            const to = operation.unbind ? (['stateRef', 'parameterRef', 'value'].some((field) => operation[field] !== undefined) ? {} : null)
                : { stateRef: operation.stateRef, parameterRef: operation.parameterRef, value: operation.value };
            const declared = implementation.kind === 'fmi' ? null : sourcePorts(implementation.kind, implementation.source);
            if (to === null && declared) {
                const port = declared.inputs.find((item) => item.key === key);
                if (port && port.default === undefined) throw new AssistantProposalError('assistant.proposal.programPortUnbound', { key }, operationIndex);
            }
            const before = JSON.stringify(implementation.bindings ?? []);
            implementation.bindings = bindProgramPort(owner, key, to, operationIndex, declared);
            if (implementation.kind === 'fmi') owner.value.implementation = implementationForFile(implementation);
            if (JSON.stringify(implementation.bindings) === before) throw new AssistantProposalError('assistant.proposal.changesNothing', { operation: 'bindPort' }, operationIndex);
            if (implementation.kind === 'fmi') fmusChanged = true;
            changes.push({ kind: operation.kind, action: 'update', entityId: owner.value.id, focusEntityId: owner.focusId, label: t('assistant.change.bindPort', { key, program: owner.name }) });
            break;
        }
        case 'setProgram': {
            if (operation.programRef !== options.writeInCpp.programRef) {
                throw new AssistantProposalError('assistant.proposal.notTheProgram', { reference: String(operation.programRef ?? '') }, operationIndex);
            }
            if (operation.language !== 'cpp') throw new AssistantProposalError('assistant.proposal.programNotCpp', { field: 'language' }, operationIndex);
            requireText(operation.source, 'source', operationIndex);
            // As written, to the last newline: it is a whole C++ file.
            const source = operation.source;
            if (drafts.length) throw new AssistantProposalError('assistant.proposal.programTwice', {}, operationIndex);
            drafts.push({ programRef: operation.programRef, language: 'cpp', source });
            changes.push({ kind: operation.kind, action: 'draft', entityId: operation.programRef, focusEntityId: options.writeInCpp.focusEntityId ?? null,
                label: t('assistant.change.writeProgram', { program: options.writeInCpp.title ?? '' }) });
            break;
        }
        }
    });

    // Instances in step with their definitions, and a change inside one carried to the others said as such.
    settle();
    for (const [subsystemId, others] of spread) {
        const names = others.map((id) => subsystemOf(id)?.name).filter(Boolean);
        if (names.length) changes.push({ kind: 'sameComponent', action: 'update', entityId: subsystemId, label: t('assistant.change.sameComponent', { name: subsystemOf(subsystemId)?.name ?? '', others: names.map((item) => `“${item}”`).join(', ') }) });
    }

    // A port whose state went with this proposal goes too, as deleting its node takes it off on the canvas; a test signal given here is
    // one the model uses (an in port on an Update nothing reaches), and a file holding one says so in its `requires`.
    if (document.component?.ports?.length) {
        const ports = rootPorts(document);
        const gone = document.component.ports.filter((port) => !ports.some((item) => item.key === port.key));
        if (gone.length) {
            const pruned = pruneRootPorts(document, { keepBlock: Boolean(options.keepComponentBlock) });
            if (pruned.component) document.component = pruned.component;
            else delete document.component;
            for (const port of gone) changes.push({ kind: 'removePort', action: 'remove', entityId: port.stateId, label: t('assistant.change.removePort', { port: port.name ?? String(port.key) }) });
            portsChanged = true;
        }
        for (const port of ports.filter((item) => (signalled.has(item.key) || signalsUsed.has(item.key)) && item.signal)) {
            const unused = rootPortSignalUnused(port);
            if (unused) throw new AssistantProposalError('assistant.proposal.signalUnused', { port: port.name, reason: unused });
        }
    }
    if (portsChanged) {
        const requires = rootPortRequires(document.requires, document.component);
        if (requires.length) document.requires = requires;
        else delete document.requires;
    }
    // An = or ≠ given a tolerance of its own says so (docs/proposals/equalityTolerance.md), whichever change wrote or removed it.
    {
        const requires = requiresWithOwnTolerances(document.requires, document.nodes, [...(document.edges ?? []), ...(document.relationshipArrays ?? []).map((record) => record.definition)]);
        if (requires.length) document.requires = requires;
        else delete document.requires;
    }

    // A file holding an FMU that keeps a start value lists "fmuStartValues", one keeping its archive "fmuAttachments", and one whose node
    // program settles "settlingNodePrograms", as the canvas writes them (documentRequires), resets with them.
    if (fmusChanged || programsChanged) {
        // The project's own component block counts as a subsystem around it (its numerics.settleRings), as the canvas's save has it.
        const requires = documentRequires(document.requires, document.nodes, (implementation) => fmuPortsOf(implementation), [...document.edges, ...(document.relationshipArrays ?? []).map((record) => record.definition)], [...(document.subsystems ?? []), document.component]);
        if (requires.length) document.requires = requires;
        else delete document.requires;
    } else if (resetsChanged) {
        const requires = requiresWithResets(document.requires, document.nodes, [...document.edges, ...(document.relationshipArrays ?? []).map((record) => record.definition)]);
        if (requires.length) document.requires = requires;
        else delete document.requires;
    }

    return {
        document,
        changes,
        drafts,
        temporaryReferences: Object.fromEntries(temporaryReferences)
    };
}
