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

// ---- The equation editor's tolerance chip (src/renderer/equationEditor.mjs) -------------------------------------------------------

// A tolerance as typed in the chip's field: a number (0.001, 1e-9) or a power of ten (10^-9, 10^{-9}, 1×10^-9); null for anything else,
// or for a number below 0.
export function parseTolerance(text) {
    const written = String(text ?? '').trim().replace(/[−–]/g, '-').replace(/\s+/g, '');
    if (!written) return null;
    const power = /^(?:(\d+(?:\.\d+)?)[x×*·])?10\^\{?(-?\d+)\}?$/.exec(written);
    const value = power ? Number(power[1] ?? 1) * 10 ** Number(power[2]) : /^[+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(written) ? Number(written) : NaN;
    return isEqualityTolerance(value) ? value : null;
}

const superscripts = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
// A tolerance as the chip says it: 10⁻¹² for a power of ten, otherwise the number (0.05, 0).
export function toleranceLabel(value) {
    const [mantissa, exponent] = value.toExponential().split('e');
    if (value !== 0 && mantissa === '1' && Math.abs(Number(exponent)) >= 3) return `10${[...String(Number(exponent))].map((character) => superscripts[character]).join('')}`;
    return String(value);
}

// The LaTeX of an = or ≠ (`relation` 'Equal' or 'NotEqual') with `tolerance`: the plain sign for the default, \overset{\pm ε}{…} otherwise;
// `writeTolerance` writes ε (the LaTeX writer's toleranceText, so the editor and the writer agree).
export function equalityOperatorLatex(relation, tolerance, writeTolerance) {
    const sign = relation === 'NotEqual' ? '\\ne' : '=';
    return tolerance === defaultEqualityTolerance ? sign : `\\overset{\\pm ${writeTolerance(tolerance)}}{${sign}}`;
}

// `latex` with the operator of `comparison` (as readLatex's `comparisons` locate it) given `tolerance`.
export function withComparisonTolerance(latex, comparison, tolerance, writeTolerance) {
    const operator = equalityOperatorLatex(comparison.relation, tolerance, writeTolerance);
    const after = latex.slice(comparison.end);
    // \ne before a letter would be read as one command (\nex): kept apart.
    return `${latex.slice(0, comparison.start)}${operator}${/[A-Za-z]$/.test(operator) && /^[A-Za-z]/.test(after) ? ' ' : ''}${after}`;
}

// How many = and ≠ signs stand in LaTeX written before the cursor, as MathLive writes a range of a formula (its structure flattened:
// \overset{\pm ε}{=} gives its = first, \ne and \neq their glyph \ue020 and then themselves, a typed \not= its glyph and then =).
// ≤ and ≥ written as <= and >= are not counted.
export function equalitySignsIn(prefix) {
    const tokens = String(prefix ?? '').match(/\\[A-Za-z]+|[^\s]/g) ?? [];
    let count = 0;
    let previous = null;
    for (const token of tokens) {
        if (token === '=' && previous !== '<' && previous !== '>') count += 1;
        // MathLive writes the range ending inside a \ne twice over (\ne\ne): counted once.
        else if ((token === '\\ne' || token === '\\neq') && previous !== token) count += 1;
        previous = token;
    }
    return count;
}

// The comparison the chip is for, of `comparisons` (readLatex's, in the order written): with the cursor in the LaTeX at `offset`,
// the one it is in, else the last before it, else the first; with only the number of = and ≠ signs before it known (`signsBefore`,
// as in a maths field), the last of those, else the first. Null when there is none.
export function comparisonAtCursor(comparisons, { offset = null, signsBefore = null } = {}) {
    if (!comparisons?.length) return null;
    if (offset !== null) {
        const within = comparisons.filter((item) => item.comparison.start <= offset && offset <= item.comparison.end);
        if (within.length) return within.reduce((inner, item) => (item.comparison.end - item.comparison.start < inner.comparison.end - inner.comparison.start ? item : inner));
        const before = comparisons.filter((item) => item.end <= offset);
        return before.at(-1) ?? comparisons[0];
    }
    const count = Math.max(0, Math.min(Number(signsBefore) || 0, comparisons.length));
    return count ? comparisons[count - 1] : comparisons[0];
}

// Whether a MathJSON expression holds an = or ≠ with the default tolerance (the comparisons the equalityOnContinuous warning is about).
export function hasDefaultEquality(expression) {
    if (!Array.isArray(expression)) return false;
    if (expression[0] === 'Equal' || expression[0] === 'NotEqual') return true;
    return expression.some((item, index) => index > 0 && hasDefaultEquality(item));
}
