/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The project the web edition keeps in the browser, in slices (docs/proposals/largerProjects.md, recommendation 11): its file's document as
// its core and its long arrays a slice at a time (src/projectTransfer.mjs), each slice's text stored under a key made from that text, so a
// change writes only the slices it changed and the core, and a model too large for one text is kept as well. Read back, the slices make the
// same document, field for field and in the same order, so the file made from it is the bytes Save writes. Free of browser APIs: the web
// edition's shim (src/renderer/webShims/projectFiles.mjs) does the storing, the window (src/renderer/renderer.mjs) the slicing.

import { assembleTransfer, splitForTransfer } from './projectTransfer.mjs';

// The items of an array in one slice: a change to one node or relationship rewrites some hundreds of kilobytes at most.
export const keptSliceItems = 512;

// cyrb53 run twice with different seeds: 106 bits of a string, as 27 hexadecimal digits with its length, so two different slices never
// share a key in practice. Not a security measure: nothing here is checked against an adversary.
function hash53(text, seed) {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let index = 0; index < text.length; ++index) {
        const code = text.charCodeAt(index);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function sliceKey(text) {
    return `slice:${text.length.toString(16)}:${hash53(text, 1)}${hash53(text, 2)}`;
}

// Fields of a project file that are not the model (src/renderer/renderer.mjs, projectFileDocument): left out of the model's fingerprint.
const fileOnlyFields = ['ownership', 'addonData', 'tuningSetup', 'twin', 'scenarios', 'python'];

// A project file's document as slices: { core, slices: [{ field, key, text }], fingerprint, modelFingerprint } — `core` the document's text
// with its long arrays empty, `fingerprint` what tells one kept project from another, `modelFingerprint` the same of its model alone.
export function projectSlices(fileDocument, { itemsPerSlice = keptSliceItems } = {}) {
    const { core, parts } = splitForTransfer(fileDocument, { itemsPerPart: itemsPerSlice });
    const slices = parts.map(({ field, items }) => {
        const text = JSON.stringify(items);
        return { field, key: sliceKey(text), text };
    });
    const coreText = JSON.stringify(core);
    const keys = slices.map((slice) => `${slice.field}=${slice.key}`).join('\n');
    const modelCore = Object.fromEntries(Object.entries(core).filter(([field]) => !fileOnlyFields.includes(field)));
    return { core: coreText, slices, fingerprint: `${sliceKey(coreText)}\n${keys}`, modelFingerprint: `${sliceKey(JSON.stringify(modelCore))}\n${keys}` };
}

// What to write to keep `next` where `keptKeys` (the slice keys stored now) are kept: { record, put: [{ key, text }], remove: [key] }. The
// record holds the core and the slices' fields and keys in order; a slice already stored is not written again, and one no longer used goes.
export function keepingPlan({ core, slices }, keptKeys = []) {
    const kept = new Set(keptKeys);
    const used = new Set(slices.map((slice) => slice.key));
    const put = [];
    const written = new Set();
    for (const slice of slices) {
        if (kept.has(slice.key) || written.has(slice.key)) continue;
        written.add(slice.key);
        put.push({ key: slice.key, text: slice.text });
    }
    return {
        record: { core, slices: slices.map(({ field, key }) => ({ field, key })) },
        put,
        remove: [...kept].filter((key) => !used.has(key))
    };
}

// The document a kept record stands for, its slices' texts read through `textOf(key)` (null when one is missing: the record is damaged).
export async function keptDocument(record, textOf) {
    const core = JSON.parse(record.core);
    const parts = [];
    for (const { field, key } of record.slices) {
        const text = await textOf(key);
        if (typeof text !== 'string') return null;
        parts.push({ field, items: JSON.parse(text) });
    }
    return assembleTransfer(core, parts);
}
