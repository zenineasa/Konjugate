/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a change to a project document changed, kept in place of the documents before and after it (docs/proposals/largerProjects.md,
// recommendation 11): an Undo step made from a whole-document change (a component placed, a paste, an assistant's proposal) holds only the
// entities it changed, not two copies of the model, and the document either side of it is made again from the one the canvas holds then.
//
// A top-level field that is a list of entities with ids (nodes, relationships, subsystems, ...) is kept as the entities that differ, each as
// it was before and after (absent when it was not there), with the order of the ids on each side only when the order changed; any other
// field that differs is kept whole on each side, all of it copied, so nothing done to either document later reaches it. Every comparison is of one entity's JSON at a time, so no text of the whole model is made.

const absent = Symbol('absent');

function sameJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

// A list whose items each have an id no other item has: one compared entity by entity.
function entityList(value) {
    if (!Array.isArray(value)) return false;
    const ids = new Set();
    for (const item of value) {
        if (!item || typeof item !== 'object' || (typeof item.id !== 'number' && typeof item.id !== 'string') || ids.has(item.id)) return false;
        ids.add(item.id);
    }
    return true;
}

function sameOrder(left, right) {
    return left.length === right.length && left.every((item, index) => item.id === right[index].id);
}

// The difference from `before` to `after`: { fields, keys } — an empty `fields` when they are the same document; `keys` the order of the
// document's fields on each side when it differs, else null.
export function documentDiff(before, after) {
    const fields = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const from = Object.hasOwn(before, key) ? before[key] : absent;
        const to = Object.hasOwn(after, key) ? after[key] : absent;
        if (from !== absent && to !== absent && entityList(from) && entityList(to)) {
            const byId = new Map(from.map((item) => [item.id, item]));
            const changed = [];
            for (const item of to) {
                const earlier = byId.get(item.id);
                byId.delete(item.id);
                if (earlier === undefined) changed.push({ id: item.id, after: structuredClone(item) });
                else if (!sameJson(earlier, item)) changed.push({ id: item.id, before: structuredClone(earlier), after: structuredClone(item) });
            }
            for (const [id, item] of byId) changed.push({ id, before: structuredClone(item) });
            const order = sameOrder(from, to) ? null : { before: from.map((item) => item.id), after: to.map((item) => item.id) };
            if (changed.length || order) fields[key] = { entities: changed, order };
            continue;
        }
        if (from === absent && to === absent) continue;
        if (from !== absent && to !== absent && sameJson(from, to)) continue;
        fields[key] = { value: { ...(from === absent ? {} : { before: structuredClone(from) }), ...(to === absent ? {} : { after: structuredClone(to) }) } };
    }
    // The order of the document's own fields on each side, when it differs (a field taken away and put back comes last).
    const keys = { before: Object.keys(before), after: Object.keys(after) };
    return { fields, keys: keys.before.join('\n') === keys.after.join('\n') ? null : keys };
}

export function diffIsEmpty(diff) {
    return Object.keys(diff.fields).length === 0 && !diff.keys;
}

// `document` (the document on one side of the change, or one that has changed since only where the change did not reach) taken to the
// `side` of the change, 'before' or 'after', as a new document; `document` is left as it is, and what the diff holds is copied, so the
// diff can be applied again and again.
export function applyDocumentDiff(document, diff, side) {
    const result = { ...document };
    for (const [key, field] of Object.entries(diff.fields)) {
        if (field.value) {
            if (Object.hasOwn(field.value, side)) result[key] = structuredClone(field.value[side]);
            else delete result[key];
            continue;
        }
        const changed = new Map(field.entities.map((entry) => [entry.id, entry]));
        const current = Array.isArray(document[key]) ? document[key] : [];
        const take = (id, item) => {
            const entry = changed.get(id);
            if (!entry) return item;
            return Object.hasOwn(entry, side) ? structuredClone(entry[side]) : absent;
        };
        if (field.order) {
            const byId = new Map(current.map((item) => [item.id, item]));
            result[key] = field.order[side].map((id) => take(id, byId.get(id))).filter((item) => item !== absent && item !== undefined);
        } else {
            result[key] = current.map((item) => take(item.id, item)).filter((item) => item !== absent);
        }
    }
    if (!diff.keys) return result;
    return Object.fromEntries([...diff.keys[side].filter((key) => Object.hasOwn(result, key)), ...Object.keys(result).filter((key) => !diff.keys[side].includes(key))].map((key) => [key, result[key]]));
}
