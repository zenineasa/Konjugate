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
