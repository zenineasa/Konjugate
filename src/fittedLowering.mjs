/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with every part in use as its fitted version written as ordinary equations (docs/proposals/fittedParts.md, recommendation 8),
// for what reads a model in the page rather than through the engine: code export and FMU export. It mirrors engine/src/fittedParts.cpp
// exactly, so an exported model and the engine's run read the same equations: a node's own part becomes an own part with an equation;
// a relationship, relationships of the same ends, one per output; a node program, the node's own parts when it reads only its own states,
// the shared parameters and the time, and relationships of the node with itself otherwise. Each input is converted from what it is bound
// to into the port's unit, and each output from the port's unit into its state's, as the program's ports convert them; a `value` binding
// becomes a number. tests/engine/fittedLowering.mjs holds it to the engine's own run of the same model, to the bit.
//
//   lowerFittedParts(document) -> { document, parts, starts, ranges }
//     document  a copy with each part in use as its fitted version lowered (the same object when none is). A node program reading another
//               node's state becomes a relationship of the node with itself, as in the engine, which validation would refuse in a file:
//               the document is for an export to read, not to be saved or validated
//     parts     [{ kind: 'node'|'ownPart'|'relationship', nodeId?, termId?, edgeId?, name }] the parts lowered
//     starts    [{ stateId, nodeId }] Update states a node program in the current format sets at the start of a run, which the engine
//               works out from its fitted equation there too; the part setting each is marked `fittedStart` (its index here)
//     ranges    [{ part, policy }] each lowered part's outsideRange policy ('warn', 'stop' or 'refuse'), for what cannot check ranges
//
//   fittedForExport(document, language, { fmu }) -> { document, parts }
//     the model an export writes: every part in use as its fitted version, and every part with a usable fitted version that the export
//     cannot write live (a Python program in C++ or an FMU, a C++ program in Python, an FMU node anywhere), as its equations. `parts`
//     says which, each with `cannotWrite` true for one written fitted only because the export cannot write it live. A part whose fitted
//     version stops the run or refuses the step outside its range is refused by name: an export does not check ranges, and Warn's
//     numbers are the same without its findings.

import { fittedInUse, usableFitted } from './fittedParts.mjs';
import { LocalizedError } from './i18n.mjs';
import { inputPortConversion, outputPortConversion } from './programPortUnits.mjs';

const same = (a, b) => String(a) === String(b);

// value in the port's unit = value in the bound unit x scale + offset; nothing when either has no unit. Throws with the engine's words.
function conversionInto(from, to, who) {
    const conversion = inputPortConversion(from, to);
    if (conversion.error) throw new LocalizedError('codeExport.fittedUnits', { part: who, detail: conversion.error });
    return conversion;
}

// An FMU binding's `transform` (docs/proposals/ssp.md, stage 2) after the unit conversion, as the FMU's resolved program applies it:
// factor x value + offset at the port, which the fitted version was sampled at. A transform that maps values one by one is refused; a value binding is given to the FMU as it
// is, transform or not.
function transformed(conversion, binding, who) {
    const transform = binding.transform;
    if (!transform || typeof transform !== 'object') return conversion;
    if (transform.map !== undefined) throw new LocalizedError('codeExport.fittedMapTransform', { part: who, key: binding.key });
    const factor = transform.factor ?? 1;
    const offset = transform.offset ?? 0;
    if (factor === 1 && offset === 0) return conversion;
    return { ...conversion, scale: conversion.scale * factor, offset: conversion.offset * factor + offset, identity: false };
}

// An output that is only another's standard deviation (a tally's error, which weighted that one's fit) and has no equation of its own:
// the fitted version leaves its state as it is, as engine/src/fittedParts.cpp does.
function deviationOnly(fitted, key) {
    const own = (fitted.outputs ?? []).find((output) => output.key === key);
    if (own?.equation?.mathJson !== undefined && own?.equation?.mathJson !== null) return false;
    return (fitted.outputs ?? []).some((output) => output.standardDeviation === key);
}

const converted = (expression, conversion) => {
    if (conversion.identity) return expression;
    const scaled = ['Multiply', conversion.scale, expression];
    return conversion.offset === 0 ? scaled : ['Add', scaled, conversion.offset];
};

// The expression with each symbol `replacements` gives put in its place; an operation's name is not a symbol.
function substitute(expression, replacements) {
    if (typeof expression === 'string') return Object.hasOwn(replacements, expression) ? replacements[expression] : expression;
    if (Array.isArray(expression)) return expression.map((child, index) => (index === 0 ? child : substitute(child, replacements)));
    return expression;
}

const fittedEntry = (list, key) => (list ?? []).find((entry) => entry?.key === key) ?? null;

export function lowerFittedParts(sourceDocument) {
    const uses = (implementation) => fittedInUse(implementation);
    const nodesInUse = (sourceDocument.nodes ?? []).some((node) => uses(node.implementation) || (node.sourceTerms ?? []).some((term) => uses(term.implementation)));
    const edgesInUse = (sourceDocument.edges ?? []).some((edge) => uses(edge.implementation));
    if (!nodesInUse && !edgesInUse) return { document: sourceDocument, parts: [], starts: [], ranges: [] };
    const document = structuredClone(sourceDocument);
    const stateSymbols = new Map();
    const stateUnits = new Map();
    const stateNodes = new Map();
    const updateStates = new Set();
    const algebraicStates = new Set();
    for (const node of document.nodes ?? []) {
        for (const state of node.states ?? []) {
            stateUnits.set(String(state.id), state.unit ?? '');
            stateSymbols.set(String(state.id), state.symbol);
            stateNodes.set(String(state.id), node.id);
            if (state.kind === 'update') updateStates.add(String(state.id));
            if (state.kind === 'algebraic') algebraicStates.add(String(state.id));
        }
    }
    const sharedUnits = new Map((document.sharedParameters ?? []).map((parameter) => [String(parameter.id), parameter.unit ?? '']));
    const parts = [];
    const starts = [];
    const ranges = [];

    const portUnit = (fitted, key, input) => fittedEntry(input ? fitted.inputs : fitted.outputs, key)?.unit ?? '';
    // A binding of a part: what its equation reads in its place, converted into the port's unit.
    const bind = (binding, fitted, owner, ownNodeId, nodeProgram, who) => {
        const key = binding.key;
        const kind = binding.kind;
        if (kind === 'value') {
            const given = binding.value;
            if (typeof given !== 'number' || !Number.isFinite(given)) throw new LocalizedError('codeExport.fittedValueNotNumber', { part: who, key });
            const conversion = conversionInto(binding.unit ?? '', portUnit(fitted, key, true), who);
            return { key, replacement: given * conversion.scale + conversion.offset, remote: false };
        }
        let boundUnit = '';
        let remote = false;
        if (kind === 'time') boundUnit = 's';
        else if (kind === 'parameter') {
            boundUnit = nodeProgram ? (sharedUnits.get(String(binding.sharedParameterId)) ?? '')
                : ((owner.parameters ?? []).find((parameter) => same(parameter.id, binding.parameterId))?.unit ?? '');
        } else {
            boundUnit = stateUnits.get(String(binding.stateId)) ?? '';
            const stateNode = stateNodes.get(String(binding.stateId));
            remote = nodeProgram && (stateNode === undefined || !same(stateNode, ownNodeId));
        }
        return { key, replacement: converted(key, transformed(conversionInto(boundUnit, portUnit(fitted, key, true), who), binding, who)), remote, stateId: binding.stateId };
    };
    // The equation of one fitted output, reading the part's bindings in its ports' units, given in the unit of the state it reaches.
    const equation = (fitted, outputKey, stateId, rate, inputs, who) => {
        const output = fittedEntry(fitted.outputs, outputKey);
        const mathJson = output?.equation?.mathJson;
        if (mathJson === undefined || mathJson === null) throw new LocalizedError('codeExport.fittedNoEquation', { part: who, output: outputKey });
        const replacements = Object.fromEntries(inputs.map((input) => [input.key, input.replacement]));
        const stateUnit = stateUnits.get(String(stateId)) ?? '';
        const outputUnit = output.unit ?? '';
        // Onto an algebraic state, an output that sets no value is a part of its residual, in its parts' unit: given as it is, as the engine
        // gives a live program's residual output.
        const residual = rate && algebraicStates.has(String(stateId));
        const conversion = residual || !outputUnit || !stateUnit ? { identity: true } : outputPortConversion(outputUnit, { unit: stateUnit, rate });
        if (conversion.error) throw new LocalizedError('codeExport.fittedUnits', { part: who, detail: conversion.error });
        return converted(substitute(structuredClone(mathJson), replacements), conversion);
    };
    // The equation's words, which a model's own part and relationship carry beside it (and validation asks for).
    const latexOf = (fitted, key) => fittedEntry(fitted.outputs, key)?.equation?.latex || 'fitted';
    const equationBinding = (binding) => {
        const { key, transform: _transform, ...rest } = binding;
        return { ...rest, symbol: key };
    };

    // The engine names a node program's lowered parts by the node's id; here each takes an id no part has, so nothing reading the model
    // by id (code export's names, an FMU's variables) can confuse it with another.
    let lastId = 0;
    const seeIds = (value) => {
        if (Array.isArray(value)) value.forEach(seeIds);
        else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) (key === 'id' && Number.isFinite(Number(child)) ? lastId = Math.max(lastId, Number(child)) : seeIds(child));
    };
    seeIds(document.nodes);
    seeIds(document.edges);
    const freshId = () => ++lastId;
    const nodeEdges = [];
    for (const node of document.nodes ?? []) {
        for (const term of node.sourceTerms ?? []) {
            const implementation = term.implementation;
            if (!uses(implementation)) continue;
            const who = node.name;
            const fitted = implementation.fitted;
            const inputs = [];
            const bindings = [];
            for (const binding of implementation.bindings ?? []) {
                inputs.push(bind(binding, fitted, term, node.id, false, who));
                if (binding.kind !== 'value') bindings.push(equationBinding(binding));
            }
            const stateId = implementation.output?.stateId;
            const setsValue = term.setsValue === true || updateStates.has(String(stateId));
            parts.push({ kind: 'ownPart', nodeId: node.id, termId: term.id, name: node.name });
            ranges.push({ part: parts.at(-1), policy: fitted.outsideRange ?? 'warn' });
            const mathJson = equation(fitted, implementation.output?.key, stateId, !setsValue, inputs, who);
            delete term.implementation;
            delete term.expressionModel;
            delete term.expression;
            term.expression = latexOf(fitted, implementation.output?.key);
            term.expressionModel = { mathJson, output: { stateId }, bindings };
        }
        const implementation = node.implementation;
        if (!uses(implementation)) continue;
        const who = node.name;
        const fitted = implementation.fitted;
        const inputs = [];
        const ownBindings = [];
        const edgeBindings = [];
        const parameters = [];
        const parametersAdded = new Set();
        let remote = false;
        for (const binding of implementation.bindings ?? []) {
            const input = bind(binding, fitted, node, node.id, true, who);
            remote = remote || input.remote;
            if (binding.kind === 'parameter') {
                // A shared parameter, read through a parameter of the term linked to it, as an own part reads one.
                const sharedId = binding.sharedParameterId;
                if (!parametersAdded.has(String(sharedId))) {
                    parametersAdded.add(String(sharedId));
                    const shared = (document.sharedParameters ?? []).find((parameter) => same(parameter.id, sharedId)) ?? {};
                    parameters.push({ id: sharedId, name: shared.name ?? '', symbol: shared.symbol ?? input.key, value: shared.value ?? 0, unit: shared.unit ?? '', mode: 'constant',
                        sharedParameterId: sharedId });
                }
                const read = { symbol: input.key, kind: 'parameter', parameterId: sharedId };
                ownBindings.push(read);
                edgeBindings.push({ ...read });
            } else if (binding.kind === 'time') {
                ownBindings.push({ symbol: input.key, kind: 'time' });
                edgeBindings.push({ symbol: input.key, kind: 'time' });
            } else if (binding.kind !== 'value') {
                ownBindings.push({ symbol: input.key, kind: 'state', stateId: binding.stateId });
                const stateNode = stateNodes.get(String(binding.stateId));
                edgeBindings.push({ symbol: input.key, kind: 'state', stateId: binding.stateId, nodeId: stateNode ?? 0,
                    role: stateNode !== undefined && same(stateNode, node.id) ? 'target' : 'source' });
            }
            inputs.push(input);
        }
        const terms = node.sourceTerms ?? [];
        // Each lowered part's own links to the shared parameters, with ids no part has, and its bindings reading them.
        const linked = (bindings) => {
            const ids = new Map(parameters.map((parameter) => [String(parameter.sharedParameterId), freshId()]));
            return {
                parameters: parameters.map((parameter) => ({ ...parameter, id: ids.get(String(parameter.sharedParameterId)) })),
                bindings: bindings.map((binding) => (binding.kind === 'parameter' ? { ...binding, parameterId: ids.get(String(binding.parameterId)) } : { ...binding }))
            };
        };
        for (const output of implementation.outputs ?? []) {
            if (deviationOnly(fitted, output.key)) continue;
            const stateId = output.stateId;
            const setsValue = output.setsValue === true || updateStates.has(String(stateId));
            const mathJson = equation(fitted, output.key, stateId, !setsValue, inputs, who);
            // A program in the current format sets its values into Update states at the start too.
            // Marked with its place in the engine's order, for an export to write (fittedStart, src/codeExport.mjs).
            // An FMU is a co-simulation step, as the host's resolved older-format program is, and sets nothing at the start.
            const start = setsValue && updateStates.has(String(stateId)) && implementation.kind !== 'fmi' && (implementation.providerApiVersion ?? 2) === 2
                ? starts.push({ stateId, nodeId: node.id }) - 1 : null;
            if (!remote) {
                const own = linked(ownBindings);
                terms.push({ id: freshId(), state: stateSymbols.get(String(stateId)), expression: latexOf(fitted, output.key), ...(setsValue ? { setsValue: true } : {}), ...(start !== null ? { fittedStart: start } : {}),
                    expressionModel: { mathJson, output: { stateId }, bindings: own.bindings }, parameters: own.parameters });
                continue;
            }
            const reads = linked(edgeBindings);
            const edge = { id: freshId(), name: node.name, ...(start !== null ? { fittedStart: start } : {}), source: { nodeId: node.id }, target: { nodeId: node.id }, parameters: reads.parameters,
                equation: latexOf(fitted, output.key), equationModel: { bindings: reads.bindings } };
            if (setsValue && !updateStates.has(String(stateId))) edge.equationModel.outputs = [{ setsValue: true, stateId, role: 'target', mathJson }];
            else Object.assign(edge.equationModel, { mathJson, output: { role: 'target', stateId } });
            nodeEdges.push(edge);
        }
        parts.push({ kind: 'node', nodeId: node.id, name: node.name });
        ranges.push({ part: parts.at(-1), policy: fitted.outsideRange ?? 'warn' });
        delete node.implementation;
        node.sourceTerms = terms;
    }

    // Relationships written as programs: an ordinary relationship of the same ends, one per output.
    const edges = [];
    for (const edge of document.edges ?? []) {
        const implementation = edge.implementation;
        if (!uses(implementation)) {
            edges.push(edge);
            continue;
        }
        const who = edge.name;
        const fitted = implementation.fitted;
        const inputs = [];
        const bindings = [];
        for (const binding of implementation.bindings ?? []) {
            inputs.push(bind(binding, fitted, edge, 0, false, who));
            if (binding.kind !== 'value') bindings.push(equationBinding(binding));
        }
        const outputs = (implementation.outputs ?? []).length ? implementation.outputs : [implementation.output];
        for (const output of outputs) {
            if (deviationOnly(fitted, output.key)) continue;
            const stateId = output?.stateId;
            const setsValue = updateStates.has(String(stateId));
            const copy = structuredClone(edge);
            delete copy.implementation;
            delete copy.equationModel;
            delete copy.equation;
            copy.equation = latexOf(fitted, output?.key);
            copy.equationModel = { mathJson: equation(fitted, output?.key, stateId, !setsValue, inputs, who), output: { role: output?.role || 'target', stateId },
                bindings: structuredClone(bindings) };
            edges.push(copy);
        }
        parts.push({ kind: 'relationship', edgeId: edge.id, name: edge.name });
        ranges.push({ part: parts.at(-1), policy: fitted.outsideRange ?? 'warn' });
    }
    if (document.edges || nodeEdges.length) document.edges = [...edges, ...nodeEdges];
    // The file needs nothing of a fitted part any more: what it said is now ordinary equations.
    if (Array.isArray(document.requires)) {
        document.requires = document.requires.filter((name) => name !== 'fittedParts');
        if (!document.requires.length) delete document.requires;
    }
    return { document, parts, starts, ranges };
}

// What an export cannot write live: an FMU node always; a Python program in C++ code or an FMU (never translated); a C++ program in
// Python code.
const exportCannotWrite = (implementation, language) => implementation?.kind === 'fmi'
    || (implementation?.kind === 'python' && language === 'cpp') || (implementation?.kind === 'cpp' && language === 'python');

export function fittedForExport(sourceDocument, language) {
    let document = sourceDocument;
    const substituted = new Set();
    const consider = (implementation, mark) => {
        if (!implementation || fittedInUse(implementation) || !exportCannotWrite(implementation, language) || !usableFitted(implementation)) return;
        if (document === sourceDocument) document = structuredClone(sourceDocument);
        mark();
    };
    // Marked on a copy, found again by place: the source document is never changed.
    for (const [nodeIndex, node] of (sourceDocument.nodes ?? []).entries()) {
        if (node.enabled === false) continue;
        consider(node.implementation, () => { document.nodes[nodeIndex].implementation.fitted.use = 'fitted'; substituted.add(`node:${node.id}`); });
        for (const [termIndex, term] of (node.sourceTerms ?? []).entries()) {
            consider(term.implementation, () => { document.nodes[nodeIndex].sourceTerms[termIndex].implementation.fitted.use = 'fitted'; substituted.add(`ownPart:${node.id}:${term.id}`); });
        }
    }
    for (const [edgeIndex, edge] of (sourceDocument.edges ?? []).entries()) {
        consider(edge.implementation, () => { document.edges[edgeIndex].implementation.fitted.use = 'fitted'; substituted.add(`relationship:${edge.id}`); });
    }
    const lowered = lowerFittedParts(document);
    const refused = lowered.ranges.find((range) => range.policy === 'stop' || range.policy === 'refuse');
    if (refused) throw new LocalizedError('codeExport.fittedOutsideRange', { part: refused.part.name });
    const placeOf = (part) => (part.kind === 'node' ? `node:${part.nodeId}` : part.kind === 'ownPart' ? `ownPart:${part.nodeId}:${part.termId}` : `relationship:${part.edgeId}`);
    return { document: lowered.document, parts: lowered.parts.map((part) => ({ ...part, cannotWrite: substituted.has(placeOf(part)) })), starts: lowered.starts };
}
