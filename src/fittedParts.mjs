/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Fitted versions of expensive parts (docs/proposals/fittedParts.md). A part written as a program (a node program, a node's own part or a
// relationship) may keep, beside it, a `fitted` object: equations of its inputs fitted to runs of it, with the ranges they were fitted
// over. `fitted.use` says which the part runs as, "live" or "fitted". A file with a part in use as its fitted version says
// `requires: ["fittedParts"]`, so a version that would run the live part instead refuses it by name.

export const fittedPartsRequirement = 'fittedParts';

// Whether a part's implementation runs as its fitted version.
export const fittedInUse = (implementation) => implementation?.fitted?.use === 'fitted';

// Every implementation of a node (its program and its own parts') or a relationship.
function implementationsOf(entry) {
    return [entry?.implementation, ...(Array.isArray(entry?.sourceTerms) ? entry.sourceTerms : []).map((term) => term?.implementation)];
}

// Whether a model of `nodes` and `edges` has a part in use as its fitted version.
export function modelUsesFittedParts(nodes, edges = []) {
    return [...(nodes ?? []), ...(edges ?? [])].some((entry) => !entry?.deleted && implementationsOf(entry).some(fittedInUse));
}

// A document's `requires` with "fittedParts" while a part is in use as its fitted version, and without it otherwise; every other entry
// kept as it was, in order.
export function requiresWithFittedParts(previous, nodes, edges = []) {
    const others = (previous ?? []).filter((entry) => entry !== fittedPartsRequirement);
    return modelUsesFittedParts(nodes, edges) ? [...others, fittedPartsRequirement] : others;
}

// Whether an implementation has a fitted version that can stand in for it: every output it fits has an equation.
// Usable: every output fitted has an equation; an output that is only another's standard deviation (a tally's error) needs none.
export const usableFitted = (implementation) => {
    const outputs = implementation?.fitted?.outputs ?? [];
    const deviations = new Set(outputs.map((output) => output.standardDeviation).filter(Boolean));
    const fitted = outputs.filter((output) => !(deviations.has(output.key) && output.equation?.mathJson === undefined));
    return fitted.length > 0 && fitted.every((output) => output.equation?.mathJson !== undefined);
};

// Whether a document has a part with a fitted version that can be used.
export function documentHasFittedVersions(document) {
    return [...(document?.nodes ?? []), ...(document?.edges ?? [])].some((entry) => implementationsOf(entry).some(usableFitted));
}

// A copy of a project document for one run, the Run dialog's Parts with a fitted version: "asSaid" leaves every part as it says,
// "fitted" runs every part that has a usable fitted version as it, "live" runs every part live. `only` ({ kind, nodeId, termId, edgeId },
// as src/fittedBench.mjs names a part) changes that part alone, as Compare live and fitted does. `requires` follows.
export function withFittedUse(document, mode, only = null) {
    if (mode !== 'fitted' && mode !== 'live') return document;
    const copy = structuredClone(document);
    const same = (left, right) => String(left) === String(right);
    const set = (implementation, matches) => {
        if (!matches || !implementation?.fitted) return;
        if (mode === 'live') implementation.fitted.use = 'live';
        else if (usableFitted(implementation)) implementation.fitted.use = 'fitted';
    };
    for (const node of copy.nodes ?? []) {
        set(node.implementation, !only || (only.kind === 'node' && same(only.nodeId, node.id)));
        for (const term of node.sourceTerms ?? []) set(term.implementation, !only || (only.kind === 'ownPart' && same(only.nodeId, node.id) && same(only.termId, term.id)));
    }
    for (const edge of copy.edges ?? []) set(edge.implementation, !only || (only.kind === 'relationship' && same(only.edgeId, edge.id)));
    const requires = requiresWithFittedParts(copy.requires, copy.nodes, copy.edges);
    if (requires.length) copy.requires = requires;
    else delete copy.requires;
    return copy;
}

// The model with every part that has a usable fitted version, and that `cannotRun(implementation)` says cannot run live here, in use as
// its fitted version (docs/proposals/fittedParts.md, "Where live cannot run"): { document, parts }, `parts` the names of those switched,
// each as "node X", "node X's own part" or "relationship X" would be said, given as { kind, name }. The same object when none is.
export function withFittedWhereCannotRun(document, cannotRun) {
    const parts = [];
    let copy = document;
    const visit = (path, implementation, part) => {
        if (!implementation?.fitted || fittedInUse(implementation) || !usableFitted(implementation) || !cannotRun(implementation)) return;
        if (copy === document) copy = structuredClone(document);
        path(copy).fitted.use = 'fitted';
        parts.push(part);
    };
    for (const [nodeIndex, node] of (document.nodes ?? []).entries()) {
        if (node.enabled === false) continue;
        visit((model) => model.nodes[nodeIndex].implementation, node.implementation, { kind: 'node', name: node.name });
        for (const [termIndex, term] of (node.sourceTerms ?? []).entries()) {
            visit((model) => model.nodes[nodeIndex].sourceTerms[termIndex].implementation, term.implementation, { kind: 'ownPart', name: node.name });
        }
    }
    for (const [edgeIndex, edge] of (document.edges ?? []).entries()) visit((model) => model.edges[edgeIndex].implementation, edge.implementation, { kind: 'relationship', name: edge.name });
    if (copy !== document) {
        const requires = requiresWithFittedParts(copy.requires, copy.nodes, copy.edges);
        if (requires.length) copy.requires = requires;
    }
    // What a file needs of the host for its FMUs (their start values, kept archives and binding transforms, src/nodeProgram.mjs) is the
    // host's to apply before the engine sees the model, as the desktop's FMU resolver does. When every FMU node runs as its fitted version
    // there is no FMU to apply them to, and the fitted versions read the transforms themselves, so the engine is not given them.
    const fmuNodes = (copy.nodes ?? []).filter((node) => node.enabled !== false && node.implementation?.kind === 'fmi');
    if (fmuNodes.length && fmuNodes.every((node) => fittedInUse(node.implementation)) && (copy.requires ?? []).some((entry) => fmuHostRequirements.has(entry))) {
        if (copy === document) copy = structuredClone(document);
        copy.requires = copy.requires.filter((entry) => !fmuHostRequirements.has(entry));
        if (!copy.requires.length) delete copy.requires;
    }
    return { document: copy, parts };
}
const fmuHostRequirements = new Set(['fmuStartValues', 'fmuAttachments', 'bindingTransforms']);

// ---- Fingerprints (docs/proposals/fittedParts.md, "When the live part changes") ----------------------------------------------------------
// What a fit was made from: the live part's kind and program format, its source, an FMU's SHA-256 and the id and version it is linked by,
// and a plugin's id and version, joined by NUL and hashed with 64-bit FNV-1a over their UTF-8 bytes. The engine's validator works out the
// same hash (fittedFingerprint in engine/src/modelValidator.cpp), so the desktop, the web edition and the command line agree on whether a
// fit is out of date. Wiring (bindings, outputs) is not in it: a fit is of the part, whatever it is bound to.
const fingerprintFields = ['kind', 'providerApiVersion', 'source', 'fmuSha256', 'fmuId', 'fmuVersion', 'pluginId', 'pluginVersion'];

export function fittedFingerprint(implementation) {
    const text = fingerprintFields.map((field) => (implementation?.[field] === undefined || implementation?.[field] === null ? '' : String(implementation[field]))).join('\u0000');
    let hash = 0xcbf29ce484222325n;
    for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    return `fnv1a64:${hash.toString(16).padStart(16, '0')}`;
}

// The `source` a fit records: the fingerprint, with what it was made from in words a person can read, and the Konjugate that made it.
export function fittedSource(implementation, konjugateVersion = '') {
    return {
        fingerprint: fittedFingerprint(implementation),
        kind: implementation?.kind ?? '',
        ...(implementation?.providerApiVersion !== undefined ? { providerApiVersion: implementation.providerApiVersion } : {}),
        ...(implementation?.fmuSha256 ? { fmuSha256: implementation.fmuSha256 } : {}),
        ...(implementation?.pluginId ? { pluginId: implementation.pluginId, pluginVersion: implementation.pluginVersion ?? '' } : {}),
        ...(konjugateVersion ? { konjugateVersion } : {})
    };
}

// Whether a part's fit was made from another version of it: its recorded fingerprint differs from the part's now. A fit recorded before
// fingerprints were kept has none, and is not called out of date.
export const fittedChanged = (implementation) => Boolean(implementation?.fitted?.source?.fingerprint) && implementation.fitted.source.fingerprint !== fittedFingerprint(implementation);

// Out of date and not dismissed for this version of the part (a dismissal is kept with the fingerprint it was given for, and a reason).
export const fittedOutOfDate = (implementation) => fittedChanged(implementation) && implementation.fitted.dismissed?.fingerprint !== fittedFingerprint(implementation);
