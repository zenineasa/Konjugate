/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Algebraic states (docs/proposals/algebraicConstraints.md, stage 2): a state whose kind is "algebraic" is found at every instant so that
// the sum of the parts reaching it is zero, 0 = Σ, where a Rate's parts are its rate and an Update's its next value. The file says so only
// where one is used:
//   - the state's `kind: "algebraic"`, with every other state saying its kind (a file that says no kinds settles every node's Updates, as
//     files did before kinds, so giving one state a kind gives them all one, as the editor's left side already does);
//   - `requires: ["algebraicStates"]`, which v3.1 and later refuse at open by name and the engine refuses at run (checkRequiredFeatures);
//   - a sentinel relationship first among the relationships (sentinelEdge), so that 1.x and 2.x, which read no `requires` and would integrate
//     a residual as a rate, refuse the file at open, naming it.
// markAlgebraicStates adds or removes those as the model needs them, in one step: removing the last algebraic state takes `requires` and the
// sentinel out, so the file is byte for byte one never given them. No DOM and no strings shown to people: the renderer, the engine handoff,
// the benchmarks' builder and the tests share it.

import { algebraicStatesNotice, algebraicStatesSentinelName, sentinelEdge } from './projectRequirements.mjs';
import { modelRelationships } from './modelRelationships.mjs';
import { sayKinds, saysKinds, termsReachingStates } from './ratesAndUpdates.mjs';
import { conditionStateReads, conditionsOf, hasConditions, isFoundState, isInstantState } from './conditions.mjs';

export const algebraicStatesRequirement = 'algebraicStates';
// The sentinel's name and the notice a component's description starts with: src/projectRequirements.mjs keeps them, so that relationship
// arrays' held form takes the notice off too.
export { algebraicStatesNotice, algebraicStatesSentinelName };

export const isAlgebraicState = (state) => state?.kind === 'algebraic';
// Found states and conditions (src/conditions.mjs) need what a balance needs, so every check here counts them: a node holding a found state or
// a balance, or a node or relationship holding a condition.
const holdsInstantStates = (node) => (node?.states ?? []).some(isInstantState);
const ownsConditions = (document) => (document?.nodes ?? []).some(hasConditions) || (document?.edges ?? []).some((edge) => edge?.sentinel === undefined && hasConditions(edge));

const isAlgebraicSentinel = (edge) => edge?.sentinel === algebraicStatesRequirement;

// The first algebraic state of the model, by its node's name and its own, { node, state }, or null: in its nodes, then in the definitions it
// holds (a subsystem's or a placed component's document, at any depth). What a refusal names (an export, until stage 5).
export function firstAlgebraicState(document) {
    for (const node of document?.nodes ?? []) {
        const state = (node?.states ?? []).find(isInstantState);
        if (state) return { node: node.name, state: state.name ?? state.symbol };
    }
    // A condition with no found state or balance in the model (which the model check refuses): named by its owner and its own name.
    for (const owner of [...(document?.nodes ?? []), ...(document?.edges ?? []).filter((edge) => edge?.sentinel === undefined)]) {
        const condition = conditionsOf(owner)[0];
        if (condition) return { node: owner.name, state: condition.name ?? '' };
    }
    for (const definition of document?.subsystemDefinitions ?? []) {
        const found = firstAlgebraicState(definition?.document);
        if (found) return found;
    }
    return null;
}

// Whether any state of the model is algebraic (its nodes, and the definitions it holds).
export const hasAlgebraicStates = (document) => firstAlgebraicState(document) !== null;

function largestId(document) {
    let largest = 0;
    const walk = (value) => {
        if (Array.isArray(value)) {
            for (const item of value) walk(item);
        } else if (value && typeof value === 'object') {
            for (const [key, item] of Object.entries(value)) {
                if ((key === 'id' || key.endsWith('Id')) && Number.isSafeInteger(item) && item > largest) largest = item;
                else if (typeof item === 'object') walk(item);
            }
        }
    };
    walk(document);
    return largest;
}

// The document with what its algebraic states need, and nothing when it has none: a new document (the given one is not changed). With an
// algebraic state, a file that said no kinds before is made to say every state's kind as the engine read it (sayKinds: the numbers of
// everything else stay as they were), `requires` lists "algebraicStates" (after `metadata`, where a released Konjugate writes it), the
// sentinels are the first relationships and a component block's description starts with the notice; without one, the requirement, the
// sentinels and the notice are taken out (the kinds the file says stay, as the editor's left side leaves them). Each definition document it
// holds (a subsystem's, a placed component's, at any depth) is given its own sentinel and notice, without the requirement, as relationship
// arrays' are (src/relationshipArrays.mjs, definitionFileForm): a released Konjugate places a subsystem out of a project file from it.
// The sentinels are at nodes the document has, at a state no node has (`stateId` -1), as arrays' are (relationshipArraysSentinelStateId):
// released versions refuse it at open, naming it, and keep it when they place the document as a component, which would drop one at a missing
// node, and with it the refusal. The first is at the node of the first algebraic state (else the first node); one more is at the first
// algebraic state's node in each other top-level subsystem holding one, for a released "place a subsystem out of this project file", which
// keeps only the relationships within the subsystem. Their ids are one more than any the document uses, and on, so they are the same at every
// save of the same model. Released placement shows its error only in its developer console, so the card it shows before Place says why: the
// notice, alone when there is no description, else before it and a space (docs/relationshipArrays.md, How a released Konjugate refuses it).
// `requirement: false` (a definition document) leaves `requires` as it is. A Rate state's starts near (`initialValueFixed: false`, stage 7) is
// kept only while something could move its start (a balance, a found state or a condition in the file, its definitions included): without,
// it is taken out with the rest, as the canvas no longer offers it. `startsNearUsed` (for a definition document) says whether the file
// holding it has any.
export function markAlgebraicStates(document, { requirement = true, startsNearUsed = null } = {}) {
    if (!document || typeof document !== 'object') return document;
    const own = (document.nodes ?? []).some(holdsInstantStates) || ownsConditions(document);
    const needed = own || hasAlgebraicStates(document);
    const edges = document.edges ?? [];
    const hasSentinel = edges.some(isAlgebraicSentinel);
    const required = Array.isArray(document.requires) ? document.requires : [];
    const lists = !requirement || required.includes(algebraicStatesRequirement) === needed;
    const kindsSaid = !own || !(document.nodes ?? []).some(holdsInstantStates) || saysKinds(withoutAlgebraicKinds(document.nodes ?? []));
    const noticed = !document.component || typeof document.component !== 'object' || hasNotice(document.component) === needed;
    const nearUsed = startsNearUsed ?? needed;
    const nearKept = nearUsed || !(document.nodes ?? []).some(startsNear);
    const definitions = markedDefinitions(document, nearUsed);
    if (needed === hasSentinel && lists && kindsSaid && noticed && nearKept && definitions === document.subsystemDefinitions) return document;
    let next = { ...document };
    if (definitions !== document.subsystemDefinitions) next.subsystemDefinitions = definitions;
    if (needed) {
        if (!kindsSaid) next.nodes = sayKindsAround(document.nodes ?? [], edges.filter((edge) => edge.sentinel === undefined));
        if (!hasSentinel) next.edges = [...sentinelsFor(next), ...edges];
        if (requirement && !required.includes(algebraicStatesRequirement)) next = withRequires(next, [...required, algebraicStatesRequirement]);
    } else {
        if (requirement) next = withRequires(next, required.filter((name) => name !== algebraicStatesRequirement));
        if (hasSentinel) next.edges = edges.filter((edge) => !isAlgebraicSentinel(edge));
    }
    if (!noticed) next.component = needed ? withNotice(document.component) : withoutNotice(document.component);
    if (!nearKept) next.nodes = (next.nodes ?? []).map((node) => (startsNear(node) ? { ...node, states: node.states.map(withoutStartsNear) } : node));
    return next;
}

const startsNear = (node) => (node?.states ?? []).some((state) => state && state.initialValueFixed !== undefined);
function withoutStartsNear(state) {
    if (!state || state.initialValueFixed === undefined) return state;
    const { initialValueFixed: unusedFixed, ...rest } = state;
    return rest;
}

export const algebraicStatesSentinelStateId = -1;

const hasNotice = (component) => typeof component.description === 'string'
    && (component.description === algebraicStatesNotice || component.description.startsWith(`${algebraicStatesNotice} `));
const withNotice = (component) => ({ ...component, description: typeof component.description === 'string' ? `${algebraicStatesNotice} ${component.description}` : algebraicStatesNotice });
function withoutNotice(component) {
    if (component.description === algebraicStatesNotice) {
        const { description: unusedDescription, ...rest } = component;
        return rest;
    }
    return { ...component, description: component.description.slice(algebraicStatesNotice.length + 1) };
}

// The top-level subsystem a subsystem is in (itself at the top), or null at the top: a function of the subsystem's id.
function topSubsystemOf(document) {
    const parentOf = new Map((document.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem.parentSubsystemId ?? null]));
    return (subsystemId) => {
        let id = subsystemId ?? null;
        for (const seen = new Set(); id !== null && parentOf.has(id) && parentOf.get(id) !== null && !seen.has(id);) { seen.add(id); id = parentOf.get(id); }
        return id;
    };
}

function sentinelsFor(document) {
    const largest = largestId(document);
    const made = (index, nodeId) => {
        const edge = sentinelEdge({ id: largest + 1 + index, name: algebraicStatesSentinelName, requirement: algebraicStatesRequirement });
        if (nodeId == null) return edge;
        return { ...edge, source: { nodeId, stateId: algebraicStatesSentinelStateId }, target: { nodeId, stateId: algebraicStatesSentinelStateId } };
    };
    const nodes = document.nodes ?? [];
    const holding = nodes.filter((item) => holdsInstantStates(item) || hasConditions(item));
    const first = holding[0] ?? nodes[0];
    if (first?.id == null) return [made(0, null)];
    const at = [first.id];
    const topOf = topSubsystemOf(document);
    const covered = new Set([topOf(first.subsystemId)]);
    for (const node of holding) {
        const top = topOf(node.subsystemId);
        if (top === null || covered.has(top)) continue;
        covered.add(top);
        at.push(node.id);
    }
    // A relationship's condition within one top-level subsystem is that subsystem's too (a rod kept by differentiating it, between two Rate
    // states, may be all it holds): its sentinel at the relationship's source there. One between two subsystems is neither's alone, as a
    // released placement keeps only the relationships within the subsystem.
    const byId = new Map(nodes.map((node) => [node.id, node]));
    for (const edge of document.edges ?? []) {
        if (edge?.sentinel !== undefined || !hasConditions(edge)) continue;
        const [source, target] = [edge.source, edge.target].map((end) => byId.get(Number(end !== null && typeof end === 'object' ? end.nodeId : end)));
        if (!source || !target) continue;
        const top = topOf(source.subsystemId);
        if (top === null || top !== topOf(target.subsystemId) || covered.has(top)) continue;
        covered.add(top);
        at.push(source.id);
    }
    return at.map((nodeId, index) => made(index, nodeId));
}

// The document with `requires` as given (none when empty), where a released Konjugate writes it: after `metadata`, or where it was.
function withRequires(document, requires) {
    if ('requires' in document) {
        if (requires.length) return { ...document, requires };
        const { requires: unusedRequires, ...rest } = document;
        return rest;
    }
    if (!requires.length) return document;
    if (!('metadata' in document)) return { ...document, requires };
    return Object.fromEntries(Object.entries(document).flatMap(([key, value]) => (key === 'metadata' ? [[key, value], ['requires', requires]] : [[key, value]])));
}

// The definitions held with each marked, or the same array when none changes. `startsNearUsed`: whether the file holding them could use a
// state's starts near.
function markedDefinitions(document, startsNearUsed) {
    const definitions = document.subsystemDefinitions;
    if (!Array.isArray(definitions)) return definitions;
    let changed = false;
    const next = definitions.map((definition) => {
        if (!definition?.document) return definition;
        const marked = markAlgebraicStates(definition.document, { requirement: false, startsNearUsed });
        if (marked === definition.document) return definition;
        changed = true;
        return { ...definition, document: marked };
    });
    return changed ? next : definitions;
}

function withoutAlgebraicKinds(nodes) {
    return nodes.map((node) => ({ ...node, states: (node.states ?? []).map((state) => {
        if (!isInstantState(state)) return state;
        const { kind, ...rest } = state;
        return rest;
    }) }));
}

// The nodes saying every state's kind as the engine read them before their algebraic states were chosen, those kept algebraic.
function sayKindsAround(nodes, edges) {
    const kept = new Map();
    for (const node of nodes) for (const state of node.states ?? []) if (isInstantState(state)) kept.set(state.id, state.kind);
    const copies = structuredClone(withoutAlgebraicKinds(nodes));
    sayKinds(copies, edges);
    for (const node of copies) for (const state of node.states ?? []) if (kept.has(state.id)) state.kind = kept.get(state.id);
    return copies;
}

// The algebraic states solved together (docs/proposals/algebraicConstraints.md, Newton blocks), as the editor's "solved together with ›"
// names them, worked out from the model's structure alone, before any run, as the engine's instant system works them out
// (engine/src/instantSystem.cpp): which unknowns each equation reads -- an algebraic state's residual, through its parts' bindings (the
// node's own terms, a program's, every relationship's reaching it, at either end of a two-way one, a relationship array's members among
// them); a Model Exchange FMU's output worked out at every instant, through the inputs it is bound to -- a matching of residuals to the
// algebraic states they determine (the state a residual is written on is bookkeeping, not causality; an FMU's output is its own), and the
// strongly connected sets of what the matched equations read. Each block holding an algebraic state is { states, nodeIds, links: [{ edgeId }] }:
// its unknowns (as the engine's run summary lists them, an FMU output solved with them among them), the nodes of its unknowns and residuals,
// and the relationships whose parts in its residuals read its unknowns; blocks in the order their residuals are solved, states and ids in
// ascending order. Rates and Updates read are known at the instant, and a ring of FMU outputs alone is no algebraic state's block. An unknown
// no residual is matched to is in no block: the validator refuses that model (constraintUndetermined). `nodes` and `edges` are a project
// document's or the canvas's own. A relationship array's members not among `edges` come from `relationshipArrays` (the document's entries,
// as a file or the app holds them) or from `membersTouching(nodeId)` (the canvas's: the members touching a node); either way only the
// members touching a node with an algebraic state are made, since only they reach a residual. An FMU's output depends on every input it is
// bound to unless `outputDependsOn(node, output)` gives the keys of those it depends on (its model description's dependencies, which the
// document does not hold).
// The bindings a part reaching a state reads: a node's own term's, its program's or a relationship's (an entry of termsReachingStates).
function partBindings(entry, nodesById, edgesById) {
    if (entry.type === 'sourceTerm') {
        const term = (nodesById.get(entry.nodeId)?.sourceTerms ?? []).find((candidate) => candidate.id === entry.termId);
        return term?.implementation && term.implementation.kind !== 'equation' ? term.implementation.bindings : term?.expressionModel?.bindings;
    }
    if (entry.type === 'program') return nodesById.get(entry.nodeId)?.implementation?.bindings;
    if (entry.type === 'relationship') {
        const edge = edgesById.get(entry.edgeId);
        return edge?.implementation && edge.implementation.kind !== 'equation' ? edge.implementation.bindings : edge?.equationModel?.bindings;
    }
    return [];
}

// The symbols an equation part's MathJSON uses (strings), or null for a part held as a program or with no MathJSON (all its bindings count).
function partExpression(entry, nodesById, edgesById) {
    if (entry.type === 'sourceTerm') {
        const term = (nodesById.get(entry.nodeId)?.sourceTerms ?? []).find((candidate) => candidate.id === entry.termId);
        return term?.implementation && term.implementation.kind !== 'equation' ? undefined : term?.expressionModel?.mathJson;
    }
    if (entry.type === 'relationship') {
        const edge = edgesById.get(entry.edgeId);
        if (entry.programOutput || (edge?.implementation && edge.implementation.kind !== 'equation')) return undefined;
        const outputs = edge?.equationModel?.outputs;
        // Its definitions read bindings too: what any of them uses counts.
        if (Array.isArray(outputs)) return ['List', outputs[entry.outputIndex]?.mathJson ?? null, ...(edge.equationModel.definitions ?? []).map((definition) => definition.mathJson ?? null)];
        return edge?.equationModel?.mathJson ?? edge?.equationModel?.output?.mathJson;
    }
    return undefined;
}
function expressionSymbols(expression, symbols = new Set()) {
    if (typeof expression === 'string') symbols.add(expression);
    else if (Array.isArray(expression)) expression.slice(1).forEach((item) => expressionSymbols(item, symbols));
    else if (expression && typeof expression === 'object' && typeof expression.sym === 'string') symbols.add(expression.sym);
    return symbols;
}

// What each balance's parts read (state ids), for conditionGroups (src/conditions.mjs): a function of a balance's state id. With `used`, an
// equation part reads only the bound states its MathJSON uses, as the engine's index reduction differentiates it (a part may bind more).
export function balanceReads(nodes, edges, { used = false } = {}) {
    const counted = (item) => item && item.enabled !== false && !item.deleted;
    const live = (nodes ?? []).filter(counted);
    const relationships = (edges ?? []).filter((edge) => counted(edge) && edge.sentinel === undefined);
    const reaching = termsReachingStates(live, relationships);
    const nodesById = new Map(live.map((node) => [node.id, node]));
    const edgesById = new Map(relationships.map((edge) => [edge.id, edge]));
    return (stateId) => [...new Set((reaching.get(Number(stateId)) ?? []).flatMap((entry) => {
        const expression = used ? partExpression(entry, nodesById, edgesById) : undefined;
        const symbols = expression === undefined ? null : expressionSymbols(expression);
        return (partBindings(entry, nodesById, edgesById) ?? [])
            .filter((binding) => binding?.kind === 'state' && (!symbols || symbols.has(binding.symbol))).map((binding) => Number(binding.stateId));
    }))];
}

export function algebraicBlocks(nodes, edges, { relationshipArrays = null, membersTouching = null, outputDependsOn = null } = {}) {
    const counted = (item) => item && item.enabled !== false && !item.deleted;
    const live = (nodes ?? []).filter(counted);
    const ownerOf = new Map();
    const foundStates = new Set();
    for (const node of live) {
        for (const state of node.states ?? []) {
            if (!isInstantState(state)) continue;
            ownerOf.set(Number(state.id), node.id);
            if (isFoundState(state)) foundStates.add(Number(state.id));
        }
    }
    if (!ownerOf.size) return [];
    const own = (edges ?? []).filter((edge) => counted(edge) && edge.sentinel === undefined);
    const touching = membersTouching ?? (relationshipArrays?.length
        ? ((view) => (nodeId) => view.touching(nodeId))(modelRelationships({ nodes: live, edges: edges ?? [], relationshipArrays }))
        : null);
    const relationships = [...own];
    if (touching) {
        const taken = new Set(own.map((edge) => edge.id));
        for (const nodeId of new Set(ownerOf.values())) {
            for (const member of touching(nodeId)) {
                if (!counted(member) || taken.has(member.id)) continue;
                taken.add(member.id);
                relationships.push(member);
            }
        }
    }
    // A Model Exchange FMU's outputs that are not its continuous states: values worked out at every instant from the inputs they depend on.
    const explicitReads = new Map();
    for (const node of live) {
        const implementation = node.implementation;
        if (implementation?.kind !== 'fmi' || implementation.interface !== 'modelExchange') continue;
        const continuous = new Set((implementation.states ?? []).map((entry) => Number(entry.stateId)));
        for (const output of implementation.outputs ?? []) {
            const stateId = Number(output.stateId);
            if (output.stateId == null || continuous.has(stateId) || ownerOf.has(stateId)) continue;
            const keys = outputDependsOn?.(node, output) ?? null;
            const inputs = (implementation.bindings ?? []).filter((binding) => binding?.kind === 'state' && (keys === null || keys.includes(binding.key)));
            explicitReads.set(stateId, inputs.map((binding) => Number(binding.stateId)));
            ownerOf.set(stateId, node.id);
        }
    }
    const isUnknown = (stateId) => ownerOf.has(stateId);
    const reaching = termsReachingStates(live, relationships);
    const nodesById = new Map(live.map((node) => [node.id, node]));
    const edgesById = new Map(relationships.map((edge) => [edge.id, edge]));
    const stateBindings = (bindings) => (bindings ?? []).filter((binding) => binding?.kind === 'state' && isUnknown(Number(binding.stateId))).map((binding) => Number(binding.stateId));
    const residuals = [...ownerOf.keys()].filter((stateId) => !explicitReads.has(stateId) && !foundStates.has(stateId)).sort((a, b) => a - b);
    // Each condition (src/conditions.mjs) an equation too, by its key `c<id>`: a node's on its node, a relationship's on its two ends.
    const conditionOwners = new Map();
    const liveIds = new Set(live.map((node) => node.id));
    for (const node of live) for (const condition of conditionsOf(node)) conditionOwners.set(`c${condition.id}`, { condition, ownerKind: 'node', ownerId: node.id, nodeIds: [node.id] });
    for (const edge of own) {
        const ends = [edge.source?.nodeId ?? edge.source, edge.target?.nodeId ?? edge.target];
        if (!ends.every((id) => liveIds.has(id))) continue;
        for (const condition of conditionsOf(edge)) conditionOwners.set(`c${condition.id}`, { condition, ownerKind: 'relationship', ownerId: edge.id, nodeIds: ends });
    }
    const equations = [...[...ownerOf.keys()].filter((stateId) => !foundStates.has(stateId)).sort((a, b) => a - b), ...conditionOwners.keys()];
    // What each equation reads, and through which relationship.
    const reads = new Map();
    const through = new Map();
    for (const [stateId, inputs] of explicitReads) reads.set(stateId, [...new Set(inputs.filter(isUnknown))].sort((a, b) => a - b));
    for (const equation of residuals) {
        const read = new Set();
        for (const entry of reaching.get(equation) ?? []) {
            for (const unknown of stateBindings(partBindings(entry, nodesById, edgesById))) {
                read.add(unknown);
                if (entry.type !== 'relationship') continue;
                const key = `${equation}:${unknown}`;
                if (!through.has(key)) through.set(key, new Set());
                through.get(key).add(entry.edgeId);
            }
        }
        reads.set(equation, [...read].sort((a, b) => a - b));
    }
    for (const [key, owned] of conditionOwners) {
        const read = conditionStateReads(owned.condition).filter(isUnknown).sort((a, b) => a - b);
        reads.set(key, read);
        if (owned.ownerKind !== 'relationship') continue;
        for (const unknown of read) {
            if (!through.has(`${key}:${unknown}`)) through.set(`${key}:${unknown}`, new Set());
            through.get(`${key}:${unknown}`).add(owned.ownerId);
        }
    }
    // A maximum matching of residuals to algebraic states (augmenting paths, residuals and states in ascending order, so the same model gives
    // the same blocks), each residual preferring the state it is written on; each FMU output is its own.
    const matchedTo = new Map();
    const equationOf = new Map();
    for (const stateId of explicitReads.keys()) {
        matchedTo.set(stateId, stateId);
        equationOf.set(stateId, stateId);
    }
    const augment = (equation, seen) => {
        const candidates = reads.get(equation).filter((unknown) => !explicitReads.has(unknown));
        const order = candidates.includes(equation) ? [equation, ...candidates.filter((unknown) => unknown !== equation)] : candidates;
        for (const unknown of order) {
            if (seen.has(unknown)) continue;
            seen.add(unknown);
            if (!equationOf.has(unknown) || augment(equationOf.get(unknown), seen)) {
                equationOf.set(unknown, equation);
                matchedTo.set(equation, unknown);
                return true;
            }
        }
        return false;
    };
    for (const equation of [...residuals, ...conditionOwners.keys()]) augment(equation, new Set());
    // The equations a matched equation needs first: those matched to the unknowns it reads. Strongly connected sets (Tarjan's algorithm, kept
    // iterative for large models) come out each after every set it needs.
    const needs = (equation) => reads.get(equation).filter((unknown) => equationOf.has(unknown) && equationOf.get(unknown) !== equation).map((unknown) => equationOf.get(unknown));
    const index = new Map();
    const low = new Map();
    const stack = [];
    const onStack = new Set();
    const sets = [];
    let visited = 0;
    for (const root of equations) {
        if (!matchedTo.has(root) || index.has(root)) continue;
        const calls = [[root, needs(root), 0]];
        index.set(root, visited); low.set(root, visited++); stack.push(root); onStack.add(root);
        while (calls.length) {
            const call = calls.at(-1);
            const [at, next] = call;
            if (call[2] < next.length) {
                const to = next[call[2]++];
                if (!index.has(to)) {
                    index.set(to, visited); low.set(to, visited++); stack.push(to); onStack.add(to);
                    calls.push([to, needs(to), 0]);
                } else if (onStack.has(to)) low.set(at, Math.min(low.get(at), index.get(to)));
                continue;
            }
            if (low.get(at) === index.get(at)) {
                const members = [];
                let member;
                do { member = stack.pop(); onStack.delete(member); members.push(member); } while (member !== at);
                if (members.some((equation) => !explicitReads.has(equation))) sets.push(members);
            }
            calls.pop();
            if (calls.length) low.set(calls.at(-1)[0], Math.min(low.get(calls.at(-1)[0]), low.get(at)));
        }
    }
    return sets.map((members) => {
        const states = members.map((equation) => matchedTo.get(equation)).sort((a, b) => a - b);
        const inBlock = new Set(states);
        const held = members.filter((equation) => conditionOwners.has(equation)).map((equation) => conditionOwners.get(equation));
        const nodeIds = [...new Set([...states, ...members.filter((equation) => !conditionOwners.has(equation))].map((stateId) => ownerOf.get(stateId))
            .concat(held.filter((owned) => owned.ownerKind === 'node').map((owned) => owned.ownerId)))].sort((a, b) => a - b);
        const edgeIds = new Set();
        for (const equation of members) for (const unknown of reads.get(equation)) if (inBlock.has(unknown)) for (const edgeId of through.get(`${equation}:${unknown}`) ?? []) edgeIds.add(edgeId);
        const conditions = held.map((owned) => ({ ownerKind: owned.ownerKind, ownerId: owned.ownerId, conditionId: owned.condition.id }));
        return { states, nodeIds, links: [...edgeIds].sort((a, b) => a - b).map((edgeId) => ({ edgeId })), ...(conditions.length ? { conditions } : {}) };
    });
}
