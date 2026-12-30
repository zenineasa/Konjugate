/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Conditions and found states (docs/proposals/algebraicConstraints.md, Conditions and found states). Three things never share a row: a
// state's equation (x =, dx/dt =, or the balance 0 = the sum of what reaches it), a term a relationship adds to its nodes' equations, and a
// condition, an equation left = right that holds at every instant, owned by a node or a relationship. A state may be found (`kind: "found"`):
// an unknown with no equation and no parts, which the conditions around it pick. A node or relationship keeps its conditions in `conditions`,
// written only when it has one, each
//   { id, name, left: { latex, mathJson }, right: { latex, mathJson }, bindings, parameters? }
// with the bindings its two sides read, as a reset keeps them (src/resets.mjs): a node's condition its own states, its own parameters and the
// time; a relationship's both its ends' states (by role, as its equation's), the relationship's parameters and the time. Its residual is
// left - right. A file with a found state or a condition says so as one with a balance does (src/algebraicStates.mjs: `requires` and the
// sentinel). This module reads what is typed into a condition's two sides and works out how conditions and found states group and count,
// before any run, as the engine's plan does (engine/src/conditionPlan.cpp); it has no DOM.

import { bindingsRead, reconcileEquationBindings, timeBinding, validateEquationLatex } from './equationModel.mjs';
import { renameSymbols } from './stateEquations.mjs';

export const isFoundState = (state) => state?.kind === 'found';
export const isBalanceState = (state) => state?.kind === 'algebraic';
// A found state or a balance: the unknowns found at every instant.
export const isInstantState = (state) => isFoundState(state) || isBalanceState(state);

export const conditionsOf = (owner) => (Array.isArray(owner?.conditions) ? owner.conditions : []);
export const hasConditions = (owner) => conditionsOf(owner).length > 0;
// A node's conditions' own parameters, which are the node's parameters as its own parts' are (its Parameters tab, live control, fitting,
// shared parameters). A relationship's conditions read the relationship's own parameters.
export const nodeConditionParameters = (node) => conditionsOf(node).flatMap((condition) => condition.parameters ?? []);

// Whether a relationship only holds: it has conditions and no equation, program or several equations, as a rigid rod. It adds no term to
// either end (the engine's relationshipHoldsOnly).
export function relationshipHoldsOnly(edge) {
    if (!hasConditions(edge)) return false;
    if (edge.implementation && edge.implementation.kind !== 'equation') return false;
    if (Array.isArray(edge.equationModel?.outputs)) return false;
    return !String(edge.equationModel?.latex ?? '').trim() && !String(edge.equation ?? '').trim();
}

// The symbols an expression names.
function symbolsIn(expression, into = new Set()) {
    if (typeof expression === 'string') {
        if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(expression) && !['True', 'False', 'Pi', 'ExponentialE'].includes(expression)) into.add(expression);
    } else if (Array.isArray(expression)) {
        expression.slice(1).forEach((operand) => symbolsIn(operand, into));
    }
    return into;
}

// The symbols a condition's two sides read.
export const conditionSymbols = (condition) => symbolsIn(condition?.right?.mathJson, symbolsIn(condition?.left?.mathJson));

// The states a condition reads (ids), each once, in the order its bindings list them.
export function conditionStateReads(condition) {
    const used = conditionSymbols(condition);
    const reads = [];
    for (const binding of condition?.bindings ?? []) {
        if (binding?.kind !== 'state' || !used.has(binding.symbol)) continue;
        const id = Number(binding.stateId);
        if (!reads.includes(id)) reads.push(id);
    }
    return reads;
}

// left - right, as the engine works it out; null while a side cannot be read.
export function conditionResidual(condition) {
    const left = condition?.left?.mathJson;
    const right = condition?.right?.mathJson;
    if (left === null || left === undefined || right === null || right === undefined) return null;
    return ['Add', left, ['Negate', right]];
}

// ---- Editing a condition ------------------------------------------------------------------------------------------------------
// What a node's condition may read: every state of its node, its own parameters, and the time.
export function nodeConditionCandidates(definition, condition = {}) {
    const bindings = [
        ...(definition.states ?? []).map((state) => ({ kind: 'state', nodeId: definition.id, stateId: state.id, symbol: state.symbol, label: state.symbol })),
        ...(condition.parameters ?? []).map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol, label: parameter.symbol }))
    ];
    const previousTime = (condition.bindings ?? []).find((binding) => binding.kind === 'time');
    return [...bindings, timeBinding(new Set(bindings.map((binding) => binding.symbol)), previousTime?.symbol)];
}

const endId = (edge, role) => {
    const end = edge?.[role];
    return end !== null && typeof end === 'object' ? end.nodeId : end;
};

// The relationship's two end nodes from `nodes` (the canvas's definitions or a document's nodes).
export function conditionEnds(edge, nodes) {
    const byId = new Map((nodes ?? []).map((node) => [node.id, node]));
    return { sourceNode: byId.get(endId(edge, 'source')) ?? null, targetNode: byId.get(endId(edge, 'target')) ?? null };
}

// What a relationship's condition may read: both ends' states, the relationship's parameters and the time, each with the symbol the
// relationship's equation (or this condition) already uses for it, so one name means one thing on the card.
export function relationshipConditionCandidates(edge, nodes, condition = {}) {
    const { sourceNode, targetNode } = conditionEnds(edge, nodes);
    const existing = [...(condition.bindings ?? []), ...(edge.equationModel?.bindings ?? [])];
    return reconcileEquationBindings(existing, sourceNode, targetNode, edge.parameters ?? []);
}

// One side of a condition: an equation like any other.
export function readConditionSide(latex, candidates) {
    const text = String(latex ?? '').trim();
    if (!text) return { valid: false, mathJson: null, symbols: [], unknownSymbols: [], problems: [{ kind: 'empty', message: '' }] };
    return validateEquationLatex(text, candidates);
}

const newNames = (sides, candidates) => new Set(sides.flatMap((latex) => readConditionSide(latex, candidates).unknownSymbols ?? [])
    .filter((symbol) => /^[A-Za-z][A-Za-z0-9]*$/.test(symbol)));

// A node's condition as the file keeps it, from what was typed: its name and two sides read, with the bindings either reads. A name typed
// that is neither a state of the node nor one of the condition's parameters becomes a parameter of the condition (value 1, set on the
// node's Parameters tab, under the condition) when `newId` gives ids, so L reads at once.
export function nodeConditionFromFields(definition, condition, { name = condition.name ?? '', left = condition.left?.latex ?? '', right = condition.right?.latex ?? '', newId = null } = {}) {
    if (newId) {
        const unknown = newNames([left, right], nodeConditionCandidates(definition, condition));
        if (unknown.size) condition = { ...condition, parameters: [...(condition.parameters ?? []), ...[...unknown].map((symbol) => ({ id: newId(), name: symbol, symbol, value: 1, unit: '', mode: 'constant' }))] };
    }
    const candidates = nodeConditionCandidates(definition, condition);
    const leftRead = readConditionSide(left, candidates);
    const rightRead = readConditionSide(right, candidates);
    const read = new Set([...bindingsRead(candidates, leftRead), ...bindingsRead(candidates, rightRead)].map((binding) => binding.symbol));
    const { id, name: _name, left: _left, right: _right, bindings: _bindings, parameters: _parameters, ...rest } = condition;
    return {
        id,
        name: String(name),
        left: { latex: String(left), mathJson: leftRead.valid ? leftRead.mathJson : null },
        right: { latex: String(right), mathJson: rightRead.valid ? rightRead.mathJson : null },
        bindings: candidates.filter((binding) => (binding.kind === 'parameter' ? true : read.has(binding.symbol))).map(({ label, ...binding }) => binding),
        parameters: condition.parameters ?? [],
        ...rest
    };
}

// A node's conditions after its states or their parameters were renamed: each side written with the new names, wherever a binding still
// names a state or a parameter by the name it had, and read again, so the condition reads what it read before. Changes `definition` (a
// snapshot being edited); a condition with nothing renamed is kept as it is.
const latexName = (symbol) => (String(symbol).length === 1 ? String(symbol) : `\\mathrm{${symbol}}`);
export function refreshNodeConditions(definition) {
    if (!hasConditions(definition)) return definition;
    const states = new Map((definition.states ?? []).map((state) => [Number(state.id), state]));
    definition.conditions = definition.conditions.map((condition) => {
        const parameters = new Map((condition.parameters ?? []).map((parameter) => [Number(parameter.id), parameter]));
        const renames = new Map();
        for (const binding of condition.bindings ?? []) {
            const now = binding.kind === 'state' ? states.get(Number(binding.stateId))?.symbol
                : binding.kind === 'parameter' ? parameters.get(Number(binding.parameterId))?.symbol : undefined;
            if (now !== undefined && now !== binding.symbol) renames.set(binding.symbol, latexName(now));
        }
        if (!renames.size) return condition;
        const scope = condition.bindings ?? [];
        return nodeConditionFromFields(definition, condition, {
            left: renameSymbols(condition.left?.latex ?? '', renames, scope),
            right: renameSymbols(condition.right?.latex ?? '', renames, scope)
        });
    });
    return definition;
}

// A relationship's condition as the file keeps it, from what was typed, in stored names (sourceX): { condition, parameters }, `parameters`
// the relationship's, with a new one (value 1) for each name typed that is neither an end's state nor one of them, when `newId` gives ids.
export function relationshipConditionFromFields(edge, nodes, condition, { name = condition.name ?? '', left = condition.left?.latex ?? '', right = condition.right?.latex ?? '', newId = null } = {}) {
    let parameters = edge.parameters ?? [];
    if (newId) {
        const unknown = newNames([left, right], relationshipConditionCandidates(edge, nodes, condition));
        if (unknown.size) parameters = [...parameters, ...[...unknown].map((symbol) => ({ id: newId(), name: symbol, symbol, value: 1, unit: '', mode: 'constant' }))];
    }
    const candidates = relationshipConditionCandidates({ ...edge, parameters }, nodes, condition);
    const leftRead = readConditionSide(left, candidates);
    const rightRead = readConditionSide(right, candidates);
    const read = new Set([...bindingsRead(candidates, leftRead), ...bindingsRead(candidates, rightRead)].map((binding) => binding.symbol));
    const { id, name: _name, left: _left, right: _right, bindings: _bindings, ...rest } = condition;
    return {
        parameters,
        condition: {
            id,
            name: String(name),
            left: { latex: String(left), mathJson: leftRead.valid ? leftRead.mathJson : null },
            right: { latex: String(right), mathJson: rightRead.valid ? rightRead.mathJson : null },
            bindings: candidates.filter((binding) => read.has(binding.symbol)).map(({ label, ...binding }) => binding),
            ...rest
        }
    };
}

// The relationships conditionGroups counts, as the engine does, from those an editor holds (`edges`: its own relationships, one member of each
// array for each node it touches, and every member touching a node being edited, src/modelRelationships.mjs): every member of an array whose
// members bear on the counts, its definition holding a condition or a node it joins holding a found state or a balance, in place of those of
// its members held. Another array's members hold no condition and read no unknown, so the editor's few stand for them. `view` is the model's
// relationships (modelRelationships) making each member with its array's id (`arrayId`), as the app's does; `nodes` the model's nodes. The
// given `edges` when no array needs it.
export function conditionRelationships(view, nodes, edges) {
    const holders = new Set((nodes ?? []).filter((node) => node && !node.deleted && (node.states ?? []).some(isInstantState)).map((node) => node.id));
    const counted = (view?.arrays ?? []).filter((record) => conditionsOf(record.definition).length || view.nodesOf(record).some((id) => holders.has(id)));
    if (!counted.length) return edges;
    const expanded = new Set(counted.map((record) => record.id));
    const members = counted.flatMap((record) => [...view.members({ record })]);
    return [...(edges ?? []).filter((edge) => !expanded.has(edge.arrayId)), ...members];
}

// ---- How conditions and found states group and count ------------------------------------------------------------------------------
// Every condition of the model and every found or balance state, grouped by what is solved together, as the engine's plan checks them
// (engine/src/conditionPlan.cpp): the unknowns are the found and balance states, the equations the balances and the conditions, and two of
// them are together when an equation reads an unknown. Each group holding a condition or a found state is
//   { conditions: [{ ownerKind: 'node' | 'relationship', ownerId, conditionId }], found: [stateId], balances: [stateId], nodeIds, edgeIds,
//     matched: boolean, short: number, extra: number }
// `matched` when every equation of the group finds an unknown of its own and every unknown an equation (a maximum matching is perfect);
// `short` the unknowns no equation is left for (too few conditions), `extra` the equations no unknown is left for (too many). A balance's
// reads come from `reaching(stateId)`: the bindings of the parts reaching it (src/algebraicStates.mjs gives them), as [stateId].
// `nodes` and `edges` are a document's or the canvas's own; disabled ones, and relationships to a disabled node, are left out.
// With `differentiate` (the editor's view since index reduction, docs/proposals/algebraicConstraints.md, Higher index: refuse first, then
// reduce): an equation reading no unknown, only Rate states (a rod's length on positions, a balance of inertial pipes' flows), is read as the
// engine keeps it, differentiated in time until it reaches unknowns through the Rate states' parts (`balanceReads` of a Rate state gives what
// its parts read), at most three times; its entry then says `differentiated` (how many times; the index is one more), and it finds the
// unknowns it reaches (`finds`). The Rate states' parts are followed through `differentiatedReads` (by default `balanceReads`): the editor gives
// what their MathJSON uses, as the engine differentiates it, where a part may bind more than it reads. Code export leaves it out, refusing
// such an equation as unmatched.
export function conditionGroups(nodes, edges, balanceReads = () => [], { differentiate = false, differentiatedReads = balanceReads } = {}) {
    const counted = (item) => item && item.enabled !== false && !item.deleted;
    const live = (nodes ?? []).filter(counted);
    const liveIds = new Set(live.map((node) => node.id));
    const ownerOf = new Map();
    const found = new Set();
    for (const node of live) {
        for (const state of node.states ?? []) {
            if (!isInstantState(state)) continue;
            ownerOf.set(Number(state.id), node.id);
            if (isFoundState(state)) found.add(Number(state.id));
        }
    }
    const rates = new Set();
    for (const node of live) for (const state of node.states ?? []) if (!isInstantState(state) && state.kind !== 'update') rates.add(Number(state.id));
    // What an equation reading `reads` (every state it reads) finds when differentiated: { differentiated, reads } or null.
    const reached = (reads) => {
        if (!differentiate || !reads.length || reads.some((id) => ownerOf.has(id)) || !reads.some((id) => rates.has(id))) return null;
        let level = new Set(reads);
        for (let times = 1; times <= 3; times += 1) {
            const next = new Set(level);
            for (const id of level) if (rates.has(id)) differentiatedReads(id).map(Number).forEach((read) => next.add(read));
            const unknowns = [...next].filter((id) => ownerOf.has(id));
            if (unknowns.length) return { differentiated: times, reads: unknowns };
            if (next.size === level.size) return null;
            level = next;
        }
        return null;
    };
    const equations = [];
    for (const stateId of [...ownerOf.keys()].sort((a, b) => a - b)) {
        if (found.has(stateId)) continue;
        const all = [...new Set(balanceReads(stateId).map(Number))];
        const kept = reached(all);
        equations.push({ key: `b${stateId}`, balance: stateId, reads: kept ? kept.reads : all.filter((id) => ownerOf.has(id)), ...(kept ? { differentiated: kept.differentiated } : {}) });
    }
    const ownedConditions = [];
    for (const node of live) for (const condition of conditionsOf(node)) ownedConditions.push({ ownerKind: 'node', ownerId: node.id, condition, ends: [node.id] });
    for (const edge of (edges ?? []).filter((item) => counted(item) && item.sentinel === undefined)) {
        const ends = [endId(edge, 'source'), endId(edge, 'target')];
        if (!ends.every((id) => liveIds.has(id))) continue;
        for (const condition of conditionsOf(edge)) ownedConditions.push({ ownerKind: 'relationship', ownerId: edge.id, condition, ends });
    }
    for (const owned of ownedConditions) {
        const all = conditionStateReads(owned.condition);
        const kept = reached(all);
        equations.push({ key: `c${owned.condition.id}`, owned, reads: kept ? kept.reads : all.filter((id) => ownerOf.has(id)), ...(kept ? { differentiated: kept.differentiated } : {}) });
    }
    // A maximum matching (augmenting paths), balances first and each preferring its own state.
    const unknownOf = new Map();
    const matchOf = new Map();
    const augment = (equation, seen) => {
        const order = equation.balance !== undefined && equation.reads.includes(equation.balance)
            ? [equation.balance, ...equation.reads.filter((id) => id !== equation.balance)] : equation.reads;
        for (const unknown of order) {
            if (seen.has(unknown)) continue;
            seen.add(unknown);
            if (!unknownOf.has(unknown) || augment(unknownOf.get(unknown), seen)) {
                unknownOf.set(unknown, equation);
                matchOf.set(equation.key, unknown);
                return true;
            }
        }
        return false;
    };
    for (const equation of equations) augment(equation, new Set());
    // Connected parts of equations and unknowns.
    const parent = new Map();
    const findRoot = (key) => {
        let root = key;
        while (parent.get(root) !== root) root = parent.get(root);
        parent.set(key, root);
        return root;
    };
    const join = (a, b) => parent.set(findRoot(a), findRoot(b));
    for (const stateId of ownerOf.keys()) parent.set(`s${stateId}`, `s${stateId}`);
    for (const equation of equations) {
        parent.set(equation.key, equation.key);
        for (const unknown of equation.reads) join(equation.key, `s${unknown}`);
    }
    const groups = new Map();
    const groupOf = (key) => {
        const root = findRoot(key);
        if (!groups.has(root)) groups.set(root, { conditions: [], found: [], balances: [], nodeIds: new Set(), edgeIds: new Set(), short: 0, extra: 0 });
        return groups.get(root);
    };
    for (const [stateId, nodeId] of ownerOf) {
        const group = groupOf(`s${stateId}`);
        (found.has(stateId) ? group.found : group.balances).push(stateId);
        group.nodeIds.add(nodeId);
        if (!unknownOf.has(stateId)) group.short += 1;
    }
    for (const equation of equations) {
        const group = groupOf(equation.key);
        if (!matchOf.has(equation.key)) group.extra += 1;
        if (!equation.owned) continue;
        const { ownerKind, ownerId, condition } = equation.owned;
        group.conditions.push({ ownerKind, ownerId, conditionId: condition.id, ...(equation.differentiated ? { differentiated: equation.differentiated, finds: equation.reads } : {}) });
        if (ownerKind === 'relationship') group.edgeIds.add(ownerId); else group.nodeIds.add(ownerId);
    }
    return [...groups.values()]
        .filter((group) => group.conditions.length || group.found.length)
        .map((group) => ({
            ...group,
            found: group.found.sort((a, b) => a - b),
            balances: group.balances.sort((a, b) => a - b),
            nodeIds: [...group.nodeIds].sort((a, b) => a - b),
            edgeIds: [...group.edgeIds].sort((a, b) => a - b),
            matched: group.short === 0 && group.extra === 0
        }));
}
