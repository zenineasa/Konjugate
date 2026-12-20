/* Copyright © 2026 Zenin Easa Panthakkalakath */

// = and ≠ in a condition hold within a tolerance (docs/proposals/equalityTolerance.md): 10^-12 by default, scaled with the size of the
// values, so a step's time 0.30000000000000004 counts as 0.3. A comparison may have a tolerance of its own, set from the equation
// editor: MathJSON ["EqualWithin", a, b, ε] or ["NotEqualWithin", a, b, ε], LaTeX a \overset{\pm ε}{=} b. A file holding one says
// `requires: ["equalityTolerance"]`, so a version that compares exactly refuses it by name rather than ignoring the tolerance.

export const equalityToleranceRequirement = 'equalityTolerance';
export const defaultEqualityTolerance = 1e-12;

// Whether `left` and `right` are equal within `tolerance` as the engine decides it (equalWithin, engine/include/executionPlan.hpp): they
// differ by at most the tolerance times the larger of 1 and their size; 0 is exact; NaN is never equal.
export function equalWithin(left, right, tolerance = defaultEqualityTolerance) {
    return left === right || Math.abs(left - right) <= tolerance * Math.max(1, Math.abs(left), Math.abs(right));
}

// Whether a tolerance is one a comparison may have: a finite number of at least 0.
export const isEqualityTolerance = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// Whether a MathJSON expression holds a comparison with a tolerance of its own.
export function hasOwnTolerance(expression) {
    if (!Array.isArray(expression)) return false;
    if (expression[0] === 'EqualWithin' || expression[0] === 'NotEqualWithin') return true;
    return expression.some((item, index) => index > 0 && hasOwnTolerance(item));
}

// Every expression of a node (its own parts and its resets' values) or a relationship (its equation, definitions and equations that set
// values, and its resets' values), as the canvas and a file both hold them.
function expressionsOf(entry) {
    const model = entry?.equationModel;
    return [
        ...(entry?.sourceTerms ?? []).map((term) => term?.expressionModel?.mathJson),
        ...(Array.isArray(entry?.resets) ? entry.resets : []).map((reset) => reset?.value?.mathJson),
        model?.mathJson,
        ...(Array.isArray(model?.definitions) ? model.definitions : []).map((definition) => definition?.mathJson),
        ...(Array.isArray(model?.outputs) ? model.outputs : []).map((output) => output?.mathJson)
    ];
}

// Whether a model of `nodes` and `edges` (relationship array definitions among them) has a comparison with a tolerance of its own.
export function modelHasOwnTolerances(nodes, edges = []) {
    return [...(nodes ?? []), ...(edges ?? [])].some((entry) => !entry?.deleted && expressionsOf(entry).some(hasOwnTolerance));
}

// A document's `requires` with "equalityTolerance" while a comparison has a tolerance of its own, and without it otherwise; every other
// entry kept as it was, in order.
export function requiresWithOwnTolerances(previous, nodes, edges = []) {
    const others = (previous ?? []).filter((entry) => entry !== equalityToleranceRequirement);
    return modelHasOwnTolerances(nodes, edges) ? [...others, equalityToleranceRequirement] : others;
}
