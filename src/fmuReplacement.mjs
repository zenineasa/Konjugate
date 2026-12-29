/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Replace with its FMU (docs/proposals/rootPorts.md, decision 10): a component instance replaced by an FMU node built from an FMU
// exported from that component, or any FMU whose inputs and outputs have the instance's port names. The instance's ports are
// matched to the FMU's variables by name, with their directions and units checked; every connection is moved to the terminal of
// the same name (a relationship setting an in port becomes the FMU input reading the same state, a relationship reading an out port
// reads the FMU's output state); its exposed parameters' values are carried to the FMU parameters of the same name. What does not
// match is said, and the replacement is refused while anything would be lost. The result is one document, so one undo step brings
// the instance and its connections back. No DOM, so `npm test` runs it.

import { instanceCount, instanceParameters, instancePorts, refreshDefinition, subsystemMembers, idAllocator } from './components.mjs';
import { fmiNodeFromPorts, fmuInputRows } from './nodeProgram.mjs';
import { fmuInputBinding } from './boxPorts.mjs';
import { joinList, t } from './i18n.mjs';
import { detachMembersTouching } from './modelRelationships.mjs';
import { withoutArrayNodes } from './relationshipArrays.mjs';

const clone = (value) => structuredClone(value);
const endpointOf = (edge, role) => (edge[role] !== null && typeof edge[role] === 'object'
    ? { nodeId: Number(edge[role].nodeId), stateId: edge[role].stateId ?? null }
    : { nodeId: Number(edge[role]), stateId: edge[`${role}StateId`] ?? null });
const quoted = (name) => t('fmuReplacement.quoted', { name });
const edgeName = (edge) => quoted(edge.name ?? t('fmuReplacement.aRelationship'));
// The unit as a person compares it: "1" and no unit are the same (an FMU says "1" where Konjugate says nothing).
const unitOf = (unit) => (unit === undefined || unit === null || String(unit).trim() === '1' ? '' : String(unit).trim());
const unitText = (unit) => (unitOf(unit) ? ` (${unitOf(unit)})` : '');
// Whether an FMU variable's unit differs from ours: only when the FMU says one (an FMI 2.0 export by Konjugate says none).
const unitDiffers = (fmuUnit, ours) => fmuUnit !== undefined && fmuUnit !== null && String(fmuUnit).trim() !== '' && unitOf(fmuUnit) !== unitOf(ours);

// Whether a relationship sets its target to a state's value as it is: its one binding is the source state and its equation that
// binding alone (what dragging an output to an in port writes, settingRelationship in src/boxPorts.mjs). An FMU input reads a
// state as it is, so only such a relationship moves to the FMU's input.
function copiesState(edge) {
    const model = edge.equationModel ?? {};
    // The canvas lists every symbol the equation may use (the target, time) as a binding too: what counts is the one it uses.
    if (typeof model.mathJson !== 'string') return null;
    const binding = (model.bindings ?? []).find((candidate) => candidate.symbol === model.mathJson);
    if (binding?.kind !== 'state') return null;
    const source = endpointOf(edge, 'source');
    if (Number(binding.nodeId) !== source.nodeId || binding.stateId !== source.stateId) return null;
    return { nodeId: source.nodeId, stateId: source.stateId };
}

// What replacing instance `subsystemId` by the FMU whose ports are `fmuPorts` (describeInstalledFmuPorts) would do, row by row:
// `{ name, rows, problems, notes, ok }`. Each row is `{ kind: "in" | "out" | "parameter", name, ok, text }`, said in the card's
// words; `problems` are why the replacement is refused (nothing is replaced while there is one), `notes` what a person should know
// that loses nothing. `plan` (internal) carries the moves for replaceInstanceWithFmu.
export function fmuReplacementPlan(document_, subsystemId, fmuPorts) {
    const document = withMembersAtInstance(document_, subsystemId);
    const record = (document.subsystems ?? []).find((subsystem) => subsystem.id === subsystemId && !subsystem.deleted);
    const rows = [];
    const problems = [];
    const notes = [];
    const result = (plan = null) => ({ name: record?.name ?? '', rows, problems, notes, ok: !problems.length, plan });
    if (!record) {
        problems.push(t('fmuReplacement.notInstance'));
        return result();
    }
    const nestedChain = nestedInstanceChain(document, subsystemId);
    if (nestedChain?.linked) {
        problems.push(t('fmuReplacement.insideAnother', { name: record.name }));
        return result();
    }
    if (nestedChain) {
        const inner = fmuReplacementPlan(nestedChain.targetDoc, nestedChain.targetSubsystemId, fmuPorts);
        return inner.plan ? { ...inner, plan: { ...inner.plan, nestedChain } } : inner;
    }
    if (record.definitionId == null) {
        problems.push(t('fmuReplacement.notInstance'));
        return result();
    }
    const ports = instancePorts(document, subsystemId).filter((port) => port.declared);
    if (!ports.length) {
        problems.push(t('fmuReplacement.noPorts', { name: record.name }));
        return result();
    }
    const members = subsystemMembers(document, subsystemId);
    const insideNodeIds = new Set(members.nodes.map((node) => node.id));
    const insideEdgeIds = new Set(members.edges.map((edge) => edge.id));
    const fmuInputs = (fmuPorts?.inputs ?? []).filter((port) => port.causality === 'input');
    const fmuParameters = (fmuPorts?.inputs ?? []).filter((port) => port.causality === 'parameter');
    const fmuOutputs = fmuPorts?.outputs ?? [];
    const byName = (list, name) => list.find((port) => port.name === name);
    const boundary = (document.edges ?? []).filter((edge) => !edge.deleted && !insideEdgeIds.has(edge.id)
        && (insideNodeIds.has(endpointOf(edge, 'source').nodeId) || insideNodeIds.has(endpointOf(edge, 'target').nodeId)));
    const handledEdges = new Set();
    const inputBindings = [];
    const outputMoves = [];
    const removedEdgeIds = [];
    const matchedInputs = new Set();
    const matchedOutputs = new Set();
    const isPortState = (end, port) => end.nodeId === port.nodeId && end.stateId === port.stateId;

    const unitsUnsaid = [];
    for (const port of ports) {
        // Its connections are this port's to move, or to refuse with it: never said again as a connection to an inside state.
        boundary.filter((edge) => isPortState(endpointOf(edge, 'target'), port) || isPortState(endpointOf(edge, 'source'), port)).forEach((edge) => handledEdges.add(edge.id));
        const match = byName(port.direction === 'in' ? fmuInputs : fmuOutputs, port.name);
        const sideways = port.direction === 'in'
            ? (byName(fmuOutputs, port.name) ? 'output' : byName(fmuParameters, port.name) ? 'parameter' : null)
            : (byName(fmuInputs, port.name) ? 'input' : byName(fmuParameters, port.name) ? 'parameter' : null);
        const direction = port.direction === 'in' ? 'in' : port.direction === 'out' ? 'out' : 'both';
        if (!match) {
            const why = sideways
                ? t(`fmuReplacement.sideways.${direction}.${sideways}`, { name: quoted(port.name) })
                : t(`fmuReplacement.noMatch.${direction}`, { name: quoted(port.name) });
            problems.push(why);
            rows.push({ kind: port.direction === 'in' ? 'in' : 'out', name: port.name, ok: false, text: why });
            continue;
        }
        if (unitDiffers(match.unit, port.unit)) {
            const why = t('fmuReplacement.unitDiffers', { name: quoted(port.name), unit: unitOf(port.unit) || t('fmuReplacement.noUnit'), fmuUnit: unitOf(match.unit) || t('fmuReplacement.noUnit') });
            problems.push(why);
            rows.push({ kind: port.direction === 'in' ? 'in' : 'out', name: port.name, ok: false, text: why });
            continue;
        }
        if (unitOf(port.unit) && !unitOf(match.unit)) unitsUnsaid.push(port.name);
        if (port.direction === 'in') {
            matchedInputs.add(match.name);
            const setting = boundary.filter((edge) => isPortState(endpointOf(edge, 'target'), port) && !insideNodeIds.has(endpointOf(edge, 'source').nodeId));
            const reading = boundary.filter((edge) => isPortState(endpointOf(edge, 'source'), port) && !insideNodeIds.has(endpointOf(edge, 'target').nodeId));
            reading.forEach((edge) => {
                handledEdges.add(edge.id);
                problems.push(t('fmuReplacement.readsInPort', { edge: edgeName(edge), name: quoted(port.name) }));
            });
            let text;
            let ok = true;
            if (setting.length > 1) {
                ok = false;
                text = t('fmuReplacement.setByMany', { name: quoted(port.name), count: String(setting.length), edges: joinList(setting.map(edgeName)) });
                problems.push(text);
            } else if (setting.length === 1) {
                const [edge] = setting;
                handledEdges.add(edge.id);
                const source = copiesState(edge);
                if (!source) {
                    ok = false;
                    text = t('fmuReplacement.throughEquation', { name: quoted(port.name), edge: edgeName(edge) });
                    problems.push(text);
                } else {
                    const node = (document.nodes ?? []).find((candidate) => candidate.id === source.nodeId);
                    const state = node?.states?.find((candidate) => candidate.id === source.stateId);
                    inputBindings.push(fmuInputBinding(match.key, source));
                    removedEdgeIds.push(edge.id);
                    text = t('fmuReplacement.row.inReading', { port: `${port.name}${unitText(port.unit)}`, input: match.name, source: `${node?.name ?? 'a node'}.${state?.symbol ?? 'a state'}` });
                }
            } else {
                const values = { port: `${port.name}${unitText(port.unit)}`, input: match.name, start: Number.isFinite(match.start) ? `${match.start}${unitText(match.unit)}` : '' };
                text = t(values.start ? 'fmuReplacement.row.inNothingStart' : 'fmuReplacement.row.inNothing', values);
            }
            rows.push({ kind: 'in', name: port.name, ok, text });
            continue;
        }
        matchedOutputs.add(match.name);
        const setting = boundary.filter((edge) => isPortState(endpointOf(edge, 'target'), port) && !insideNodeIds.has(endpointOf(edge, 'source').nodeId));
        setting.forEach((edge) => {
            handledEdges.add(edge.id);
            problems.push(t('fmuReplacement.setsOutput', { edge: edgeName(edge), name: quoted(port.name) }));
        });
        const readers = boundary.filter((edge) => isPortState(endpointOf(edge, 'source'), port) && !insideNodeIds.has(endpointOf(edge, 'target').nodeId));
        readers.forEach((edge) => handledEdges.add(edge.id));
        outputMoves.push({ port, key: match.key });
        if (port.direction !== 'out') notes.push(t('fmuReplacement.bothWays', { name: quoted(port.name) }));
        rows.push({
            kind: 'out', name: port.name, ok: !setting.length,
            text: readers.length ? t('fmuReplacement.row.outRead', { port: `${port.name}${unitText(port.unit)}`, output: match.name, edges: joinList(readers.map(edgeName)) }) : t('fmuReplacement.row.out', { port: `${port.name}${unitText(port.unit)}`, output: match.name })
        });
    }

    // A relationship between the instance and the rest of the model that is not at one of its ports would be lost.
    for (const edge of boundary) {
        if (handledEdges.has(edge.id)) continue;
        problems.push(t('fmuReplacement.notAPort', { edge: edgeName(edge), instance: record.name }));
    }
    // So would an edge group or a read of an inside state that is not an out port, from a node or relationship outside.
    for (const group of document.edgeGroups ?? []) {
        const members_ = group.memberNodeIds ?? [];
        if (members_.some((id) => insideNodeIds.has(id)) && !members_.every((id) => insideNodeIds.has(id))) {
            problems.push(t('fmuReplacement.edgeGroup', { group: quoted(group.name ?? t('fmuReplacement.anEdgeGroup')), instance: record.name }));
        }
    }
    const outPortStates = new Set(outputMoves.map(({ port }) => `${port.nodeId}:${port.stateId}`));
    const outsideHolders = [
        ...(document.nodes ?? []).filter((node) => !node.deleted && !insideNodeIds.has(node.id)),
        ...(document.edges ?? []).filter((edge) => !edge.deleted && !insideEdgeIds.has(edge.id) && !handledEdges.has(edge.id) && !boundary.includes(edge))
    ];
    for (const holder of outsideHolders) {
        const stray = referencesTo(holder, insideNodeIds).find((reference) => !outPortStates.has(`${reference.nodeId}:${reference.stateId}`));
        if (stray) problems.push(t('fmuReplacement.strayRead', { holder: quoted(holder.name ?? t('fmuReplacement.somethingOutside')), instance: record.name }));
    }

    if (unitsUnsaid.length) notes.push(t('fmuReplacement.unitsUnsaid', { names: joinList(unitsUnsaid.map(quoted)) }));
    for (const port of fmuInputs) if (!matchedInputs.has(port.name)) notes.push(t('fmuReplacement.unmatchedInput', { name: quoted(port.name) }));
    for (const port of fmuOutputs) if (!matchedOutputs.has(port.name)) notes.push(t('fmuReplacement.unmatchedOutput', { name: quoted(port.name) }));

    // Exposed parameters: carried to the FMU parameter of the same symbol (the export names an exposed parameter by its symbol), or
    // of the same name.
    const parameterBindings = [];
    for (const parameter of instanceParameters(document, subsystemId)) {
        const match = byName(fmuParameters, parameter.symbol) ?? byName(fmuParameters, parameter.name);
        const shown = parameter.boundTo != null ? t('fmuReplacement.readingShared', { name: sharedName(document, parameter.boundTo) }) : `${parameter.value}${unitText(parameter.unit)}`;
        if (!match) {
            const text = t('fmuReplacement.parameterNoMatch', { name: parameter.name, symbol: parameter.symbol, shown });
            notes.push(text);
            rows.push({ kind: 'parameter', name: parameter.symbol, ok: false, text });
            continue;
        }
        if (unitDiffers(match.unit, parameter.unit)) {
            const text = t('fmuReplacement.parameterUnit', { name: parameter.name, symbol: parameter.symbol, unit: unitOf(parameter.unit) || t('fmuReplacement.noUnit'), fmuUnit: unitOf(match.unit) || t('fmuReplacement.noUnit') });
            notes.push(text);
            rows.push({ kind: 'parameter', name: parameter.symbol, ok: false, text });
            continue;
        }
        parameterBindings.push(parameter.boundTo != null
            ? { key: match.key, kind: 'parameter', sharedParameterId: parameter.boundTo }
            : { key: match.key, kind: 'value', value: parameter.value });
        rows.push({ kind: 'parameter', name: parameter.symbol, ok: true, text: t('fmuReplacement.row.parameter', { symbol: parameter.symbol, shown, fmuName: match.name }) });
    }
    return result({ record, members, inputBindings, parameterBindings, outputMoves, removedEdgeIds, insideNodeIds, insideEdgeIds });
}

// The document with every member of a relationship array at the instance's nodes detached, a relationship of its own
// (docs/relationshipArrays.md): those inside go with the instance, and those crossing its boundary are moved at its ports, or named
// as what would be lost, as any relationship there is.
function withMembersAtInstance(document, subsystemId) {
    if (!(document.relationshipArrays ?? []).length || !(document.subsystems ?? []).some((subsystem) => subsystem.id === subsystemId)) return document;
    return detachMembersTouching(document, subsystemMembers(document, subsystemId).nodes.map((node) => node.id));
}

function sharedName(document, id) {
    const shared = (document.sharedParameters ?? []).find((candidate) => candidate.id === id);
    return shared ? `${shared.name ?? shared.symbol} (${shared.symbol})` : t('fmuReplacement.sharedGone');
}

// Walks from an expanded nested subsystem up to its outermost owning instance and back down through definition documents.
// Returns `{ targetDoc, targetSubsystemId, layers, linked }` for a subsystem inside another instance, or null for a top-level one.
function nestedInstanceChain(document, subsystemId) {
    const subsystems = document.subsystems ?? [];
    const record = subsystems.find((subsystem) => subsystem.id === subsystemId && !subsystem.deleted);
    if (!record) return null;
    const ancestry = [record];
    for (let parent = subsystems.find((item) => item.id === record.parentSubsystemId); parent; parent = subsystems.find((item) => item.id === parent.parentSubsystemId)) {
        ancestry.unshift(parent);
    }
    const rootIndex = ancestry.findIndex((item) => item.definitionId != null);
    if (rootIndex < 0 || rootIndex === ancestry.length - 1) return null;
    const path = ancestry.slice(rootIndex);
    let containerDoc = document;
    let currentInstance = path[0];
    const layers = [];
    for (let index = 1; index < path.length; index += 1) {
        const def = (containerDoc.subsystemDefinitions ?? []).find((item) => item.id === currentInstance.definitionId);
        if (!def?.document) return null;
        if (def.link && !def.link.editing) return { linked: true, name: record.name };
        const childInExpanded = path[index];
        if (childInExpanded.definitionKey == null) return null;
        const childInDef = (def.document.subsystems ?? []).find((item) => item.id === childInExpanded.definitionKey);
        if (!childInDef) return null;
        layers.push({ containerDoc, instanceId: currentInstance.id, definitionId: def.id, targetKey: childInDef.id });
        containerDoc = def.document;
        currentInstance = childInDef;
    }
    return { targetDoc: containerDoc, targetSubsystemId: currentInstance.id, layers, linked: false };
}

// What replacing a subsystem nested inside an instance reaches beyond it: the replacement edits the component's definition, so every
// instance of the outermost component holding it changes. `{ name, instances }` (that instance's name, how many share its definition)
// when more than one does, else null.
export function nestedReplacementReach(document, subsystemId) {
    const chain = nestedInstanceChain(document, subsystemId);
    if (!chain || chain.linked || !chain.layers.length) return null;
    const outer = chain.layers[0].instanceId;
    const instances = instanceCount(document, outer);
    if (instances < 2) return null;
    return { name: (document.subsystems ?? []).find((item) => item.id === outer)?.name ?? '', instances };
}

// The component definition behind `subsystemId`, including when it is nested inside an enclosing instance's definition document.
export function nestedDefinitionOf(document, subsystemId) {
    const record = (document?.subsystems ?? []).find((item) => item.id === subsystemId && !item.deleted);
    if (!record) return null;
    if (record.definitionId != null) {
        return (document.subsystemDefinitions ?? []).find((item) => item.id === record.definitionId) ?? null;
    }
    const chain = nestedInstanceChain(document, subsystemId);
    if (!chain || chain.linked) return null;
    const target = (chain.targetDoc.subsystems ?? []).find((item) => item.id === chain.targetSubsystemId);
    if (target?.definitionId == null) return null;
    return (chain.targetDoc.subsystemDefinitions ?? []).find((item) => item.id === target.definitionId) ?? null;
}

// Every { nodeId, stateId } an entity refers to (equation bindings, an FMU's or program's bindings, endpoints), at nodes in `nodeIds`.
function referencesTo(value, nodeIds, found = []) {
    if (Array.isArray(value)) value.forEach((item) => referencesTo(item, nodeIds, found));
    else if (value && typeof value === 'object') {
        if (value.nodeId !== undefined && nodeIds.has(Number(value.nodeId))) found.push({ nodeId: Number(value.nodeId), stateId: value.stateId ?? null });
        for (const child of Object.values(value)) if (child && typeof child === 'object') referencesTo(child, nodeIds, found);
    }
    return found;
}

// Points every reference to (fromNodeId, fromStateId) in `value` at (toNodeId, toStateId). Mutates.
function moveReferences(value, from, to) {
    if (Array.isArray(value)) value.forEach((item) => moveReferences(item, from, to));
    else if (value && typeof value === 'object') {
        if (Number(value.nodeId) === from.nodeId && value.stateId === from.stateId) {
            value.nodeId = to.nodeId;
            value.stateId = to.stateId;
        }
        for (const child of Object.values(value)) if (child && typeof child === 'object') moveReferences(child, from, to);
    }
}

// The instance replaced by the FMU node, as one new document: `{ document, nodeId }`. `fmuPorts` and `guid`/`version` name the FMU
// (installed in the library); `newId` gives fresh ids (by default after the document's own). Throws, with the reasons, when the plan
// has problems. The node takes the instance's name and place, so the model reads as before.
export function replaceInstanceWithFmu(document_, subsystemId, { fmuPorts, guid, version, newId = null }) {
    const document = withMembersAtInstance(document_, subsystemId);
    const outcome = fmuReplacementPlan(document, subsystemId, fmuPorts);
    if (!outcome.ok) throw new Error(outcome.problems.join(' '));
    if (outcome.plan.nestedChain) {
        const { targetDoc, targetSubsystemId, layers } = outcome.plan.nestedChain;
        const inner = replaceInstanceWithFmu(targetDoc, targetSubsystemId, { fmuPorts, guid, version });
        let currentDoc = inner.document;
        let currentNodeId = inner.nodeId;
        const allocate = newId ?? idAllocator(document);
        for (let index = layers.length - 1; index >= 0; index -= 1) {
            const layer = layers[index];
            currentDoc = refreshDefinition(layer.containerDoc, layer.definitionId, currentDoc, { allocateId: allocate }).document;
            const expandedNode = (currentDoc.nodes ?? []).find((node) => node.subsystemId === layer.instanceId && node.definitionKey === currentNodeId && node.implementation?.kind === 'fmi')
                ?? (currentDoc.nodes ?? []).find((node) => node.definitionKey === currentNodeId && node.implementation?.kind === 'fmi');
            if (expandedNode) currentNodeId = expandedNode.id;
        }
        return { document: currentDoc, nodeId: currentNodeId };
    }
    const { record, members, inputBindings, parameterBindings, outputMoves, removedEdgeIds, insideNodeIds, insideEdgeIds } = outcome.plan;
    const next = clone(document);
    const allocate = newId ?? idAllocator(next);
    // A placeholder for a component that asked for Model Exchange runs its FMU so (docs/proposals/modelExchange.md, stage 3); an FMU
    // offering only Model Exchange runs it anyway; anything else as a new FMU node does.
    const instance = (document.subsystems ?? []).find((subsystem) => subsystem.id === subsystemId);
    const origin = (document.subsystemDefinitions ?? []).find((definition) => definition.id === instance?.definitionId)?.sspOrigin;
    const fmuInterface = origin?.kind === 'placeholder' && origin.implementation === 'ModelExchange' ? 'modelExchange' : null;
    const built = fmiNodeFromPorts({ name: record.name, states: [] }, { guid, version, ports: fmuPorts, newId: allocate, fmuInterface });
    const nodeId = allocate();
    // Its rows in the FMU's own order, each reading what the instance's connection or parameter gave it; the rest read nothing (the
    // FMU's own start), which the file leaves out.
    const given = new Map([...inputBindings, ...parameterBindings].map((binding) => [binding.key, binding]));
    built.implementation.bindings = fmuInputRows(fmuPorts.inputs, []).map((row) => given.get(row.key)).filter(Boolean);
    const node = {
        id: nodeId, name: record.name, position: [...(record.position ?? [0, 0, 0])], states: built.states, sourceTerms: [],
        implementation: built.implementation,
        ...(record.parentSubsystemId != null ? { subsystemId: record.parentSubsystemId } : {})
    };
    const removedSubsystems = members.subsystemIds;
    // Its own shared parameters (its exposed parameters' copies, and those used only inside it) go with it.
    const ownShared = new Set(members.sharedParameters.map((shared) => shared.id));
    const removedEdges = new Set([...insideEdgeIds, ...removedEdgeIds]);
    next.nodes = [...(next.nodes ?? []).filter((item) => !insideNodeIds.has(item.id)), node];
    next.edges = (next.edges ?? []).filter((edge) => !removedEdges.has(edge.id));
    next.subsystems = (next.subsystems ?? []).filter((subsystem) => !removedSubsystems.has(subsystem.id));
    next.edgeGroups = (next.edgeGroups ?? []).filter((group) => !(group.memberNodeIds?.length && group.memberNodeIds.every((id) => insideNodeIds.has(id))));
    if (next.sharedParameters) next.sharedParameters = next.sharedParameters.filter((shared) => !ownShared.has(shared.id));
    const used = new Set(next.subsystems.map((subsystem) => subsystem.definitionId).filter((id) => id != null));
    if (next.subsystemDefinitions) next.subsystemDefinitions = next.subsystemDefinitions.filter((definition) => used.has(definition.id));
    // What read an out port reads the FMU's output of the same name.
    const outsideNodes = next.nodes.filter((item) => item !== node);
    for (const { port, key } of outputMoves) {
        const stateId = built.implementation.outputs.find((output) => output.key === key)?.stateId;
        moveReferences([next.edges, outsideNodes], { nodeId: port.nodeId, stateId: port.stateId }, { nodeId, stateId });
    }
    // Its nodes leave the model's arrays (holes, as deleting them leaves).
    return { document: withoutArrayNodes(next, insideNodeIds), nodeId };
}

export const instanceOutputPorts = (document, subsystemId) => instancePorts(document, subsystemId).filter((item) => item.declared && item.direction !== 'in');

// The instance's run, by its out ports' names (the FMU's output names), for Compare with original once it is replaced: `{ modelName,
// times, outputs }`, or null when the samples hold none of them. `samples` are a run's (state values by stateId, project ids).
export function instanceRunByPortName(document, subsystemId, samples, modelName) {
    if (!samples?.length) return null;
    const outputs = {};
    for (const port of instanceOutputPorts(document, subsystemId)) {
        const values = samples.map((sample) => sample.states.find((state) => state.stateId === port.stateId)?.value);
        if (values.every((value) => Number.isFinite(value))) outputs[port.name] = values;
    }
    return Object.keys(outputs).length ? { modelName, times: samples.map((sample) => sample.time), outputs } : null;
}
