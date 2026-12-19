/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The scoring half of the assistant evaluation harness (scripts/evalAssistant.mjs): runs one case through the
// provider registry the way the panel does -- generate, apply to a copy of the model, validate natively -- and
// says which stage a failure belongs to, then checks the resulting model against the case's declared outcome.
// Passing validation is necessary but not sufficient (a flipped edge or a wrong value validates), so a case
// states what the model must look like afterwards, and that nothing it did not name changed.

import { applyAssistantProposal, assistantComponentEntry, assistantFmuEntry, summarizeDocumentForAssistant } from '../../src/assistantOperations.mjs';
import { documentPageBudget, documentPages, documentPictureBudget, modelQuantityWords, pagesAskedFor } from '../../src/documentSearch.mjs';
import { arrayMembers } from '../../src/relationshipArrays.mjs';
import { sourceTermStateId, stateKinds } from '../../src/ratesAndUpdates.mjs';
import { relationshipResetAdds, resetAdds } from '../../src/resets.mjs';
import { scheduleValueAt } from '../../src/parameterSchedule.mjs';

export const evalStages = Object.freeze(['generate', 'kind', 'apply', 'native', 'outcome']);

export function blankEvalDocument() {
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] };
}

const normalized = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const nameMatches = (name, needle) => normalized(name).includes(normalized(needle));
// A step or a tolerance, however small, to a part in a billion of what was asked: numbersMatch would take 1e-9 for 1e-12.
const closeTo = (actual, expected) => typeof actual === 'number' && Math.abs(actual - expected) <= 1e-9 * Math.abs(expected);
const numbersMatch = (actual, expected, tolerance = 1e-6) =>
    typeof actual === 'number' && Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected));

function nodesNamed(document, name) {
    return document.nodes.filter((node) => nameMatches(node.name, name));
}

// `either` accepts the relationship in both directions, for a request that connects two things without saying which way.
function edgesBetween(document, from, to, either = false) {
    const sources = new Set(nodesNamed(document, from).map((node) => node.id));
    const targets = new Set(nodesNamed(document, to).map((node) => node.id));
    const forward = document.edges.filter((edge) => sources.has(edge.source.nodeId) && targets.has(edge.target.nodeId));
    return either ? [...forward, ...edgesBetween(document, to, from)] : forward;
}

// Each check returns null when it holds, or a short sentence saying what was wrong.
// A node's states named like `state` (by name or symbol).
const statesNamed = (node, state) => (node.states ?? []).filter((candidate) => nameMatches(candidate.name, state) || candidate.symbol === state);

const checks = {
    // A value taken from a document (docs/proposals/assistantDocuments.md): a state's start value or a parameter, named like `name` (or by
    // symbol), of the node named like `node` or anywhere, with `value` and a source in document `document` on `page`, which the applier
    // kept only because its quote held there. `none: true`: such a value is there with no source (it was in no document).
    source: ({ result }, { node, name, value, document, page, none = false, tolerance }) => {
        const nodes = node === undefined ? result.nodes : nodesNamed(result, node);
        if (node !== undefined && !nodes.length) return `no node named like “${node}”`;
        const holders = [
            ...nodes.flatMap((candidate) => [...statesNamed(candidate, name).map((state) => ({ item: state, value: state.initialValue })),
                ...(candidate.sourceTerms ?? []).flatMap((term) => term.parameters ?? []).filter((parameter) => nameMatches(parameter.name, name) || parameter.symbol === name).map((parameter) => ({ item: parameter, value: parameter.value }))]),
            ...result.edges.filter((edge) => node === undefined || nodes.some((candidate) => edge.source?.nodeId === candidate.id || edge.target?.nodeId === candidate.id))
                .flatMap((edge) => edge.parameters ?? []).filter((parameter) => nameMatches(parameter.name, name) || parameter.symbol === name).map((parameter) => ({ item: parameter, value: parameter.value })),
            ...(result.sharedParameters ?? []).filter((parameter) => nameMatches(parameter.name, name) || parameter.symbol === name).map((parameter) => ({ item: parameter, value: parameter.value }))
        ].filter((holder) => value === undefined || numbersMatch(holder.value, value, tolerance));
        if (!holders.length) return `no value named like “${name}”${value === undefined ? '' : ` = ${value}`}${node === undefined ? '' : ` on “${node}”`}`;
        if (none) return holders.some((holder) => !holder.item.source) ? null : `“${name}” has a source, though no document gives it`;
        return holders.some((holder) => holder.item.source && !holder.item.source.changedByHand && (document === undefined || holder.item.source.documentId === document) && (page === undefined || holder.item.source.page === page))
            ? null : `“${name}” has no source in document ${document ?? 'any'}${page === undefined ? '' : `, page ${page}`}`;
    },
    // A state is a Rate or an Update as the engine reads it (docs/projectSchema.md, Rates and updates).
    stateKind: ({ result }, { node, state, kind }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const kinds = stateKinds(result.nodes, result.edges);
        const candidates = nodes.flatMap((candidate) => (state === undefined ? candidate.states ?? [] : statesNamed(candidate, state)));
        if (!candidates.length) return `“${node}” has no state named like “${state}”`;
        return candidates.some((candidate) => kinds.get(Number(candidate.id))?.kind === kind) ? null : `“${node}”${state ? ` ${state}` : ''} is not ${kind === 'update' ? 'an Update' : 'a Rate'}`;
    },
    // The node's own terms on a state, their equations holding every token of `uses`.
    termEquation: ({ result }, { node, state, uses = [] }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const holds = nodes.some((candidate) => {
            const targets = new Set((state === undefined ? candidate.states ?? [] : statesNamed(candidate, state)).map((item) => item.id));
            return (candidate.sourceTerms ?? []).some((term) => targets.has(sourceTermStateId(candidate, term))
                && uses.every((token) => normalized(term.expressionModel?.latex ?? term.expression).includes(normalized(token))));
        });
        return holds ? null : `no term of “${node}”${state ? ` on ${state}` : ''} uses ${uses.join(', ')}`;
    },
    // A parameter of one of the node's own terms.
    termParameter: ({ result }, { node, value, tolerance }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const holds = nodes.some((candidate) => (candidate.sourceTerms ?? []).some((term) => (term.parameters ?? []).some((parameter) => value === undefined || numbersMatch(parameter.value, value, tolerance))));
        return holds ? null : `“${node}” has no term parameter${value === undefined ? '' : ` = ${value}`}`;
    },
    // A shared parameter of that value, and at least `linked` parameters (of relationships or terms) following it.
    sharedParameter: ({ result }, { value, linked = 0, tolerance }) => {
        const shared = (result.sharedParameters ?? []).filter((parameter) => value === undefined || numbersMatch(parameter.value, value, tolerance));
        if (!shared.length) return `no shared parameter${value === undefined ? '' : ` = ${value}`}`;
        const followers = [...result.edges.flatMap((edge) => edge.parameters ?? []), ...result.nodes.flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => term.parameters ?? []))];
        return shared.some((parameter) => followers.filter((candidate) => candidate.sharedParameterId === parameter.id).length >= linked) ? null : `fewer than ${linked} parameters follow the shared parameter`;
    },
    // A reset of the node's state, its own or a relationship's at one of the node's ends (docs/projectSchema.md, Resets at events):
    // its condition holding every token of `whenUses`, its value every token of `valueUses`, adding to the state (a kick) or setting
    // it as `adds` says, and `number` written in its value or given by one of its parameters (a relationship's reset reads the
    // relationship's), for an amount the model may name as a parameter.
    reset: ({ result }, { node, state, whenUses = [], valueUses = [], adds, number, tolerance }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const found = nodes.flatMap((candidate) => {
            const targets = new Set(statesNamed(candidate, state).map((item) => Number(item.id)));
            const own = (candidate.resets ?? []).filter((reset) => targets.has(Number(reset.stateId)))
                .map((reset) => ({ reset, kick: resetAdds(candidate, reset), parameters: reset.parameters ?? [] }));
            const theirs = result.edges.flatMap((edge) => (edge.resets ?? []).filter((reset) => targets.has(Number(reset.stateId)) && edge[reset.role]?.nodeId === candidate.id)
                .map((reset) => ({ reset, kick: relationshipResetAdds(edge, result.nodes, reset), parameters: edge.parameters ?? [] })));
            return [...own, ...theirs];
        });
        if (!found.length) return `no reset of “${node}” ${state}`;
        const holds = found.some(({ reset, kick, parameters }) =>
            whenUses.every((token) => normalized(reset.when?.latex).includes(normalized(token))) &&
            valueUses.every((token) => normalized(reset.value?.latex).includes(normalized(token))) &&
            (adds === undefined || kick === adds) &&
            (number === undefined || normalized(reset.value?.latex).includes(normalized(String(number))) || parameters.some((parameter) => numbersMatch(parameter.value, number, tolerance))));
        return holds ? null : `no reset of “${node}” ${state}${adds === undefined ? '' : adds ? ' that adds' : ' that sets it'}${number === undefined ? '' : ` by ${number}`}${whenUses.length ? ` when ${whenUses.join(', ')}` : ''}`;
    },
    // Subsystems named like `name` (docs/subsystems.md): `count` of them (0 when it must be gone), one holding every node named in
    // `nodes`, an instance shared by `instances` (1: a definition of its own), linked or not, and an exposed parameter with `symbol`
    // whose value for this instance is `value`.
    subsystem: ({ result }, { name, count, nodes = [], instances, linked, symbol, value, tolerance, updates, updatesLimit }) => {
        const matching = (result.subsystems ?? []).filter((record) => nameMatches(record.name, name));
        if (count !== undefined && matching.length !== count) return `expected ${count} subsystem(s) named like “${name}”, found ${matching.length}`;
        if (count === 0) return null;
        if (!matching.length) return `no subsystem named like “${name}”`;
        const summary = summarizeDocumentForAssistant(result);
        const holds = matching.some((record) => {
            const described = summary.subsystems.find((item) => item.id === record.id);
            const inside = new Set([record.id]);
            for (let grew = true; grew;) {
                grew = false;
                for (const item of result.subsystems) if (inside.has(item.parentSubsystemId ?? null) && !inside.has(item.id)) { inside.add(item.id); grew = true; }
            }
            const members = result.nodes.filter((node) => inside.has(node.subsystemId ?? null));
            return nodes.every((needle) => members.some((node) => nameMatches(node.name, needle)))
                && (instances === undefined || (described.instances ?? 1) === instances)
                && (linked === undefined || Boolean(described.linked) === linked)
                && (symbol === undefined || (described.parameters ?? []).some((parameter) => parameter.symbol === symbol && (value === undefined || numbersMatch(parameter.value, value, tolerance))))
                && (updates === undefined || (described.updates ?? null) === updates)
                && (updatesLimit === undefined || described.updatesLimit === updatesLimit);
        });
        return holds ? null : `no subsystem named like “${name}”${nodes.length ? ` holding ${nodes.join(', ')}` : ''}${instances === undefined ? '' : ` shared by ${instances}`}${linked === undefined ? '' : linked ? ', linked' : ', not linked'}${symbol === undefined ? '' : ` exposing ${symbol}${value === undefined ? '' : ` = ${value}`}`}${updates === undefined ? '' : `, updates ${updates}`}${updatesLimit === undefined ? '' : ` at most ${updatesLimit}`}`;
    },
    // The active run settings (summarizeDocumentForAssistant's run): a method, or one of `methods`, a step, an output interval, a run length
    // and a relative tolerance.
    run: ({ result }, { method, methods, globalTimeStep, outputInterval, targetTime, relativeTolerance }) => {
        const run = summarizeDocumentForAssistant(result).run;
        if (method !== undefined && run.method !== method) return `the method is ${run.method}, not ${method}`;
        if (methods !== undefined && !methods.includes(run.method)) return `the method is ${run.method}, not one of ${methods.join(', ')}`;
        for (const [field, wanted] of [['globalTimeStep', globalTimeStep], ['outputInterval', outputInterval], ['targetTime', targetTime]]) {
            if (wanted !== undefined && !closeTo(run[field], wanted)) return `${field} is ${run[field]}, not ${wanted}`;
        }
        if (relativeTolerance !== undefined && !closeTo(run.tolerance?.relative ?? 1e-6, relativeTolerance)) return `the relative tolerance is ${run.tolerance?.relative ?? 1e-6}, not ${relativeTolerance}`;
        return null;
    },
    // A node named like `node` stepped with `integration` (its Numerics tab).
    integration: ({ result }, { node, integration }) => {
        const found = result.nodes.find((item) => nameMatches(item.name, node));
        if (!found) return `no node named like “${node}”`;
        const actual = found.numerics?.integration ?? 'explicit';
        return actual === integration ? null : `“${node}” is stepped ${actual}, not ${integration}`;
    },
    // A state's own absolute tolerance.
    stateTolerance: ({ result }, { node, state, value }) => {
        const target = result.nodes.find((item) => nameMatches(item.name, node))?.states.find((item) => item.symbol === state);
        if (!target) return `no state ${state} on a node named like “${node}”`;
        const actual = target.numerics?.absoluteTolerance;
        return actual !== undefined && closeTo(actual, value) ? null : `${state} of “${node}” has absolute tolerance ${actual ?? 'none'}, not ${value}`;
    },
    // A shared parameter whose schedule gives each `values` entry's value at its time, as the engine reads it.
    schedule: ({ result }, { symbol, values }) => {
        const parameter = (result.sharedParameters ?? []).find((item) => item.symbol === symbol);
        if (!parameter?.schedule) return `the shared parameter ${symbol} has no schedule`;
        const wrong = values.find(([time, value]) => !numbersMatch(scheduleValueAt(parameter.schedule, time), value));
        return wrong ? `${symbol} is ${scheduleValueAt(parameter.schedule, wrong[0])} at ${wrong[0]} s, not ${wrong[1]}` : null;
    },
    // A relationship array (docs/relationshipArrays.md): `count` 0 when the model must hold none; else one over `nodes` nodes (when given)
    // with `members` members, its detached ones not counted.
    array: ({ result }, { count, nodes, members }) => {
        const arrays = result.relationshipArrays ?? [];
        if (count === 0) return arrays.length ? `the model still holds ${arrays.length} relationship array(s)` : null;
        const memberCount = (record) => {
            const detached = new Set(record.detached ?? []);
            let total = 0;
            for (const member of arrayMembers(record)) if (!detached.has(member.id)) total += 1;
            return total;
        };
        const listed = (record) => new Set(record.members.pattern === 'pairs' ? record.members.pairs.flat() : record.members.nodes.list).size;
        const found = arrays.find((record) => (nodes === undefined || listed(record) === nodes) && (members === undefined || memberCount(record) === members));
        return found ? null : `no relationship array${nodes !== undefined ? ` over ${nodes} nodes` : ''}${members !== undefined ? ` with ${members} members` : ''} (found: ${arrays.map((record) => `${listed(record)} nodes, ${memberCount(record)} members`).join('; ') || 'none'})`;
    },
    // A program (docs/programs.md) in `language`, in the program SDK's version 2, for the node or the relationship named like `node` or
    // `relationship`.
    program: ({ result }, { node, relationship, language }) => {
        const owner = node !== undefined ? result.nodes.find((item) => nameMatches(item.name, node)) : result.edges.find((item) => nameMatches(item.name, relationship));
        const name = node ?? relationship;
        if (!owner) return `nothing named like “${name}”`;
        const implementation = owner.implementation;
        if (!implementation || !['cpp', 'python'].includes(implementation.kind)) return `“${name}” has no program`;
        if (language !== undefined && implementation.kind !== language) return `“${name}”'s program is ${implementation.kind}, not ${language}`;
        if (implementation.providerApiVersion !== 2) return `“${name}”'s program is not in the program SDK's version 2`;
        return null;
    },
    // What the input `key` of the program or FMU of the node named like `node` reads: the state `reads.symbol` of the node named like
    // `reads.node`, or `reads.value`.
    programReads: ({ result }, { node, key, reads }) => {
        const owner = result.nodes.find((item) => nameMatches(item.name, node));
        const binding = owner?.implementation?.bindings?.find((item) => item.key === key);
        if (!binding) return `the input ${key} of “${node}” reads nothing`;
        if (reads.value !== undefined) return binding.kind === 'value' && numbersMatch(binding.value, reads.value) ? null : `the input ${key} of “${node}” is not given ${reads.value}`;
        const source = result.nodes.find((item) => nameMatches(item.name, reads.node));
        const state = source?.states.find((item) => item.symbol === reads.symbol);
        return state && binding.kind === 'state' && binding.stateId === state.id ? null : `the input ${key} of “${node}” does not read “${reads.node}” ${reads.symbol}`;
    },
    // A node made from the FMU `fmu` (its id as the host offers it), whose inputs read as `reads` says ({ key: { node, symbol } }).
    fmuNode: ({ result }, { fmu, reads = {} }) => {
        const node = result.nodes.find((item) => item.implementation?.kind === 'fmi' && `${item.implementation.fmuId}@${item.implementation.fmuVersion}` === fmu);
        if (!node) return `no node made from the FMU ${fmu}`;
        for (const [key, wanted] of Object.entries(reads)) {
            const failure = checks.programReads({ result }, { node: node.name, key, reads: wanted });
            if (failure) return failure;
        }
        return null;
    },
    // A port of the model (docs/proposals/rootPorts.md) on the state `state` of the node named like `node`: `count` 0 when it must be
    // gone, else there with `direction`, a name like `name`, and a constant test signal of `signal`.
    port: ({ result }, { node, state, count, direction, name, signal, tolerance }) => {
        const owner = result.nodes.find((item) => nameMatches(item.name, node));
        const target = owner?.states.find((item) => item.symbol === state);
        if (!target) return `no state ${state} on a node named like “${node}”`;
        const port = (summarizeDocumentForAssistant(result).ports ?? []).find((item) => item.state === target.id);
        if (count === 0) return port ? `“${node}” ${state} is still a port` : null;
        if (!port) return `“${node}” ${state} is not a port`;
        if (direction !== undefined && port.direction !== direction) return `the port on “${node}” ${state} is ${port.direction}, not ${direction}`;
        if (name !== undefined && !nameMatches(port.name, name)) return `the port on “${node}” ${state} is named “${port.name}”, not like “${name}”`;
        if (signal !== undefined && !(port.signal?.kind === 'constant' && numbersMatch(port.signal.value, signal, tolerance))) return `the port on “${node}” ${state} does not hold ${signal}`;
        return null;
    },
    nodesAdded: ({ base, result }, { count }) => {
        const known = new Set(base.nodes.map((node) => node.id));
        const added = result.nodes.filter((node) => !known.has(node.id)).length;
        return added === count ? null : `expected ${count} new node(s), found ${added}`;
    },
    edgesAdded: ({ base, result }, { count }) => {
        const known = new Set(base.edges.map((edge) => edge.id));
        const added = result.edges.filter((edge) => !known.has(edge.id)).length;
        return added === count ? null : `expected ${count} new relationship(s), found ${added}`;
    },
    hasNode: ({ result }, { name }) =>
        nodesNamed(result, name).length ? null : `no node named like “${name}”`,
    // Without a symbol, any of the node's states may match: a model is free to name the symbol of a state it
    // creates, but not to give it the wrong value or unit.
    state: ({ result }, { node, symbol, initialValue, unit, tolerance }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const matching = nodes.some((candidate) => candidate.states.some((state) =>
            (symbol === undefined || state.symbol === symbol) &&
            (initialValue === undefined || numbersMatch(state.initialValue, initialValue, tolerance)) &&
            (unit === undefined || normalized(state.unit) === normalized(unit))));
        return matching ? null : `“${node}” has no state${symbol ? ` ${symbol}` : ''}${initialValue === undefined ? '' : ` = ${initialValue}`}${unit ? ` ${unit}` : ''}`;
    },
    // A named node's field by dotted path, for what has no check of its own (appearance.shape, numerics.substepsPerGlobalStep).
    field: ({ result }, { node, path, value }) => {
        const nodes = nodesNamed(result, node);
        if (!nodes.length) return `no node named like “${node}”`;
        const read = (entity) => path.split('.').reduce((current, key) => current?.[key], entity);
        return nodes.some((candidate) => read(candidate) === value) ? null : `“${node}” does not have ${path} = ${value}`;
    },
    hasEdge: ({ result }, { from, to, directionality, either }) => {
        const edges = edgesBetween(result, from, to, either);
        if (!edges.length) return `no relationship from “${from}” to “${to}”`;
        return directionality && !edges.some((edge) => edge.directionality === directionality)
            ? `the relationship from “${from}” to “${to}” is not ${directionality}` : null;
    },
    // A relationship between the two nodes that carries the name, for a request to rename one.
    edgeName: ({ result }, { from, to, name, either }) =>
        edgesBetween(result, from, to, either).some((edge) => nameMatches(edge.name, name)) ? null : `no relationship from “${from}” to “${to}” named like “${name}”`,
    // `uses` and `excludes` are substrings of the equation's LaTeX; `changed` requires it to differ from what the
    // relationship had before, for a request to rewrite an equation whose new text cannot be spelled out in advance.
    edgeEquation: ({ base, result }, { from, to, uses = [], excludes = [], changed = false, either }) => {
        const edges = edgesBetween(result, from, to, either);
        if (!edges.length) return `no relationship from “${from}” to “${to}”`;
        const holds = edges.some((edge) => {
            const latex = normalized(edge.equationModel?.latex ?? edge.equation);
            const before = normalized(base.edges.find((candidate) => candidate.id === edge.id)?.equationModel?.latex ?? '');
            return latex && uses.every((token) => latex.includes(normalized(token))) &&
                !excludes.some((token) => latex.includes(normalized(token))) && (!changed || latex !== before);
        });
        return holds ? null : `the equation from “${from}” to “${to}” is empty${changed ? ' or unchanged' : ''}, lacks ${uses.join(', ') || 'what was asked'}${excludes.length ? ` or still has ${excludes.join(', ')}` : ''}`;
    },
    // `all` requires every relationship between the two that has the parameter to carry the value, for a quantity the
    // model repeats on several relationships (a mass on both the spring and the damper).
    edgeParameter: ({ result }, { from, to, symbol, value, unit, tolerance, all = false, either }) => {
        const edges = edgesBetween(result, from, to, either);
        if (!edges.length) return `no relationship from “${from}” to “${to}”`;
        // A parameter linked to a shared one runs with the shared value, whatever its own says.
        const shared = new Map((result.sharedParameters ?? []).map((parameter) => [parameter.id, parameter]));
        const effective = (parameter) => (parameter.sharedParameterId !== undefined && shared.has(parameter.sharedParameterId) ? shared.get(parameter.sharedParameterId).value : parameter.value);
        const matches = (parameter) =>
            (value === undefined || numbersMatch(effective(parameter), value, tolerance)) &&
            (unit === undefined || normalized(parameter.unit) === normalized(unit));
        const carrying = edges.flatMap((edge) => (edge.parameters ?? []).filter((parameter) => symbol === undefined || parameter.symbol === symbol));
        const holds = all ? carrying.length > 0 && carrying.every(matches) : carrying.some(matches);
        return holds ? null : `no ${all ? 'consistent ' : ''}parameter${symbol ? ` ${symbol}` : ''}${value === undefined ? '' : ` = ${value}`} on that relationship`;
    },
    enabled: ({ result }, { node, edge, value }) => {
        const entities = node !== undefined ? nodesNamed(result, node) : result.edges.filter((candidate) => nameMatches(candidate.name, edge));
        if (!entities.length) return `nothing named like “${node ?? edge}”`;
        return entities.some((entity) => (entity.enabled !== false) === value) ? null : `“${node ?? edge}” is not ${value ? 'enabled' : 'disabled'}`;
    },
    removed: ({ base, result }, { node, edge }) => {
        const existed = node !== undefined ? nodesNamed(base, node) : base.edges.filter((candidate) => nameMatches(candidate.name, edge));
        if (!existed.length) return `the case names “${node ?? edge}”, which is not in the model`;
        const still = node !== undefined ? nodesNamed(result, node) : result.edges.filter((candidate) => nameMatches(candidate.name, edge));
        return still.length ? `“${node ?? edge}” is still there` : null;
    }
};

// Everything that existed before and was not named in `touches` must come out exactly as it went in. A relationship
// counts as touched when either end is, because removing or renaming a node legitimately changes what hangs off it.
export function untouchedChanges(base, result, touches = []) {
    const touchedNodeIds = new Set(base.nodes.filter((node) => touches.some((name) => nameMatches(node.name, name))).map((node) => node.id));
    const problems = [];
    const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const node of base.nodes) {
        if (touchedNodeIds.has(node.id)) continue;
        const after = result.nodes.find((candidate) => candidate.id === node.id);
        if (!after) problems.push(`node “${node.name}” was removed`);
        else if (!sameJson(node, after)) problems.push(`node “${node.name}” was changed`);
    }
    for (const edge of base.edges) {
        if (touchedNodeIds.has(edge.source.nodeId) || touchedNodeIds.has(edge.target.nodeId)) continue;
        if (touches.some((name) => nameMatches(edge.name, name))) continue;
        const after = result.edges.find((candidate) => candidate.id === edge.id);
        if (!after) problems.push(`relationship “${edge.name}” was removed`);
        else if (!sameJson(edge, after)) problems.push(`relationship “${edge.name}” was changed`);
    }
    return problems;
}

export function checkOutcome(base, result, { assertions = [], touches = [] } = {}) {
    const failures = [];
    for (const assertion of assertions) {
        const check = checks[assertion.op];
        if (!check) throw new Error(`Unknown assertion “${assertion.op}”.`);
        const failure = check({ base, result }, assertion);
        if (failure) failures.push(failure);
    }
    failures.push(...untouchedChanges(base, result, touches));
    return failures;
}

// `validateNative(document)` resolves to { available, errors: [message] }. A model that already carries errors (a
// blank one has no run configuration) is not blamed for them: only messages the proposal introduced count.
// `components`: what the host offers to place (MODEL CONTEXT's components), a Map from id to `{ name, document, link }`, from the
// case's own list (loadEvalComponents).
// `fmus`: the FMUs the host offers (MODEL CONTEXT's fmus), a Map from id to `{ guid, version, ports }`, from the case's own list
// (loadEvalFmus). A proposal that makes a node of one is not validated natively, which would need the FMU installed.
// `documents`: the documents the case points to (loadEvalDocuments), `{ list, texts, pictures }`: the list as a project keeps it, each one's
// text by id, and each picture document's bytes. Their pages are chosen as the panel chooses them, a pages answer is given what it asked
// for once, and each source is checked; a picture document goes as a picture to a model that reads them (a PDF's page without text is
// not drawn here, in Node, and is left out), and a value read from a picture is taken as checked on the page, as the person would.
export async function runEvalCase(evalCase, { base, registry, configuration, credential = '', validateNative = null, baselineErrors = [], components = new Map(), fmus = new Map(), documents = null, signal }) {
    if (documents?.list.length) base = { ...base, documents: documents.list };
    const started = performance.now();
    const outcome = { id: evalCase.id, family: evalCase.family, domain: evalCase.domain, style: evalCase.style, expectedKind: evalCase.expect?.kind ?? 'proposal', stage: 'pass', passed: false, attempts: 1, outputCharacters: 0, seconds: 0, messages: [], response: null, native: 'skipped' };
    const finish = (stage, messages = []) => {
        outcome.stage = stage;
        outcome.passed = stage === 'pass';
        outcome.messages = messages;
        outcome.seconds = Number(((performance.now() - started) / 1000).toFixed(2));
        return outcome;
    };
    const onProgress = (progress) => {
        outcome.attempts = progress.attempt;
        outcome.outputCharacters = Math.max(outcome.outputCharacters, progress.outputCharacters);
    };
    let response;
    try {
        let context = {
            ...summarizeDocumentForAssistant(base), ...(components.size ? { components: [...components].map(([id, offered]) => assistantComponentEntry(id, offered.document)) } : {}),
            ...(fmus.size ? { fmus: [...fmus].map(([id, offered]) => assistantFmuEntry(id, offered.ports)) } : {})
        };
        const local = configuration.provider === 'ollama';
        const readsPictures = documents?.pictures?.size ? await registry.readsImages?.({ configuration, credential, signal }) === true : false;
        const pictureBudget = readsPictures ? (local ? documentPictureBudget.local : documentPictureBudget.hosted) : 0;
        const pageChoice = documents?.list.length ? {
            documents: documents.list.map((item) => ({ ...item, firstLines: documents.texts.get(item.id)?.firstLines ?? [] })), texts: documents.texts,
            quantities: modelQuantityWords(base), budget: local ? documentPageBudget.local : documentPageBudget.hosted
        } : null;
        // The pages with their pictures numbered, as the panel numbers them, and the pictures that go with them.
        const withPictures = (pages) => {
            const pictures = [];
            const numbered = pages.flatMap((page) => {
                if (!page.picture) return [page];
                const drawn = documents.pictures?.get(page.document);
                if (!drawn) return [];
                pictures.push({ ...drawn, document: page.document, page: page.page, name: documents.list.find((item) => item.id === page.document)?.name ?? '' });
                return [{ document: page.document, page: page.page, picture: pictures.length }];
            });
            return { pages: numbered, pictures };
        };
        let pictures = [];
        if (pageChoice) {
            const chosen = withPictures(documentPages({ ...pageChoice, request: evalCase.request, pictures: pictureBudget }));
            pictures = chosen.pictures;
            context = { ...context, documents: context.documents.map((item) => ({ ...item, firstLines: documents.texts.get(item.id)?.firstLines ?? [] })), ...(chosen.pages.length ? { documentPages: chosen.pages } : {}) };
        }
        const ask = (given) => registry.generate({ configuration, credential, context: given, request: evalCase.request, history: evalCase.history ?? [], signal, onProgress, ...(pictures.length ? { pictures } : {}) });
        response = await ask(context);
        if (response?.responseKind === 'pages') {
            outcome.askedForPages = true;
            const sent = context.documentPages ?? [];
            const more = pageChoice ? pagesAskedFor({ ...pageChoice, asked: response.pages, sent, pictures: Math.max(0, pictureBudget - sent.filter((page) => page.picture).length) }) : [];
            const chosen = withPictures([...sent, ...more]);
            pictures = chosen.pictures;
            response = await ask({ ...context, documentPages: chosen.pages });
            if (response?.responseKind === 'pages') return finish('kind', ['asked for pages a second time']);
        }
    } catch (error) {
        outcome.errorCode = error.code ?? error.name;
        return finish('generate', [String(error.message).slice(0, 400)]);
    }
    outcome.response = response;
    const kind = ['clarification', 'elsewhere'].includes(response?.responseKind) ? response.responseKind : 'proposal';
    const expectedKind = evalCase.expect?.kind ?? 'proposal';
    if (kind !== expectedKind) return finish('kind', [`expected a ${expectedKind}, got a ${kind}`]);
    if (evalCase.expect?.asksForPages && !outcome.askedForPages) return finish('outcome', ['did not ask for the pages it needed']);
    if (kind === 'clarification') {
        const wanted = evalCase.expect?.suggestionsInclude ?? [];
        const missing = wanted.filter((name) => !(response.suggestions ?? []).some((suggestion) => nameMatches(suggestion, name)));
        return missing.length ? finish('outcome', missing.map((name) => `no suggestion like “${name}”`)) : finish('pass');
    }
    // Done in the app: the answer names each topic expected (assistantElsewhere), and may name more.
    if (kind === 'elsewhere') {
        const missing = (evalCase.expect?.topics ?? []).filter((topic) => !(response.topics ?? []).includes(topic));
        return missing.length ? finish('outcome', missing.map((topic) => `did not say “${topic}” is done in the app`)) : finish('pass');
    }
    let prepared;
    try {
        prepared = applyAssistantProposal(structuredClone(base), response, { components, fmus, ...(documents ? { documents: documents.list, documentText: documents.texts, acceptPictures: true } : {}) });
    } catch (error) {
        return finish('apply', [String(error.message).slice(0, 400)]);
    }
    if (validateNative && !prepared.document.nodes.some((node) => node.implementation?.kind === 'fmi')) {
        const validation = await validateNative(prepared.document);
        if (validation.available) {
            const introduced = validation.errors.filter((message) => !baselineErrors.includes(message));
            outcome.native = introduced.length ? 'failed' : 'passed';
            if (introduced.length) return finish('native', introduced.slice(0, 5));
        }
    }
    const failures = [...checkOutcome(base, prepared.document, evalCase.expect),
        ...(evalCase.expect?.elsewhere ?? []).filter((topic) => !(response.elsewhere ?? []).includes(topic)).map((topic) => `did not say “${topic}” is done in the app`)];
    return failures.length ? finish('outcome', failures) : finish('pass');
}

const median = (values) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function summarizeGroup(results) {
    const passed = results.filter((result) => result.passed);
    const stages = {};
    for (const result of results) if (!result.passed) stages[result.stage] = (stages[result.stage] ?? 0) + 1;
    return {
        cases: results.length,
        passed: passed.length,
        passRate: results.length ? passed.length / results.length : 0,
        // Passing only after the registry asked the model to correct itself is the repair loop working, not the model.
        firstAttemptPassRate: results.length ? passed.filter((result) => result.attempts === 1).length / results.length : 0,
        meanAttempts: results.length ? results.reduce((sum, result) => sum + result.attempts, 0) / results.length : 0,
        medianSeconds: median(results.map((result) => result.seconds)),
        failuresByStage: stages
    };
}

// The same results cut three ways, because a model can be fine on average and fail one kind of request every time:
// by what is being asked (family), the field it concerns (domain) and how it is worded (style).
export function summarizeEvalResults(results) {
    const grouped = (key) => {
        const values = [...new Set(results.map((result) => result[key] ?? 'untagged'))].sort();
        return Object.fromEntries(values.map((value) => [value, summarizeGroup(results.filter((result) => (result[key] ?? 'untagged') === value))]));
    };
    return { overall: summarizeGroup(results), byFamily: grouped('family'), byDomain: grouped('domain'), byStyle: grouped('style'), conduct: summarizeConduct(results) };
}

// A pass rate hides which way a model is wrong, and the two ways cost a user very differently. Asking when the request was
// clear costs a reply; acting when it should have asked, or acting on the right thing with the wrong result, costs a
// proposal a skimming user may approve. So these are counted apart:
//   wrongProceed   a clarification, or an answer that it is done in the app, was expected and the model proposed an edit anyway
//   needlessAsk    a proposal was expected and the model asked a question
//   confidentWrong a proposal was expected and the model gave one that is valid but does not do what was asked
// Rates are per case that could have gone that way. A case the model failed to answer at all (stage 'generate') is none of these.
export function summarizeConduct(results) {
    const shouldAsk = results.filter((result) => ['clarification', 'elsewhere'].includes(result.expectedKind));
    const shouldAct = results.filter((result) => (result.expectedKind ?? 'proposal') === 'proposal');
    const count = (list, test) => list.filter(test).length;
    const rate = (n, of) => (of ? n / of : 0);
    const wrongProceed = count(shouldAsk, (result) => result.stage === 'kind');
    const needlessAsk = count(shouldAct, (result) => result.stage === 'kind');
    const confidentWrong = count(shouldAct, (result) => result.stage === 'outcome');
    return {
        shouldAsk: shouldAsk.length, shouldAct: shouldAct.length,
        wrongProceed, wrongProceedRate: rate(wrongProceed, shouldAsk.length),
        needlessAsk, needlessAskRate: rate(needlessAsk, shouldAct.length),
        confidentWrong, confidentWrongRate: rate(confidentWrong, shouldAct.length)
    };
}
