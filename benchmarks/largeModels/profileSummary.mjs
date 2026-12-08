/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Summarises a CPU profile (a .cpuprofile, as benchmarks/largeModels/appOpen.mjs writes them with KONJUGATE_LARGE_MODEL_PROFILE, or as
// Chrome's DevTools save one): the functions that took the most time themselves (self) and with what they called (total), each named
// with its file and line.
//
//   node benchmarks/largeModels/profileSummary.mjs <profile.cpuprofile> [--top <n>] [--match <text>]
//
// --match keeps only the functions whose name or file contain the text (for one module's share).

import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function summariseProfile(profile) {
    const byId = new Map(profile.nodes.map((node) => [node.id, node]));
    const parent = new Map();
    for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
    // Each sample's time: the gap to the next one (the last one's, the profile's end).
    const selfMicros = new Map();
    const { samples = [], timeDeltas = [] } = profile;
    for (let index = 0; index < samples.length; index += 1) {
        const delta = index + 1 < timeDeltas.length ? timeDeltas[index + 1] : 0;
        selfMicros.set(samples[index], (selfMicros.get(samples[index]) ?? 0) + Math.max(0, delta));
    }
    const keyOf = (node) => {
        const { functionName, url, lineNumber } = node.callFrame;
        return `${functionName || '(anonymous)'} ${url ? `${basename(url)}:${lineNumber + 1}` : ''}`.trim();
    };
    const functions = new Map();
    const entry = (key) => functions.get(key) ?? functions.set(key, { name: key, self: 0, total: 0 }).get(key);
    for (const [id, micros] of selfMicros) {
        const node = byId.get(id);
        if (!node) continue;
        entry(keyOf(node)).self += micros;
        // Total: once for each function on the sample's stack, however often it recurs there.
        const seen = new Set();
        for (let current = id; current !== undefined; current = parent.get(current)) {
            const key = keyOf(byId.get(current));
            if (seen.has(key)) continue;
            seen.add(key);
            entry(key).total += micros;
        }
    }
    const wall = (profile.endTime - profile.startTime) / 1000;
    return { wallMilliseconds: wall, functions: [...functions.values()].map((item) => ({ ...item, self: item.self / 1000, total: item.total / 1000 })) };
}

async function main() {
    const [file, ...rest] = process.argv.slice(2);
    if (!file) { console.error('Usage: node benchmarks/largeModels/profileSummary.mjs <profile.cpuprofile> [--top <n>] [--match <text>]'); process.exit(2); }
    let top = 30;
    let match = null;
    for (let index = 0; index < rest.length; index += 1) {
        if (rest[index] === '--top') top = Number(rest[++index]);
        else if (rest[index] === '--match') match = rest[++index];
    }
    const { wallMilliseconds, functions } = summariseProfile(JSON.parse(await readFile(file, 'utf8')));
    const kept = match ? functions.filter((item) => item.name.includes(match)) : functions;
    const seconds = (milliseconds) => (milliseconds / 1000).toFixed(2).padStart(8);
    console.log(`${basename(file)}: ${(wallMilliseconds / 1000).toFixed(1)} s profiled`);
    for (const [title, field] of [['Self', 'self'], ['Total', 'total']]) {
        console.log(`\n${title} time (s)`);
        for (const item of [...kept].sort((left, right) => right[field] - left[field]).slice(0, top)) console.log(`${seconds(item[field])}  ${item.name}`);
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
