/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model's relationships, its arrays' members among them (docs/relationshipArrays.md, Reading a model's relationships): the one place every
// reader of "the model's relationships" asks, in the app and outside it, so that an array of half a million members reads as its
// relationships without half a million objects ever being made at once. Its own relationships are as they are; an array's members are made
// one at a time, as a reader walks them (members, batches), only for the node a reader looks at (touching, from the array's typed member
// table), or one for each node an array touches (representatives), what a reader of the whole model needs, since every member is the same
// relationship. Counts come from the member tables and make nothing.
// A document is the app's held model (its own relationships and its arrays' entries, src/relationshipArrays.mjs) or a file's (with the
// sentinel, which is no relationship). An array storing a relationship group the app holds as the group's relationships, each carrying
// arrayId (docs/relationshipArrays.md, How the app holds it): its members are then among the document's own relationships, and no entry is
// read for them. A node marked deleted (the app's soft deletion, for undo) is in no member.
// Pure: no DOM, no i18n. `make(edge, record)` turns a member, as the document writes a relationship, into what the reader wants (the
// renderer's relationship objects); by default it is the document's relationship.

import { arrayMemberAt, arrayMemberById, detachArrayMembers, expandMember, expandedMemberCount, resetExpandedMemberCount } from './relationshipArrays.mjs';
import { memberTable, rowsTouching } from './relationshipArrayView.mjs';

// How many members a batch holds (batches): enough to amortise a reader's work, few enough to cost little memory.
export const memberBatchSize = 4096;

// How many members have been made since the count was last reset, by any reader (expandMember counts them): the proof that no reader
// makes every member of a large array at once.
export const membersMade = expandedMemberCount;
export const resetMembersMade = resetExpandedMemberCount;

const isSentinel = (edge) => edge?.sentinel !== undefined;
// A relationship's end node: a document writes { nodeId }, the renderer the id itself.
export const endNode = (end) => (end !== null && typeof end === 'object' ? end.nodeId : end);

// Each array's member table, by the entry and the nodes it is read against: made once for both, shared by every reader (and the canvas,
// which draws from it).
const tables = new WeakMap();
function tableFor(record, nodeIds, nodesKey) {
    let entry = tables.get(record);
    if (!entry || entry.nodesKey !== nodesKey) {
        entry = { nodesKey, nodeIds, table: memberTable(record, nodeIds), place: null };
        tables.set(record, entry);
    }
    return entry;
}

// The arrays of a document whose members are not among its relationships: every array but one storing a relationship group the app holds
// as the group's relationships. `live`, when given, names those (the app's: every array of a group the model has, whatever is left of its
// relationships); otherwise they are the arrays some relationship is a member of.
export function packedArrays(document, live = null) {
    const records = document?.relationshipArrays ?? [];
    if (!records.length) return [];
    if (live) return live.size ? records.filter((record) => !live.has(record.id)) : records;
    const held = new Set();
    for (const edge of document.edges ?? []) if (edge.arrayId != null && !edge.deleted) held.add(edge.arrayId);
    return held.size ? records.filter((record) => !held.has(record.id)) : records;
}

// The model's relationships, read through the view this gives: { own, arrays, count, members, batches, all, touching, between, byId,
// memberEdge, representatives, usingParameter, nodesOf, table }. Make one for each state of the model a reader looks at; it keeps what it
// made for a node or for the whole model until the document changes.
export function modelRelationships(document, { make = (edge) => edge, live = null } = {}) {
    const nodes = (document?.nodes ?? []).filter((node) => !node.deleted);
    const nodeIds = nodes.map((node) => node.id);
    const nodesKey = nodeIds.join(',');
    let nodesById = null;
    const byNodeId = () => (nodesById ??= new Map(nodes.map((node) => [node.id, node])));
    const arrays = packedArrays(document, live);
    const own = () => (document?.edges ?? []).filter((edge) => !edge.deleted && !isSentinel(edge));
    const index = (record) => tableFor(record, nodeIds, nodesKey);
    const makeMember = (record, member) => make(expandMember(record, member, byNodeId()), record);
    const touchingCache = new Map();
    let representativeCache = null;

    const view = {
        // The arrays read from their entries, and each one's member table ({ table, nodeIds }: rows of node places in nodeIds).
        arrays,
        table: index,
        // Its own relationships: not an array's members, but a member detached (changed alone) and an array of a group as the group's.
        own,
        // How many relationships it has: its own and every member.
        count() {
            let count = own().length;
            for (const record of arrays) count += index(record).table.size;
            return count;
        },
        // Every member of its arrays (or of `record` alone), one at a time.
        * members({ record = null } = {}) {
            for (const each of record ? [record] : arrays) {
                const { table } = index(each);
                for (let row = 0; row < table.size; ++row) yield makeMember(each, arrayMemberAt(each, table.index[row]));
            }
        },
        // The members in batches of `size`: for a reader that works on many at a time.
        * batches(size = memberBatchSize) {
            let batch = [];
            for (const member of view.members()) {
                batch.push(member);
                if (batch.length >= size) {
                    yield batch;
                    batch = [];
                }
            }
            if (batch.length) yield batch;
        },
        // Every relationship: its own, then every member.
        * all() {
            yield* own();
            yield* view.members();
        },
        // The members touching node `nodeId` (a firefly of a thousand has 999), made once for this view.
        touching(nodeId) {
            if (touchingCache.has(nodeId)) return touchingCache.get(nodeId);
            const found = [];
            for (const record of arrays) {
                const entry = index(record);
                entry.place ??= new Map(entry.nodeIds.map((id, at) => [id, at]));
                const place = entry.place.get(nodeId);
                if (place === undefined) continue;
                for (const row of rowsTouching(entry.table, place)) found.push(makeMember(record, arrayMemberAt(record, entry.table.index[row])));
            }
            touchingCache.set(nodeId, found);
            return found;
        },
        // The members both of whose nodes are among `nodeIds` (what goes with a selection of nodes copied, moved or made a subsystem).
        between(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = [];
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                let any = 0;
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) { inside[at] = 1; any += 1; } });
                if (any < 2) continue;
                const { table } = entry;
                for (let row = 0; row < table.size; ++row) {
                    if (inside[table.source[row]] && inside[table.target[row]]) found.push(makeMember(record, arrayMemberAt(record, table.index[row])));
                }
            }
            return found;
        },
        // The members with one node among `nodeIds` and the other not (what crosses the edge of a selection).
        crossing(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = [];
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) inside[at] = 1; });
                const { table } = entry;
                for (let row = 0; row < table.size; ++row) {
                    if (inside[table.source[row]] !== inside[table.target[row]]) found.push(makeMember(record, arrayMemberAt(record, table.index[row])));
                }
            }
            return found;
        },
        // The same members as crossing, each only as its id, its two nodes and its direction (no member made): what a subsystem's boundary
        // needs to draw a terminal for each.
        crossingEnds(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = [];
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) inside[at] = 1; });
                const { table, nodeIds: places } = entry;
                const directionality = record.definition.directionality ?? 'directed';
                for (let row = 0; row < table.size; ++row) {
                    if (inside[table.source[row]] === inside[table.target[row]]) continue;
                    const member = arrayMemberAt(record, table.index[row]);
                    found.push({ id: member.id, arrayId: record.id, source: places[table.source[row]], target: places[table.target[row]], directionality });
                }
            }
            return found;
        },
        // How many members are between `nodeIds`, and how many cross out of them, with none made.
        countBetween(nodeIds) {
            return countWhere(nodeIds, (a, b) => a && b);
        },
        countCrossing(nodeIds) {
            return countWhere(nodeIds, (a, b) => a !== b);
        },
        // The ids of the members between `nodeIds`, by array (Map array id → member ids), with none made.
        idsBetween(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = new Map();
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) inside[at] = 1; });
                const ids = [];
                const { table } = entry;
                for (let row = 0; row < table.size; ++row) if (inside[table.source[row]] && inside[table.target[row]]) ids.push(arrayMemberAt(record, table.index[row]).id);
                if (ids.length) found.set(record.id, ids);
            }
            return found;
        },
        // The ids of the members touching any of `nodeIds`, by array, with none made.
        idsTouching(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = new Map();
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) inside[at] = 1; });
                const ids = [];
                const { table } = entry;
                for (let row = 0; row < table.size; ++row) if (inside[table.source[row]] || inside[table.target[row]]) ids.push(arrayMemberAt(record, table.index[row]).id);
                if (ids.length) found.set(record.id, ids);
            }
            return found;
        },
        // The members crossing out of `nodeIds`, each as { id, arrayId, nodeId, stateId }: its id, and its end inside (the node, and the
        // state its definition names at that end, or null), with no member made (a subsystem's ports, a linked component's conflicts).
        crossingStates(nodeIds) {
            const chosen = new Set([...nodeIds].map(Number));
            const found = [];
            for (const record of arrays) {
                const entry = index(record);
                const inside = new Uint8Array(entry.nodeIds.length);
                entry.nodeIds.forEach((id, at) => { if (chosen.has(id)) inside[at] = 1; });
                const { table, nodeIds: places } = entry;
                const stateAt = (role, nodeId) => {
                    const token = record.definition?.[role]?.stateId;
                    const match = typeof token === 'string' ? /^(source|target)\.(.+)$/.exec(token) : null;
                    if (!match) return token === '' || token == null ? null : token;
                    const end = match[1] === role ? nodeId : null;
                    return end == null ? null : byNodeId().get(end)?.states?.find((state) => state.symbol === match[2])?.id ?? null;
                };
                for (let row = 0; row < table.size; ++row) {
                    const sourceInside = inside[table.source[row]];
                    if (sourceInside === inside[table.target[row]]) continue;
                    const role = sourceInside ? 'source' : 'target';
                    const nodeId = places[sourceInside ? table.source[row] : table.target[row]];
                    found.push({ id: arrayMemberAt(record, table.index[row]).id, arrayId: record.id, nodeId, stateId: stateAt(role, nodeId) });
                }
            }
            return found;
        },
        // Member `id`: { record, member } (as arrayMembers gives it), or null when no array has it (its own, detached, or none).
        byId(id) {
            const wanted = Number(id);
            for (const record of arrays) {
                const member = arrayMemberById(record, wanted);
                if (member && nodesKeyHas(member)) return { record, member };
            }
            return null;
        },
        // Member `id` made, or null.
        memberEdge(id) {
            const found = view.byId(id);
            return found ? makeMember(found.record, found.member) : null;
        },
        // One member of each array for each node it touches in each of its roles (a member with the node as its source, one with it as
        // its target, where the array has them): what a reader of the whole model needs of its arrays (the kinds of states, what reaches
        // each, what the model requires), since every member is the same relationship; at most two for each node, far fewer than the members.
        representatives() {
            if (representativeCache) return representativeCache;
            const found = [];
            for (const record of arrays) {
                const { table, nodeIds: places } = index(record);
                const asSource = new Uint8Array(places.length);
                const asTarget = new Uint8Array(places.length);
                for (let row = 0; row < table.size; ++row) {
                    const a = table.source[row];
                    const b = table.target[row];
                    if (asSource[a] && asTarget[b]) continue;
                    asSource[a] = 1;
                    asTarget[b] = 1;
                    found.push(makeMember(record, arrayMemberAt(record, table.index[row])));
                }
            }
            representativeCache = found;
            return found;
        },
        // The arrays whose definition has a parameter `parameterId`, or linked to the shared parameter `parameterId`.
        usingParameter(parameterId) {
            const id = Number(parameterId);
            return arrays.filter((record) => (record.definition.parameters ?? []).some((parameter) => parameter.sharedParameterId === id || parameter.id === id));
        },
        // The nodes an array's members join (those the model still has).
        nodesOf(record) {
            const { table, nodeIds: places } = index(record);
            const seen = new Uint8Array(places.length);
            for (let row = 0; row < table.size; ++row) {
                seen[table.source[row]] = 1;
                seen[table.target[row]] = 1;
            }
            return places.filter((unusedId, at) => seen[at]);
        }
    };
    function countWhere(nodeIds, test) {
        const chosen = new Set([...nodeIds].map(Number));
        let count = 0;
        for (const record of arrays) {
            const entry = index(record);
            const inside = entry.nodeIds.map((id) => chosen.has(id));
            const { table } = entry;
            for (let row = 0; row < table.size; ++row) if (test(inside[table.source[row]], inside[table.target[row]])) count += 1;
        }
        return count;
    }
    // A member is the model's only while both its nodes are (not marked deleted).
    function nodesKeyHas(member) {
        const nodesHere = byNodeId();
        return nodesHere.has(member.source) && nodesHere.has(member.target);
    }
    return view;
}

// The document with the members of its arrays between the nodes `nodeIds` detached, each a relationship of its own as its array gives it
// (detachArrayMembers), every other member staying its array's: what a copy that must hold those members one by one starts from (another
// instance of a component, whose definition holds its relationships one by one).
export function detachMembersBetween(document, nodeIds) {
    return detachArrayMembers(document, modelRelationships(document).idsBetween(nodeIds));
}

// The document with every member of its arrays touching the nodes `nodeIds` detached (detachArrayMembers): what a change that takes those
// nodes out of the model, or rewires what reaches them, starts from, so it treats each member as the relationship it is (a subsystem
// replaced by an FMU).
export function detachMembersTouching(document, nodeIds) {
    return detachArrayMembers(document, modelRelationships(document).idsTouching(nodeIds));
}
