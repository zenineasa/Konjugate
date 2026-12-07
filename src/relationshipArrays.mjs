/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Relationship arrays (docs/proposals/largerProjects.md, option (c), recommendations 3 and 7; docs/relationshipArrays.md): one relationship
// written once, and the pairs of nodes it joins, stored as one entry of the document's top-level `relationshipArrays` instead of one
// relationship per pair. Each entry is
//   { id, name, members, memberIds, definition, perMember?, detached? }
//   members:   { pattern: "orderedPairs" | "unorderedPairs", nodes: { list: [nodeId, ...] } }, every ordered pair of the list (both ways,
//              as relationship groups make them) or every unordered pair (i < j, one relationship a pair, as pulse couplings need), in
//              the list's order; or { pattern: "pairs", pairs: [[sourceNodeId, targetNodeId], ...] }, an explicit list. A node the model
//              no longer has is null in the list, so the members' ids do not move; the pairs it is in are not members.
//   memberIds: { first, step }, member k (in the pattern's order) is first + step·k; or { list: [id, ...] }, one id per member.
//   definition: the relationship as a member is saved, less its id, with its ends as roles: a `nodeId` is "source" or "target", a
//              `stateId` "source.x" or "target.x" (the state of that end whose symbol is x), and an id of the member's own (a parameter's,
//              a reset's) "member+k", the member's id plus k. Without a `name`, member k is named for the array and the places of its two
//              nodes in the list ("Pulses 3–17"), or by perMember.names.
//   perMember: { names?: [...], parameters?: { symbol: [...] } }, a value for every member (null for one that is not), where members
//              differ: a parameter given so has no value in the definition.
//   detached:  ids of members that are not the array's: an ordinary relationship with that id (a member changed alone), or none (one
//              removed). The array skips them.
// A file with an array lists "relationshipArrays" in `requires`, and its first relationship is a sentinel: a relationship named for what
// the file needs, whose source node does not exist, so that every released Konjugate refuses the file at open, naming it (The sentinel, in
// the proposal). This version reads the sentinel by its `sentinel` field, never shows it and writes it again at every save.
//
// The app works on the model with every array unpacked (unpackRelationshipArrays): each member an ordinary relationship carrying `arrayId`,
// after the model's own relationships, and the entries kept beside them; saving packs them again (packRelationshipArrays), writing an
// unchanged array exactly as it was read. A member changed alone is detached when it is saved. A model without arrays is never touched.
// No DOM, no i18n strings of its own beyond the errors' keys: the renderer, the engine handoff, the tests and the scripts share it.

import { LocalizedError } from './i18n.mjs';
import { sentinelEdge } from './projectRequirements.mjs';

export const relationshipArraysRequirement = 'relationshipArrays';
// The sentinel's name: English in every language, since it is data; the version is the first release that reads arrays.
export const relationshipArraysSentinelName = 'Needs a newer Konjugate (2.4 or later): relationship arrays';
export const memberPatterns = Object.freeze(['orderedPairs', 'unorderedPairs', 'pairs']);

const memberToken = /^member\+([1-9][0-9]*)$/;
const endStateToken = /^(source|target)\.([a-z][A-Za-z0-9]*)$/;
// Ids that name something outside the relationship, never one of its own: kept as they are in a definition.
const outsideReferences = new Set(['sharedParameterId', 'groupId', 'subsystemId', 'definitionId']);
const isId = (value) => Number.isSafeInteger(value) && value > 0;

const invalid = (record, reason) => {
    const error = new LocalizedError('projectFile.document.relationshipArrayInvalid', { name: String(record?.name ?? record?.id ?? '?') });
    error.reason = reason; // i18n-ignore: for a developer reading the error, not shown
    return error;
};

// ---- Members ---------------------------------------------------------------------------------------------------------------

// The number of members a pattern gives, holes included.
export function memberCount(members) {
    if (members?.pattern === 'pairs') return members.pairs.length;
    const n = members.nodes.list.length;
    return members.pattern === 'orderedPairs' ? n * (n - 1) : n * (n - 1) / 2;
}

// Member k's id.
export function memberId(record, index) {
    const ids = record.memberIds;
    return Array.isArray(ids.list) ? ids.list[index] : ids.first + ids.step * index;
}

// Every member in the pattern's order: { index, id, source, target, sourcePlace, targetPlace }, the places (1-based) in the node list for
// the two pair patterns. A member touching a node that is null in the list is skipped, its index counted.
export function* arrayMembers(record) {
    const { members } = record;
    if (members.pattern === 'pairs') {
        for (let index = 0; index < members.pairs.length; ++index) {
            const [source, target] = members.pairs[index];
            if (source == null || target == null) continue;
            yield { index, id: memberId(record, index), source, target, sourcePlace: null, targetPlace: null };
        }
        return;
    }
    const list = members.nodes.list;
    const ordered = members.pattern === 'orderedPairs';
    let index = 0;
    for (let i = 0; i < list.length; ++i) {
        for (let j = ordered ? 0 : i + 1; j < list.length; ++j) {
            if (i === j) continue;
            if (list[i] != null && list[j] != null) {
                yield { index, id: memberId(record, index), source: list[i], target: list[j], sourcePlace: i + 1, targetPlace: j + 1 };
            }
            ++index;
        }
    }
}

// The largest id an array uses: its last member's id plus the largest "member+k" of its definition.
function largestArrayId(record) {
    let offset = 0;
    walk(record.definition, (value, key) => {
        const match = typeof value === 'string' && memberToken.exec(value);
        if (match && (key === 'id' || key.endsWith('Id'))) offset = Math.max(offset, Number(match[1]));
    });
    const count = memberCount(record.members);
    const last = Array.isArray(record.memberIds.list) ? Math.max(0, ...record.memberIds.list) : count ? memberId(record, count - 1) : 0;
    return Math.max(record.id, last + offset);
}

function walk(value, visit, key = '') {
    if (Array.isArray(value)) value.forEach((item) => walk(item, visit, key));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([name, item]) => walk(item, visit, name));
    else visit(value, key);
}

// ---- Checking an entry -----------------------------------------------------------------------------------------------------

// Throws, naming the array, when an entry cannot be read; `nodesById` the model's nodes.
export function checkRelationshipArray(record, nodesById) {
    if (!record || typeof record !== 'object') throw invalid(record, 'not an object');
    if (!isId(record.id)) throw invalid(record, 'id');
    if (typeof record.name !== 'string') throw invalid(record, 'name');
    const { members } = record;
    if (!members || !memberPatterns.includes(members.pattern)) throw invalid(record, 'pattern');
    const nodeIds = members.pattern === 'pairs'
        ? (Array.isArray(members.pairs) && members.pairs.every((pair) => Array.isArray(pair) && pair.length === 2) ? members.pairs.flat() : null)
        : (Array.isArray(members.nodes?.list) ? members.nodes.list : null);
    if (!nodeIds) throw invalid(record, 'members');
    const listed = nodeIds.filter((id) => id != null);
    if (!listed.every((id) => nodesById.has(id))) throw invalid(record, 'a member node is not in the model');
    if (members.pattern !== 'pairs' && new Set(listed).size !== listed.length) throw invalid(record, 'a node is listed twice');
    if (members.pattern === 'pairs' && members.pairs.some(([source, target]) => source != null && source === target)) throw invalid(record, 'a pair joins a node to itself');
    const count = memberCount(members);
    const ids = record.memberIds;
    if (Array.isArray(ids?.list)) {
        if (ids.list.length !== count || !ids.list.every(isId) || new Set(ids.list).size !== count) throw invalid(record, 'memberIds.list');
    } else if (!isId(ids?.first) || !isId(ids?.step) || !Number.isSafeInteger(ids.first + ids.step * count)) {
        throw invalid(record, 'memberIds');
    }
    if (!record.definition || typeof record.definition !== 'object' || Array.isArray(record.definition)) throw invalid(record, 'definition');
    const columns = record.perMember ?? {};
    if (columns.names !== undefined && (!Array.isArray(columns.names) || columns.names.length !== count)) throw invalid(record, 'perMember.names');
    for (const [symbol, values] of Object.entries(columns.parameters ?? {})) {
        if (!Array.isArray(values) || values.length !== count) throw invalid(record, `perMember.parameters.${symbol}`);
        if (!(record.definition.parameters ?? []).some((parameter) => parameter.symbol === symbol)) throw invalid(record, `perMember.parameters.${symbol}`);
    }
    if (record.detached !== undefined && (!Array.isArray(record.detached) || !record.detached.every(isId))) throw invalid(record, 'detached');
}

// ---- One member ------------------------------------------------------------------------------------------------------------

function stateOf(node, symbol) {
    return node?.states?.find((state) => state.symbol === symbol) ?? null;
}

// Member `member` (from arrayMembers) as an ordinary relationship of the document, with `arrayId` when `withArrayId`.
export function expandMember(record, member, nodesById, { withArrayId = false } = {}) {
    const ends = { source: nodesById.get(member.source), target: nodesById.get(member.target) };
    const resolve = (value, key) => {
        if (typeof value !== 'string') return value;
        if (key === 'nodeId' && (value === 'source' || value === 'target')) return ends[value].id;
        if (key === 'stateId') {
            const match = endStateToken.exec(value);
            if (!match) return value;
            const state = stateOf(ends[match[1]], match[2]);
            if (!state) throw invalid(record, `${ends[match[1]]?.name ?? member[match[1]]} has no state ${match[2]}`);
            return state.id;
        }
        if (key === 'id' || key.endsWith('Id')) {
            const match = memberToken.exec(value);
            if (match) return member.id + Number(match[1]);
        }
        return value;
    };
    const copy = (value, key) => {
        if (Array.isArray(value)) return value.map((item) => copy(item, key));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, copy(item, name)]));
        return resolve(value, key);
    };
    const body = copy(record.definition, '');
    const columns = record.perMember ?? {};
    const name = 'name' in body ? body.name
        : columns.names ? columns.names[member.index]
            : `${record.name} ${member.sourcePlace}–${member.targetPlace}`;
    if (columns.parameters && Array.isArray(body.parameters)) {
        body.parameters = body.parameters.map((parameter) => (parameter.symbol in columns.parameters
            ? { ...parameter, value: columns.parameters[parameter.symbol][member.index] } : parameter));
    }
    return {
        id: member.id,
        ...(withArrayId ? { arrayId: record.id } : {}),
        ...('groupId' in body ? { groupId: body.groupId } : {}),
        name,
        ...body
    };
}

// A member's relationship written as a definition: its ends as roles, its own ids as "member+k" (k below `limit`, the room between two
// members' ids), its name and its parameters' values as they are (the caller takes out what goes in columns).
function definitionOf(edge, ends, limit) {
    const states = new Map();
    for (const role of ['source', 'target']) for (const state of ends[role]?.states ?? []) states.set(state.id, `${role}.${state.symbol}`);
    const token = (value, key) => {
        if (key === 'nodeId' && typeof value === 'number') {
            if (value === ends.source.id) return 'source';
            if (value === ends.target.id) return 'target';
            return value;
        }
        if (key === 'stateId' && typeof value === 'number') return states.get(value) ?? value;
        if ((key === 'id' || key.endsWith('Id')) && !outsideReferences.has(key) && Number.isSafeInteger(value)) {
            const offset = value - edge.id;
            if (offset > 0 && offset < limit) return `member+${offset}`;
        }
        return value;
    };
    const copy = (value, key) => {
        if (Array.isArray(value)) return value.map((item) => copy(item, key));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, copy(item, name)]));
        return token(value, key);
    };
    const { id: unusedId, arrayId: unusedArrayId, ...rest } = edge;
    return copy(rest, '');
}

// JSON with every object's keys in order: two relationships compare equal however their fields were ordered.
export function canonicalJson(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

// The part of a definition every member must share: without its name and its parameters' values, which may be columns.
function sharedPart(definition) {
    const { name: unusedName, ...rest } = definition;
    if (Array.isArray(rest.parameters)) rest.parameters = rest.parameters.map(({ value: unusedValue, ...parameter }) => parameter);
    return canonicalJson(rest);
}

// ---- Deriving an array from relationships ----------------------------------------------------------------------------------

// The array the relationships `present` (Map member index → relationship) make over the slots of `shape` ({ id, name, members,
// memberIds }), taking as its definition the one most of them share (`previous`, the definition read, when it ties). Returns
// { record, memberIndexes } with the indexes of the members that are the array's; every other relationship is left out (detached).
function deriveArray(shape, present, nodesById, previous = null) {
    const members = [...arrayMembers(shape)];
    const limit = Array.isArray(shape.memberIds.list) ? roomBetween(shape.memberIds.list) : shape.memberIds.step;
    const candidates = [];
    for (const member of members) {
        const edge = present.get(member.index);
        if (!edge) continue;
        const ends = { source: nodesById.get(member.source), target: nodesById.get(member.target) };
        if (edge.source?.nodeId !== member.source || edge.target?.nodeId !== member.target) continue;
        const definition = definitionOf(edge, ends, limit);
        candidates.push({ member, edge, definition, key: sharedPart(definition) });
    }
    const counts = new Map();
    candidates.forEach(({ key }) => counts.set(key, (counts.get(key) ?? 0) + 1));
    const previousKey = previous ? sharedPart(previous) : null;
    let chosenKey = null;
    for (const [key, count] of counts) {
        if (chosenKey === null || count > counts.get(chosenKey) || (count === counts.get(chosenKey) && key === previousKey)) chosenKey = key;
    }
    const chosen = candidates.filter(({ key }) => key === chosenKey);
    if (!chosen.length) return null;
    const count = memberCount(shape.members);
    const definition = structuredClone(chosen[0].definition);
    const perMember = {};
    // Names: one for all, numbered for the array (dropped from the definition), or one per member.
    const names = chosen.map(({ edge }) => edge.name);
    const numbered = shape.members.pattern !== 'pairs' && chosen.every(({ edge, member }) => edge.name === `${shape.name} ${member.sourcePlace}–${member.targetPlace}`);
    if (numbered || names.some((name) => name !== names[0])) {
        delete definition.name;
        if (!numbered) {
            perMember.names = Array(count).fill(null);
            chosen.forEach(({ edge, member }) => { perMember.names[member.index] = edge.name; });
        }
    }
    // Parameter values: one for all, or a column.
    (definition.parameters ?? []).forEach((parameter, position) => {
        const values = chosen.map(({ edge }) => edge.parameters[position]?.value);
        if (values.every((value) => canonicalJson(value) === canonicalJson(values[0]))) return;
        delete parameter.value;
        perMember.parameters ??= {};
        perMember.parameters[parameter.symbol] = Array(count).fill(null);
        chosen.forEach(({ edge, member }) => { perMember.parameters[parameter.symbol][member.index] = edge.parameters[position].value; });
    });
    const memberIndexes = new Set(chosen.map(({ member }) => member.index));
    const detached = members.filter((member) => !memberIndexes.has(member.index)).map((member) => member.id);
    return {
        record: {
            id: shape.id,
            name: shape.name,
            members: structuredClone(shape.members),
            memberIds: structuredClone(shape.memberIds),
            // The definition as read when it is the same, so that its fields keep their order.
            definition: previous && canonicalJson(previous) === canonicalJson(definition) ? structuredClone(previous) : definition,
            ...(Object.keys(perMember).length ? { perMember } : {}),
            ...(detached.length ? { detached } : {})
        },
        memberIndexes
    };
}

function roomBetween(ids) {
    const sorted = [...ids].sort((a, b) => a - b);
    let room = Infinity;
    for (let index = 1; index < sorted.length; ++index) room = Math.min(room, sorted[index] - sorted[index - 1]);
    return Number.isFinite(room) ? room : 1;
}

// The pattern, node list and member ids that a set of relationships fits: a complete unorderedPairs or orderedPairs of the nodes in the
// order they first appear (or, for orderedPairs, by id, as relationship groups make them), with ids first + step·k; otherwise an
// explicit list of pairs, in id order, with arithmetic ids when they are and a list otherwise.
function shapeOf(edges) {
    const sorted = [...edges].sort((a, b) => a.id - b.id);
    const appearance = [];
    const seen = new Set();
    for (const edge of sorted) for (const nodeId of [edge.source.nodeId, edge.target.nodeId]) if (!seen.has(nodeId)) { seen.add(nodeId); appearance.push(nodeId); }
    // A pattern fits when every relationship is one of its members, at least half its members are there (the others are detached) and the
    // ids are first + step·k at their places.
    const fits = (members) => {
        const slots = [...arrayMembers({ members, memberIds: { first: 1, step: 1 } })];
        if (sorted.length * 2 < slots.length) return null;
        const indexByPair = new Map(slots.map((slot) => [`${slot.source}>${slot.target}`, slot.index]));
        const indexes = sorted.map((edge) => indexByPair.get(`${edge.source.nodeId}>${edge.target.nodeId}`));
        if (indexes.some((index) => index === undefined) || new Set(indexes).size !== indexes.length) return null;
        const byIndex = new Map(sorted.map((edge, position) => [indexes[position], edge]));
        const [firstIndex, secondIndex] = [...byIndex.keys()].sort((a, b) => a - b);
        const step = secondIndex === undefined ? 1 : (byIndex.get(secondIndex).id - byIndex.get(firstIndex).id) / (secondIndex - firstIndex);
        const first = byIndex.get(firstIndex).id - step * firstIndex;
        if (!isId(step) || !isId(first) || ![...byIndex].every(([index, edge]) => edge.id === first + step * index)) return null;
        return { members, memberIds: { first, step }, byIndex };
    };
    const ascending = [...appearance].sort((a, b) => a - b);
    const tried = fits({ pattern: 'unorderedPairs', nodes: { list: appearance } })
        ?? fits({ pattern: 'orderedPairs', nodes: { list: ascending } })
        ?? fits({ pattern: 'orderedPairs', nodes: { list: appearance } });
    if (tried) return tried;
    return {
        members: { pattern: 'pairs', pairs: sorted.map((edge) => [edge.source.nodeId, edge.target.nodeId]) },
        memberIds: arithmeticIds(sorted.map((edge) => edge.id)),
        byIndex: new Map(sorted.map((edge, index) => [index, edge]))
    };
}

function arithmeticIds(ids) {
    if (ids.length < 2) return { first: ids[0], step: 1 };
    const step = ids[1] - ids[0];
    return step > 0 && ids.every((id, index) => id === ids[0] + step * index) ? { first: ids[0], step } : { list: ids };
}

// ---- The document ----------------------------------------------------------------------------------------------------------

const isSentinel = (edge) => edge?.sentinel !== undefined;

// Whether a document is as a file holds it, its arrays packed: a sentinel among its relationships, or arrays and no relationship a member
// of one (the app never holds an array without a member).
export function isPackedDocument(document) {
    if (!Array.isArray(document?.relationshipArrays) || !document.relationshipArrays.length) return false;
    const edges = document.edges ?? [];
    return edges.some(isSentinel) || !edges.some((edge) => edge.arrayId != null);
}

const nodesOf = (document) => new Map((document.nodes ?? []).map((node) => [node.id, node]));

// The document with every array unpacked: the sentinel taken out, each member an ordinary relationship carrying `arrayId` after the
// model's own, the entries kept as `relationshipArrays`. A document without arrays is returned as it is.
export function unpackRelationshipArrays(document) {
    if (!Array.isArray(document?.relationshipArrays)) return document;
    const nodesById = nodesOf(document);
    const edges = (document.edges ?? []).filter((edge) => !isSentinel(edge));
    const taken = new Set(edges.map((edge) => edge.id));
    const ids = new Set();
    for (const record of document.relationshipArrays) {
        checkRelationshipArray(record, nodesById);
        if (ids.has(record.id)) throw invalid(record, 'id used twice');
        ids.add(record.id);
        const detached = new Set(record.detached ?? []);
        for (const member of arrayMembers(record)) {
            if (detached.has(member.id)) continue;
            if (taken.has(member.id)) throw invalid(record, `member ${member.id} is also an ordinary relationship`);
            taken.add(member.id);
            edges.push(expandMember(record, member, nodesById, { withArrayId: true }));
        }
    }
    return { ...document, edges };
}

// The document with every array expanded into ordinary relationships and nothing left of arrays: what a model is to everything that does
// not know them, and the "expanded" model an array's run is compared with. `requires` loses relationshipArrays. Takes a document packed
// (as a file holds it) or unpacked (as the app holds it). With `keepArrayIds`, for code and FMU export alone, each member keeps its
// array's id, so the export writes an array's members as one loop (src/arrayLoops.mjs).
export function expandRelationshipArrays(document, { keepArrayIds = false } = {}) {
    if (!Array.isArray(document?.relationshipArrays) && !(document?.edges ?? []).some((edge) => edge.arrayId != null || isSentinel(edge))
        && !(document?.requires ?? []).includes(relationshipArraysRequirement)) return document;
    const unpacked = isPackedDocument(document) ? unpackRelationshipArrays(document) : document;
    const { relationshipArrays: unusedArrays, ...rest } = unpacked;
    const expanded = { ...rest, edges: (rest.edges ?? []).filter((edge) => !isSentinel(edge)).map(keepArrayIds ? (edge) => edge : withoutArrayId) };
    if (Array.isArray(rest.requires)) {
        const requires = rest.requires.filter((entry) => entry !== relationshipArraysRequirement);
        if (requires.length) expanded.requires = requires;
        else delete expanded.requires;
    }
    return expanded;
}

// The document as the engine reads it (docs/relationshipArrays.md, How the engine runs it): its arrays packed, as a file holds them, which
// the engine expands itself; a document packed already, or without arrays, as it is.
export function relationshipArraysForEngine(document) {
    if (isPackedDocument(document)) return document;
    const edges = document?.edges ?? [];
    if (!edges.some((edge) => edge.arrayId != null)) return document;
    return packRelationshipArrays(document);
}

// The document as a file holds it: each array's members taken out of `edges` (a member that is no longer as the array gives it is
// detached and stays, as an ordinary relationship), the entries after `edges`, relationshipArrays in `requires` and the sentinel first.
// `normalize(edge)` is what saving makes of a relationship (the model codec's round trip), so that a member is compared with the array
// as it would be saved. An array whose members are all as it gives them is written exactly as it was read. A document without arrays,
// and without the requirement, is returned as it is.
export function packRelationshipArrays(document, { normalize = (edge) => edge } = {}) {
    const records = Array.isArray(document.relationshipArrays) ? document.relationshipArrays : [];
    const hasMembers = (document.edges ?? []).some((edge) => edge.arrayId != null);
    const required = (document.requires ?? []).includes(relationshipArraysRequirement);
    if (!records.length && !hasMembers && !required && !(document.edges ?? []).some(isSentinel)) {
        if (!('relationshipArrays' in document)) return document;
        const { relationshipArrays: unusedArrays, ...rest } = document;
        return rest;
    }
    const nodesById = nodesOf(document);
    const membersOf = new Map();
    for (const edge of document.edges ?? []) {
        if (edge.arrayId == null || isSentinel(edge)) continue;
        if (!membersOf.has(edge.arrayId)) membersOf.set(edge.arrayId, new Map());
        membersOf.get(edge.arrayId).set(edge.id, edge);
    }
    const written = [];
    const keptMembers = new Set();
    for (const record of records) {
        const present = membersOf.get(record.id) ?? new Map();
        const packed = packOne(record, present, nodesById, normalize);
        if (!packed) continue;
        written.push(packed.record);
        packed.memberIds.forEach((id) => keptMembers.add(id));
    }
    const edges = (document.edges ?? []).filter((edge) => !isSentinel(edge) && !keptMembers.has(edge.id))
        .map((edge) => {
            if (edge.arrayId == null) return edge;
            const { arrayId: unusedArrayId, ...ordinary } = edge;
            return ordinary;
        });
    const otherRequires = (document.requires ?? []).filter((entry) => entry !== relationshipArraysRequirement);
    // Always last, so the file is the same however the app ordered the rest (it writes the requirements it works out after the others).
    const requires = written.length ? [...otherRequires, relationshipArraysRequirement] : otherRequires;
    const result = {};
    for (const [key, value] of Object.entries(document)) {
        if (key === 'relationshipArrays') continue;
        if (key === 'requires') {
            if (requires.length) result.requires = requires;
            continue;
        }
        if (key === 'edges') {
            result.edges = written.length ? [sentinelFor(document, written, edges), ...edges] : edges;
            if (written.length) result.relationshipArrays = written;
            continue;
        }
        result[key] = value;
    }
    if (requires.length && !('requires' in result)) {
        // Written where a released Konjugate writes it: after metadata.
        return Object.fromEntries(Object.entries(result).flatMap(([key, value]) => (key === 'metadata' ? [[key, value], ['requires', requires]] : [[key, value]])));
    }
    return result;
}

// A document whose relationships are its own (no member of an array among them) with `records` as its arrays, as a file holds them:
// relationshipArrays in `requires`, the sentinel first. For a model made with its arrays written directly, never expanded (a generator,
// a benchmark).
export function withRelationshipArrays(document, records) {
    const unpacked = {};
    for (const [key, value] of Object.entries(document)) {
        if (key === 'relationshipArrays') continue;
        unpacked[key] = value;
        if (key === 'edges') unpacked.relationshipArrays = records;
    }
    const requires = [...(document.requires ?? []).filter((entry) => entry !== relationshipArraysRequirement), relationshipArraysRequirement];
    const result = {};
    for (const [key, value] of Object.entries(unpacked)) {
        if (key === 'requires') result.requires = requires;
        else if (key === 'edges') result.edges = [sentinelFor(unpacked, records, value), ...value];
        else result[key] = value;
        if (key === 'metadata' && !('requires' in unpacked)) result.requires = requires;
    }
    return result;
}

// One array packed: { record, memberIds } with the ids of the members it keeps, or null when nothing of it is left.
function packOne(record, present, nodesById, normalize) {
    // A node the model no longer has is a hole in the list, so the other members keep their ids.
    const shape = structuredClone(record);
    if (shape.members.pattern === 'pairs') shape.members.pairs = shape.members.pairs.map((pair) => pair.map((id) => (id != null && nodesById.has(id) ? id : null)));
    else shape.members.nodes.list = shape.members.nodes.list.map((id) => (id != null && nodesById.has(id) ? id : null));
    const members = [...arrayMembers(shape)];
    const presentByIndex = new Map();
    for (const member of members) if (present.has(member.id)) presentByIndex.set(member.index, present.get(member.id));
    if (!presentByIndex.size) return null;
    // Unchanged: every member there as the array gives it and every other one detached, as read.
    const detached = new Set(record.detached ?? []);
    const unchanged = canonicalJson(shape.members) === canonicalJson(record.members) && members.every((member) => {
        const edge = presentByIndex.get(member.index);
        if (!edge) return detached.has(member.id);
        if (detached.has(member.id)) return false;
        return canonicalJson(normalize(expandMember(record, member, nodesById))) === canonicalJson(withoutArrayId(edge));
    }) && (record.detached ?? []).every((id) => members.some((member) => member.id === id));
    if (unchanged) return { record, memberIds: new Set([...presentByIndex.values()].map((edge) => edge.id)) };
    const derived = deriveArray(shape, new Map([...presentByIndex].map(([index, edge]) => [index, withoutArrayId(edge)])), nodesById, record.definition);
    if (!derived) return null;
    // Fields of the entry this version does not know are kept.
    const { id, name, members: unusedMembers, memberIds: unusedIds, definition: unusedDefinition, perMember: unusedColumns, detached: unusedDetached, ...extra } = record;
    const result = { ...extra, ...derived.record };
    const ordered = {};
    for (const key of Object.keys(record)) if (key in result) ordered[key] = result[key];
    for (const key of Object.keys(result)) if (!(key in ordered)) ordered[key] = result[key];
    return { record: ordered, memberIds: new Set([...derived.memberIndexes].map((index) => presentByIndex.get(index).id)) };
}

const withoutArrayId = ({ arrayId: unusedArrayId, ...edge }) => edge;

// The sentinel relationship for the arrays: named for what the file needs, its ends a node that does not exist (0), its id one more than
// any id the file uses, so that it is the same at every save of the same model.
function sentinelFor(document, records, edges) {
    let largest = 0;
    walk({ ...document, edges }, (value, key) => {
        if (key === 'id' && Number.isSafeInteger(value)) largest = Math.max(largest, value);
    });
    records.forEach((record) => { largest = Math.max(largest, largestArrayId(record)); });
    return sentinelEdge({ id: largest + 1, name: relationshipArraysSentinelName, requirement: relationshipArraysRequirement });
}

// ---- Storing relationships as an array, and back -----------------------------------------------------------------------------

// The unpacked document with the relationships `edgeIds` stored as one array: its id `id` and name `name` (by default the name its
// members are numbered for, or the first one's). Relationships of the set that are not the same relationship as most of them are left
// as they are and listed as detached. Throws a LocalizedError when the set cannot be one array.
export function storeAsRelationshipArray(document, edgeIds, { id, name } = {}) {
    const wanted = new Set(edgeIds);
    const edges = (document.edges ?? []).filter((edge) => wanted.has(edge.id));
    if (edges.length < 2) throw new LocalizedError('cards.relationshipArray.tooFew');
    if (edges.some((edge) => edge.arrayId != null)) throw new LocalizedError('cards.relationshipArray.alreadyArray');
    if (edges.some((edge) => edge.source?.nodeId === edge.target?.nodeId)) throw new LocalizedError('cards.relationshipArray.notPairs');
    const nodesById = nodesOf(document);
    const shape = shapeOf(edges);
    const numberedName = (() => {
        const match = /^(.*) (\d+)–(\d+)$/.exec(edges[0].name ?? '');
        return match ? match[1] : null;
    })();
    const candidates = [name, numberedName, edges[0].name].filter((entry) => typeof entry === 'string' && entry);
    let best = null;
    for (const candidate of candidates) {
        const derived = deriveArray({ id, name: candidate, members: shape.members, memberIds: shape.memberIds }, shape.byIndex, nodesById);
        if (derived && (!best || derived.memberIndexes.size > best.memberIndexes.size
            || (derived.memberIndexes.size === best.memberIndexes.size && canonicalJson(derived.record).length < canonicalJson(best.record).length))) best = derived;
        if (name) break;
    }
    if (!best || best.memberIndexes.size < 2) throw new LocalizedError('cards.relationshipArray.notAlike');
    const memberIds = new Set([...best.memberIndexes].map((index) => shape.byIndex.get(index).id));
    const others = (document.edges ?? []).filter((edge) => !memberIds.has(edge.id));
    const members = [...arrayMembers(best.record)].filter((member) => memberIds.has(member.id))
        .map((member) => expandMember(best.record, member, nodesById, { withArrayId: true }));
    return {
        document: withArrays(document, [...others, ...members], [...(document.relationshipArrays ?? []), best.record]),
        record: best.record
    };
}

// The unpacked document with array `arrayId` stored as separate relationships: its members ordinary relationships, as they are.
export function storeAsSeparateRelationships(document, arrayId) {
    const records = (document.relationshipArrays ?? []).filter((record) => record.id !== arrayId);
    const edges = (document.edges ?? []).map((edge) => (edge.arrayId === arrayId ? withoutArrayId(edge) : edge));
    return withArrays(document, edges, records);
}

// The ids of the relationships of the unpacked document that are the relationship `edgeId` is between other pairs of nodes, it included:
// the same but for their ends, their own ids, names and parameters' values; none in an array already. A relationship group's members are
// its members, whatever their parameters' ids.
export function relationshipsAlike(document, edgeId) {
    const edges = document.edges ?? [];
    const edge = edges.find((entry) => entry.id === edgeId);
    if (!edge || edge.arrayId != null || isSentinel(edge)) return [];
    if (edge.groupId != null) return edges.filter((entry) => entry.groupId === edge.groupId && entry.arrayId == null).map((entry) => entry.id);
    const nodesById = nodesOf(document);
    const keyOf = (entry) => {
        const ends = { source: nodesById.get(entry.source?.nodeId), target: nodesById.get(entry.target?.nodeId) };
        if (!ends.source || !ends.target || ends.source === ends.target) return null;
        return sharedPart(definitionOf(entry, ends, Infinity));
    };
    const key = keyOf(edge);
    if (key === null) return [];
    return edges.filter((entry) => entry.arrayId == null && entry.groupId == null && !isSentinel(entry) && keyOf(entry) === key).map((entry) => entry.id);
}

// A relationship group (docs/edgeGroups.md) stored as an array: its members, ordered pairs of its nodes, keep the group's id, so its editor
// still edits them all. The group itself stays.
export function storeGroupAsRelationshipArray(document, groupId, { id } = {}) {
    const group = (document.edgeGroups ?? []).find((entry) => entry.id === groupId);
    if (!group) throw new LocalizedError('cards.relationshipArray.tooFew');
    const edgeIds = (document.edges ?? []).filter((edge) => edge.groupId === groupId && edge.arrayId == null).map((edge) => edge.id);
    return storeAsRelationshipArray(document, edgeIds, { id, name: group.name });
}

function withArrays(document, edges, records) {
    const result = {};
    for (const [key, value] of Object.entries(document)) {
        if (key === 'relationshipArrays') continue;
        result[key] = key === 'edges' ? edges : value;
        if (key === 'edges' && records.length) result.relationshipArrays = records;
    }
    return result;
}
