/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An item of a list found by its id without reading the list through: what `list.find((item) => item.id === id)` gives, at the cost of a
// map lookup. The list is the model's own array, changed in place by code that knows nothing of this index, so nothing has to keep it in
// step: a hit is checked (the item still at that place, still with that id) before it is given, and a miss or a failed check reads the
// list through once to build the index again. A lookup is therefore never worse than the `find` it replaces, and is one map lookup when
// the list has not changed since the last one. `getList` is called each time, so a list replaced as a whole (a model opened) is followed.
//
// Ids are unique in the model; with two items of one id the first is given, as `find` gives it.
export function createIdIndex(getList) {
    let indexed = null;
    let places = new Map();
    const rebuild = (list) => {
        indexed = list;
        places = new Map();
        for (let place = 0; place < list.length; place += 1) {
            const item = list[place];
            if (item && !places.has(item.id)) places.set(item.id, place);
        }
    };
    const checked = (list, id) => {
        const place = places.get(id);
        if (place === undefined) return undefined;
        const item = list[place];
        return item && item.id === id ? item : null;
    };
    return (id) => {
        const list = getList();
        if (list === indexed) {
            const item = checked(list, id);
            if (item) return item;
        }
        rebuild(list);
        return checked(list, id) ?? undefined;
    };
}
