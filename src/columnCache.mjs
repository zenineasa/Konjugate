/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Numbers read from result files, kept while there is room (docs/proposals/growingResults.md, "Reading it"): one for the whole app, so
// what is held does not grow with how many results are open. What has not been used for longest goes first. An entry belongs to an owner
// (a reader), whose entries all go when it closes.

export class ColumnCache {
    #entries = new Map(); // `${owner} ${key}` -> { values, bytes, owner }, the least recently used first
    #loading = new Map();
    #bytes = 0;
    #owners = 0;
    #closed = new Set();

    constructor(limitBytes) {
        this.limitBytes = limitBytes;
        this.hits = 0;
        this.loads = 0;
    }

    get bytes() { return this.#bytes; }

    get size() { return this.#entries.size; }

    // A name for a reader to keep its entries under.
    owner() { return (this.#owners += 1); }

    // What is kept under a key, or what `load` gives, kept from then on: typed arrays, or an object of them. Two asking at once load once.
    async get(owner, key, load) {
        const name = `${owner} ${key}`;
        const found = this.#entries.get(name);
        if (found) {
            this.#entries.delete(name);
            this.#entries.set(name, found);
            this.hits += 1;
            return found.values;
        }
        if (!this.#loading.has(name)) {
            this.loads += 1;
            this.#loading.set(name, load().then((values) => {
                if (!this.#closed.has(owner)) this.#keep(name, owner, values);
                return values;
            }).finally(() => this.#loading.delete(name)));
        }
        return this.#loading.get(name);
    }

    #keep(name, owner, values) {
        const bytes = (ArrayBuffer.isView(values) ? [values] : Object.values(values)).reduce((sum, part) => sum + (ArrayBuffer.isView(part) ? part.byteLength : 0), 0);
        this.#entries.set(name, { values, bytes, owner });
        this.#bytes += bytes;
        for (const [oldest, entry] of this.#entries) {
            if (this.#bytes <= this.limitBytes || oldest === name) break;
            this.#entries.delete(oldest);
            this.#bytes -= entry.bytes;
        }
    }

    release(owner) {
        this.#closed.add(owner);
        for (const [name, entry] of this.#entries) {
            if (entry.owner !== owner) continue;
            this.#entries.delete(name);
            this.#bytes -= entry.bytes;
        }
    }
}
