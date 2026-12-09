/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A project document sent between the app's processes in parts (docs/proposals/largerProjects.md, recommendation 11): a model too large for
// one text (a file in the chunked form, or one whose text would pass the string limit) goes from main to a window when it is opened, and
// from the window to main when it is saved, as its core and then its long arrays a slice at a time, never as one string or one message.
// Shared by main (src/main.mjs) and the window (src/renderer/renderer.mjs); the parts are plain objects, as Electron's IPC copies them.
//
// The core is the document with each long array empty where it stands, so the document assembled again has its fields in the same order
// and is written to the same bytes.

import { chunkedArrayFields } from './projectFileForms.mjs';

// The items of an array in one part: some 4,096 nodes or relationships, about 20 MB of objects for the largest relationships measured.
export const transferPartItems = 4096;

// `document` as { core, parts }: `parts` each { field, items }, every long array's items in order, `itemsPerPart` at most in each.
export function splitForTransfer(document, { itemsPerPart = transferPartItems } = {}) {
    const core = {};
    const parts = [];
    for (const [field, value] of Object.entries(document)) {
        if (!chunkedArrayFields.includes(field) || !Array.isArray(value)) {
            core[field] = value;
            continue;
        }
        core[field] = [];
        for (let start = 0; start < value.length; start += itemsPerPart) parts.push({ field, items: value.slice(start, start + itemsPerPart) });
    }
    return { core, parts };
}

// What a transfer says of itself before its parts are read: { core, count } — the number of parts.
export function transferSummary({ core, parts }) {
    return { core, count: parts.length };
}

// The document `core` and `parts` stand for, assembled in place in `core`. A part for a field the core does not hold as an array is damage.
// A part holds its items, or their JSON as `text` (as sendTransfer sends them).
export function assembleTransfer(core, parts) {
    for (const part of parts) {
        const target = core[part?.field];
        const items = typeof part?.text === 'string' ? JSON.parse(part.text) : part?.items;
        if (!chunkedArrayFields.includes(part?.field) || !Array.isArray(target) || !Array.isArray(items)) throw new TypeError('A project part does not fit the project it is part of.'); // i18n-ignore: for the code calling it, not for a person
        for (const item of items) target.push(item);
    }
    return core;
}

// Reads a transfer's parts one at a time through `readPart(index)` (an IPC call) and assembles the document.
export async function receiveTransfer({ core, count }, readPart) {
    for (let index = 0; index < count; ++index) assembleTransfer(core, [await readPart(index)]);
    return core;
}

// Sends `document` as parts through `begin(core, count)` (which returns a token) and `put(token, index, part)`; returns the token. Each
// part's items go as their JSON (`text`), which assembleTransfer reads: a window's objects are copied once by its preload's bridge and
// again by Electron's IPC, some 5 s for 100,000 relationships, where a text crosses whole (the file and the engine's input are JSON, so
// nothing JSON would not keep is lost).
export async function sendTransfer(document, { begin, put, itemsPerPart = transferPartItems }) {
    const { core, parts } = splitForTransfer(document, { itemsPerPart });
    const token = await begin(core, parts.length);
    for (let index = 0; index < parts.length; ++index) await put(token, index, { field: parts[index].field, text: JSON.stringify(parts[index].items) });
    return token;
}

// Whether `read` (a file's document read back) is `document`: the same fields in the same order, each the same JSON, a long array compared an
// item at a time, so that no text of the whole model is made.
export function sameTransferredDocument(read, document) {
    const fields = Object.keys(document);
    const readFields = Object.keys(read ?? {});
    if (fields.length !== readFields.length || fields.some((field, index) => readFields[index] !== field)) return false;
    return fields.every((field) => {
        const value = document[field];
        if (!Array.isArray(value)) return JSON.stringify(value) === JSON.stringify(read[field]);
        const other = read[field];
        return Array.isArray(other) && other.length === value.length && value.every((item, index) => JSON.stringify(item) === JSON.stringify(other[index]));
    });
}
