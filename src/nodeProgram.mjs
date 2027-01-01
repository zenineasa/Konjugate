/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// A node's own program (its `implementation`, see docs/projectSchema.md) as the canvas edits it: a Python or C++
// computational-node provider, or an installed FMU, reading inputs (any node's states, shared parameters) under keys
// and writing outputs (this node's states) under keys. Pure functions of their arguments.

import { modelHasResetCrossings, modelHasResets, resetCrossingsRequirement, resetsRequirement } from './resets.mjs';
import { equalityToleranceRequirement, modelHasOwnTolerances } from './equalityTolerance.mjs';
import { fittedPartsRequirement, modelUsesFittedParts } from './fittedParts.mjs';
import { distinctPartName } from './boxPorts.mjs';
import { currentLanguage, englishText, formatDate, formatList, joinList, t } from './i18n.mjs';
import { modelSolvesRings, programSettlesUpdates, solvedSettlingRingsRequirement } from './ratesAndUpdates.mjs';

export const nodeProgramKeyPattern = /^[a-z][A-Za-z0-9]*$/;

// What an input may read, each as { value, label, binding } where `value` is the dropdown's text: this node's states,
// every other node's states (read from the step's synchronisation snapshot), and every shared parameter.
// Each candidate also says its unit and its group, by whose it is: "This node", another node's name, or "Shared parameters" (the
// Connect to… picker, docs/proposals/fmuImportWorkflow.md stage 5, which shows the unit after the label; the code editor's Ports shows
// units in a column of their own, so the label carries none).
export function nodeProgramInputCandidates(node, nodes, sharedParameters) {
    const candidates = [];
    for (const state of node.states ?? []) {
        candidates.push({ value: `state:${node.id}:${state.id}`, label: `this.${state.symbol}`, unit: state.unit ?? '', group: t('nodeProgram.group.thisNode'), binding: { kind: 'state', stateId: state.id } });
    }
    for (const other of nodes) {
        // A switched-off node's states are not offered: the engine refuses a program reading one (providerBindingStateDisabled).
        if (other.id === node.id || other.enabled === false) continue;
        const name = other.title ?? other.name;
        for (const state of other.states ?? []) {
            candidates.push({ value: `state:${other.id}:${state.id}`, label: `${name}.${state.symbol}`, unit: state.unit ?? '', group: name, binding: { kind: 'state', nodeId: other.id, stateId: state.id } });
        }
    }
    for (const shared of sharedParameters) {
        candidates.push({ value: `shared:${shared.id}`, label: t('nodeProgram.sharedLabel', { name: shared.name, symbol: shared.symbol }), unit: shared.unit ?? '', group: t('nodeProgram.group.shared'), binding: { kind: 'parameter', sharedParameterId: shared.id } });
    }
    return candidates;
}

// Plain-text description of a binding's optional `transform` (docs/proposals/ssp.md, stage 2) for the FMU card's bound input row,
// e.g. "Transform: × 1000 (m → mm)" or "mapped: 1→10, 2→20". Null when the binding has no transform.
export function fmuBindingTransformNote(binding, port, sourceUnit = '') {
    if (!bindingHasTransform(binding)) return null;
    const { transform } = binding;
    if (Array.isArray(transform.map) && transform.map.length) {
        const shown = transform.map.slice(0, 5).map(([from, to]) => `${from}→${to}`).join(', ');
        const entries = transform.map.length > 5 ? `${shown}, …` : shown;
        return t('nodeProgram.connection.mapped', { entries });
    }
    const factor = Number.isFinite(transform.factor) ? Number(transform.factor.toPrecision(12)) : 1;
    const offset = Number.isFinite(transform.offset) ? Number(transform.offset.toPrecision(12)) : 0;
    let expr;
    if (factor === 1 && offset > 0) expr = `+ ${offset}`;
    else if (factor === 1 && offset < 0) expr = `− ${Math.abs(offset)}`;
    else if (offset === 0) expr = `× ${factor}`;
    else if (offset > 0) expr = `× ${factor} + ${offset}`;
    else expr = `× ${factor} − ${Math.abs(offset)}`;
    if (sourceUnit && port?.unit && sourceUnit !== port.unit) {
        return t('nodeProgram.connection.transformUnits', { transform: expr, from: sourceUnit, to: port.unit });
    }
    return t('nodeProgram.connection.transform', { transform: expr });
}

// What an FMU's input row says of what it reads (stage 5): a transform applied to the value (SSP stage 2), a unit that differs
// from the input's own (warned when not converted), and, when it reads another node's state, when it reads it: at the start of
// each step, so one step late.
export function fmuConnectionNotes(binding, port, node, nodes, sharedParameters = []) {
    if (binding?.kind === 'parameter') {
        const shared = (sharedParameters ?? []).find((candidate) => candidate.id === binding.sharedParameterId);
        const transformNote = fmuBindingTransformNote(binding, port, shared?.unit ?? '');
        return transformNote ? [transformNote] : [];
    }
    if (binding?.kind !== 'state' || binding.stateId === null || binding.stateId === undefined) return [];
    const owner = binding.nodeId === undefined || binding.nodeId === null ? node : nodes.find((candidate) => candidate.id === binding.nodeId);
    const state = owner?.states?.find((candidate) => candidate.id === binding.stateId);
    if (!state) return [];
    const notes = [];
    const name = owner === node ? `this.${state.symbol}` : `${owner.title ?? owner.name}.${state.symbol}`;
    const unit = state.unit ?? '';
    const transformNote = fmuBindingTransformNote(binding, port, unit);
    if (transformNote) {
        notes.push(transformNote);
    } else if (port?.unit && unit !== port.unit) {
        notes.push(unit ? t('nodeProgram.connection.otherUnit', { name, unit, portUnit: port.unit }) : t('nodeProgram.connection.noUnit', { name, portUnit: port.unit }));
    }
    if (owner !== node) notes.push(t('nodeProgram.connection.stepLate'));
    return notes;
}

// The dropdown value of an input binding, '' when it reads nothing yet.
export function nodeProgramInputValue(binding, node) {
    if (binding?.kind === 'parameter' && binding.sharedParameterId !== undefined) return `shared:${binding.sharedParameterId}`;
    if (binding?.kind === 'state' && binding.stateId !== undefined && binding.stateId !== null) return `state:${binding.nodeId ?? node.id}:${binding.stateId}`;
    return '';
}

// What a binding reading a switched-off node's state says, in plain words; null when it reads none.
function switchedOffSourceProblem(binding, nodes) {
    if (binding?.kind !== 'state' || binding.nodeId === undefined || binding.nodeId === null) return null;
    const source = nodes.find((candidate) => candidate.id === binding.nodeId);
    return source?.enabled === false ? t('nodeProgram.error.switchedOff', { name: source.title ?? source.name }) : null;
}

// Why the program cannot run as written, as { inputs: [errors per row], outputs: [errors per row], errors: [general] }.
export function nodeProgramErrors(implementation, node, nodes, sharedParameters) {
    const result = { inputs: [], outputs: [], errors: [] };
    if (!implementation) return result;
    const known = new Set(nodeProgramInputCandidates(node, nodes, sharedParameters).map((candidate) => candidate.value));
    const keyErrors = (key, seen, what) => {
        if (!nodeProgramKeyPattern.test(key ?? '')) return [t(`nodeProgram.error.invalidKey.${what}`, { key: key ?? '' })];
        if (seen.has(key)) return [t(`nodeProgram.error.twoCalled.${what}`, { key })];
        seen.add(key);
        return [];
    };
    const inputKeys = new Set();
    const isFmu = implementation.kind === 'fmi';
    for (const binding of implementation.bindings ?? []) {
        const errors = keyErrors(binding.key, inputKeys, 'input');
        const value = nodeProgramInputValue(binding, node);
        // An FMU's input or parameter that reads nothing keeps the FMU's own start value; one given a value keeps that.
        if (isFmu && binding?.kind === 'value') {
            if (!Number.isFinite(binding.value)) errors.push(t('nodeProgram.error.giveNumber'));
        } else if (!value) {
            if (!isFmu) errors.push(t('nodeProgram.error.chooseReads'));
        }
        if (value && !known.has(value)) errors.push(switchedOffSourceProblem(binding, nodes) ?? t('nodeProgram.error.readGone'));
        result.inputs.push(errors);
    }
    const outputKeys = new Set();
    const ownStates = new Set((node.states ?? []).map((state) => state.id));
    for (const output of implementation.outputs ?? []) {
        const errors = keyErrors(output.key, outputKeys, 'output');
        if (!ownStates.has(output.stateId)) errors.push(t('nodeProgram.error.chooseState'));
        result.outputs.push(errors);
    }
    // A plugin program's outputs are its ports, which its card says it is waiting for; it needs only to be chosen.
    if (implementation.kind === 'plugin') {
        if (!(implementation.pluginId && implementation.providerId)) result.errors.push(t('nodeProgram.error.choosePlugin'));
    } else if (!(implementation.outputs ?? []).length) result.errors.push(t('nodeProgram.error.addOutput'));
    if (implementation.kind === 'fmi' && !(implementation.fmuId && implementation.fmuVersion)) result.errors.push(t('nodeProgram.error.chooseFmu'));
    return result;
}

// A key not yet used among `items`, from `base` (base, base2, base3, ...).
export function freeKey(items, base) {
    const taken = new Set(items.map((item) => item.key));
    if (!taken.has(base)) return base;
    for (let index = 2; ; index += 1) if (!taken.has(`${base}${index}`)) return `${base}${index}`;
}

// An installed FMU wired into a node: one input per FMU input or parameter and one output per FMU output, each under
// the FMU's own key, keeping whatever the node's earlier wiring read and wrote under the same keys. Every FMU output
// sets its state's value (the FMU reports values, not rates).
export function fmiImplementation(guid, version, ports, previous = null) {
    const bindings = new Map((previous?.bindings ?? []).map((binding) => [binding.key, binding]));
    const outputs = new Map((previous?.outputs ?? []).map((output) => [output.key, output]));
    return {
        kind: 'fmi', fmuId: guid, fmuVersion: version,
        bindings: ports.inputs.map(({ key }) => {
            const earlier = bindings.get(key);
            return earlier ? { ...earlier, key } : { key, kind: 'state', stateId: null };
        }),
        outputs: ports.outputs.map(({ key }) => ({ key, stateId: outputs.get(key)?.stateId ?? null, setsValue: true }))
    };
}

// The rows of an FMU node's card, one per input or parameter in the FMU's own order, each with its binding found by key (or reading
// nothing, the FMU's own start, when the file left it out: implementationForFile), then any binding the FMU has no port for. The
// card draws and writes each row by its key, never by its place in `bindings`, whose order follows the file and the connections
// made (a drag appends). `index` is the binding's place in `bindings` (-1 when it has none), for its row's errors only.
export function fmuInputRows(portInputs, bindings) {
    const list = bindings ?? [];
    const used = new Set();
    const rows = (portInputs ?? []).map((port) => {
        const index = list.findIndex((binding, at) => binding?.key === port.key && !used.has(at));
        if (index >= 0) used.add(index);
        return { key: port.key, binding: index >= 0 ? list[index] : { key: port.key, kind: 'state', stateId: null }, index };
    });
    list.forEach((binding, index) => { if (!used.has(index)) rows.push({ key: binding?.key, binding, index }); });
    return rows;
}

const floatTypes = new Set(['Real', 'Float64', 'Float32']);

const listOf = formatList;

// What the person wiring an FMU should know about how it runs here, as short sentences under the FMU's name: which of
// its binaries runs, the parameters it fixes when the run starts, the ports that are not real numbers and how they are
// converted, and what is not wired at all. ports is what describeInstalledFmuPorts returns (src/fmuDescription.mjs).
export function fmuPortNotes(ports) {
    const notes = [];
    if (ports.binary) notes.push(ports.binary);
    const inputs = ports.inputs ?? [];
    const outputs = ports.outputs ?? [];
    const fixed = inputs.filter((port) => port.causality === 'parameter' && port.variability !== 'tunable').map((port) => port.name);
    if (fixed.length) notes.push(t('nodeProgram.ports.fixed', { names: listOf(fixed) }));
    const whole = inputs.filter((port) => port.type && !floatTypes.has(port.type) && port.type !== 'Boolean').map((port) => `${port.name} (${port.type})`);
    if (whole.length) notes.push(t('nodeProgram.ports.whole', { names: listOf(whole) }));
    const flags = inputs.filter((port) => port.type === 'Boolean').map((port) => port.name);
    if (flags.length) notes.push(t('nodeProgram.ports.flags', { names: listOf(flags) }));
    const read = outputs.filter((port) => port.type && !floatTypes.has(port.type));
    if (read.length) {
        notes.push(t(read.some((port) => port.type === 'Boolean') ? 'nodeProgram.ports.readBooleans' : 'nodeProgram.ports.read', { names: listOf(read.map((port) => `${port.name} (${port.type})`)) }));
    }
    const notExposed = (ports.notExposed ?? []).map((variable) => `${variable.name} (${variable.type})`);
    if (notExposed.length) notes.push(t('nodeProgram.ports.notWired', { names: listOf(notExposed) }));
    return notes;
}

// ---- An FMU's start values (docs/proposals/fmuImportWorkflow.md, stage 2) -------------------------------------------------
// An FMU's input or parameter with no binding keeps the FMU's own start value, and one bound as `{ key, kind: "value", value }`
// is set to that value once, when the run starts (engine/src/fmuResolution.cpp). A file that relies on either says so with this entry in
// its `requires`, so a Konjugate from before refuses it by name rather than running it differently.
export const fmuStartValuesRequirement = 'fmuStartValues';
// A project that keeps an FMU's archive in its file (container version 2, src/projectFile.mjs) says so too (stage 8).
export const fmuAttachmentsRequirement = 'fmuAttachments';
// A binding carrying a `transform` ({ factor, offset } or { map: [[from, to], …] }, docs/proposals/ssp.md, stage 2) changes
// numbers an older Konjugate would ignore, so a file holding one says so in `requires`.
export const bindingTransformsRequirement = 'bindingTransforms';
// The largest FMU archive kept in a project by default: a larger one is linked to the library instead, which its card can change.
export const fmuKeepLimitBytes = 16 * 1024 * 1024;

// Whether an FMU binding carries a connection transformation (unit conversion, linear scaling, or mapping).
export function bindingHasTransform(binding) {
    return Boolean(binding?.transform && typeof binding.transform === 'object' && !Array.isArray(binding.transform));
}

// Whether any live FMU node in `nodes` has a binding with a `transform`.
export function modelHasBindingTransforms(nodes) {
    return (nodes ?? []).some((node) => !node?.deleted && node?.implementation?.kind === 'fmi' && (node.implementation.bindings ?? []).some(bindingHasTransform));
}

// Whether a node's FMU is kept in the project's file (its archive, by fmuSha256), rather than linked to the library.
export function fmuKeptInProject(implementation) {
    return implementation?.kind === 'fmi' && typeof implementation.fmuSha256 === 'string' && !implementation.fmuLink;
}

// Whether a binding of an FMU node reads something: a state, a shared parameter or a value of its own.
function fmuBindingTargeted(binding) {
    if (binding?.kind === 'value') return true;
    if (binding?.kind === 'parameter') return binding.sharedParameterId !== undefined && binding.sharedParameterId !== null;
    if (binding?.kind === 'state') return binding.stateId !== undefined && binding.stateId !== null;
    return false;
}

// Whether a node's FMU takes any start value of its own or any value given in the file. `ports`, the FMU's ports when known
// (describeInstalledFmuPorts), also counts an input or parameter with no binding at all, as a file leaves one that reads nothing
// (implementationForFile): it keeps the FMU's start value too.
export function fmuUsesStartValues(implementation, ports = null) {
    if (implementation?.kind !== 'fmi') return false;
    const bindings = implementation.bindings ?? [];
    if (bindings.some((binding) => binding?.kind === 'value' || !fmuBindingTargeted(binding))) return true;
    const bound = new Set(bindings.map((binding) => binding?.key));
    return (ports?.inputs ?? []).some((port) => !bound.has(port.key));
}

// An implementation as the file keeps it: an FMU's inputs that read nothing are left out (they keep the FMU's start value).
export function implementationForFile(implementation) {
    if (implementation?.kind !== 'fmi' || !Array.isArray(implementation.bindings)) return implementation;
    if (implementation.bindings.every(fmuBindingTargeted)) return implementation;
    return { ...implementation, bindings: implementation.bindings.filter(fmuBindingTargeted) };
}

// A node program whose values settle within the step (`implementation.updates: "settle"`, docs/proposals/updateTiming.md, change 1)
// gives other numbers on an engine that does not know it, so a file holding one says so; the engine itself knows the name.
export const settlingNodeProgramsRequirement = 'settlingNodePrograms';

// The document's `requires`, from what it required when it was opened (`previous`) and its nodes now: `fmuStartValues` while
// a node's FMU takes a start value or a given value. A file opened with it keeps it while it still has an FMU node, since a
// binding it left out is not known here without the FMU's ports. `settlingNodePrograms` while a node's program settles an Update;
// `resets` while a node or one of `edges` has a reset (docs/proposals/resetAtEvent.md), and `resetCrossings` while one's condition holds a crossing;
// `equalityTolerance` while an = or ≠ has a tolerance of its own (docs/proposals/equalityTolerance.md); `fittedParts` while a part is in
// use as its fitted version (docs/proposals/fittedParts.md); `fmiModelExchange` while a node runs its FMU in Model Exchange; `solvedSettlingRings`
// while a node or one of `subsystems` solves its rings of settling Updates at once (docs/proposals/algebraicConstraints.md, Settled Updates
// solved by Newton), a subsystem alone saying it enough.
export function documentRequires(previous, nodes, portsFor = () => null, edges = [], subsystems = []) {
    const others = (previous ?? []).filter((entry) => entry !== fmuStartValuesRequirement && entry !== fmuAttachmentsRequirement && entry !== bindingTransformsRequirement && entry !== settlingNodeProgramsRequirement
        && entry !== resetsRequirement && entry !== resetCrossingsRequirement && entry !== equalityToleranceRequirement && entry !== fittedPartsRequirement
        && entry !== fmiModelExchangeRequirement && entry !== solvedSettlingRingsRequirement);
    const settling = (nodes ?? []).some((node) => !node?.deleted && programSettlesUpdates(node));
    const fmuNodes = (nodes ?? []).filter((node) => node?.implementation?.kind === 'fmi');
    const needed = fmuNodes.some((node) => fmuUsesStartValues(node.implementation, portsFor(node.implementation)))
        || ((previous ?? []).includes(fmuStartValuesRequirement) && fmuNodes.length > 0);
    const kept = fmuNodes.some((node) => fmuKeptInProject(node.implementation));
    const transformed = modelHasBindingTransforms(nodes);
    return [...others, ...(needed ? [fmuStartValuesRequirement] : []), ...(kept ? [fmuAttachmentsRequirement] : []), ...(transformed ? [bindingTransformsRequirement] : []), ...(settling ? [settlingNodeProgramsRequirement] : []),
        ...(modelHasResets(nodes, edges) ? [resetsRequirement, ...(modelHasResetCrossings(nodes, edges) ? [resetCrossingsRequirement] : [])] : []),
        ...(modelHasOwnTolerances(nodes, edges) ? [equalityToleranceRequirement] : []),
        ...(modelUsesFittedParts(nodes, edges) ? [fittedPartsRequirement] : []),
        ...(fmuNodes.some((node) => !node.deleted && fmuRunsModelExchange(node.implementation)) ? [fmiModelExchangeRequirement] : []),
        ...(modelSolvesRings(nodes, subsystems) ? [solvedSettlingRingsRequirement] : [])];
}

// ---- The node an FMU becomes (docs/proposals/fmuImportWorkflow.md, stage 3) -----------------------------------------------
// Choosing an FMU builds the node from it: a state for every output, named by the FMU's variable, with its unit and its start
// value, each set by the FMU; every input and parameter listed, reading nothing (so keeping the FMU's start value) unless the
// earlier wiring read something under the same key. A state that already stands for an output (it was that output's state, or
// its symbol is the output's key) is kept as the person left it. States in `removableStateIds` (the untouched state a new node
// starts with) go, and are never taken for an output. `newId()` gives an id for each new state, and `makeState` its shape (the
// canvas keeps a state's name as `label`, with the value text it shows). Returns
// { states, implementation, name } -- name the FMU's model name when the node still has a new node's name, else its own.
// A new node is named in the app's language ("Neuer Knoten" in German), and kept so in the project; one made in English, or before
// default names were translated, is "New node", so a new node's name is either.
export const newNodeName = () => t('cards.node.defaultName');
export const isNewNodeName = (name) => name === newNodeName() || name === englishText('cards.node.defaultName');

// Each output port's state: the one the node's earlier wiring wrote under the port's key, else a state of the port's key as its symbol, else
// a new state named after the port. The untouched state a new node starts with (`removableStateIds`) is never taken for an output, even
// one of the same symbol (Dahlquist's x): the output's state starts where the program starts it. An FMU's output sets its state's value;
// a plugin's (`namedByKey`, a port with no name named by its key) keeps whether it set the value or the rate, and a new one sets the value.
function outputStatesFor(definition, previous, portOutputs, { newId, removableStateIds = [], makeState = (state) => state, namedByKey = false }) {
    const removable = new Set(removableStateIds);
    const states = (definition.states ?? []).filter((state) => !removable.has(state.id));
    const previousOutput = new Map((previous?.outputs ?? []).map((output) => [output.key, output]));
    const used = new Set();
    const symbols = new Set(states.map((state) => state.symbol));
    const outputs = (portOutputs ?? []).map((port) => {
        const earlier = states.find((state) => state.id === previousOutput.get(port.key)?.stateId && !used.has(state.id))
            ?? states.find((state) => state.symbol === port.key && !used.has(state.id));
        let state = earlier;
        if (!state) {
            let symbol = port.key;
            for (let suffix = 2; symbols.has(symbol); suffix += 1) symbol = `${port.key}${suffix}`;
            symbols.add(symbol);
            state = makeState({ id: newId(), name: namedByKey ? port.name || port.key : port.name, symbol, initialValue: Number.isFinite(port.start) ? port.start : 0, unit: port.unit ?? '' });
            states.push(state);
        }
        used.add(state.id);
        // An output without setsValue adds to its state's rate (docs/projectSchema.md).
        const setsValue = !namedByKey || !previousOutput.has(port.key) || previousOutput.get(port.key).setsValue === true;
        return { key: port.key, stateId: state.id, ...(setsValue ? { setsValue: true } : {}) };
    });
    return { states, outputs };
}

// A plugin's node program wired into a node (docs/proposals/solverPlugins.md, recommendation 3), as an FMU is: one input per port the program
// describes for its settings, keeping what the node's earlier wiring read under the same key, and one output per output port, each a state
// of the node. `reference` is { pluginId, pluginVersion, providerId }; `settings` the node's values.
export function pluginNodeFromPorts(definition, { reference, settings, ports, newId, removableStateIds = [], makeState = (state) => state }) {
    const previous = definition.implementation?.kind === 'plugin' ? definition.implementation : null;
    const bindings = new Map((previous?.bindings ?? []).map((binding) => [binding.key, binding]));
    const { states, outputs } = outputStatesFor(definition, previous, ports.outputs, { newId, removableStateIds, makeState, namedByKey: true });
    const implementation = {
        kind: 'plugin', pluginId: reference.pluginId, pluginVersion: reference.pluginVersion, providerId: reference.providerId, providerKind: 'computationalNode',
        providerApiVersion: 1,
        ...(settings && Object.keys(settings).length ? { settings } : {}),
        bindings: (ports.inputs ?? []).map(({ key }) => {
            const earlier = bindings.get(key);
            return earlier ? { ...earlier, key } : { key, kind: 'state', stateId: null };
        }),
        outputs,
        ...(previous?.updates ? { updates: previous.updates } : {}),
        // The part's fitted version and the runs it was fitted to stay with the same program (a setting changed, its ports read again):
        // whether it still fits is its fingerprint's to say (fittedParts.mjs, fittedOutOfDate), not lost with the change.
        ...(previous?.fitted && previous.pluginId === reference.pluginId && previous.providerId === reference.providerId ? { fitted: previous.fitted } : {})
    };
    return { states, implementation };
}

// The ports a node's wiring uses that `ports` no longer has: an input that reads something, and an output that writes a state. A change of
// settings that drops one asks first, as a linked component's interface change does.
export function droppedBoundPorts(implementation, ports) {
    const inputs = new Set((ports?.inputs ?? []).map((port) => port.key));
    const outputs = new Set((ports?.outputs ?? []).map((port) => port.key));
    const reads = (binding) => binding.kind === 'value' || (binding.kind === 'parameter' ? binding.sharedParameterId !== undefined && binding.sharedParameterId !== null : binding.stateId !== undefined && binding.stateId !== null);
    return [
        ...(implementation?.bindings ?? []).filter((binding) => !inputs.has(binding.key) && reads(binding)).map((binding) => binding.key),
        ...(implementation?.outputs ?? []).filter((output) => !outputs.has(output.key) && output.stateId !== undefined && output.stateId !== null).map((output) => output.key)
    ];
}

// ---- Model Exchange (docs/proposals/modelExchange.md) ------------------------------------------------------------------------
// An FMU node integrated by Konjugate rather than by the FMU says `interface: "modelExchange"` and lists `states`, one { key, stateId }
// per continuous state of the FMU: a Rate state of the node, integrated with the rest of the model. A file holding one says so in
// `requires`, so a Konjugate from before refuses it by name. A node without `interface` runs in Co-Simulation, as every file did before.
export const fmiModelExchangeRequirement = 'fmiModelExchange';

// Whether a node runs its FMU in Model Exchange.
export function fmuRunsModelExchange(implementation) {
    return implementation?.kind === 'fmi' && implementation.interface === 'modelExchange';
}

// The interface a node built from `ports` runs: the one asked for when the FMU offers it, else Co-Simulation when it offers that (the
// default for an FMU offering both), else Model Exchange.
export function fmuInterfaceFor(ports, requested = null) {
    const offered = ports?.interfaces ?? ['coSimulation'];
    if (requested && offered.includes(requested)) return requested;
    return offered.includes('coSimulation') ? 'coSimulation' : 'modelExchange';
}

// Model Exchange marks each state it had to add (`added: true` on its `states` entry). Taking the node back to Co-Simulation removes those
// states, in the same step; one the model still uses (`usedStateIds`: a relationship, a term, a port offered outside or a program reads or
// writes it) stays, and is returned in `keptStates` (with the removed ones in `removedStates`) for the step to say so. A state the person
// made, or one an output writes, is never removed.
export function fmiNodeFromPorts(definition, { guid, version, ports, newId, removableStateIds = [], makeState = (state) => state, takenNames = [], fmuInterface = null, usedStateIds = [] }) {
    const previous = definition.implementation?.kind === 'fmi' ? definition.implementation : null;
    const implementation = fmiImplementation(guid, version, ports, previous);
    // The interface: the one asked for, else the one the node ran before, when the FMU offers it.
    const chosenInterface = fmuInterfaceFor(ports, fmuInterface ?? previous?.interface ?? null);
    // The fitted version stays with the same FMU, a newer version of it included (its fingerprint then says it is out of date).
    if (previous?.fitted && previous.fmuId === guid) implementation.fitted = previous.fitted;
    // Kept in the project by its archive's SHA-256 (stage 8), unless the node was linked, or the archive is over the limit kept by
    // default (then linked, which the card says and can change).
    if (ports.about?.archiveSha256) {
        implementation.fmuSha256 = ports.about.archiveSha256;
        if (previous?.fmuLink || (!previous?.fmuSha256 && ports.about.archiveBytes > fmuKeepLimitBytes)) implementation.fmuLink = true;
    }
    const outputStates = outputStatesFor(definition, previous, ports.outputs, { newId, removableStateIds, makeState });
    let states = outputStates.states;
    const outputs = outputStates.outputs;
    implementation.outputs = outputs;
    const removedStates = [];
    const keptStates = [];
    if (chosenInterface !== 'modelExchange' && fmuRunsModelExchange(previous)) {
        const writtenByOutput = new Set(outputs.map((output) => output.stateId));
        const used = new Set(usedStateIds);
        const added = new Set((previous.states ?? []).filter((entry) => entry?.added === true && !writtenByOutput.has(entry.stateId)).map((entry) => entry.stateId));
        states = states.filter((state) => {
            if (!added.has(state.id)) return true;
            (used.has(state.id) ? keptStates : removedStates).push(state);
            return used.has(state.id);
        });
    }
    if (chosenInterface === 'modelExchange') {
        // Each continuous state a Rate state of the node: the state of the output that is that variable, else the state the node's earlier
        // wiring gave it, else a state of its key as its symbol, else a new one, starting at the FMU's start value (the FMU gives the
        // value after its initialization when the run starts).
        const previousStates = new Map((previous?.states ?? []).map((entry) => [entry?.key, entry]));
        const removable = new Set(removableStateIds);
        const symbols = new Set(states.map((state) => state.symbol));
        const used = new Set(outputs.map((output) => output.stateId));
        implementation.states = (ports.modelExchange?.continuousStates ?? []).map((continuous) => {
            const output = continuous.outputKey ? outputs.find((entry) => entry.key === continuous.outputKey) : null;
            if (output) {
                // The output is the state itself: integrated by Konjugate, not set by a step.
                delete output.setsValue;
                return { key: continuous.key, stateId: output.stateId };
            }
            const earlier = previousStates.get(continuous.key);
            let state = states.find((entry) => entry.id === earlier?.stateId && !used.has(entry.id));
            // Added by Model Exchange before, it stays marked so; a state the node had already is the person's.
            let added = Boolean(state && earlier?.added === true);
            state ??= states.find((entry) => entry.symbol === continuous.key && !used.has(entry.id) && !removable.has(entry.id));
            if (!state) {
                let symbol = continuous.key;
                for (let suffix = 2; symbols.has(symbol); suffix += 1) symbol = `${continuous.key}${suffix}`;
                symbols.add(symbol);
                state = makeState({ id: newId(), name: continuous.name, symbol, initialValue: Number.isFinite(continuous.start) ? continuous.start : 0, unit: continuous.unit ?? '' });
                states.push(state);
                added = true;
            }
            used.add(state.id);
            return { key: continuous.key, stateId: state.id, ...(added ? { added: true } : {}) };
        });
        implementation.interface = 'modelExchange';
    }
    // In a model that says its states' kinds (src/ratesAndUpdates.mjs), the kinds the engine reads: in Model Exchange the FMU's continuous
    // states and the outputs it works out at the stages are Rates (Konjugate integrates the first; the second are written at every stage,
    // never integrated), as a model saying no kinds reads them; back in Co-Simulation its outputs are Updates again, set by its steps. A
    // node whose states say no kind keeps saying none.
    const declared = (state) => state.kind !== undefined;
    if (chosenInterface === 'modelExchange') {
        const ruled = new Set([...outputs.map((output) => output.stateId), ...implementation.states.map((entry) => entry.stateId)]);
        states = states.map((state) => (declared(state) && ruled.has(state.id) && state.kind !== 'rate' ? { ...state, kind: 'rate' } : state));
    } else if (fmuRunsModelExchange(previous)) {
        const written = new Set(outputs.map((output) => output.stateId));
        states = states.map((state) => (declared(state) && written.has(state.id) && state.kind !== 'update' ? { ...state, kind: 'update' } : state));
    }
    return {
        states,
        implementation,
        removedStates,
        keptStates,
        // In the canvas a node's name is its `title`; in the file, its `name`. Named after the FMU, it is numbered when another node
        // (`takenNames`) has that name already: the same FMU added twice is "PidController" and "PidController 2".
        name: ((current) => (!current || isNewNodeName(current) ? (ports.name ? distinctPartName(ports.name, takenNames) : current) : current))(definition.title ?? definition.name)
    };
}

// How an FMU's input or parameter is described on its row: "parameter · tunable", "parameter · fixed: set when the run
// starts", "input"; with its unit and bounds, for the row's hint.
export function fmuPortRole(port) {
    if (port.causality !== 'parameter') return t('nodeProgram.role.input');
    return t(port.variability === 'tunable' ? 'nodeProgram.role.tunable' : 'nodeProgram.role.fixed');
}

export function fmuPortHint(port) {
    const parts = [];
    if (port.description) parts.push(port.description);
    if (Number.isFinite(port.min) || Number.isFinite(port.max)) {
        parts.push(t(port.unit ? 'nodeProgram.hint.rangeUnit' : 'nodeProgram.hint.range', { min: Number.isFinite(port.min) ? String(port.min) : '−∞', max: Number.isFinite(port.max) ? String(port.max) : '∞', unit: port.unit ?? '' }));
    }
    if (port.causality === 'parameter' && port.variability !== 'tunable') parts.push(t('nodeProgram.hint.setOnce'));
    return parts.join(' · ');
}

// The line About this FMU and the install review say of an FMU's sources (docs/proposals/sourceFmuImport.md): whether it can be built
// here, from how many files and from what. `build` is fmuBuildInformation's (src/fmuBuildInformation.mjs) without its configuration.
export function buildInformationLine(build, { runsHere }) {
    if (!build) return null;
    const counted = { count: build.sourceFileCount, n: String(build.sourceFileCount), language: build.language };
    const files = build.language === 'C and C++' ? t('nodeProgram.sources.sourceFiles', counted) : t('nodeProgram.sources.languageFiles', counted);
    const source = t(build.from === 'buildDescription' ? 'nodeProgram.sources.fromBuildDescription' : 'nodeProgram.sources.fromSourceFiles');
    if (runsHere) return t('nodeProgram.sources.alsoCarries', { files, source });
    if (build.problems.length) return t('nodeProgram.sources.cannotBuild', { problem: build.problems[0] });
    return build.exporter ? t('nodeProgram.sources.canBuildExported', { files, source, name: build.exporter.name, version: build.exporter.version }) : t('nodeProgram.sources.canBuild', { files, source });
}

// The lines of the card's "About this FMU", from what describeInstalledFmuPorts gives as `about` (src/fmuDescription.mjs).
export function fmuAboutLines(about) {
    if (!about) return [];
    const lines = [];
    // The interface the node runs: Co-Simulation unless it runs Model Exchange, or the FMU offers only that.
    const exchange = about.runsModelExchange || (about.modelExchange && !about.coSimulation);
    lines.push(exchange
        ? (about.generationTool ? t('nodeProgram.about.kindGeneratedExchange', { version: about.fmiVersion, tool: about.generationTool }) : t('nodeProgram.about.kindExchange', { version: about.fmiVersion }))
        : (about.generationTool ? t('nodeProgram.about.kindGenerated', { version: about.fmiVersion, tool: about.generationTool }) : t('nodeProgram.about.kind', { version: about.fmiVersion })));
    if (about.description) lines.push(about.description);
    const made = [about.author && t('nodeProgram.about.by', { author: about.author }), about.version && t('nodeProgram.about.version', { version: about.version }), about.copyright, about.license && t('nodeProgram.about.license', { license: about.license })].filter(Boolean);
    if (made.length) lines.push(made.join(' · '));
    if (about.platforms?.length) lines.push(t(about.runsHere === false ? 'nodeProgram.about.binariesNoneHere' : 'nodeProgram.about.binaries', { platforms: joinList(about.platforms) }));
    // Its own steps matter only when it integrates itself (Co-Simulation).
    const step = exchange ? undefined : about.coSimulation?.fixedInternalStepSize;
    const steps = [];
    if (Number.isFinite(step)) steps.push(t('nodeProgram.about.ownStep', { step: String(step) }));
    if (!exchange && about.coSimulation && !about.coSimulation.canHandleVariableCommunicationStepSize) steps.push(t('nodeProgram.about.sameLength'));
    if (steps.length) lines.push(t('nodeProgram.about.steps', { steps: steps.join('; ') }));
    const experiment = about.defaultExperiment;
    if (experiment && Object.keys(experiment).length) {
        const said = [
            Number.isFinite(experiment.stopTime) && t('nodeProgram.about.suggestedStop', { stop: String(experiment.stopTime) }),
            Number.isFinite(experiment.stepSize) && t('nodeProgram.about.suggestedStep', { step: String(experiment.stepSize) }),
            Number.isFinite(experiment.tolerance) && t('nodeProgram.about.suggestedTolerance', { tolerance: String(experiment.tolerance) })
        ].filter(Boolean);
        if (said.length) lines.push(t('nodeProgram.about.suggested', { said: joinList(said) }));
    }
    if (about.built) {
        const day = new Date(about.built.builtAt);
        const dateParts = { day: 'numeric', month: 'long', year: 'numeric' };
        const date = Number.isNaN(day.getTime()) ? '' : currentLanguage() === 'en' ? day.toLocaleDateString('en-GB', dateParts) : formatDate(day, dateParts);
        lines.push(t('nodeProgram.about.built', { banner: about.built.banner, recipe: about.built.recipe || 'none', date: date || 'none', inPlace: about.hasOwnBinary ? 'yes' : 'no' }));
    } else {
        const sources = buildInformationLine(about.build, { runsHere: about.runsHere !== false });
        if (sources) lines.push(sources);
    }
    lines.push(t(about.canGetAndSetFMUState ? 'nodeProgram.about.canSave' : 'nodeProgram.about.cannotSave'));
    if ((exchange ? about.modelExchange : about.coSimulation)?.canBeInstantiatedOnlyOncePerProcess) lines.push(t('nodeProgram.about.oneCopy'));
    return lines;
}
