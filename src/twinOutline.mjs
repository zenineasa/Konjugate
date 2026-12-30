/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a twin's window is given of the project's model (docs/proposals/twinFollowedStates.md, "What the twin's window is given"): what it
// lists and matches, worked out in the project window, in place of the model itself. The model goes from the project window to the
// engine's side, by the main process, when the twin starts and when a change is applied; a refit is planned and run there too. What
// changed is worked out in the project window, against a record of the version the twin runs (twinModel), and said in words.

import { replayTargets } from './dataLogReplay.mjs';
import { t } from './i18n.mjs';
import { controllerOutputs, statesSetByInputs } from './inputForecast.mjs';
import { mappingCandidates } from './signalMatching.mjs';
import { modelTimeStep } from './twinSetup.mjs';
import { modelRelationships } from './modelRelationships.mjs';

const shown = (value) => (Number.isFinite(value) ? Number(value.toPrecision(5)).toString() : '—');

// Every parameter in a model, wherever it is, with who owns it: { parameter, owner }.
function modelParameters(model) {
    return [
        ...(model.sharedParameters ?? []).map((parameter) => ({ parameter, owner: 'Shared' })),
        ...(model.edges ?? []).flatMap((edge) => (edge.parameters ?? []).map((parameter) => ({ parameter, owner: edge.name }))),
        ...(model.nodes ?? []).flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => (term.parameters ?? []).map((parameter) => ({ parameter, owner: `${node.name} · source term` })))),
        ...(model.nodes ?? []).flatMap((node) => (node.conditions ?? []).flatMap((condition) => (condition.parameters ?? []).map((parameter) => ({ parameter, owner: `${node.name} · ${condition.name}` }))))
    ];
}

function modelStates(model) {
    return (model.nodes ?? []).flatMap((node) => (node.states ?? []).map((state) => ({ state, node })));
}

// The parameters an engineer may set, and the estimator may track: those marked tunable, with bounds, that take their value from
// no shared parameter.
export function tunableParameters(model) {
    return modelParameters(model).filter(({ parameter }) => parameter.tuning && !parameter.sharedParameterId)
        .map(({ parameter, owner }) => ({ parameterId: parameter.id, name: parameter.name, owner, unit: parameter.unit ?? '', value: parameter.value, minimum: parameter.tuning.minimum, maximum: parameter.tuning.maximum }));
}

// Values set in a model (a parameter's value, or a state's initial value), in a copy.
export function withValues(model, values) {
    const copy = structuredClone(model);
    const parameters = new Map(modelParameters(copy).map(({ parameter }) => [parameter.id, parameter]));
    const states = new Map(modelStates(copy).map(({ state }) => [state.id, state]));
    for (const { parameterId, value } of values) {
        if (parameters.has(parameterId)) parameters.get(parameterId).value = value;
        else if (states.has(parameterId)) states.get(parameterId).initialValue = value;
    }
    return copy;
}

// The model as the twin runs it: what the canvas draws (positions, turns, sizes, looks, descriptions) is left out, so moving a node
// in the project window is not a change to the twin.
export function twinModel(model) {
    const strip = (item, keys) => Object.fromEntries(Object.entries(item).filter(([key]) => !keys.includes(key)));
    return {
        nodes: (model.nodes ?? []).map((node) => strip(node, ['position', 'rotation', 'scale', 'appearance', 'description'])),
        edges: (model.edges ?? []).map((edge) => strip(edge, ['appearance', 'description'])),
        sharedParameters: model.sharedParameters ?? [],
        // Its relationship arrays, as the twin runs them (docs/relationshipArrays.md); a model without one is as before.
        ...((model.relationshipArrays ?? []).length ? { relationshipArrays: model.relationshipArrays } : {})
    };
}

export const sameTwinModel = (a, b) => JSON.stringify(twinModel(a)) === JSON.stringify(twinModel(b));

// What changed from one model to the next, in a few words: values changed, states added or removed, relationships changed.
export function describeChange(before, after) {
    const said = [];
    const oldParameters = new Map(modelParameters(before).map(({ parameter, owner }) => [parameter.id, { parameter, owner }]));
    const changedValues = modelParameters(after).filter(({ parameter }) => oldParameters.has(parameter.id) && oldParameters.get(parameter.id).parameter.value !== parameter.value);
    for (const { parameter } of changedValues.slice(0, 3)) said.push(`${parameter.name} ${shown(oldParameters.get(parameter.id).parameter.value)} → ${shown(parameter.value)}${parameter.unit ? ` ${parameter.unit}` : ''}`);
    if (changedValues.length > 3) said.push(t('twinOutline.change.moreValues', { count: changedValues.length - 3 }));
    const oldStates = new Set(modelStates(before).map(({ state }) => state.id));
    const newStates = modelStates(after);
    const added = newStates.filter(({ state }) => !oldStates.has(state.id));
    const removed = modelStates(before).filter(({ state }) => !newStates.some((entry) => entry.state.id === state.id));
    if (added.length) said.push(t('twinOutline.change.statesAdded', { count: added.length, states: added.slice(0, 3).map(({ node, state }) => `${node.name} · ${state.name}`).join(', ') }));
    if (removed.length) said.push(t('twinOutline.change.statesRemoved', { count: removed.length, states: removed.slice(0, 3).map(({ node, state }) => `${node.name} · ${state.name}`).join(', ') }));
    const edgeText = (model) => new Map((model.edges ?? []).map((edge) => [edge.id, JSON.stringify(twinModel({ edges: [{ ...edge, parameters: (edge.parameters ?? []).map((parameter) => ({ ...parameter, value: 0 })) }] }).edges)]));
    const oldEdges = edgeText(before);
    const newEdges = edgeText(after);
    // A relationship array changed changes every member of it, as its expanded relationships would be said (docs/relationshipArrays.md).
    const oldArrays = new Map((before.relationshipArrays ?? []).map((record) => [record.id, JSON.stringify(record)]));
    const afterArrays = modelRelationships(after);
    const arraysChanged = afterArrays.arrays.filter((record) => oldArrays.get(record.id) !== JSON.stringify(record)).reduce((total, record) => total + afterArrays.table(record).table.size, 0);
    const edgesChanged = [...newEdges].filter(([id, text]) => oldEdges.get(id) !== text).length + [...oldEdges.keys()].filter((id) => !newEdges.has(id)).length + arraysChanged;
    if (edgesChanged) said.push(t('twinOutline.change.relationshipsChanged', { count: edgesChanged }));
    return said.length ? said.join('; ') : t('twinOutline.change.something');
}

// The outline the twin's window is given:
//   candidates  what signals are matched to: each state and shared parameter (signalMatching.mjs, mappingCandidates)
//   states      each state, in the model's order: { id, nodeId, node, path, color }, `path` the names of the subsystems its node is in,
//               outermost first, `color` its node's on the canvas (null where it has none)
//   setBy       the states an input sets outright, by the shared parameter's id (inputForecast.mjs, statesSetByInputs)
//   readers     where each shared parameter is read: the outermost subsystem of each node that reads it, null for the top level
//   shared      each shared parameter: { id, name, symbol, unit, value, control }
//   controllers the states that are a controller's output, which an input's forecast may follow (inputForecast.mjs, controllerOutputs)
//   tunable     what an engineer may set and the estimator track, with its bounds (tunableParameters)
//   timeStep    the step the model's own runs take, or null
// A node's colour on the canvas, as a CSS colour: its appearance's, when it has one.
const colourOfNode = (node) => (typeof node?.appearance?.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(node.appearance.color) ? node.appearance.color : null);

export function twinOutline(document) {
    const subsystems = new Map((document.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    const nodes = new Map((document.nodes ?? []).map((node) => [node.id, node]));
    const pathOf = (node) => {
        const path = [];
        for (let at = subsystems.get(node?.subsystemId), seen = 0; at && seen < 50; at = subsystems.get(at.parentSubsystemId), seen += 1) path.unshift(at.name);
        return path;
    };
    const paths = new Map([...nodes].map(([id, node]) => [id, pathOf(node)]));
    const states = replayTargets(document).states.map((state) => ({ id: state.stateId, nodeId: state.nodeId, node: state.nodeName, path: paths.get(state.nodeId) ?? [], color: colourOfNode(nodes.get(state.nodeId)) }));
    const shared = (document.sharedParameters ?? []).map((parameter) => ({
        id: parameter.id, name: parameter.name, symbol: parameter.symbol, unit: parameter.unit ?? '', value: parameter.value, ...(parameter.control ? { control: parameter.control } : {})
    }));
    const setBy = {};
    for (const { id } of shared) {
        const set = [...statesSetByInputs(document, new Set([id]))];
        if (set.length) setBy[id] = set;
    }
    // A node reads a shared parameter through one of its terms' own parameters that takes its value from it, or a relationship's.
    const readers = {};
    const read = (parameters, nodeIds) => {
        for (const { sharedParameterId } of parameters ?? []) {
            if (sharedParameterId === undefined || sharedParameterId === null) continue;
            for (const nodeId of nodeIds) {
                if (!nodes.has(nodeId)) continue;
                const top = paths.get(nodeId)[0] ?? null;
                readers[sharedParameterId] ??= [];
                if (!readers[sharedParameterId].includes(top)) readers[sharedParameterId].push(top);
            }
        }
    };
    for (const node of document.nodes ?? []) for (const term of node.sourceTerms ?? []) read(term.parameters, [node.id]);
    for (const node of document.nodes ?? []) for (const condition of node.conditions ?? []) read(condition.parameters, [node.id]);
    for (const edge of document.edges ?? []) read(edge.parameters, [edge.source?.nodeId, edge.target?.nodeId]);
    // A relationship array's definition is read at every node of the array (docs/relationshipArrays.md).
    const relationships = modelRelationships(document);
    for (const record of relationships.arrays) read(record.definition.parameters, relationships.nodesOf(record));
    return { candidates: mappingCandidates(document), states, setBy, readers, shared, controllers: [...controllerOutputs(document)], tunable: tunableParameters(document), timeStep: modelTimeStep(document) };
}

// The outline with values kept in the model from the twin (an engineer's, a refit's): its tunable parameters' and shared parameters'.
export function withOutlineValues(outline, values) {
    const given = new Map(values.map(({ parameterId, value }) => [parameterId, value]));
    const take = (id, value) => (given.has(id) ? given.get(id) : value);
    return {
        ...outline,
        tunable: outline.tunable.map((parameter) => ({ ...parameter, value: take(parameter.parameterId, parameter.value) })),
        shared: outline.shared.map((parameter) => ({ ...parameter, value: take(parameter.id, parameter.value) }))
    };
}

// What a refit found, for the window to say: a state's starting value, or a parameter's value, from what the model had to what was
// found. `values`: the fit's final parameters, [{ parameterId, value }].
export function describeRefit(document, values) {
    const states = new Map(modelStates(document).map(({ node, state }) => [state.id, { node, state }]));
    const parameters = new Map(modelParameters(document).map(({ parameter }) => [parameter.id, parameter]));
    return values.map(({ parameterId, value }) => {
        const state = states.get(parameterId);
        if (state) return { kind: 'state', label: `${state.node.name} · ${state.state.name}`, from: state.state.initialValue, to: value };
        const parameter = parameters.get(parameterId);
        return { kind: 'parameter', name: parameter?.name ?? String(parameterId), unit: parameter?.unit ?? '', from: parameter?.value, to: value };
    });
}
