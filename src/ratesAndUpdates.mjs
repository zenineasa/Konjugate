/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { t } from './i18n.mjs';
import { relationshipResetsOnly } from './resets.mjs';
import { relationshipHoldsOnly } from './conditions.mjs';
import { modelRelationships } from './modelRelationships.mjs';

// Rates and Updates (docs/proposals/ratesAndUpdates.md), as the canvas and code export see them: what each state is, every
// term that reaches it, and moving a file between the two ways of saying it -- by its states' `kind` (explicit), or, in a
// file written before, by `setsValue` markers and relationships' several equations (legacy), which settles every node.
//
// It reads a project document's nodes and relationships, or the canvas's own definitions of them: a node's `name` or
// `title`, a relationship's endpoints as `{ nodeId, stateId }` or as `source`/`sourceStateId`. No DOM, so `npm test` runs it.

const nodeName = (node) => node.name ?? node.title ?? '';
const edgeName = (edge) => edge.name ?? edge.title ?? '';
const endpoint = (edge, role) => {
    const value = edge[role];
    if (value && typeof value === 'object') return { nodeId: value.nodeId, stateId: value.stateId || null };
    return { nodeId: value, stateId: edge[`${role}StateId`] || null };
};
const enabled = (item) => item.enabled !== false && !item.deleted;
const present = (item) => !item.deleted;
// The state a node's source term reaches: a program's output, or the equation's, or the state its `state` symbol names.
export function sourceTermStateId(node, term) {
    const programmable = term.implementation && ['cpp', 'python', 'plugin'].includes(term.implementation.kind);
    const stateId = programmable ? term.implementation.output?.stateId : term.expressionModel?.output?.stateId;
    return stateId ?? (programmable ? null : (node.states ?? []).find((state) => state.symbol === term.state)?.id ?? null);
}

// Whether the file says its states' kinds. One state saying it is enough: the engine then reads every state that says
// nothing as a Rate, and settles only the nodes that say so.
export function saysKinds(nodes) {
    return nodes.some((node) => (node.states ?? []).some((state) => state.kind !== undefined));
}

// Every term that reaches a state, by state id, in the order a person reads them: the node's own source terms, then its
// program's outputs, then relationships. Each is { type: 'sourceTerm' | 'program' | 'relationship', nodeId, termId?,
// edgeId?, outputKey?, outputIndex?, role?, setsValue, reciprocal? } -- `setsValue` as the file says it, `reciprocal` for the
// other end of a bidirectional relationship, which adds the same rate with the opposite sign. A disabled node's or
// relationship's terms reach nothing, unless `includeDisabled` asks for every term as it would be with them on; each of
// those then says `off`.
export function termsReachingStates(nodes, edges, { includeDisabled = false } = {}) {
    const counts = includeDisabled ? present : enabled;
    const reaching = new Map();
    let off = false;
    const add = (stateId, term) => {
        if (stateId == null || stateId === '') return;
        const key = Number(stateId);
        if (!reaching.has(key)) reaching.set(key, []);
        reaching.get(key).push(off ? { ...term, off: true } : term);
    };
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const firstStateId = (nodeId) => nodesById.get(nodeId)?.states?.[0]?.id ?? null;
    for (const node of nodes) {
        if (!counts(node)) continue;
        off = !enabled(node);
        for (const term of node.sourceTerms ?? []) {
            add(sourceTermStateId(node, term), { type: 'sourceTerm', nodeId: node.id, termId: term.id, setsValue: term.setsValue === true });
        }
        // An FMU integrated by Konjugate (Model Exchange, docs/proposals/modelExchange.md): its continuous states take the rates it gives,
        // and the outputs it works out at the stages are written at every stage, never integrated, which the engine reads as a program
        // output adding no value after the step: neither sets a value, so a model made to say its kinds says Rate for both.
        const exchange = node.implementation?.kind === 'fmi' && node.implementation.interface === 'modelExchange';
        for (const output of node.implementation?.outputs ?? []) {
            add(output.stateId, { type: 'program', nodeId: node.id, outputKey: output.key, setsValue: !exchange && (output.setsValue === true || node.implementation.kind === 'fmi') });
        }
        if (exchange) {
            const outputStates = new Set((node.implementation.outputs ?? []).map((output) => output.stateId));
            for (const entry of node.implementation.states ?? []) {
                if (!outputStates.has(entry.stateId)) add(entry.stateId, { type: 'program', nodeId: node.id, outputKey: entry.key, setsValue: false });
            }
        }
    }
    for (const edge of edges) {
        if (!counts(edge)) continue;
        const source = endpoint(edge, 'source');
        const target = endpoint(edge, 'target');
        if (!counts(nodesById.get(source.nodeId) ?? {}) || !counts(nodesById.get(target.nodeId) ?? {})) continue;
        off = !enabled(edge) || !enabled(nodesById.get(source.nodeId) ?? {}) || !enabled(nodesById.get(target.nodeId) ?? {});
        const nodeIdOf = (role) => (role === 'source' ? source.nodeId : target.nodeId);
        // A relationship that only resets (a collision, docs/proposals/resetAtEvent.md) adds no term to either end.
        if (relationshipResetsOnly(edge)) continue;
        // Nor does one that only holds (a rigid rod, docs/proposals/algebraicConstraints.md, Conditions and found states).
        if (relationshipHoldsOnly(edge)) continue;
        const outputs = edge.equationModel?.outputs;
        if (Array.isArray(outputs)) {
            outputs.forEach((output, outputIndex) => add(output.stateId, {
                type: 'relationship', edgeId: edge.id, nodeId: nodeIdOf(output.role), outputIndex, role: output.role, setsValue: true
            }));
            continue;
        }
        // A program with several outputs (implementation.outputs): each reaches its state, a rate or a value as that state's kind says.
        const programOutputs = edge.implementation?.outputs;
        if (Array.isArray(programOutputs) && programOutputs.length) {
            programOutputs.forEach((output, outputIndex) => add(output.stateId, {
                type: 'relationship', edgeId: edge.id, nodeId: nodeIdOf(output.role === 'source' ? 'source' : 'target'), outputIndex, outputKey: output.key,
                role: output.role === 'source' ? 'source' : 'target', setsValue: false, programOutput: true
            }));
            continue;
        }
        const output = edge.implementation?.output ?? edge.equationModel?.output ?? { role: 'target', stateId: target.stateId };
        const role = output.role === 'source' ? 'source' : 'target';
        const stateId = output.stateId || (role === 'source' ? source.stateId : target.stateId) || firstStateId(nodeIdOf(role));
        add(stateId, { type: 'relationship', edgeId: edge.id, nodeId: nodeIdOf(role), role, setsValue: false });
        if (edge.directionality === 'bidirectional') {
            const otherRole = role === 'source' ? 'target' : 'source';
            const other = (otherRole === 'source' ? source.stateId : target.stateId) || firstStateId(nodeIdOf(otherRole));
            add(other, { type: 'relationship', edgeId: edge.id, nodeId: nodeIdOf(otherRole), role: otherRole, setsValue: false, reciprocal: true });
        }
    }
    return reaching;
}

// What each state is, by state id: { kind: 'rate' | 'update' | 'algebraic' | 'found', said } -- `said` when the file says it (only a file
// says 'algebraic' or 'found': docs/proposals/algebraicConstraints.md). A state that says
// no kind is an Update when a setsValue source term, a program's setsValue output or a relationship's several equations
// set it, and a Rate otherwise, as the engine reads it -- in a file that says no kind at all, and for a state placed or
// pasted into one that does. A state's kind is the same whether its node is on or off, so a disabled node's own terms, and a
// disabled relationship's, count.
export function stateKinds(nodes, edges) {
    const reaching = termsReachingStates(nodes, edges, { includeDisabled: true });
    const kinds = new Map();
    for (const node of nodes) {
        for (const state of node.states ?? []) {
            if (state.kind !== undefined) {
                kinds.set(Number(state.id), { kind: ['update', 'algebraic', 'found'].includes(state.kind) ? state.kind : 'rate', said: true });
                continue;
            }
            const setByValue = (reaching.get(Number(state.id)) ?? []).some((term) => term.setsValue);
            kinds.set(Number(state.id), { kind: setByValue ? 'update' : 'rate', said: false });
        }
    }
    return kinds;
}

const statedLimit = (item) => (Number.isSafeInteger(item?.updatesLimit) && item.updatesLimit > 0 ? item.updatesLimit : null);

const saysUpdates = (item) => item?.updates === 'settle' || item?.updates === 'oncePerStep';

// The subsystems a node is in, innermost first, as far as the nearest that says how its nodes' Updates are worked out,
// that one included (docs/proposals/updateTiming.md, a node that opts out of its subsystem's settling).
function subsystemsAround(node, subsystems = []) {
    const byId = new Map((subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    const around = [];
    const seen = new Set();
    for (let at = byId.get(node.subsystemId); at && !seen.has(at.id); at = byId.get(at.parentSubsystemId)) {
        seen.add(at.id);
        around.push(at);
    }
    return around;
}

// The nearest subsystem a node is in that says how its Updates are worked out (`settle` or `oncePerStep`), or null: what
// the node follows when it says nothing itself.
export function updatesDecidedBy(node, subsystems = []) {
    return subsystemsAround(node, subsystems).find(saysUpdates) ?? null;
}

// The subsystems a node is in, at any depth, whose settling reaches it, innermost first ("over a subsystem" in
// docs/proposals/ratesAndUpdates.md): each that says `settle`, out to the first that says `oncePerStep`, which its
// contents are once per step inside. `subsystems` is the project's subsystem records.
export function settlingSubsystems(node, subsystems = []) {
    const found = [];
    for (const at of subsystemsAround(node, subsystems)) {
        if (at.updates === 'oncePerStep') break;
        if (at.updates === 'settle') found.push(at);
    }
    return found;
}

// How a node's Updates are worked out: 'settle' or 'oncePerStep', and the most sweeps a ring of them takes -- the largest
// the node or a settling subsystem whose settling reaches it gives, 1000 when none gives one, as the engine reads it. The
// nearest that says decides: the node, then the subsystem it is in, then the one around that; a node that nothing says
// anything for is once per step. Every node of a file that says no kind settles. `decidedBy` is the subsystem the node
// follows when it says nothing itself, and `setBy` that subsystem when it settles it.
export function nodeUpdates(node, explicit, subsystems = []) {
    const settlingAround = settlingSubsystems(node, subsystems);
    const limits = [statedLimit(node), ...settlingAround.map(statedLimit)].filter((limit) => limit !== null);
    const limit = limits.length ? Math.max(...limits) : 1000;
    if (!explicit) return { updates: 'settle', limit, setBy: null, decidedBy: null };
    const decidedBy = saysUpdates(node) ? null : updatesDecidedBy(node, subsystems);
    const updates = saysUpdates(node) ? node.updates : decidedBy?.updates ?? 'oncePerStep';
    return { updates, limit, setBy: decidedBy?.updates === 'settle' ? decidedBy : null, decidedBy };
}

// Rings of settling Updates solved at once by Newton (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton): a node or a
// subsystem saying `numerics.settleRings: "solve"` (the canvas keeps a node's as `settleRings`), written only when chosen. Such a ring gives
// other numbers on an engine that sweeps it, so a file with one says so in `requires`; v2.3.5 refuses the run, 1.x sweeps it.
export const solvedSettlingRingsRequirement = 'solvedSettlingRings';

// Whether a node (a document's or the canvas's) or a subsystem record says its rings are solved at once.
export const solvesRings = (item) => (item?.settleRings ?? item?.numerics?.settleRings) === 'solve';

// Whether a node's rings are solved at once, as the engine reads it: the node says so, or a settling subsystem whose settling reaches it
// does (`setBy`, the innermost that does, when the node itself says nothing).
export function nodeSolvesRings(node, subsystems = []) {
    if (solvesRings(node)) return { solves: true, setBy: null };
    const setBy = settlingSubsystems(node, subsystems).find(solvesRings) ?? null;
    return { solves: Boolean(setBy), setBy };
}

// Whether anything present in the model asks for its rings to be solved at once: what `requires: ["solvedSettlingRings"]` follows.
export function modelSolvesRings(nodes = [], subsystems = []) {
    return (nodes ?? []).some((node) => node && !node.deleted && solvesRings(node)) || (subsystems ?? []).some((subsystem) => subsystem && !subsystem.deleted && solvesRings(subsystem));
}

// A document (or the canvas's nodes and subsystems) without settleRings on a node whose Updates no longer settle, as a subsystem around it
// stopping settling leaves it: solving rings at once means nothing for Updates worked out once per step, so the file stops saying it, and its
// requires with it. A node's numerics with nothing else left go too. Mutates `document`; returns it.
export function dropIdleRingSettings(document) {
    const nodes = (document?.nodes ?? []).filter((node) => node && !node.deleted);
    const explicit = saysKinds(nodes);
    for (const node of nodes) {
        if (!solvesRings(node) || nodeUpdates(node, explicit, document.subsystems ?? []).updates === 'settle') continue;
        delete node.settleRings;
        if (node.numerics) {
            delete node.numerics.settleRings;
            if (!Object.keys(node.numerics).length) delete node.numerics;
        }
    }
    return document;
}

// The ring of settling Updates holding `stateId` in a project document, solved at once ("Solve the ring at once", offered by ringDidNotSettle):
// numerics.settleRings "solve" said on each of its nodes that does not solve its rings already, or, for a node that says nothing of its
// Updates and settles because a subsystem around it does, on that subsystem. Mutates `document`; returns { document, nodes: [name],
// subsystems: [id] } (the subsystems changed), or null when no ring holds the state.
export function solveRingInDocument(document, stateId) {
    const ring = updateRings(document).find((candidate) => candidate.states.includes(Number(stateId)));
    if (!ring) return null;
    const owners = new Map((document.nodes ?? []).flatMap((node) => (node.states ?? []).map((state) => [Number(state.id), node])));
    const explicit = saysKinds(document.nodes ?? []);
    const subsystemRecords = document.subsystems ?? [];
    const nodes = [...new Set(ring.states.map((id) => owners.get(id)).filter(Boolean))];
    const subsystems = [];
    for (const node of nodes) {
        if (nodeSolvesRings(node, subsystemRecords).solves) continue;
        const { setBy } = nodeUpdates(node, explicit, subsystemRecords);
        const record = setBy ? subsystemRecords.find((subsystem) => subsystem.id === setBy.id) : null;
        if (record) {
            record.numerics = { ...(record.numerics ?? {}), settleRings: 'solve' };
            subsystems.push(record.id);
        } else {
            node.numerics = { ...(node.numerics ?? {}), settleRings: 'solve' };
        }
    }
    return { document, nodes: nodes.map(nodeName), subsystems };
}

// Whether a node's program says its values into Updates settle with the Updates around them (docs/proposals/updateTiming.md,
// change 1): `implementation.updates: "settle"`, which only a program in the current format may say.
export function programSettles(node) {
    const implementation = node?.implementation;
    return Boolean(implementation) && implementation.updates === 'settle' && implementation.kind !== 'fmi' && Number(implementation.providerApiVersion) === 2;
}

// Whether a node's program does settle something: it says so, and an output of its sets an Update's value, which the state says
// (`kind`, or `updateStateIds` where the caller has taken the kinds off) or the output does (`setsValue`). One that gives only rates has nothing to settle, whatever it says, and runs, exports
// and is saved as one that says nothing.
export function programSettlesUpdates(node, updateStateIds = null) {
    if (node?.implementation?.updates !== 'settle' || node.implementation.kind === 'fmi') return false;
    const updates = updateStateIds ?? new Set((node.states ?? []).filter((state) => state.kind === 'update').map((state) => Number(state.id)));
    return (node.implementation.outputs ?? []).some((output) => output.setsValue === true || updates.has(Number(output.stateId)));
}

// The states a node's program sets the value of, its outputs into Updates, as ids. Settling does not cover them, whatever the
// node's Updates say: a node program in the current format works them out from the Updates as they were at the start of the step
// (and the Rates at its end) and sets them after the update phase, so they are a step late going in and another coming out; one
// in the older format, or an FMU, advances over the step from everything as it was at its start (docs/proposals/updateTiming.md,
// Node programs). Empty for a node with no program, or one giving only rates. `kinds` is stateKinds' map.
export function nodeProgramUpdates(node, kinds) {
    // A program that says its values settle (docs/proposals/updateTiming.md, change 1) is covered: it settles whatever its node says.
    if (programSettles(node)) return [];
    return (node?.implementation?.outputs ?? [])
        .filter((output) => output.setsValue === true || kinds.get(Number(output.stateId))?.kind === 'update')
        .map((output) => Number(output.stateId));
}

// The same model, saying its kinds: every state its kind as the engine reads it now, every node that holds an Update
// settling (the numbers stay as they were), and a source term's `setsValue` dropped (an Update's terms set its value by
// being its terms). A relationship's several equations and a program's outputs keep theirs: those still say it. Mutates
// and returns `nodes`; a file that already says its kinds is returned as it was.
export function sayKinds(nodes, edges) {
    if (saysKinds(nodes)) return nodes;
    const kinds = stateKinds(nodes, edges);
    for (const node of nodes) {
        let holdsUpdate = false;
        for (const state of node.states ?? []) {
            state.kind = kinds.get(Number(state.id))?.kind ?? 'rate';
            if (state.kind === 'update') holdsUpdate = true;
        }
        if (holdsUpdate) node.updates = 'settle';
        for (const term of node.sourceTerms ?? []) delete term.setsValue;
    }
    return nodes;
}

// Content put into a model -- pasted, placed from the library, a component, a new node -- and the model must say their
// states' kinds alike, since the engine reads a file that says no kind (every node settling) by different rules from one that
// says any: one state saying its kind anywhere would change the numbers of everything that says none. The side that says
// none is made to say them, as it is read now, so neither side's numbers change: `incomingNodes` before it goes in, or
// `existingNodes` as it does. Mutates that side; returns 'incoming', 'existing', or null when both already say alike (or
// the model is empty). `edges` is every relationship of both.
export function sayKindsAlike(existingNodes, incomingNodes, edges) {
    const existingSays = saysKinds(existingNodes);
    if (existingSays === saysKinds(incomingNodes) || !incomingNodes.length) return null;
    // `edges` may be a function giving them, read only when one side is made to say its kinds (a model's arrays' members are made then).
    const read = () => (typeof edges === 'function' ? edges() : edges);
    if (existingSays) {
        sayKinds(incomingNodes, read());
        return 'incoming';
    }
    if (!existingNodes.length) return null;
    sayKinds(existingNodes, read());
    return 'existing';
}

// The same model as a file that says no kind, which is what code export writes: `{ nodes, edges }`, or `{ reason }` when it
// cannot be said that way -- an Update something sets worked out once per step, a relationship's single equation setting a value,
// or an Update that reads itself.
export function withoutKinds(nodes, edges) {
    if (!saysKinds(nodes)) return { nodes, edges };
    const reaching = termsReachingStates(nodes, edges);
    const kinds = stateKinds(nodes, edges);
    const copies = structuredClone(nodes);
    const stateName = new Map();
    for (const node of nodes) for (const state of node.states ?? []) stateName.set(Number(state.id), `${nodeName(node)} · ${state.name ?? state.label ?? state.symbol}`);
    for (const node of copies) {
        // An Update nothing reaches never changes, worked out once per step or settled alike (an FMU's input port, held by the host,
        // docs/proposals/rootPorts.md): written as a state nothing changes, its numbers are the same.
        const holdsUpdate = (node.states ?? []).some((state) => kinds.get(Number(state.id))?.kind === 'update' && (reaching.get(Number(state.id)) ?? []).length > 0);
        if (holdsUpdate && node.updates !== 'settle') {
            return { reason: t('ratesAndUpdates.cannotDrop.once', { node: nodeName(node) }) };
        }
        for (const term of node.sourceTerms ?? []) {
            const stateId = sourceTermStateId(node, term);
            if (kinds.get(Number(stateId))?.kind !== 'update') continue;
            term.setsValue = true;
            const reads = (term.expressionModel?.bindings ?? []).some((binding) => binding.kind === 'state' && Number(binding.stateId) === Number(stateId));
            if (reads) return { reason: t('ratesAndUpdates.cannotDrop.readsItself', { state: stateName.get(Number(stateId)) }) };
        }
        for (const state of node.states ?? []) delete state.kind;
        delete node.updates;
        delete node.updatesLimit;
    }
    for (const [stateId, terms] of reaching) {
        if (kinds.get(stateId)?.kind !== 'update') continue;
        const single = terms.find((term) => term.type === 'relationship' && term.outputIndex === undefined);
        if (single) {
            const edge = edges.find((candidate) => candidate.id === single.edgeId);
            return { reason: t('ratesAndUpdates.cannotDrop.single', { relationship: edgeName(edge), state: stateName.get(stateId) }) };
        }
    }
    return { nodes: copies, edges };
}

// Every relationship's terms, by relationship id: [[stateId, term]], from one walk over the model (termsReachingStates).
function relationshipTermsByEdge(nodes, edges) {
    const byEdge = new Map();
    for (const [stateId, terms] of termsReachingStates(nodes, edges)) {
        for (const term of terms) {
            if (term.type !== 'relationship') continue;
            if (!byEdge.has(term.edgeId)) byEdge.set(term.edgeId, []);
            byEdge.get(term.edgeId).push([stateId, term]);
        }
    }
    return byEdge;
}

// The rings of Updates a project document settles within the step (the engine's updatesRing), each as its states and the
// links of relationships reading one of its states into another: [{ states: [stateId], links: [{ edgeId, readStateId,
// writeStateId }] }]. A node program's values do not settle (docs/proposals/updateTiming.md, Node programs), so they close no
// ring here; a relationship program's do. Nodes and relationships switched off count for nothing, as in a run.
export function updateRings(document) {
    const nodes = (document.nodes ?? []).filter(enabled);
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const explicit = saysKinds(nodes);
    const edges = (document.edges ?? []).filter((edge) => enabled(edge)
        && nodesById.has(endpoint(edge, 'source').nodeId) && nodesById.has(endpoint(edge, 'target').nodeId));
    // A relationship array's members (docs/relationshipArrays.md): one member for each node it touches says the kinds of states, and the
    // members are walked, a batch at a time, only for an array one of those sets a settling Update with.
    const relationships = modelRelationships({ ...document, nodes }, { make: (edge, record) => ({ ...edge, arrayId: record.id }) });
    const enabledArrays = relationships.arrays.filter((record) => record.definition.enabled !== false);
    const representatives = relationships.representatives().filter((edge) => enabledArrays.some((record) => record.id === edge.arrayId));
    const kinds = stateKinds(nodes, [...edges, ...representatives]);
    const ownerOf = new Map(nodes.flatMap((node) => (node.states ?? []).map((state) => [Number(state.id), node])));
    const settling = new Set(nodes.filter((node) => nodeUpdates(node, explicit, document.subsystems ?? []).updates === 'settle').map((node) => node.id));
    // A node program that settles sets its Updates as steps that settle, whatever its node says; one that does not settles none.
    const programSet = new Map();
    for (const node of nodes) for (const output of node.implementation?.outputs ?? []) programSet.set(Number(output.stateId), programSettles(node));
    const settles = (stateId) => kinds.get(Number(stateId))?.kind === 'update'
        && (programSet.has(Number(stateId)) ? programSet.get(Number(stateId)) : settling.has(ownerOf.get(Number(stateId))?.id));
    // Every step setting a settling Update, with what it reads: [readStateId, writeStateId, edgeId | null].
    const steps = [];
    const stateReads = (bindings) => (bindings ?? []).filter((binding) => binding.kind === 'state' && binding.stateId != null).map((binding) => Number(binding.stateId));
    for (const node of nodes) {
        if (programSettles(node)) {
            const reads = (node.implementation.bindings ?? []).filter((binding) => binding.kind === 'state').map((binding) => Number(binding.stateId));
            for (const output of node.implementation.outputs ?? []) {
                if (settles(output.stateId)) reads.forEach((read) => steps.push([read, Number(output.stateId), null]));
            }
        }
        for (const term of node.sourceTerms ?? []) {
            const written = sourceTermStateId(node, term);
            if (written == null || !settles(written)) continue;
            const reads = term.implementation ? (term.implementation.bindings ?? []).filter((binding) => binding.kind === 'state').map((binding) => Number(binding.stateId))
                : stateReads(term.expressionModel?.bindings);
            reads.forEach((read) => steps.push([read, Number(written), null]));
        }
    }
    const termsByEdge = relationshipTermsByEdge(nodes, edges);
    for (const edge of edges) {
        const reads = edge.implementation ? (edge.implementation.bindings ?? []).filter((binding) => binding.kind === 'state').map((binding) => Number(binding.stateId))
            : stateReads(edge.equationModel?.bindings);
        for (const written of new Set((termsByEdge.get(edge.id) ?? []).map(([stateId]) => stateId))) {
            if (!settles(written)) continue;
            reads.forEach((read) => steps.push([read, written, edge.id]));
        }
    }
    const memberSteps = (members) => {
        const terms = relationshipTermsByEdge(nodes, members);
        for (const edge of members) {
            const reads = edge.implementation ? (edge.implementation.bindings ?? []).filter((binding) => binding.kind === 'state').map((binding) => Number(binding.stateId))
                : stateReads(edge.equationModel?.bindings);
            for (const written of new Set((terms.get(edge.id) ?? []).map(([stateId]) => stateId))) if (settles(written)) reads.forEach((read) => steps.push([read, written, edge.id]));
        }
    };
    for (const record of enabledArrays) {
        const standing = representatives.filter((edge) => edge.arrayId === record.id);
        if (![...relationshipTermsByEdge(nodes, standing).values()].flat().some(([stateId]) => settles(stateId))) continue;
        let batch = [];
        for (const member of relationships.members({ record })) {
            batch.push(member);
            if (batch.length >= 4096) { memberSteps(batch); batch = []; }
        }
        if (batch.length) memberSteps(batch);
    }
    // Strongly connected sets of settling Updates (Tarjan's algorithm), a set of one only when a step reads its own state.
    const after = new Map();
    for (const [read, written] of steps) {
        if (!settles(read)) continue;
        if (!after.has(read)) after.set(read, new Set());
        after.get(read).add(written);
    }
    const order = new Map();
    const low = new Map();
    const stack = [];
    const onStack = new Set();
    const components = [];
    let visited = 0;
    const connect = (root) => {
        const calls = [[root, [...(after.get(root) ?? [])], 0]];
        order.set(root, visited); low.set(root, visited++); stack.push(root); onStack.add(root);
        while (calls.length) {
            const call = calls.at(-1);
            const [at, next] = call;
            if (call[2] < next.length) {
                const to = next[call[2]++];
                if (!order.has(to)) {
                    order.set(to, visited); low.set(to, visited++); stack.push(to); onStack.add(to);
                    calls.push([to, [...(after.get(to) ?? [])], 0]);
                } else if (onStack.has(to)) low.set(at, Math.min(low.get(at), order.get(to)));
                continue;
            }
            if (low.get(at) === order.get(at)) {
                const members = [];
                let member;
                do { member = stack.pop(); onStack.delete(member); members.push(member); } while (member !== at);
                components.push(members);
            }
            calls.pop();
            if (calls.length) low.set(calls.at(-1)[0], Math.min(low.get(calls.at(-1)[0]), low.get(at)));
        }
    };
    for (const state of after.keys()) if (!order.has(state)) connect(state);
    return components
        .filter((members) => members.length > 1 || after.get(members[0])?.has(members[0]))
        .map((members) => {
            const inRing = new Set(members);
            const links = [];
            const seen = new Set();
            for (const [read, written, edgeId] of steps) {
                if (edgeId === null || !inRing.has(read) || !inRing.has(written) || seen.has(`${edgeId}:${read}:${written}`)) continue;
                seen.add(`${edgeId}:${read}:${written}`);
                links.push({ edgeId, readStateId: read, writeStateId: written });
            }
            return { states: members.sort((a, b) => a - b), links };
        });
}

// The links of a ring a Previous step can be put on, each with its words: a one-way relationship written as equations, in
// no group, reading the ring's state at its source end and setting nothing there, every state it reads at that end being
// that one -- so moving its source end to the Previous step changes only that read -- and in no component's instance, which
// is changed where its component is edited. [{ edgeId, readStateId, writeStateId, label }], in the ring's order of relationships.
export function ringCuts(document, ring) {
    const nodesById = new Map((document.nodes ?? []).map((node) => [node.id, node]));
    const subsystemsById = new Map((document.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    const inInstance = (nodeId) => {
        const seen = new Set();
        for (let at = subsystemsById.get(nodesById.get(nodeId)?.subsystemId); at && !seen.has(at.id); at = subsystemsById.get(at.parentSubsystemId)) {
            seen.add(at.id);
            if (at.definitionId != null) return true;
        }
        return false;
    };
    const stateOf = new Map((document.nodes ?? []).flatMap((node) => (node.states ?? []).map((state) => [Number(state.id), { node, state }])));
    const words = (stateId) => { const found = stateOf.get(Number(stateId)); return found ? `${nodeName(found.node)} · ${found.state.name}` : String(stateId); };
    const cuts = [];
    for (const link of ring.links) {
        const edge = (document.edges ?? []).find((candidate) => candidate.id === link.edgeId);
        if (!edge || edge.implementation || edge.directionality === 'bidirectional' || edge.groupId != null) continue;
        const source = endpoint(edge, 'source');
        if (stateOf.get(link.readStateId)?.node.id !== source.nodeId || !nodesById.has(source.nodeId)) continue;
        if (inInstance(source.nodeId) || inInstance(endpoint(edge, 'target').nodeId)) continue;
        const outputs = edge.equationModel?.outputs ?? [edge.equationModel?.output ?? { role: 'target' }];
        if (outputs.some((output) => output?.role === 'source')) continue;
        const sourceReads = (edge.equationModel?.bindings ?? []).filter((binding) => binding.kind === 'state' && Number(binding.nodeId) === Number(source.nodeId));
        if (sourceReads.some((binding) => Number(binding.stateId) !== link.readStateId)) continue;
        cuts.push({ ...link, label: `${edgeName(edge)}: ${words(link.readStateId)} → ${words(link.writeStateId)}` });
    }
    return cuts;
}

// The document with a Previous step put on a ring's link (docs/proposals/updateTiming.md, change 3): a node of one Update, once
// per step (said, so that a settling subsystem around it leaves it so), starting where the state it copies starts, set by a
// new relationship copying that state; and the link reading it in place of the state, its equation unchanged. So the link is a
// step late, and nothing else is. `cut` is one of ringCuts; `allocateId` gives each new entity its id. Mutates and returns
// `document`; a file saying no kinds is made to say them where the document is applied (sayKindsAlike), its numbers kept.
export function cutRingWithPreviousStep(document, cut, allocateId) {
    const edge = document.edges.find((candidate) => candidate.id === cut.edgeId);
    const sourceNode = document.nodes.find((node) => node.id === endpoint(edge, 'source').nodeId);
    const targetNode = document.nodes.find((node) => node.id === endpoint(edge, 'target').nodeId);
    const read = sourceNode.states.find((state) => Number(state.id) === cut.readStateId);
    const nodeId = allocateId();
    const stateId = allocateId();
    const between = (sourceNode.position ?? [0, 0, 0]).map((value, axis) => (value + (targetNode.position?.[axis] ?? value)) / 2);
    document.nodes.push({
        id: nodeId, name: 'Previous step', type: 'Custom node', position: between,
        description: t('ratesAndUpdates.ringCut', { node: nodeName(sourceNode), state: read.name, relationship: edgeName(edge) }),
        appearance: { type: 'primitive', shape: 'box', color: '#6f7f8a' },
        states: [{ id: stateId, name: 'Previous', symbol: 'previous', initialValue: read.initialValue ?? 0, unit: read.unit ?? '', kind: 'update' }],
        sourceTerms: [], updates: 'oncePerStep',
        ...(sourceNode.subsystemId != null ? { subsystemId: sourceNode.subsystemId } : {})
    });
    const symbol = read.symbol;
    document.edges.push({
        id: allocateId(), name: `${read.name} into Previous step`, directionality: 'directed',
        source: { nodeId: sourceNode.id, stateId: read.id }, target: { nodeId, stateId }, parameters: [],
        equation: symbol,
        equationModel: { latex: symbol, output: { role: 'target', stateId }, bindings: [{ kind: 'state', role: 'source', nodeId: sourceNode.id, stateId: read.id, symbol }], mathJson: symbol },
        ...(edge.appearance ? { appearance: structuredClone(edge.appearance) } : {})
    });
    if (edge.source && typeof edge.source === 'object') {
        edge.source = { ...edge.source, nodeId, ...(edge.source.stateId != null ? { stateId } : {}) };
    }
    for (const binding of edge.equationModel?.bindings ?? []) {
        if (binding.kind === 'state' && Number(binding.stateId) === cut.readStateId) Object.assign(binding, { nodeId, stateId });
    }
    return document;
}

// The symbols a MathJSON expression names, as strings.
const symbolsIn = (expression, found = new Set()) => {
    if (typeof expression === 'string') found.add(expression);
    else if (Array.isArray(expression)) expression.slice(1).forEach((operand) => symbolsIn(operand, found));
    return found;
};

// Which of an equation's bindings it reads: those its expression, or a definition it may use, names.
function equationReads(bindings = [], expressions = [], definitions = []) {
    const used = new Set();
    expressions.forEach((expression) => symbolsIn(expression, used));
    (definitions ?? []).forEach((definition) => symbolsIn(definition.mathJson, used));
    return bindings.filter((binding) => used.has(binding.symbol));
}

// What is read a step late (docs/proposals/updateTiming.md, What each read sees, and change 4), as the engine works it out:
//   - `reads`: every read of a state or the time by a term setting an Update, or by a program, [{ stateId (what it sets),
//     readStateId (null for the time), steps (0 or 1), why, term: { type, nodeId, edgeId?, termId? }, rate? }]. A term
//     setting a Rate reads every Update as it was at the start of the step and holds it: those reads say `rate: true` and are
//     a step late, kept apart (open question 3). A node program in the older format, or an FMU, advances over the step from
//     what it read at its start, so it reads everything a step late, a Rate and the time included, and its values are read
//     as at the end of the step.
//   - `behind`: by state id, how many steps an Update is behind, { steps, from } -- the longest path of late reads to it that
//     goes round no ring, from the state the path starts at -- or { ring: true } for a state in a ring that goes round once a
//     step (at least one of its reads late). A state behind by nothing is left out.
// A once-per-step Update reads every Update as it was at the start of the step; a settling one reads once-per-step and
// settling Updates as worked out in the step; a node program's value is worked out from the start of the step and set after
// it, so it is a step late to every reader, and a node program reads every Update a step late. Rates and the time are read as
// at the end of the step by every Update and by a node program in the current format.
export function lateReads(document) {
    const nodes = (document.nodes ?? []).filter(enabled);
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const explicit = saysKinds(nodes);
    // A relationship array's members (docs/relationshipArrays.md), each read as the relationship it is: what is read late is said for each
    // relationship. (The app's node card gives its own relationships, one member for each node in each role and the node's own members,
    // and no array.)
    const standing = (document.relationshipArrays ?? []).length ? [...modelRelationships({ ...document, nodes }).members()] : [];
    const edges = [...(document.edges ?? []), ...standing].filter((edge) => enabled(edge)
        && nodesById.has(endpoint(edge, 'source').nodeId) && nodesById.has(endpoint(edge, 'target').nodeId));
    const kinds = stateKinds(nodes, edges);
    const ownerOf = new Map(nodes.flatMap((node) => (node.states ?? []).map((state) => [Number(state.id), node])));
    const stateName = (stateId) => {
        if (stateId === null || stateId === undefined) return 'the time';
        const node = ownerOf.get(Number(stateId));
        const state = node?.states.find((candidate) => Number(candidate.id) === Number(stateId));
        return `${nodeName(node)} · ${state?.name ?? state?.label ?? stateId}`;
    };
    const settles = new Set(nodes.filter((node) => nodeUpdates(node, explicit, document.subsystems ?? []).updates === 'settle').map((node) => node.id));
    const currentProgram = (node) => Boolean(node.implementation) && node.implementation.kind !== 'fmi' && Number(node.implementation.providerApiVersion) === 2;
    // What sets each Update: a node program (current or older), or equations and relationship programs.
    const setByProgram = new Map();
    for (const node of nodes) {
        for (const output of node.implementation?.outputs ?? []) {
            if (kinds.get(Number(output.stateId))?.kind === 'update' || output.setsValue === true || node.implementation.kind === 'fmi') {
                setByProgram.set(Number(output.stateId), programSettles(node) ? 'settlingProgram' : currentProgram(node) ? 'program' : 'olderProgram');
            }
        }
    }
    const readKind = (stateId) => {
        if (stateId === null) return 'time';
        // A program that settles sets Updates read as settling ones are.
        if (setByProgram.get(stateId) === 'settlingProgram') return 'settle';
        if (setByProgram.has(stateId)) return setByProgram.get(stateId);
        if (kinds.get(stateId)?.kind !== 'update') return 'rate';
        return settles.has(ownerOf.get(stateId)?.id) ? 'settle' : 'once';
    };
    const reads = [];
    // `writer`: 'once', 'settle', 'program' (a node program in the current format), 'older' (a node program in the older format
    // or an FMU setting an Update: it advances over the step from what it read at its start, so it reads everything a step
    // late, a Rate and the time included), or 'rate' (a Rate's terms).
    const add = (stateId, writer, term, bindings) => {
        for (const binding of bindings) {
            if (binding.kind !== 'state' && binding.kind !== 'time') continue;
            const readStateId = binding.kind === 'time' ? null : Number(binding.stateId);
            if (readStateId !== null && !ownerOf.has(readStateId)) continue;
            const read = readKind(readStateId);
            let steps = 0;
            let why = '';
            const owner = nodeName(ownerOf.get(stateId) ?? nodesById.get(term.nodeId));
            if (writer === 'older') { steps = 1; why = t(nodesById.get(term.nodeId)?.implementation?.kind === 'fmi' ? 'ratesAndUpdates.stepBack.olderFmu' : 'ratesAndUpdates.stepBack.olderProgram', { owner }); }
            else if (read === 'time' || read === 'rate' || read === 'olderProgram') steps = 0;
            else if (writer === 'rate') { steps = 1; why = t('ratesAndUpdates.stepBack.rate'); }
            else if (read === 'program') { steps = 1; why = t('ratesAndUpdates.stepBack.readsProgram', { owner: nodeName(ownerOf.get(readStateId)) }); }
            else if (writer === 'program') { steps = 1; why = t('ratesAndUpdates.stepBack.program', { owner }); }
            else if (writer === 'once') { steps = 1; why = t('ratesAndUpdates.stepBack.once', { owner }); }
            reads.push({ stateId, readStateId, steps, why, term, ...(writer === 'rate' ? { rate: true } : {}) });
        }
    };
    const writerOf = (stateId) => (kinds.get(stateId)?.kind === 'update' ? (settles.has(ownerOf.get(stateId)?.id) ? 'settle' : 'once') : 'rate');
    for (const node of nodes) {
        for (const term of node.sourceTerms ?? []) {
            const stateId = sourceTermStateId(node, term);
            if (stateId == null) continue;
            const bindings = term.implementation ? term.implementation.bindings ?? []
                : equationReads(term.expressionModel?.bindings, [term.expressionModel?.mathJson], term.expressionModel?.definitions);
            add(Number(stateId), writerOf(Number(stateId)), { type: 'sourceTerm', nodeId: node.id, termId: term.id }, bindings);
        }
        if (node.implementation?.outputs?.length) {
            const writer = programSettles(node) ? 'settle' : currentProgram(node) ? 'program' : 'older';
            for (const output of node.implementation.outputs) {
                const stateId = Number(output.stateId);
                const outputWriter = setByProgram.has(stateId) ? writer : 'rate';
                add(stateId, outputWriter, { type: 'program', nodeId: node.id }, node.implementation.bindings ?? []);
            }
        }
    }
    const termsByEdge = relationshipTermsByEdge(nodes, edges);
    for (const edge of edges) {
        for (const [stateId, term] of termsByEdge.get(edge.id) ?? []) {
            let bindings;
            if (edge.implementation) bindings = edge.implementation.bindings ?? [];
            else if (Array.isArray(edge.equationModel?.outputs)) bindings = equationReads(edge.equationModel.bindings, [edge.equationModel.outputs[term.outputIndex]?.mathJson], edge.equationModel.definitions);
            else bindings = equationReads(edge.equationModel?.bindings, [edge.equationModel?.mathJson], edge.equationModel?.definitions);
            add(stateId, writerOf(stateId), { type: 'relationship', nodeId: term.nodeId, edgeId: edge.id }, bindings);
        }
    }
    // How far behind: over reads into Updates, of Updates and of whatever is read a step late (a Rate or the time, by a program
    // in the older format or an FMU), longest path of late reads, rings set aside. The time is the vertex -1.
    const between = reads.filter((read) => !read.rate && kinds.get(read.stateId)?.kind === 'update'
        && (read.steps > 0 || (read.readStateId !== null && kinds.get(read.readStateId)?.kind === 'update')))
        .map((read) => (read.readStateId === null ? { ...read, readStateId: -1 } : read));
    const into = new Map();
    for (const read of between) {
        if (!into.has(read.stateId)) into.set(read.stateId, []);
        into.get(read.stateId).push(read);
    }
    // Strongly connected sets, by iterative Tarjan over "read -> state it is read into".
    const out = new Map();
    for (const read of between) {
        if (!out.has(read.readStateId)) out.set(read.readStateId, []);
        out.get(read.readStateId).push(read.stateId);
    }
    const order = new Map(); const low = new Map(); const onStack = new Set(); const stack = []; const component = new Map();
    let visited = 0;
    const vertices = new Set([...into.keys(), ...out.keys()]);
    for (const root of vertices) {
        if (order.has(root)) continue;
        const calls = [[root, out.get(root) ?? [], 0]];
        order.set(root, visited); low.set(root, visited++); stack.push(root); onStack.add(root);
        while (calls.length) {
            const call = calls.at(-1);
            const at = call[0];
            if (call[2] < call[1].length) {
                const to = call[1][call[2]++];
                if (!order.has(to)) { order.set(to, visited); low.set(to, visited++); stack.push(to); onStack.add(to); calls.push([to, out.get(to) ?? [], 0]); }
                else if (onStack.has(to)) low.set(at, Math.min(low.get(at), order.get(to)));
                continue;
            }
            if (low.get(at) === order.get(at)) {
                let member;
                do { member = stack.pop(); onStack.delete(member); component.set(member, at); } while (member !== at);
            }
            calls.pop();
            if (calls.length) low.set(calls.at(-1)[0], Math.min(low.get(calls.at(-1)[0]), low.get(at)));
        }
    }
    const behind = new Map();
    const lateRing = new Set();
    for (const read of between) {
        if (component.get(read.stateId) === component.get(read.readStateId) && read.steps > 0) lateRing.add(component.get(read.stateId));
    }
    const memo = new Map();
    const pending = new Set();
    const behindOf = (stateId) => {
        if (memo.has(stateId)) return memo.get(stateId);
        if (pending.has(stateId)) return { steps: 0, from: stateId };
        pending.add(stateId);
        let best = { steps: 0, from: stateId };
        for (const read of into.get(stateId) ?? []) {
            if (component.get(read.readStateId) === component.get(stateId)) continue;
            const upstream = behindOf(read.readStateId);
            const steps = upstream.steps + read.steps;
            if (steps > best.steps) best = { steps, from: upstream.steps ? upstream.from : read.readStateId };
        }
        pending.delete(stateId);
        memo.set(stateId, best);
        return best;
    };
    for (const stateId of vertices) {
        if (stateId === -1 || kinds.get(stateId)?.kind !== 'update') continue;
        if (lateRing.has(component.get(stateId))) { behind.set(stateId, { ring: true }); continue; }
        const found = behindOf(stateId);
        if (found.steps > 0) behind.set(stateId, { steps: found.steps, from: found.from === -1 ? null : found.from });
    }
    return { reads, behind, stateName };
}
