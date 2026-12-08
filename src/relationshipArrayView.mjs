/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the canvas and the editor show a relationship array (docs/relationshipArrays.md, The canvas and the editor; docs/proposals/
// largerProjects.md, recommendation 6): a member named by its two nodes, a search for members by their nodes' names or a member's number,
// and the members as typed arrays of their ends, picked under the pointer from their ends' places on the screen, with no object per member,
// so an array of half a million members is drawn and picked as cheaply as its nodes. No DOM, no Three.js: the renderer draws what this gives.

import { arrayMembers, memberCount } from './relationshipArrays.mjs';

// Whether an array's members act both ways (named "A ↔ B"): one relationship a pair, or a two-way relationship; else "A → B".
export function bothWays(record) {
    return record?.members?.pattern === 'unorderedPairs' || record?.definition?.directionality === 'bidirectional';
}

// A member's name by its nodes: "Firefly 17 ↔ Firefly 42", or "Firefly 17 → Firefly 42" for an array whose members act one way.
export function memberName(record, member, nodeName) {
    return `${nodeName(member.source)} ${bothWays(record) ? '↔' : '→'} ${nodeName(member.target)}`;
}

// The members of an array as typed arrays, in the pattern's order, holes and detached members left out: `index` (the member's place in the
// pattern), `source` and `target` (its ends' places in `nodeIds`). `nodeIds` are the model's nodes, in the order the renderer keeps them.
export function memberTable(record, nodeIds) {
    const place = new Map(nodeIds.map((id, at) => [id, at]));
    const detached = new Set(record.detached ?? []);
    const count = memberCount(record.members);
    const index = new Uint32Array(count);
    const source = new Uint32Array(count);
    const target = new Uint32Array(count);
    let size = 0;
    const take = (k, from, to) => {
        const a = place.get(from);
        const b = place.get(to);
        if (a === undefined || b === undefined) return;
        index[size] = k;
        source[size] = a;
        target[size] = b;
        size += 1;
    };
    const ids = record.memberIds;
    const isDetached = detached.size
        ? (k) => detached.has(Array.isArray(ids.list) ? ids.list[k] : ids.first + ids.step * k)
        : () => false;
    const { members } = record;
    if (members.pattern === 'pairs') {
        for (const member of arrayMembers(record)) if (!isDetached(member.index)) take(member.index, member.source, member.target);
    } else {
        // The two pair patterns, without an object per member.
        const list = members.nodes.list;
        const ordered = members.pattern === 'orderedPairs';
        let k = 0;
        for (let i = 0; i < list.length; ++i) {
            for (let j = ordered ? 0 : i + 1; j < list.length; ++j) {
                if (i === j) continue;
                if (list[i] != null && list[j] != null && !isDetached(k)) take(k, list[i], list[j]);
                k += 1;
            }
        }
    }
    return { size, index: index.subarray(0, size), source: source.subarray(0, size), target: target.subarray(0, size) };
}

// The member (its row in `table`) whose segment on the screen is nearest the point (x, y), within `threshold` pixels, or -1. `screen` holds
// each node's place on the screen (x, y, by the node's place in the table's order), `shown` 1 for a node drawn (a node hidden in another
// subsystem's view, or behind the camera, is 0). One pass over the members' ends, about a millisecond for every hundred thousand members.
// `depth` (each node's depth on the screen, nearer smaller) settles members as near the pointer as each other: the one nearer the eye.
// `clipped(row)`, for a member one of whose ends is behind the eye (`shown` 2 for such a node), gives its part in front, as screen
// points [ax, ay, bx, by], or null.
export function pickMember(table, screen, shown, x, y, threshold = 6, { depth = null, clipped = null } = {}) {
    let best = -1;
    let bestDistance = threshold * threshold;
    let bestDepth = Infinity;
    const { source, target, size } = table;
    for (let row = 0; row < size; ++row) {
        const a = source[row];
        const b = target[row];
        if (!shown[a] || !shown[b]) continue;
        let ax = screen[2 * a];
        let ay = screen[2 * a + 1];
        let bx = screen[2 * b];
        let by = screen[2 * b + 1];
        if (shown[a] === 2 || shown[b] === 2) {
            const part = clipped?.(row);
            if (!part) continue;
            [ax, ay, bx, by] = part;
        }
        // Outside the segment's box widened by the threshold: not it.
        if (x < Math.min(ax, bx) - threshold || x > Math.max(ax, bx) + threshold || y < Math.min(ay, by) - threshold || y > Math.max(ay, by) + threshold) continue;
        const dx = bx - ax;
        const dy = by - ay;
        const length = dx * dx + dy * dy;
        const along = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
        const ex = ax + along * dx - x;
        const ey = ay + along * dy - y;
        const distance = ex * ex + ey * ey;
        const nearness = depth ? depth[a] + along * (depth[b] - depth[a]) : 0;
        // Nearer the pointer, or as near (within half a pixel) and nearer the eye.
        if (distance < bestDistance - 0.25 || (depth && Math.abs(distance - bestDistance) <= 0.25 && nearness < bestDepth)) {
            bestDistance = distance;
            bestDepth = nearness;
            best = row;
        }
    }
    return best;
}

// The rows of `table` touching the node at place `node`.
export function rowsTouching(table, node) {
    const rows = [];
    for (let row = 0; row < table.size; ++row) if (table.source[row] === node || table.target[row] === node) rows.push(row);
    return rows;
}

// What "Find a member" was given: { number } for a member's number ("8231", "#8231", "member 8,231"), { nodes: [a] } for the members
// touching a node, { nodes: [a, b] } for the members between two ("17 ↔ 42", "Firefly 17 - Firefly 42", "17 42", "17 → 42"); null when
// it says nothing. `words`: the word for a member in the person's language too ("Mitglied 8.231"), English's always.
export function parseMemberQuery(text, { words = [] } = {}) {
    const query = String(text ?? '').trim();
    if (!query) return null;
    const said = ['member', ...words].filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const number = new RegExp(`^(?:#|(?:${said})\\s*)\\s*([\\d,.\\s]+)$`, 'iu').exec(query);
    if (number) {
        const value = Number(number[1].replace(/[,.\s]/g, ''));
        return Number.isSafeInteger(value) && value > 0 ? { number: value } : null;
    }
    if (/^[\d,]+$/.test(query)) {
        const value = Number(query.replace(/,/g, ''));
        if (Number.isSafeInteger(value) && value > 0 && !/,/.test(query)) return { number: value, nodes: [query] };
        if (Number.isSafeInteger(value) && value > 0) return { number: value };
    }
    const parts = query.split(/\s*(?:↔|<->|→|->|–|—|\s-\s|,)\s*/).map((part) => part.trim()).filter(Boolean);
    if (parts.length === 2) return { nodes: parts };
    if (parts.length === 1) {
        // Two numbers with a space between are two nodes ("17 42"); anything else is one node's name.
        const both = /^(\d+)\s+(\d+)$/.exec(parts[0]);
        return both ? { nodes: [both[1], both[2]] } : { nodes: [parts[0]] };
    }
    return null;
}

// The places (in `names`, the nodes' names in the table's order) of the nodes a query's word names: a node so named, or one whose name
// ends in it as a word ("17" is "Firefly 17", not "Firefly 170"), ignoring case.
export function nodesNamed(names, word) {
    const wanted = word.toLocaleLowerCase();
    const places = [];
    names.forEach((name, place) => {
        const lower = String(name ?? '').toLocaleLowerCase();
        if (lower === wanted || lower.endsWith(` ${wanted}`)) places.push(place);
    });
    return places;
}

// The rows of `table` a query finds: the member with that number (its place in the pattern, from 1), the members touching a node, or the
// members between two (either way round for an array whose members act both ways). A bare number is a member's number, and also a node's
// name when one is so named.
export function findMembers(table, query, names, { twoWay = true } = {}) {
    if (!query) return [];
    const rows = new Set();
    if (query.number !== undefined) {
        for (let row = 0; row < table.size; ++row) if (table.index[row] === query.number - 1) rows.add(row);
    }
    if (query.nodes?.length === 1) {
        const places = new Set(nodesNamed(names, query.nodes[0]));
        if (places.size) for (let row = 0; row < table.size; ++row) if (places.has(table.source[row]) || places.has(table.target[row])) rows.add(row);
    } else if (query.nodes?.length === 2) {
        const from = new Set(nodesNamed(names, query.nodes[0]));
        const to = new Set(nodesNamed(names, query.nodes[1]));
        for (let row = 0; row < table.size; ++row) {
            const a = table.source[row];
            const b = table.target[row];
            if ((from.has(a) && to.has(b)) || (twoWay && from.has(b) && to.has(a))) rows.add(row);
        }
    }
    return [...rows].sort((left, right) => left - right);
}
