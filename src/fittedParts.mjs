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
const usableFitted = (implementation) => Boolean(implementation?.fitted?.outputs?.length) && implementation.fitted.outputs.every((output) => output.equation?.mathJson !== undefined);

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
