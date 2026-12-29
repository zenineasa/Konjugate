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
// The app holds a model's arrays packed (heldRelationshipArrays, docs/relationshipArrays.md, How the app holds it): its relationships are
// its own and the detached members, its arrays the entries, so that a model of a thousand nodes and half a million members costs the app
// what its nodes cost. A member is made when it is shown, plotted or changed (expandMember); changing one's own value writes a column
// (setArrayMemberParameter), detaching one makes it an ordinary relationship (detachArrayMember), and saving writes the entries as they
// are with the sentinel (fileFormOfHeld). Unpacking (unpackRelationshipArrays) and packing (packRelationshipArrays) are what code export,
// the engine handoff of an unpacked document and the stage-1 store operations use. A model without arrays is never touched.
// No DOM, no i18n strings of its own beyond the errors' keys: the renderer, the engine handoff, the tests and the scripts share it.

import { LocalizedError } from './i18n.mjs';
import { algebraicStatesNotice, sentinelEdge } from './projectRequirements.mjs';
import { collectEntityIds } from './graphClipboard.mjs';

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

// Member `member`'s name (one of arrayMembers'), as the engine names it (engine/src/relationshipArrays.cpp): the definition's name when
// it has one, else its own in the names column when it is there, else the array's name with the places of its two nodes in the list,
// "Pulses 3–17", or for a list of pairs, which has no node list, its number among the members, "Pulses 3".
export function arrayMemberName(record, member) {
    if (record.definition && 'name' in record.definition) return record.definition.name;
    const own = record.perMember?.names?.[member.index];
    if (own != null) return own;
    return record.members.pattern === 'pairs' ? `${record.name} ${member.index + 1}` : `${record.name} ${member.sourcePlace}–${member.targetPlace}`;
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
export function largestArrayId(record) {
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
    checkMemberValues(record);
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// Every member's own value of a parameter (its perMember column) a number, as the engine checks it (engine/src/modelValidator.cpp,
// relationshipParameterValueInvalid): the first member that gives one that is not ("abc", null, an object) named, in the members' order
// and the definition's order of parameters. A hole in the pattern or a detached member has no relationship, and its place is not read.
function checkMemberValues(record) {
    const columns = record.perMember?.parameters;
    if (!columns || !Object.values(columns).some((values) => !values.every(isNumber))) return;
    const symbols = (record.definition.parameters ?? []).map((parameter) => parameter.symbol).filter((symbol) => symbol in columns);
    const detached = new Set(record.detached ?? []);
    for (const member of arrayMembers(record)) {
        if (detached.has(member.id)) continue;
        const symbol = symbols.find((each) => !isNumber(columns[each][member.index]));
        if (symbol !== undefined) {
            const error = new LocalizedError('projectFile.document.relationshipArrayValue', { name: String(record.name ?? record.id), member: arrayMemberName(record, member), symbol });
            error.reason = `perMember.parameters.${symbol}`; // i18n-ignore: for a developer reading the error, not shown
            throw error;
        }
    }
}

// ---- One member ------------------------------------------------------------------------------------------------------------

function stateOf(node, symbol) {
    return node?.states?.find((state) => state.symbol === symbol) ?? null;
}

// How many members have been made (expandMember), by any reader, since the count was last reset: the proof that nothing makes every
// member of a large array at once (src/modelRelationships.mjs).
let membersExpanded = 0;
export const expandedMemberCount = () => membersExpanded;
export const resetExpandedMemberCount = () => { membersExpanded = 0; };

// Member `member` (from arrayMembers) as an ordinary relationship of the document, with `arrayId` when `withArrayId`.
export function expandMember(record, member, nodesById, { withArrayId = false } = {}) {
    membersExpanded += 1;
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
    const name = arrayMemberName(record, member);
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
    // Member ids must leave room for each member's own ids (its parameters', its resets'), written "member+k" with k under the step: ids
    // a step apart that leave none (members 7 and 9 at places 0 and 2, their parameters 8 and 10) are given as a list instead.
    const span = Math.max(0, ...sorted.map((edge) => ownIdSpan(edge)));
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
        if (!isId(step) || !isId(first) || step <= span || ![...byIndex].every(([index, edge]) => edge.id === first + step * index)) return null;
        return { members, memberIds: { first, step }, byIndex };
    };
    const ascending = [...appearance].sort((a, b) => a - b);
    const tried = fits({ pattern: 'unorderedPairs', nodes: { list: appearance } })
        ?? fits({ pattern: 'orderedPairs', nodes: { list: ascending } })
        ?? fits({ pattern: 'orderedPairs', nodes: { list: appearance } });
    if (tried) return tried;
    return {
        members: { pattern: 'pairs', pairs: sorted.map((edge) => [edge.source.nodeId, edge.target.nodeId]) },
        memberIds: arithmeticIds(sorted.map((edge) => edge.id), span),
        byIndex: new Map(sorted.map((edge, index) => [index, edge]))
    };
}

function arithmeticIds(ids, span = 0) {
    if (ids.length < 2) return { first: ids[0], step: span + 1 };
    const step = ids[1] - ids[0];
    return step > span && ids.every((id, index) => id === ids[0] + step * index) ? { first: ids[0], step } : { list: ids };
}

// How far past a relationship's id its own ids reach: the largest of its parameters', resets' and their parameters' ids less its own.
function ownIdSpan(edge) {
    let span = 0;
    walk(edge, (value, key) => {
        if (key === 'id' && Number.isSafeInteger(value) && value > edge.id) span = Math.max(span, value - edge.id);
    });
    return span;
}

// ---- The document ----------------------------------------------------------------------------------------------------------

const isSentinel = (edge) => edge?.sentinel !== undefined;
// The arrays' own sentinel: what says a document is packed. Another requirement's (algebraic states', added by markAlgebraicStates to the
// held model too) says nothing of its arrays.
const isArraysSentinel = (edge) => edge?.sentinel === relationshipArraysRequirement;

// Whether a document is as a file holds it, its arrays packed: a sentinel among its relationships, or arrays and no relationship a member
// of one (the app never holds an array without a member).
export function isPackedDocument(document) {
    if (!Array.isArray(document?.relationshipArrays) || !document.relationshipArrays.length) return false;
    const edges = document.edges ?? [];
    return edges.some(isArraysSentinel) || !edges.some((edge) => edge.arrayId != null);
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
// (as a file holds it) or unpacked (as the app holds it). With `keepArrayIds`, for code and FMU export alone, nothing is expanded: the arrays
// stay as they are held, entries and any members the app holds as relationships (with their array's id), without the sentinel or the
// requirement, and the export writes each array from its pattern (src/codeExport.mjs, src/arrayLoops.mjs) without making its members.
export function expandRelationshipArrays(document, { keepArrayIds = false } = {}) {
    // Without arrays, another requirement's sentinel (algebraic states') is no reason to change the document.
    if (!Array.isArray(document?.relationshipArrays) && !(document?.edges ?? []).some((edge) => edge.arrayId != null || isArraysSentinel(edge))
        && !(document?.requires ?? []).includes(relationshipArraysRequirement)) return document;
    if (keepArrayIds) {
        const edges = (document.edges ?? []).filter((edge) => !isSentinel(edge));
        const kept = { ...document, edges };
        if (Array.isArray(document.requires)) {
            const requires = document.requires.filter((entry) => entry !== relationshipArraysRequirement);
            if (requires.length) kept.requires = requires;
            else delete kept.requires;
        }
        return kept;
    }
    const unpacked = isPackedDocument(document) ? unpackRelationshipArrays(document) : document;
    const { relationshipArrays: unusedArrays, ...rest } = unpacked;
    const expanded = { ...rest, edges: (rest.edges ?? []).filter((edge) => !isSentinel(edge)).map(withoutArrayId) };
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
    // The app's own held document (no sentinel) is given as a file holds it.
    if (isPackedDocument(document)) return (document.edges ?? []).some(isArraysSentinel) ? document : fileFormOfHeld(document);
    const edges = document?.edges ?? [];
    if (!edges.some((edge) => edge.arrayId != null)) return document;
    return packRelationshipArrays(document);
}

// The document as a file holds it: each array's members taken out of `edges` (a member that is no longer as the array gives it is
// detached and stays, as an ordinary relationship), the entries after `edges`, relationshipArrays in `requires` and the sentinel first.
// `normalize(edge)` is what saving makes of a relationship (the model codec's round trip), so that a member is compared with the array
// as it would be saved. An array whose members are all as it gives them is written exactly as it was read. A document without arrays,
// and without the requirement, is returned as it is.
// `packed`: the ids of arrays already packed, kept as they are (the app holds an array not tied to a relationship group packed, and one that
// is unpacked: docs/relationshipArrays.md, How the app holds it).
export function packRelationshipArrays(document, { normalize = (edge) => edge, packed = null } = {}) {
    const records = Array.isArray(document.relationshipArrays) ? document.relationshipArrays : [];
    const hasMembers = (document.edges ?? []).some((edge) => edge.arrayId != null);
    const required = (document.requires ?? []).includes(relationshipArraysRequirement);
    // Without arrays, only the arrays' own sentinel makes it packed: another requirement's (algebraic states') is left as it is.
    if (!records.length && !hasMembers && !required && !(document.edges ?? []).some(isArraysSentinel)) {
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
        if (packed?.has(record.id)) {
            written.push(record);
            continue;
        }
        const present = membersOf.get(record.id) ?? new Map();
        const one = packOne(record, present, nodesById, normalize);
        if (!one) continue;
        written.push(one.record);
        one.memberIds.forEach((id) => keptMembers.add(id));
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
            result.edges = written.length ? [...sentinelsFor(document, written, edges), ...edges] : edges;
            if (written.length) result.relationshipArrays = written;
            continue;
        }
        if (key !== '__proto__') result[key] = key === 'component' && written.length ? withNotice(value) : value;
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
        if (key === 'relationshipArrays' || key === '__proto__') continue;
        unpacked[key] = value;
        if (key === 'edges') unpacked.relationshipArrays = records;
    }
    const requires = [...(document.requires ?? []).filter((entry) => entry !== relationshipArraysRequirement), relationshipArraysRequirement];
    const result = {};
    for (const [key, value] of Object.entries(unpacked)) {
        if (key === 'requires') result.requires = requires;
        else if (key === 'edges') result.edges = [...sentinelsFor(unpacked, records, value), ...value];
        else if (key === 'component') result.component = withNotice(value);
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
    for (const key of Object.keys(record)) if (key !== '__proto__' && Object.hasOwn(result, key)) ordered[key] = result[key];
    for (const key of Object.keys(result)) if (key !== '__proto__' && !Object.hasOwn(ordered, key)) ordered[key] = result[key];
    return { record: ordered, memberIds: new Set([...derived.memberIndexes].map((index) => presentByIndex.get(index).id)) };
}

const withoutArrayId = ({ arrayId: unusedArrayId, ...edge }) => edge;

// The sentinels for the arrays: relationships named for what the file needs, their ids one more than any id the file uses, so that they are
// the same at every save of the same model. Every file this version writes with arrays has them in this one form
// (docs/relationshipArrays.md, How a released Konjugate refuses it): both ends at a node the document has, at a state no node has
// (`stateId` -1). Released versions open a project through checks that refuse a relationship at a missing state, naming it: "The
// relationship “Needs a newer Konjugate (2.4 or later): relationship arrays” references a missing state at its from end." They place a
// component (a component file, a library entry, a copied subsystem, a subsystem out of a project file) without opening it, keeping the
// relationships whose nodes are in it, and then load the placed project through the same checks: a sentinel at a node of the component is
// kept and refused, where one at a missing node would be dropped, with every array, unread. So the first is at the first node an array
// names (or the first node), and one more is at the first node an array names in each top-level subsystem that has such a node and no
// sentinel yet, for a released "place a subsystem out of this project file". This version reads them by their `sentinel` field, as any. A
// document without nodes has one at node 0.
export const relationshipArraysSentinelStateId = -1;
function sentinelsFor(document, records, edges) {
    let largest = 0;
    walk({ ...document, edges }, (value, key) => {
        if (key === 'id' && Number.isSafeInteger(value)) largest = Math.max(largest, value);
    });
    records.forEach((record) => { largest = Math.max(largest, largestArrayId(record)); });
    const made = (index, nodeId) => {
        const edge = sentinelEdge({ id: largest + 1 + index, name: relationshipArraysSentinelName, requirement: relationshipArraysRequirement });
        if (nodeId == null) return edge;
        return { ...edge, source: { nodeId, stateId: relationshipArraysSentinelStateId }, target: { nodeId, stateId: relationshipArraysSentinelStateId } };
    };
    const nodes = document.nodes ?? [];
    if (nodes[0]?.id == null) return [made(0, null)];
    const topOf = topSubsystemOf(document);
    const named = new Set();
    records.forEach((record) => {
        const ids = record.members?.pattern === 'pairs' ? (record.members.pairs ?? []).flat() : (record.members?.nodes?.list ?? []);
        ids.forEach((id) => { if (id != null) named.add(id); });
    });
    const first = nodes.find((node) => named.has(node.id)) ?? nodes[0];
    const at = [first.id];
    const covered = new Set([topOf(first.subsystemId)]);
    for (const node of nodes) {
        if (!named.has(node.id)) continue;
        const top = topOf(node.subsystemId);
        if (top === null || covered.has(top)) continue;
        covered.add(top);
        at.push(node.id);
    }
    return at.map((nodeId, index) => made(index, nodeId));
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

// The definitions of the top-level subsystems a sentinel of the document is in: a released version shows such a definition's description
// on the card for "place a subsystem out of this project file", so each local one says why Place does nothing with the notice, arrays or not.
function definitionsWithSentinels(document) {
    const sentinels = (document?.edges ?? []).filter(isSentinel);
    if (!sentinels.length || !(document.subsystems ?? []).length) return new Set();
    const nodeSubsystem = new Map((document.nodes ?? []).map((node) => [node.id, node.subsystemId ?? null]));
    const topOf = topSubsystemOf(document);
    const tops = new Set(sentinels.map((edge) => topOf(nodeSubsystem.get(edge.source?.nodeId) ?? null)).filter((id) => id !== null));
    // A linked one is not: a released version puts its instance back as its file has it and places that, which is right.
    const linked = new Set((document.subsystemDefinitions ?? []).filter((definition) => definition?.link).map((definition) => definition.id));
    return new Set((document.subsystems ?? []).filter((subsystem) => tops.has(subsystem.id) && subsystem.definitionId != null && !linked.has(subsystem.definitionId))
        .map((subsystem) => subsystem.definitionId));
}

// The notice a component file with arrays starts its description with (docs/relationshipArrays.md, How a released Konjugate refuses it): the card a released
// version shows before Place says why Place then does nothing. Written with the sentinel, and taken off where the sentinel is.
export const relationshipArraysNotice = `${relationshipArraysSentinelName}.`;
const withNotice = (component) => {
    if (!component || typeof component !== 'object') return component;
    const description = typeof component.description === 'string' ? `${relationshipArraysNotice} ${component.description}` : relationshipArraysNotice;
    return { ...component, description };
};
// A description without the notice: the description as the app holds it (no key at all when the notice was all of it, `undefined`). Algebraic
// states' notice (src/algebraicStates.mjs), which a file with both writes before this one, is taken off first, the same way.
export function withoutRelationshipArraysNotice(description) {
    if (typeof description !== 'string') return description;
    if (description === algebraicStatesNotice) return undefined;
    if (description.startsWith(`${algebraicStatesNotice} `)) description = description.slice(algebraicStatesNotice.length + 1);
    if (description === relationshipArraysNotice) return undefined;
    return description.startsWith(`${relationshipArraysNotice} `) ? description.slice(relationshipArraysNotice.length + 1) : description;
}
const withoutNotice = (component) => {
    if (!component || typeof component !== 'object' || typeof component.description !== 'string') return component;
    const description = withoutRelationshipArraysNotice(component.description);
    if (description === component.description) return component;
    const { description: unusedDescription, ...rest } = component;
    return description === undefined ? rest : { ...component, description };
};

// A file's component block as the app holds it: without the notice, when the file has the sentinel it comes with.
export function heldComponentBlock(document) {
    const component = document?.component;
    return component && (document.edges ?? []).some(isSentinel) ? withoutNotice(component) : component;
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

// One relationship written once for every member of `members` ({ pattern, nodes } or { pattern: "pairs", pairs }), as the entry a
// relationship array is: `edge`'s definition, its ends written as roles and its own ids as "member+k", over member ids `memberIds`
// ({ first, step }, step past every id of its own). What the assistant makes when it writes a relationship once for many pairs of nodes
// (docs/relationshipArrays.md, The assistant and agents). Throws, naming the array, when the entry cannot be read; returns the entry.
export function arrayFromRelationship(edge, nodesById, { id, name, members, memberIds }) {
    const ends = { source: nodesById.get(edge.source?.nodeId), target: nodesById.get(edge.target?.nodeId) };
    if (!ends.source || !ends.target || ends.source === ends.target) throw invalid({ id, name }, 'ends');
    const definition = definitionOf(edge, ends, memberIds.step);
    // Each member named for the array and its nodes' places, "Pulses 3–17", as an array made from numbered relationships is.
    delete definition.name;
    const record = { id, name, members: structuredClone(members), memberIds: structuredClone(memberIds), definition };
    checkRelationshipArray(record, nodesById);
    return record;
}

// The states a definition reads at each end, by symbol: { source: Set, target: Set }, what every node in that role must have.
export function definitionEndSymbols(definition) {
    const symbols = { source: new Set(), target: new Set() };
    walk(definition, (value, key) => {
        const match = key === 'stateId' && typeof value === 'string' ? endStateToken.exec(value) : null;
        if (match) symbols[match[1]].add(match[2]);
    });
    return symbols;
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

// ---- The packed model the app holds (docs/relationshipArrays.md, How the app holds it) ---------------------------------------------

// The document as the app holds it: its arrays packed, the sentinels and the notice taken out, in it and in every definition document it
// holds (fileFormOfHeld). A file's document (packed, with its sentinels) loses them; an unpacked one (members carrying arrayId) is packed. A
// document without arrays is returned as it is.
export function heldRelationshipArrays(document, { normalize, packed } = {}) {
    const edges = document?.edges ?? [];
    let held = document;
    // Packed from its members: an array some relationship is a member of, and one the caller does not say is packed (a group's array whose
    // relationships are all gone is then not written).
    if (edges.some((edge) => edge.arrayId != null && !isSentinel(edge)) || (packed && (document?.relationshipArrays ?? []).some((record) => !packed.has(record.id)))) {
        // An array none of whose members is among the relationships is packed already (a large one, beside a small one unpacked).
        const present = new Set(edges.map((edge) => edge.arrayId).filter((id) => id != null));
        const keep = packed ?? new Set((document.relationshipArrays ?? []).filter((record) => !present.has(record.id)).map((record) => record.id));
        held = packRelationshipArrays(document, { normalize, packed: keep });
    }
    const noticed = definitionsWithSentinels(held);
    if ((held?.edges ?? []).some(isSentinel)) {
        held = { ...held, edges: held.edges.filter((edge) => !isSentinel(edge)) };
        if (held.component) held.component = withoutNotice(held.component);
    }
    return withDefinitions(held, (definition) => {
        const own = (definition.document?.edges ?? []).some(isSentinel);
        const result = heldRelationshipArrays(definition.document);
        return !own && noticed.has(definition.id) && result?.component ? { ...result, component: withoutNotice(result.component) } : result;
    }, (definition) => noticed.has(definition.id) || hasSentinels(definition.document));
}

// The held document as a file holds it: the entries after `edges`, relationshipArrays last in `requires`, the sentinels first and the notice
// in its component block, an unchanged array written exactly as it was read (withRelationshipArrays). Without an array, the document without
// the requirement. Each definition document it holds that has arrays (a subsystem's, a placed component's, at any depth) is written with its
// sentinels and notice too, though not the requirement: a released version reads a definition document when it places a subsystem out of the
// project, or a linked one when it puts an instance back as its file has it. This is the one writer of a file with arrays: Save, Save as,
// autosave, Save as component, the library, a copied subsystem and the engine's document all write through it.
export function fileFormOfHeld(document) {
    const records = Array.isArray(document.relationshipArrays) ? document.relationshipArrays : [];
    let result;
    if (records.length) result = withRelationshipArrays(document, records);
    else {
        result = {};
        for (const [key, value] of Object.entries(document)) {
            if (key === 'relationshipArrays' || key === '__proto__') continue;
            if (key === 'requires') {
                const requires = value.filter((entry) => entry !== relationshipArraysRequirement);
                if (requires.length) result.requires = requires;
                continue;
            }
            result[key] = value;
        }
    }
    return withDefinitionsFiled(result);
}

// Whether a document holds an array, itself or in a definition document at any depth.
export function holdsRelationshipArrays(document) {
    return Boolean((document?.relationshipArrays ?? []).length) || (document?.subsystemDefinitions ?? []).some((definition) => holdsRelationshipArrays(definition?.document));
}

const hasSentinels = (document) => (document?.edges ?? []).some(isSentinel) || (document?.subsystemDefinitions ?? []).some((definition) => hasSentinels(definition?.document));

// The document with each definition `applies` to (given the definition) changed to `change(definition)` as its document, every key where it
// was; the document itself when none.
function withDefinitions(document, change, applies) {
    const definitions = document?.subsystemDefinitions;
    if (!Array.isArray(definitions) || !definitions.some((definition) => definition && applies(definition))) return document;
    return { ...document, subsystemDefinitions: definitions.map((definition) => (definition && applies(definition) ? { ...definition, document: change(definition) } : definition)) };
}

// The document's definition documents as a file holds them: one with arrays with its sentinels first and the notice in its component block,
// one whose instance holds a sentinel of the document with the notice, at any depth.
function withDefinitionsFiled(document) {
    const noticed = definitionsWithSentinels(document);
    return withDefinitions(document, (definition) => definitionFileForm(definition.document, noticed.has(definition.id)),
        (definition) => noticed.has(definition.id) || holdsRelationshipArrays(definition.document));
}

function definitionFileForm(document, noticed) {
    const records = document.relationshipArrays ?? [];
    let result = document;
    if (records.length || noticed) {
        const edges = (document.edges ?? []).filter((edge) => !isSentinel(edge));
        result = Object.fromEntries(Object.entries(document).map(([key, value]) => {
            if (key === 'edges' && records.length) return [key, [...sentinelsFor(document, records, edges), ...edges]];
            if (key === 'component') return [key, withNotice(value)];
            return [key, value];
        }));
    }
    return withDefinitionsFiled(result);
}

// The held document with `records` in place of its arrays, every other key where it was.
function withHeldRecords(document, records, edges = document.edges) {
    const result = {};
    for (const [key, value] of Object.entries(document)) {
        if (key === 'relationshipArrays') continue;
        result[key] = key === 'edges' ? edges : value;
        if (key === 'edges' && records.length) result.relationshipArrays = records;
    }
    return result;
}

const recordIn = (document, arrayId) => (document.relationshipArrays ?? []).find((record) => record.id === arrayId) ?? null;

// Member `memberId` of array `arrayId`, as arrayMembers gives it, or null when it is none (a hole, detached, or no such id).
export function arrayMemberById(record, memberId) {
    if (!record || (record.detached ?? []).includes(memberId)) return null;
    const ids = record.memberIds;
    let index;
    if (Array.isArray(ids.list)) index = ids.list.indexOf(memberId);
    else index = (memberId - ids.first) % ids.step === 0 ? (memberId - ids.first) / ids.step : -1;
    if (!(index >= 0 && index < memberCount(record.members))) return null;
    return arrayMemberAt(record, index);
}

// Member k of an array (its place in the pattern's order), or null for a hole.
export function arrayMemberAt(record, index) {
    const { members } = record;
    if (members.pattern === 'pairs') {
        const [source, target] = members.pairs[index] ?? [];
        return source == null || target == null ? null : { index, id: memberId(record, index), source, target, sourcePlace: null, targetPlace: null };
    }
    const n = members.nodes.list.length;
    let i;
    let j;
    if (members.pattern === 'orderedPairs') {
        i = Math.floor(index / (n - 1));
        j = index % (n - 1);
        if (j >= i) j += 1;
    } else {
        // Row i holds the pairs (i, i+1) … (i, n-1): n-1-i of them.
        i = 0;
        let start = 0;
        while (i < n && start + (n - 1 - i) <= index) { start += n - 1 - i; i += 1; }
        j = i + 1 + (index - start);
    }
    const list = members.nodes.list;
    if (i >= n || j >= n || list[i] == null || list[j] == null) return null;
    return { index, id: memberId(record, index), source: list[i], target: list[j], sourcePlace: i + 1, targetPlace: j + 1 };
}

// The held document with member `memberId` of array `arrayId` detached: an ordinary relationship as the array gives it, after the others,
// its id listed in `detached` and its values taken out of the array's columns (null, as a member that is not the array's).
export function detachArrayMember(document, arrayId, memberId) {
    const record = recordIn(document, arrayId);
    const member = arrayMemberById(record, memberId);
    if (!member) return null;
    const nodesById = nodesOf(document);
    const edge = expandMember(record, member, nodesById);
    const next = structuredClone(record);
    next.detached = [...(next.detached ?? []), memberId];
    if (next.perMember?.names) next.perMember.names[member.index] = null;
    for (const values of Object.values(next.perMember?.parameters ?? {})) values[member.index] = null;
    const records = document.relationshipArrays.map((entry) => (entry.id === arrayId ? next : entry));
    return withHeldRecords(document, records, [...(document.edges ?? []), edge]);
}

// The held document with the members `memberIds` (Map array id → member ids) detached at once, as detachArrayMember detaches one: each an
// ordinary relationship as its array gives it, after the others, in its array's order.
export function detachArrayMembers(document, memberIds) {
    if (![...memberIds.values()].some((ids) => ids.length)) return document;
    const nodesById = nodesOf(document);
    const edges = [...(document.edges ?? [])];
    const records = (document.relationshipArrays ?? []).map((record) => {
        const wanted = new Set(memberIds.get(record.id) ?? []);
        if (!wanted.size) return record;
        const next = structuredClone(record);
        const detached = new Set(next.detached ?? []);
        for (const member of arrayMembers(record)) {
            if (!wanted.has(member.id) || detached.has(member.id)) continue;
            edges.push(expandMember(record, member, nodesById));
            next.detached = [...(next.detached ?? []), member.id];
            if (next.perMember?.names) next.perMember.names[member.index] = null;
            for (const values of Object.values(next.perMember?.parameters ?? {})) values[member.index] = null;
        }
        return next;
    });
    return withHeldRecords(document, records, edges);
}

// The held document with the nodes `nodeIds` no longer in its arrays: each a hole (null) in its array's list, so no other member's id moves,
// and an array with no member left not written, as saving writes an array whose nodes were deleted.
export function withoutArrayNodes(document, nodeIds) {
    const gone = new Set([...nodeIds].map(Number));
    if (!(document.relationshipArrays ?? []).length || !gone.size) return document;
    const records = document.relationshipArrays.flatMap((record) => {
        const { members } = record;
        const hit = members.pattern === 'pairs' ? members.pairs.some((pair) => pair.some((id) => gone.has(id))) : members.nodes.list.some((id) => gone.has(id));
        if (!hit) return [record];
        const next = structuredClone(record);
        const kept = (id) => (id != null && !gone.has(id) ? id : null);
        if (members.pattern === 'pairs') next.members.pairs = members.pairs.map((pair) => pair.map(kept));
        else next.members.nodes.list = members.nodes.list.map(kept);
        const left = members.pattern === 'pairs' ? next.members.pairs.some(([source, target]) => source != null && target != null)
            : next.members.nodes.list.filter((id) => id != null).length >= 2;
        return left ? [next] : [];
    });
    return withHeldRecords(document, records);
}

// The held document with member `memberId`'s parameter `symbol` set to `value`: its place in the parameter's column, which is made when
// the members had one value (every member then given that value, a member that is not the array's null, and the definition's value
// taken out, as packing writes a column).
export function setArrayMemberParameter(document, arrayId, memberId, symbol, value) {
    const record = recordIn(document, arrayId);
    const member = arrayMemberById(record, memberId);
    const parameter = (record?.definition.parameters ?? []).find((entry) => entry.symbol === symbol);
    if (!member || !parameter) return null;
    const next = structuredClone(record);
    next.perMember ??= {};
    next.perMember.parameters ??= {};
    let column = next.perMember.parameters[symbol];
    if (!column) {
        const shared = parameter.value;
        column = Array(memberCount(next.members)).fill(null);
        const detached = new Set(next.detached ?? []);
        for (const each of arrayMembers(next)) if (!detached.has(each.id)) column[each.index] = shared;
        next.perMember.parameters[symbol] = column;
        const defined = next.definition.parameters.find((entry) => entry.symbol === symbol);
        delete defined.value;
    }
    column[member.index] = value;
    const records = document.relationshipArrays.map((entry) => (entry.id === arrayId ? next : entry));
    return withHeldRecords(document, records);
}

// The held document with array `arrayId`'s definition changed by `change(definition)` (a parameter's value, unit or tuning; its equation):
// what a change to the relationship every member is does to them all at once. Null when there is no such array.
export function changeArrayDefinition(document, arrayId, change) {
    const record = recordIn(document, arrayId);
    if (!record) return null;
    const next = structuredClone(record);
    change(next.definition, next);
    const records = document.relationshipArrays.map((entry) => (entry.id === arrayId ? next : entry));
    return withHeldRecords(document, records);
}

// The held document with array `arrayId`'s program (`implementation`, as member `memberId` has it, with that member's ids: a port bound in
// the code editor, a program swapped for its C++ version) written into the array's definition, so every member has it: its ends' ids as
// roles ("source", "target.x") and the member's own ids as "member+k", as storing the member would write them. Null when there is no such
// member.
export function withArrayMemberImplementation(document, arrayId, memberId, implementation) {
    const record = recordIn(document, arrayId);
    const member = arrayMemberById(record, memberId);
    if (!member) return null;
    const nodesById = nodesOf(document);
    const ends = { source: nodesById.get(member.source), target: nodesById.get(member.target) };
    const limit = Array.isArray(record.memberIds.list) ? roomBetween(record.memberIds.list) : record.memberIds.step;
    const written = definitionOf({ id: member.id, implementation }, ends, limit).implementation;
    return changeArrayDefinition(document, arrayId, (definition) => { definition.implementation = written; });
}

// The held document with array `arrayId` stored as separate relationships: each member an ordinary relationship, after the others, in the
// array's order, as storeAsSeparateRelationships gives them from the unpacked model.
export function separateHeldArray(document, arrayId) {
    const record = recordIn(document, arrayId);
    if (!record) return null;
    const nodesById = nodesOf(document);
    const detached = new Set(record.detached ?? []);
    const members = [];
    for (const member of arrayMembers(record)) if (!detached.has(member.id)) members.push(expandMember(record, member, nodesById));
    const records = document.relationshipArrays.filter((entry) => entry.id !== arrayId);
    return withHeldRecords(document, records, [...(document.edges ?? []), ...members]);
}

// The held document with the relationships `edgeIds` stored as one array (storeAsRelationshipArray): its members taken out of `edges`,
// the entry after the others. { document, record }.
export function storeHeldAsArray(document, edgeIds, options) {
    const { record } = storeAsRelationshipArray(document, edgeIds, options);
    const memberIds = new Set();
    const detached = new Set(record.detached ?? []);
    for (const member of arrayMembers(record)) if (!detached.has(member.id)) memberIds.add(member.id);
    const edges = (document.edges ?? []).filter((edge) => !memberIds.has(edge.id));
    return { document: withHeldRecords(document, [...(document.relationshipArrays ?? []), record], edges), record };
}

// The held document with the arrays `ids` unpacked: their members ordinary relationships carrying arrayId, after the others, as
// unpackRelationshipArrays gives them; every other array stays packed. The app holds an array storing a relationship group so, its group's
// editor changing its every member (docs/relationshipArrays.md, How the app holds it).
export function unpackRecords(document, ids) {
    const wanted = (document.relationshipArrays ?? []).filter((record) => ids.has(record.id));
    if (!wanted.length) return document;
    const nodesById = nodesOf(document);
    const edges = [...(document.edges ?? [])];
    const taken = new Set(edges.map((edge) => edge.id));
    for (const record of wanted) {
        const detached = new Set(record.detached ?? []);
        for (const member of arrayMembers(record)) {
            if (detached.has(member.id) || taken.has(member.id)) continue;
            taken.add(member.id);
            edges.push(expandMember(record, member, nodesById, { withArrayId: true }));
        }
    }
    return { ...document, edges };
}

// ---- An array's own parameter as one variable for every member: live, or fitted (docs/relationshipArrays.md, Tuning; Live controls) ------
// A parameter of an array's own (not linked to a shared one, not a column whose members differ) that is a live control, or marked to be
// fitted, is one value for every member: the document the engine is given links it to a shared parameter of its own, which the engine
// changes (a live value) or fits as one variable however many members read it; a fitted value is written back to the array's definition.
// Its id is numbered after every id the document uses, so the model as the app holds it gives the controls and the engine the same ids.
// Link before anything else numbers new parts after the document's ids (a port's test signal).

const ownArrayParameters = (record) => (record.definition.parameters ?? [])
    .filter((parameter) => parameter.sharedParameterId === undefined && record.perMember?.parameters?.[parameter.symbol] === undefined);

// The id each of an array's own parameters is given as one variable, by "arrayId:symbol".
export function arrayParameterIds(document) {
    const records = document?.relationshipArrays ?? [];
    const ids = new Map();
    if (!records.some((record) => ownArrayParameters(record).length)) return ids;
    let next = Math.max(0, ...collectEntityIds({ ...document, relationshipArrays: undefined }), ...records.map(largestArrayId)) + 1;
    for (const record of records) for (const parameter of ownArrayParameters(record)) ids.set(`${record.id}:${parameter.symbol}`, next++);
    return ids;
}

// The arrays' own parameters that are one variable, each { parameterId, arrayId, arrayName, symbol, name, unit, value, mode, control, tuning }:
// the live ones (`live`) and those marked to be fitted (`tuning`).
function arrayParameterVariables(document, { live = false, tuning = false, constants = false } = {}) {
    const ids = arrayParameterIds(document);
    const found = [];
    for (const record of document?.relationshipArrays ?? []) {
        for (const parameter of ownArrayParameters(record)) {
            const isLive = parameter.mode === 'live';
            if (!((live && isLive) || (tuning && !isLive && parameter.tuning) || (constants && !isLive))) continue;
            found.push({
                parameterId: ids.get(`${record.id}:${parameter.symbol}`), arrayId: record.id, arrayName: record.name, symbol: parameter.symbol,
                name: parameter.name ?? parameter.symbol, unit: parameter.unit ?? '', value: parameter.value, mode: isLive ? 'live' : 'constant',
                ...(isLive && parameter.control ? { control: parameter.control } : {}), ...(!isLive && parameter.tuning ? { tuning: parameter.tuning } : {})
            });
        }
    }
    return found;
}

// The arrays' parameters to fit, and those that are live controls.
export const arrayTuningVariables = (document) => arrayParameterVariables(document, { tuning: true });
export const arrayLiveVariables = (document) => arrayParameterVariables(document, { live: true });

// The document as the engine is given it: each array parameter that is a live control (and, with `tuning`, each to be fitted; with
// `constants`, every other own one too) linked to its shared parameter, which carries its value, unit, mode and range or bounds. A document
// with no such parameter is returned as it is.
export function withArrayParametersLinked(document, { tuning = false, constants = false } = {}) {
    const variables = arrayParameterVariables(document, { live: true, tuning, constants });
    if (!variables.length) return document;
    const taken = new Set([...(document.sharedParameters ?? []).map((shared) => shared.symbol)]);
    const shared = variables.map((variable) => {
        let symbol = `${variable.symbol}Array`;
        for (let suffix = 2; taken.has(symbol); suffix += 1) symbol = `${variable.symbol}Array${suffix}`;
        taken.add(symbol);
        return {
            id: variable.parameterId, name: `${variable.arrayName} · ${variable.name}`, symbol, value: variable.value, unit: variable.unit, mode: variable.mode,
            ...(variable.control ? { control: structuredClone(variable.control) } : {}), ...(variable.tuning ? { tuning: structuredClone(variable.tuning) } : {})
        };
    });
    const linked = new Map(variables.map((variable) => [`${variable.arrayId}:${variable.symbol}`, variable.parameterId]));
    const records = document.relationshipArrays.map((record) => {
        if (!variables.some((variable) => variable.arrayId === record.id)) return record;
        const next = structuredClone(record);
        for (const parameter of next.definition.parameters ?? []) {
            const id = linked.get(`${record.id}:${parameter.symbol}`);
            if (id === undefined) continue;
            parameter.sharedParameterId = id;
            parameter.mode = 'constant';
            delete parameter.tuning;
            delete parameter.control;
        }
        return next;
    });
    return { ...withHeldRecords(document, records), sharedParameters: [...(document.sharedParameters ?? []), ...shared] };
}

// For tuning, every own parameter of an array is one variable: those to fit, and the rest, so an objective can name each by one name
// (an expanded model's relationships would each have their own name for the same value).
export const withArrayTuningLinked = (document) => withArrayParametersLinked(document, { tuning: true, constants: true });
// For a live twin, the live and tunable ones: those an engineer may set, the estimator track and a refit find, as shared parameters.
export const withArrayTwinLinked = (document) => withArrayParametersLinked(document, { tuning: true });
export const withArrayLiveLinked = (document) => withArrayParametersLinked(document);

// The held document with the fitted values (`fitted`, Map parameterId → value, the ids arrayTuningVariables gave) written into the arrays'
// definitions, every member's value at once.
export function withArrayFittedValues(document, fitted) {
    const variables = arrayTuningVariables(document).filter((variable) => fitted.has(variable.parameterId) && Number.isFinite(fitted.get(variable.parameterId)));
    if (!variables.length) return document;
    const records = document.relationshipArrays.map((record) => {
        const mine = variables.filter((variable) => variable.arrayId === record.id);
        if (!mine.length) return record;
        const next = structuredClone(record);
        for (const variable of mine) next.definition.parameters.find((parameter) => parameter.symbol === variable.symbol).value = fitted.get(variable.parameterId);
        return next;
    });
    return withHeldRecords(document, records);
}
