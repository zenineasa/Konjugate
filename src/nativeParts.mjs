/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The native code in a project: each program (C++ or Python), installed plugin provider and FMU that runs when the project runs, with
// where it is, so it can be shown to the person before an AI agent runs the project (docs/proposals/mcpServer.md, stage 3). Read from
// the document with the fields docs/projectSchema.md defines: a node's, a source term's and an edge's `implementation`. A subsystem's
// parts are in the flat graph already (its instance's nodes and edges), and a relationship group's in each of its relationships, so
// neither the definition nor the group is read again; a program's `previous` programs never run and are left out. No DOM and no Node.

const kinds = { cpp: 'cpp', python: 'python', plugin: 'plugin', fmi: 'fmu' };

function partOf(implementation) {
    const kind = implementation && typeof implementation === 'object' ? kinds[implementation.kind] : undefined;
    if (!kind) return null;
    if (kind === 'plugin') return { kind, plugin: { id: String(implementation.pluginId ?? ''), version: String(implementation.pluginVersion ?? ''), provider: String(implementation.providerId ?? '') } };
    if (kind === 'fmu') return { kind, fmu: { id: String(implementation.fmuId ?? ''), version: String(implementation.fmuVersion ?? ''), sha256: implementation.fmuSha256 ? String(implementation.fmuSha256) : null } };
    return { kind, source: String(implementation.source ?? '') };
}

// Each part once, in the order it is first met, with every place it is used: `{ kind: 'cpp' | 'python' | 'plugin' | 'fmu', source? |
// plugin? | fmu?, places }`, each place naming its owner as the person sees it (`{ kind: 'node' | 'sourceTerm' | 'edge', name, state? }`).
// Disabled nodes and relationships are kept: the person sees all the code the project holds.
export function nativePartsOf(document) {
    const parts = new Map();
    const add = (implementation, place) => {
        const part = partOf(implementation);
        if (!part) return;
        const key = JSON.stringify(part);
        if (!parts.has(key)) parts.set(key, { ...part, places: [] });
        parts.get(key).places.push(place);
    };
    for (const node of Array.isArray(document?.nodes) ? document.nodes : []) {
        const name = String(node.name ?? '');
        add(node.implementation, { kind: 'node', name });
        for (const term of Array.isArray(node.sourceTerms) ? node.sourceTerms : []) add(term.implementation, { kind: 'sourceTerm', name, state: String(term.state ?? '') });
    }
    for (const edge of Array.isArray(document?.edges) ? document.edges : []) add(edge.implementation, { kind: 'edge', name: String(edge.name ?? '') });
    // A relationship array's program, written once for every member (docs/relationshipArrays.md), is one part, at the array.
    for (const record of Array.isArray(document?.relationshipArrays) ? document.relationshipArrays : []) add(record.definition?.implementation, { kind: 'edge', name: String(record.name ?? '') });
    return [...parts.values()];
}

// One string for a set of parts, the same for the same code: what a person agreed to run is remembered by it, so a change to any
// program, or another FMU, asks again.
export const nativePartsKey = (parts) => JSON.stringify(parts.map(({ places, ...part }) => part));
