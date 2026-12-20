/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Resets at events (docs/proposals/resetAtEvent.md): a rule kept under the Rate state it sets, giving the state a new value at the instant a
// condition becomes true, written "when h < 0 : v⁺ = −e·v", its right-hand side reading the values just before the instant. A node keeps them
// in `resets`, written only when it has one, each
//   { id, state, stateId, when: { latex, mathJson }, fires?: "crosses", value: { latex, mathJson }, bindings, parameters }
// with the bindings its condition and value read (the node's own states, the reset's parameters, the time), as a source term's expressionModel
// has them. A relationship keeps its own in `resets` too (stage 3), each { id, role, state, stateId, when, fires?, value, bindings }: `role`
// names the end whose state it sets, as an edge's output does, and its bindings read both ends' states, the relationship's own parameters and
// the time, as its equation's do; a collision sets both ends at one condition, and a relationship with resets and no equation acts only
// through them. A file holding one lists "resets" in its top-level `requires`, so every engine that does not know them refuses it by name.
// This module reads what is typed into a reset's two fields, says its line in words, and keeps `requires`; it has no DOM.

import { bindingsRead, reconcileEquationBindings, timeBinding, validateEquationLatex } from './equationModel.mjs';
import { formatNumber, t } from './i18n.mjs';

export const resetsRequirement = 'resets';
// A file whose reset conditions hold a crossing (x ↗ 1, h ↘ 0, θ ↕ 0) lists it too (docs/proposals/resetAtEvent.md, Addendum: crossing
// operators), so an engine that does not know crossings refuses it by name.
export const resetCrossingsRequirement = 'resetCrossings';
const crossingHeads = new Set(['RisesThrough', 'FallsThrough', 'Crosses']);

// Whether a condition (MathJSON) holds a crossing anywhere.
export function conditionHasCrossing(expression) {
    return Array.isArray(expression) && (crossingHeads.has(expression[0]) || expression.slice(1).some(conditionHasCrossing));
}

// A condition's crossing and the levels guarding it, as the engine splits them (splitResetCrossing): { crossing: { direction, left, right },
// guard } with direction 1 rising, -1 falling, 2 either, its function g = left − right, and the guard 'True' for a bare crossing; or
// { crossing: null, guard: condition } for a condition of levels. Only for a condition validation accepted.
export function splitResetCrossing(condition) {
    const directions = { RisesThrough: 1, FallsThrough: -1, Crosses: 2 };
    const crossingOf = (expression) => (Array.isArray(expression) && directions[expression[0]] ? { direction: directions[expression[0]], left: expression[1], right: expression[2] } : null);
    const bare = crossingOf(condition);
    if (bare) return { crossing: bare, guard: 'True' };
    if (Array.isArray(condition) && condition[0] === 'And') {
        const index = condition.findIndex((operand, position) => position > 0 && crossingOf(operand));
        if (index > 0) {
            const guards = condition.filter((operand, position) => position > 0 && position !== index);
            return { crossing: crossingOf(condition[index]), guard: guards.length === 1 ? guards[0] : ['And', ...guards] };
        }
    }
    return { crossing: null, guard: condition };
}

function resetsOf(nodes, edges) {
    return [...(nodes ?? []), ...(edges ?? [])].filter((entry) => !entry?.deleted).flatMap((entry) => (Array.isArray(entry?.resets) ? entry.resets : []));
}

// Whether a model of `nodes` and `edges` has a reset whose condition holds a crossing.
export function modelHasResetCrossings(nodes, edges = []) {
    return resetsOf(nodes, edges).some((reset) => conditionHasCrossing(reset?.when?.mathJson));
}

// Whether any of `nodes` (the canvas's definitions or a document's nodes) has a reset.
export function nodesHaveResets(nodes) {
    return (nodes ?? []).some((node) => !node?.deleted && Array.isArray(node?.resets) && node.resets.length > 0);
}

// Whether any of `edges` (the canvas's relationships or a document's edges) has a reset (stage 3).
export function relationshipsHaveResets(edges) {
    return (edges ?? []).some((edge) => !edge?.deleted && Array.isArray(edge?.resets) && edge.resets.length > 0);
}

// Whether a model of `nodes` and `edges` has a reset anywhere.
export function modelHasResets(nodes, edges = []) {
    return nodesHaveResets(nodes) || relationshipsHaveResets(edges);
}

// A document's `requires` with "resets" while a node or a relationship has one, and without it otherwise; every other entry kept as it was,
// in order.
export function requiresWithResets(previous, nodes, edges = []) {
    const others = (previous ?? []).filter((entry) => entry !== resetsRequirement && entry !== resetCrossingsRequirement);
    if (!modelHasResets(nodes, edges)) return others;
    return [...others, resetsRequirement, ...(modelHasResetCrossings(nodes, edges) ? [resetCrossingsRequirement] : [])];
}

// What a reset's fields may read: every state of its node, its own parameters, and the time.
export function resetBindingCandidates(definition, reset = {}) {
    const bindings = [
        ...(definition.states ?? []).map((state) => ({ kind: 'state', nodeId: definition.id, stateId: state.id, symbol: state.symbol, label: state.symbol })),
        ...(reset.parameters ?? []).map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol, label: parameter.symbol }))
    ];
    const previousTime = (reset.bindings ?? []).find((binding) => binding.kind === 'time');
    return [...bindings, timeBinding(new Set(bindings.map((binding) => binding.symbol)), previousTime?.symbol)];
}

const orderings = new Set(['Less', 'LessEqual', 'Greater', 'GreaterEqual']);
const logic = new Set(['And', 'Or', 'Not']);

// `place` is where a crossing would stand: 'top' (the whole condition), 'and' (an operand of a top-level ∧) or 'inner' (anywhere else).
function comparisons(expression, found = { ordering: 0, equality: 0, other: false, crossings: 0, misplaced: false }, place = 'top') {
    if (!Array.isArray(expression)) {
        if (expression !== 'True' && expression !== 'False') found.other = true;
        return found;
    }
    const [operator, ...operands] = expression;
    if (orderings.has(operator)) found.ordering += 1;
    else if (crossingHeads.has(operator)) {
        found.crossings += 1;
        if (place === 'inner') found.misplaced = true;
    } else if (operator === 'Equal' || operator === 'NotEqual' || operator === 'EqualWithin' || operator === 'NotEqualWithin') found.equality += 1;
    else if (logic.has(operator)) operands.forEach((operand) => comparisons(operand, found, operator === 'And' && place === 'top' ? 'and' : 'inner'));
    else found.other = true;
    return found;
}

// A reset's condition, typed as a Which condition is (h < 0, θ > 2π, T < 19.5 ∧ on = 1): read as the condition of a cases expression, so
// it is the reader every equation is read with. { valid, mathJson, symbols, problems, single, crossing } where `single` says it is one
// comparison (the only kind an old file's `fires: "crosses"` may stand beside) and `crossing` names its crossing's head, or is null. A
// condition with = or ≠, or none that compares by order or crosses, is not valid: it is never crossed over an interval. So is one with a
// crossing under ∨ or ¬, or two crossings (an event cannot be negated, and two at once are a coincidence).
export function readResetCondition(latex, candidates) {
    const text = String(latex ?? '').trim();
    const refused = (kind, message, symbols = []) => ({ valid: false, mathJson: null, symbols, problems: [{ kind, message }], single: false, crossing: null });
    if (!text) return refused('empty', t('cards.reset.issue.noCondition'));
    const wrapped = validateEquationLatex(`\\begin{cases} 1 & ${text} \\\\ 0 & \\text{otherwise} \\end{cases}`, candidates, { crossings: true });
    if (!wrapped.valid) return { valid: false, mathJson: null, symbols: wrapped.symbols ?? [], unknownSymbols: wrapped.unknownSymbols ?? [], problems: wrapped.problems ?? [], single: false, crossing: null };
    const condition = Array.isArray(wrapped.mathJson) && wrapped.mathJson[0] === 'Which' ? wrapped.mathJson[1] : null;
    const found = comparisons(condition);
    if (!condition || found.other || !(found.ordering + found.crossings) || found.equality) return refused('ordering', t('cards.reset.issue.ordering'), wrapped.symbols ?? []);
    if (found.crossings > 1) return refused('twoCrossings', t('cards.reset.issue.twoCrossings'), wrapped.symbols ?? []);
    if (found.misplaced) return refused('crossingPlacement', t('cards.reset.issue.crossingPlacement'), wrapped.symbols ?? []);
    const crossing = crossingHeads.has(condition[0]) ? condition[0] : condition[0] === 'And' ? condition.slice(1).find((operand) => Array.isArray(operand) && crossingHeads.has(operand[0]))?.[0] ?? null : null;
    return { valid: true, mathJson: condition, symbols: wrapped.symbols ?? [], problems: [], single: found.ordering === 1 && !found.crossings && orderings.has(condition[0]) && condition.length === 3, crossing };
}

// ---- An old file's `fires: "crosses"` (docs/proposals/resetAtEvent.md, decision C7) ----------------------------------------
// A single comparison that fired on a change of its level either way, a jump across too. Such a reset runs as it always has; the editor shows
// its condition as a crossing either way, ↕, with a note, and rewrites it as one, dropping `fires`, only when that reset is edited.

const comparisonToken = /(?:\\(?:leqslant|geqslant|leq|geq|le|ge|lt|gt)(?![A-Za-z])|[<>≤≥])\s*/;

// The condition as the editor shows it: `x < 1` with `fires: "crosses"` as `x \updownarrow 1`; every other reset's as typed.
export function resetConditionShown(reset, candidates) {
    const latex = String(reset?.when?.latex ?? '');
    if (reset?.fires !== 'crosses') return latex;
    const shown = latex.replace(comparisonToken, '\\updownarrow ');
    return shown !== latex && readResetCondition(shown, candidates).crossing === 'Crosses' ? shown : latex;
}

// Whether a reset is an old `fires: "crosses"` one its editor shows as ↕ (the note under it says what editing it changes).
export function resetFiresOnChange(reset) {
    return reset?.fires === 'crosses';
}

// A reset's new value: an equation like any other, reading the values just before the instant.
export function readResetValue(latex, candidates) {
    const text = String(latex ?? '').trim();
    if (!text) return { valid: false, mathJson: null, symbols: [], problems: [{ kind: 'empty', message: t('cards.reset.issue.noValue') }] };
    return validateEquationLatex(text, candidates);
}

// The reset as the file keeps it, with what was typed: its two fields read, and the bindings either reads. A name typed that is neither a
// state of the node nor one of the reset's parameters becomes a parameter of the reset (value 1, set on the Parameters tab) when `newId`
// gives ids, so −e·v reads at once.
export function resetFromFields(definition, reset, { condition = reset.when?.latex ?? '', value = reset.value?.latex ?? '', newId = null } = {}) {
    if (newId) {
        const first = resetBindingCandidates(definition, reset);
        const unknown = new Set([...(readResetCondition(condition, first).unknownSymbols ?? []), ...(readResetValue(value, first).unknownSymbols ?? [])]
            .filter((symbol) => /^[A-Za-z][A-Za-z0-9]*$/.test(symbol)));
        if (unknown.size) {
            reset = { ...reset, parameters: [...(reset.parameters ?? []), ...[...unknown].map((symbol) => ({ id: newId(), name: symbol, symbol, value: 1, unit: '', mode: 'constant' }))] };
        }
    }
    const candidates = resetBindingCandidates(definition, reset);
    // An old `fires: "crosses"` reset, edited, becomes the crossing its editor showed (decision C7): `fires` is dropped.
    if (reset.fires === 'crosses' && condition === (reset.when?.latex ?? '')) condition = resetConditionShown(reset, candidates);
    const when = readResetCondition(condition, candidates);
    const becomes = readResetValue(value, candidates);
    const read = new Set([...bindingsRead(candidates, when).map((binding) => binding.symbol), ...bindingsRead(candidates, becomes).map((binding) => binding.symbol)]);
    const state = (definition.states ?? []).find((candidate) => candidate.id === reset.stateId);
    const { id, state: _state, stateId: _stateId, when: _when, fires: _fires, value: _value, bindings: _bindings, parameters: _parameters, ...rest } = reset;
    return {
        id,
        state: state?.symbol ?? reset.state,
        stateId: reset.stateId,
        when: { latex: String(condition), mathJson: when.valid ? when.mathJson : null },
        value: { latex: String(value), mathJson: becomes.valid ? becomes.mathJson : null },
        bindings: candidates.filter((binding) => binding.kind !== 'state' ? read.has(binding.symbol) || binding.kind === 'parameter' : read.has(binding.symbol))
            .map(({ label, ...binding }) => binding),
        parameters: reset.parameters ?? [],
        // A field from a newer Konjugate is kept.
        ...rest
    };
}

// A new reset on `state`: its condition the node's first reset's, when it has one ("when h < 0, as Velocity's"), so a condition is typed once.
export function newReset(definition, state, id) {
    const first = (definition.resets ?? [])[0];
    return { id, state: state.symbol, stateId: state.id, when: { latex: first?.when?.latex ?? '', mathJson: first?.when?.mathJson ?? null },
        value: { latex: '', mathJson: null }, bindings: [], parameters: [], ...(first?.fires === 'crosses' ? { fires: 'crosses' } : {}) };
}

// The resets of one state, in the order they are written under it (the first one firing at an instant is the one taken).
export function stateResets(definition, stateId) {
    return (definition.resets ?? []).filter((reset) => reset.stateId === stateId);
}

// One of a state's resets moved up (−1) or down (+1) among that state's: the node's list with the two swapped, every other reset in place.
// `among` narrows the ones it moves past: the line moves a reset that sets its state past the next that sets it, kicks staying in place.
export function movedReset(resets, resetId, direction, among = () => true) {
    const list = [...(resets ?? [])];
    const index = list.findIndex((reset) => reset.id === resetId);
    if (index < 0) return list;
    const sameState = list.map((reset, position) => ({ reset, position }))
        .filter((entry) => entry.reset.stateId === list[index].stateId && (entry.position === index || among(entry.reset)));
    const place = sameState.findIndex((entry) => entry.position === index);
    const other = sameState[place + direction];
    if (!other) return list;
    [list[index], list[other.position]] = [list[other.position], list[index]];
    return list;
}

// ---- The line in words ----------------------------------------------------------------------------------------------------
// Generated from the math, in the reader's names: a state by its name, a parameter by its symbol (as shown), the time as t.

const precedence = { Or: 1, And: 2, Not: 3, Less: 4, LessEqual: 4, Greater: 4, GreaterEqual: 4, Equal: 4, NotEqual: 4, EqualWithin: 4, NotEqualWithin: 4, Add: 5, Negate: 6, Multiply: 6, Divide: 6, Power: 8 };
const relation = { Less: '<', LessEqual: '≤', Greater: '>', GreaterEqual: '≥', Equal: '=', NotEqual: '≠' };

function numberText(value) {
    const number = Number(value);
    // π and its simple multiples as π, as they were typed.
    for (const [multiple, text] of [[1, 'π'], [2, '2π'], [0.5, 'π/2']]) if (Math.abs(number - multiple * Math.PI) <= 1e-12 * Math.PI) return text;
    return formatNumber(number, { maximumSignificantDigits: 6 });
}

// An expression written out in plain text with `name(symbol)` for each name: −e·Velocity, Height < 0 ∧ Velocity > 1.
export function formulaText(expression, name) {
    const write = (node, outer = 0) => {
        if (typeof node === 'number') return numberText(node);
        if (typeof node === 'string') {
            if (node === 'Pi') return 'π';
            if (node === 'True') return t('cards.reset.words.always');
            return /^-?\d/.test(node) ? numberText(node) : name(node);
        }
        if (!Array.isArray(node)) return String(node);
        const [operator, ...operands] = node;
        const own = precedence[operator] ?? 9;
        let text;
        if (operator === 'Add') {
            text = operands.map((operand, index) => {
                if (index && Array.isArray(operand) && operand[0] === 'Negate') return ` − ${write(operand[1], 6)}`;
                return `${index ? ' + ' : ''}${write(operand, 5)}`;
            }).join('');
        } else if (operator === 'Negate') text = `−${write(operands[0], 6)}`;
        // A number before π is written against it, as typed: 2π.
        else if (operator === 'Multiply') {
            const parts = operands.map((operand) => write(operand, 6));
            text = parts.map((part, index) => `${index && !(part === 'π' && /^[\d.,]+$/.test(parts[index - 1])) ? '·' : ''}${part}`).join('');
        }
        else if (operator === 'Divide') text = `${write(operands[0], 6)}/${write(operands[1], 7)}`;
        else if (operator === 'Power') text = `${write(operands[0], 9)}^${write(operands[1], 9)}`;
        else if (relation[operator]) text = operands.map((operand) => write(operand, 5)).join(` ${relation[operator]} `);
        // An = or ≠ with a tolerance of its own (docs/proposals/equalityTolerance.md): a = b (±10⁻⁹).
        else if (operator === 'EqualWithin' || operator === 'NotEqualWithin') {
            text = `${write(operands[0], 5)} ${operator === 'EqualWithin' ? '=' : '≠'} ${write(operands[1], 5)} (±${formatNumber(Number(operands[2]), { maximumSignificantDigits: 6 })})`;
        }
        else if (operator === 'And') text = operands.map((operand) => write(operand, 2)).join(' ∧ ');
        else if (operator === 'Or') text = operands.map((operand) => write(operand, 1)).join(' ∨ ');
        else if (operator === 'Not') text = `¬${write(operands[0], 3)}`;
        else if (operator === 'Which') {
            const branches = [];
            for (let index = 0; index + 1 < operands.length; index += 2) {
                branches.push(operands[index] === 'True' ? write(operands[index + 1]) : `${write(operands[index + 1])} ${t('cards.reset.words.if')} ${write(operands[index])}`);
            }
            return branches.join(t('cards.reset.words.otherwise'));
        } else text = `${operator}(${operands.map((operand) => write(operand)).join(', ')})`;
        return own < outer ? `(${text})` : text;
    };
    return write(expression);
}

const greekText = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    varkappa: 'ϰ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ',
    upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};

// A parameter as a line in words shows it: by its display symbol, which is LaTeX (\varepsilon, \omega_{0}, \mathrm{k}), written as text
// (ε, ω_0, k); by its symbol when the display symbol is anything else, or there is none.
export function displaySymbolText(parameter) {
    const display = String(parameter?.displaySymbol ?? '').trim();
    if (!display) return parameter?.symbol ?? '';
    const text = display
        .replace(/\\(mathrm|text|mathit|operatorname)\{([^{}]*)\}/g, '$2')
        .replace(/\\([A-Za-z]+)/g, (whole, name) => greekText[name] ?? whole)
        .replace(/_\{([^{}]*)\}/g, '_$1')
        .replace(/[{}]/g, '');
    return /[\\^]/.test(text) ? parameter.symbol : text;
}

// The names a reset's line uses: each state by its name, each parameter by the symbol it is shown with, the time as written.
export function resetNames(definition, reset) {
    const names = new Map();
    for (const state of definition.states ?? []) names.set(state.symbol, state.label || state.name || state.symbol);
    for (const parameter of reset.parameters ?? []) names.set(parameter.symbol, displaySymbolText(parameter));
    return (symbol) => names.get(symbol) ?? symbol;
}

const crossingWords = { RisesThrough: 'cards.reset.words.risesThrough', FallsThrough: 'cards.reset.words.fallsThrough', Crosses: 'cards.reset.words.crosses' };

function conditionWords(condition, fires, name) {
    // A crossing reads from the quantity's side: 1 ↗ x is x falling through 1. With a guard: "when Excitation rises through 1, while Enabled > 0.5".
    if (Array.isArray(condition) && crossingHeads.has(condition[0]) && condition.length === 3) {
        let [operator, left, right] = condition;
        const constant = (operand) => typeof operand === 'number' || (typeof operand === 'string' && /^-?\d/.test(operand));
        if (constant(left) && !constant(right)) {
            [left, right] = [right, left];
            operator = { RisesThrough: 'FallsThrough', FallsThrough: 'RisesThrough', Crosses: 'Crosses' }[operator];
        }
        return t(crossingWords[operator], { quantity: formulaText(left, name), value: formulaText(right, name) });
    }
    if (Array.isArray(condition) && condition[0] === 'And' && conditionHasCrossing(condition)) {
        const crossing = condition.slice(1).find((operand) => Array.isArray(operand) && crossingHeads.has(operand[0]));
        const guards = condition.slice(1).filter((operand) => operand !== crossing);
        const guard = guards.length === 1 ? guards[0] : ['And', ...guards];
        return t('cards.reset.words.crossingWhile', { crossing: conditionWords(crossing, undefined, name), guard: formulaText(guard, name) });
    }
    if (Array.isArray(condition) && orderings.has(condition[0]) && condition.length === 3) {
        let [operator, left, right] = condition;
        // A constant on the left reads from the quantity's side: 0 > h is h falling below 0.
        const constant = (operand) => typeof operand === 'number' || (typeof operand === 'string' && /^-?\d/.test(operand));
        if (constant(left) && !constant(right)) {
            [left, right] = [right, left];
            operator = { Less: 'Greater', LessEqual: 'GreaterEqual', Greater: 'Less', GreaterEqual: 'LessEqual' }[operator];
        }
        const values = { quantity: formulaText(left, name), value: formulaText(right, name) };
        if (fires === 'crosses') return t('cards.reset.words.crosses', values);
        return t(operator.startsWith('Less') ? 'cards.reset.words.fallsBelow' : 'cards.reset.words.risesAbove', values);
    }
    return t(fires === 'crosses' ? 'cards.reset.words.changes' : 'cards.reset.words.becomesTrue', { condition: formulaText(condition, name) });
}

function valueWords(value, stateSymbol, stateName, name) {
    const isState = (operand) => operand === stateSymbol;
    // A multiple of what it was: −e·v, 0.5·m, −v.
    const factorOf = (expression) => {
        if (isState(expression)) return 1;
        if (Array.isArray(expression) && expression[0] === 'Negate') {
            const inner = factorOf(expression[1]);
            return inner === null ? null : inner === 1 ? -1 : ['Negate', inner];
        }
        if (Array.isArray(expression) && expression[0] === 'Multiply') {
            const rest = expression.slice(1).filter((operand) => !isState(operand));
            if (rest.length !== expression.length - 2 || rest.some((operand) => JSON.stringify(operand).includes(JSON.stringify(stateSymbol)))) return null;
            return rest.length === 1 ? rest[0] : ['Multiply', ...rest];
        }
        return null;
    };
    const factor = factorOf(value);
    if (factor !== null && factor !== 1) {
        return t('cards.reset.words.timesWhatItWas', { state: stateName, factor: factor === -1 ? '−1' : formulaText(factor, name) });
    }
    // A kick, what it was plus or minus an amount: n + 1, θ − 2π. Kicks at one instant add up.
    const kick = resetKickTerm(value, stateSymbol);
    if (kick !== null) {
        const { down, amount } = kickDirection(kick);
        return t(down ? 'cards.reset.words.kicksDown' : 'cards.reset.words.kicksUp', { state: stateName, amount: formulaText(amount, name) });
    }
    return t('cards.reset.words.becomes', { state: stateName, value: formulaText(value, name) });
}

// ---- Additive kicks (docs/proposals/resetAtEvent.md, Additive kicks) -----------------------------------------------------
// A reset whose value is its own state plus or minus a term that does not read the state (x + Δ, Δ + x, x − Δ) adds: every such kick of the
// state at one instant is added to the same value, so kicks at the same instant add up. Every other reset sets its state (2x, k·x, x + 0.1x).

// The term a value adds to `stateSymbol` (Δ, or ['Negate', Δ] for x − Δ), or null when the value sets the state: the engine's resetKick.
export function resetKickTerm(value, stateSymbol) {
    if (!Array.isArray(value) || value[0] !== 'Add' || value.length !== 3 || !stateSymbol) return null;
    const reads = (expression) => expression === stateSymbol || (Array.isArray(expression) && expression.slice(1).some(reads));
    const [, first, second] = value;
    if (first === stateSymbol && !reads(second)) return second;
    if (second === stateSymbol && !reads(first)) return first;
    return null;
}

// ---- What a reset does to its state, as its line offers it: sets, adds or subtracts ------------------------------------------
// The line's choice in place of "=" (docs/proposals/resetAtEvent.md, Additive kicks): "sets" with the whole value in its field, "adds" or
// "subtracts" with the amount alone. The file keeps x + Δ or x − Δ, as a kick always was written, so nothing in it says which was chosen.

// The binary + and − at the top level of a field's LaTeX, as { index, operator }: not one inside braces, brackets or parentheses, nor a
// sign (one leading, or one after another operator, as in x + −a or a·−b).
function topLevelOperators(latex) {
    const text = String(latex ?? '');
    const found = [];
    let depth = 0;
    let previous = null; // 'operand', 'operator' or null at the start
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (char === '\\') {
            const command = /^\\([A-Za-z]+|.)/.exec(text.slice(index))?.[0] ?? '\\';
            if (command === '\\left' || command === '\\right') {
                const bracket = text[index + command.length];
                depth += command === '\\left' ? 1 : -1;
                index += command.length;
                previous = command === '\\left' ? 'operator' : 'operand';
                if (!bracket) break;
                continue;
            }
            index += command.length - 1;
            // A space (\, \; \quad) changes nothing.
            if (['\\,', '\\;', '\\:', '\\!', '\\ ', '\\quad', '\\qquad'].includes(command)) continue;
            previous = ['\\cdot', '\\times', '\\div', '\\pm', '\\mp'].includes(command) ? 'operator' : 'operand';
            continue;
        }
        if (char === '{' || char === '(' || char === '[') { depth += 1; previous = 'operator'; continue; }
        if (char === '}' || char === ')' || char === ']') { depth -= 1; previous = 'operand'; continue; }
        if (/\s/.test(char)) continue;
        if ((char === '+' || char === '-') && depth === 0) {
            if (previous === 'operand') found.push({ index, operator: char });
            previous = 'operator';
            continue;
        }
        previous = '*/=<>^_,'.includes(char) ? 'operator' : 'operand';
    }
    return found;
}

// The two terms of a field's LaTeX when it is one sum or difference at the top level, a + b or a − b: { left, operator, right }, else null.
export function splitResetSum(latex) {
    const operators = topLevelOperators(latex);
    if (operators.length !== 1) return null;
    const text = String(latex);
    const [{ index, operator }] = operators;
    // Without the spaces around the operator, typed (x - a) or written (x\,-\,a).
    const trimmed = (part) => part.replace(/^(?:\s|\\[,;:! ])+|(?:\s|\\[,;:! ])+$/g, '');
    const left = trimmed(text.slice(0, index));
    const right = trimmed(text.slice(index + 1));
    return left && right ? { left, operator, right } : null;
}

// LaTeX that is one bracketed group, (a + b) or \left(a+b\right), without its brackets; anything else as it is.
function unbracketed(latex) {
    const text = String(latex ?? '').trim();
    const forms = [['\\left(', '\\right)'], ['(', ')']];
    for (const [open, close] of forms) {
        if (!text.startsWith(open) || !text.endsWith(close)) continue;
        const inner = text.slice(open.length, text.length - close.length);
        // Only when the brackets are one pair: (a)+(b) is not one group.
        let depth = 0;
        let balanced = true;
        for (const char of inner.replaceAll('\\left(', '(').replaceAll('\\right)', ')')) {
            if (char === '(') depth += 1;
            if (char === ')') depth -= 1;
            if (depth < 0) { balanced = false; break; }
        }
        if (balanced && depth === 0) return inner.trim();
    }
    return text;
}

// What a reset's line shows for its value: { mode: 'sets' | 'adds' | 'subtracts', amount }, `amount` the LaTeX in its field. `latex` is the
// value as the field would show it, `mathJson` as read, `stateSymbol` the symbol its state is read by, and `readPart(latex)` reads a piece
// of the shown LaTeX to MathJSON. A kick is shown as adds or subtracts only when its LaTeX splits into the state and an amount that read
// back as the kick it is; anything else is shown as it is, under sets.
export function resetValueMode(latex, mathJson, stateSymbol, readPart) {
    const sets = { mode: 'sets', amount: String(latex ?? '') };
    const kick = resetKickTerm(mathJson, stateSymbol);
    const parts = kick === null ? null : splitResetSum(latex);
    if (!parts) return sets;
    const same = (a, b) => a !== null && a !== undefined && JSON.stringify(a) === JSON.stringify(b);
    const left = readPart(parts.left);
    const right = readPart(parts.right);
    const { down, amount } = kickDirection(kick);
    if (parts.operator === '-' && left === stateSymbol && down && same(right, amount)) {
        return { mode: 'subtracts', amount: unbracketed(parts.right) };
    }
    if (parts.operator === '+' && left === stateSymbol && same(right, kick)) return { mode: 'adds', amount: unbracketed(parts.right) };
    if (parts.operator === '+' && right === stateSymbol && same(left, kick)) return { mode: 'adds', amount: unbracketed(parts.left) };
    return sets;
}

// The value a reset's line writes from its choice and its field: the amount itself under sets; under adds or subtracts, the state's
// LaTeX plus or minus it, bracketed where it is a sum itself (or, subtracted, starts with a sign). Empty while nothing is typed.
export function composedResetValue(mode, amount, stateLatex) {
    const text = String(amount ?? '').trim();
    if (mode === 'sets' || !text) return text;
    const bracket = topLevelOperators(text).length > 0 || (mode === 'subtracts' && /^[-+]/.test(text));
    const term = bracket ? `\\left(${text}\\right)` : text;
    return `${stateLatex}${mode === 'subtracts' ? '-' : '+'}${term}`;
}

// A kick's term as an amount and its direction: { down, amount }, x − Δ (read ['Negate', Δ], or a negative number, x − 2 read x + −2) going
// down by Δ, and every other going up by its term.
export function kickDirection(kick) {
    if (Array.isArray(kick) && kick[0] === 'Negate') return { down: true, amount: kick[1] };
    if (typeof kick === 'number' && kick < 0) return { down: true, amount: -kick };
    return { down: false, amount: kick };
}

// Whether a node's reset adds (a kick) rather than sets.
export function resetAdds(definition, reset) {
    const state = (definition.states ?? []).find((candidate) => candidate.id === reset.stateId);
    return resetKickTerm(reset.value?.mathJson, state?.symbol ?? reset.state) !== null;
}

// The symbol a relationship's reset reads the state it sets with (targetV), or undefined while it reads none.
export function relationshipResetStateSymbol(edge, nodes, reset) {
    return relationshipResetCandidates(edge, nodes, reset)
        .find((binding) => binding.kind === 'state' && binding.role === reset.role && Number(binding.stateId) === Number(reset.stateId))?.symbol;
}

// Whether a relationship's reset adds: its value is the end's state, by the symbol it reads it with, plus or minus a term.
export function relationshipResetAdds(edge, nodes, reset) {
    return resetKickTerm(reset.value?.mathJson, relationshipResetStateSymbol(edge, nodes, reset)) !== null;
}

// What a relationship's kick adds, in the reader's names with its sign ("+ε", "−2·g"), or null when the reset sets its state: the chip
// gathering a state's kicks of the same amount on its node's card.
export function relationshipResetKickText(edge, nodes, reset) {
    const kick = resetKickTerm(reset.value?.mathJson, relationshipResetStateSymbol(edge, nodes, reset));
    if (kick === null) return null;
    const name = relationshipResetNames(edge, nodes, reset);
    const { down, amount } = kickDirection(kick);
    return `${down ? '−' : '+'}${formulaText(amount, name)}`;
}

// A reset's line in words: "when Height falls below 0, Velocity becomes −e times what it was". Null while its condition or value cannot be read.
export function resetWords(definition, reset) {
    if (!reset?.when?.mathJson || reset.value?.mathJson === null || reset.value?.mathJson === undefined) return null;
    const name = resetNames(definition, reset);
    const state = (definition.states ?? []).find((candidate) => candidate.id === reset.stateId);
    const stateSymbol = state?.symbol ?? reset.state;
    return t('cards.reset.words.line', {
        when: conditionWords(reset.when.mathJson, reset.fires, name),
        then: valueWords(reset.value.mathJson, stateSymbol, name(stateSymbol), name)
    });
}

// What is wrong with a reset, in words, for its line (the validator says the same on a run): it sets an Update, or reads another node.
export function resetIssue(definition, reset, kindOf) {
    const state = (definition.states ?? []).find((candidate) => candidate.id === reset.stateId);
    if (!state) return t('cards.reset.issue.noState');
    if (definition.implementation) return t('cards.reset.issue.program');
    if (kindOf?.(state.id) === 'update') return t('cards.reset.issue.update', { state: state.label || state.symbol });
    return null;
}

// ---- A relationship's resets (stage 3) ------------------------------------------------------------------------------------
// Written as a node's are, on the relationship's card: "↯ when x_B − x_A < w : v_A⁺ = …", each setting a Rate state of one of its two ends,
// its condition and value reading both ends' states, the relationship's own parameters and the time, as its equation reads them (stored as
// sourceX, targetV; shown in the reader's names, x_A, v_B). A collision has two lines that share the condition, one for each end.

// Whether a relationship only resets: it has resets and no equation, program or several equations, as a collision between two bodies. It
// adds no term to either end (the engine's relationshipResetsOnly).
export function relationshipResetsOnly(edge) {
    if (!Array.isArray(edge?.resets) || !edge.resets.length) return false;
    if (edge.implementation && edge.implementation.kind !== 'equation') return false;
    if (Array.isArray(edge.equationModel?.outputs)) return false;
    return !String(edge.equationModel?.latex ?? '').trim() && !String(edge.equation ?? '').trim();
}

const endId = (edge, role) => {
    const end = edge?.[role];
    return end !== null && typeof end === 'object' ? end.nodeId : end;
};

// The relationship's two end nodes from `nodes` (the canvas's definitions or a document's nodes).
export function relationshipEnds(edge, nodes) {
    const byId = new Map((nodes ?? []).map((node) => [node.id, node]));
    return { sourceNode: byId.get(endId(edge, 'source')) ?? null, targetNode: byId.get(endId(edge, 'target')) ?? null };
}

// What a relationship's reset may read: both ends' states, the relationship's parameters and the time, each with the symbol the
// relationship's equation already uses for it (or this reset does), so one name means one thing on the card.
export function relationshipResetCandidates(edge, nodes, reset = {}) {
    const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
    const existing = [...(reset.bindings ?? []), ...(edge.equationModel?.bindings ?? [])];
    return reconcileEquationBindings(existing, sourceNode, targetNode, edge.parameters ?? []);
}

// The relationship's reset as the file keeps it, from what was typed into its two fields, in stored names (sourceX): { reset, parameters },
// `parameters` the relationship's, with a new one (value 1) for each name typed that is neither an end's state nor one of them, when
// `newId` gives ids, so −e·v_A reads at once.
export function relationshipResetFromFields(edge, nodes, reset, { condition = reset.when?.latex ?? '', value = reset.value?.latex ?? '', newId = null } = {}) {
    let parameters = edge.parameters ?? [];
    if (newId) {
        const first = relationshipResetCandidates(edge, nodes, reset);
        const unknown = new Set([...(readResetCondition(condition, first).unknownSymbols ?? []), ...(readResetValue(value, first).unknownSymbols ?? [])]
            .filter((symbol) => /^[A-Za-z][A-Za-z0-9]*$/.test(symbol)));
        if (unknown.size) parameters = [...parameters, ...[...unknown].map((symbol) => ({ id: newId(), name: symbol, symbol, value: 1, unit: '', mode: 'constant' }))];
    }
    const candidates = relationshipResetCandidates({ ...edge, parameters }, nodes, reset);
    if (reset.fires === 'crosses' && condition === (reset.when?.latex ?? '')) condition = resetConditionShown(reset, candidates);
    const when = readResetCondition(condition, candidates);
    const becomes = readResetValue(value, candidates);
    const read = new Set([...bindingsRead(candidates, when).map((binding) => binding.symbol), ...bindingsRead(candidates, becomes).map((binding) => binding.symbol)]);
    const { id, role, state: _state, stateId, when: _when, fires: _fires, value: _value, bindings: _bindings, ...rest } = reset;
    const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
    const end = role === 'source' ? sourceNode : targetNode;
    const state = (end?.states ?? []).find((candidate) => Number(candidate.id) === Number(stateId));
    return {
        parameters,
        reset: {
            id,
            role,
            state: state?.symbol ?? reset.state,
            stateId,
            when: { latex: String(condition), mathJson: when.valid ? when.mathJson : null },
            value: { latex: String(value), mathJson: becomes.valid ? becomes.mathJson : null },
            bindings: candidates.filter((binding) => read.has(binding.symbol)).map(({ label, ...binding }) => binding),
            ...rest
        }
    };
}

// The states a relationship's reset may set: each Rate state of either end, as { role, nodeId, state }, in order (source first). `kindOf`
// says a state's kind ('rate' or 'update'); an Update is left out, as are the states of an end whose program owns them.
export function relationshipResetTargets(edge, nodes, kindOf = () => 'rate') {
    const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
    const targets = [];
    for (const [role, node] of [['source', sourceNode], ['target', targetNode]]) {
        if (!node || node.implementation) continue;
        for (const state of node.states ?? []) if (kindOf(state.id) !== 'update') targets.push({ role, nodeId: node.id, state });
    }
    return targets;
}

// A new reset on the relationship: the next line of a collision. After a reset of one end it sets the other end's state of the same symbol
// (v_A, then v_B), with the same condition, so a collision's condition is typed once; the first one sets the state the relationship lands on.
export function newRelationshipReset(edge, nodes, id, kindOf = () => 'rate') {
    const targets = relationshipResetTargets(edge, nodes, kindOf);
    const last = (edge.resets ?? []).at(-1);
    let target = null;
    if (last) {
        const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
        const lastState = ((last.role === 'source' ? sourceNode : targetNode)?.states ?? []).find((state) => Number(state.id) === Number(last.stateId));
        const otherRole = last.role === 'source' ? 'target' : 'source';
        target = targets.find((candidate) => candidate.role === otherRole && candidate.state.symbol === lastState?.symbol)
            ?? targets.find((candidate) => candidate.role === otherRole) ?? null;
    }
    const landsOn = edge.equationModel?.output ?? null;
    target ??= targets.find((candidate) => landsOn && candidate.role === landsOn.role && Number(candidate.state.id) === Number(landsOn.stateId)) ?? targets[0] ?? null;
    const base = {
        id, role: target?.role ?? 'target', state: target?.state.symbol ?? '', stateId: target?.state.id ?? null,
        when: { latex: last?.when?.latex ?? '', mathJson: last?.when?.mathJson ?? null }, value: { latex: '', mathJson: null },
        bindings: (last?.bindings ?? []).filter((binding) => binding.kind !== 'state' || readsSymbol(last.when?.mathJson, binding.symbol))
    };
    return last?.fires === 'crosses' ? { ...base, fires: 'crosses' } : base;
}

function readsSymbol(expression, symbol) {
    if (expression === symbol) return true;
    return Array.isArray(expression) && expression.slice(1).some((operand) => readsSymbol(operand, symbol));
}

// The relationship's reset set to another of its ends' states: its role and state, its fields as they were.
export function retargetedRelationshipReset(reset, target) {
    return { ...reset, role: target.role, state: target.state.symbol, stateId: target.state.id };
}

// The names a relationship's reset line uses: each end's state as "Cart A · Velocity", each parameter by the symbol it is shown with.
export function relationshipResetNames(edge, nodes, reset) {
    const names = new Map();
    const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
    for (const binding of relationshipResetCandidates(edge, nodes, reset)) {
        if (binding.kind !== 'state') continue;
        const node = binding.role === 'source' ? sourceNode : targetNode;
        const state = (node?.states ?? []).find((candidate) => Number(candidate.id) === Number(binding.stateId));
        if (state) names.set(binding.symbol, endStateName(node, state));
    }
    for (const parameter of edge.parameters ?? []) names.set(parameter.symbol, displaySymbolText(parameter));
    return (symbol) => names.get(symbol) ?? symbol;
}

function endStateName(node, state) {
    return `${node.title ?? node.name ?? ''} · ${state.label || state.name || state.symbol}`;
}

// The state a relationship's reset sets, with its node: { node, state }, or null when it is gone.
export function relationshipResetState(edge, nodes, reset) {
    const { sourceNode, targetNode } = relationshipEnds(edge, nodes);
    const node = reset.role === 'source' ? sourceNode : reset.role === 'target' ? targetNode : null;
    const state = (node?.states ?? []).find((candidate) => Number(candidate.id) === Number(reset.stateId));
    return node && state ? { node, state } : null;
}

// A relationship's reset line in words: "when Cart B · Position − Cart A · Position falls below w, Cart A · Velocity becomes …". Null while its
// condition or value cannot be read.
export function relationshipResetWords(edge, nodes, reset) {
    if (!reset?.when?.mathJson || reset.value?.mathJson === null || reset.value?.mathJson === undefined) return null;
    const name = relationshipResetNames(edge, nodes, reset);
    const set = relationshipResetState(edge, nodes, reset);
    const symbol = (relationshipResetCandidates(edge, nodes, reset)
        .find((binding) => binding.kind === 'state' && binding.role === reset.role && Number(binding.stateId) === Number(reset.stateId)))?.symbol;
    return t('cards.reset.words.line', {
        when: conditionWords(reset.when.mathJson, reset.fires, name),
        then: valueWords(reset.value.mathJson, symbol ?? '', set ? endStateName(set.node, set.state) : (reset.state ?? ''), name)
    });
}

// What is wrong with a relationship's reset, in words, for its line: the state it sets is gone, an Update, or a program's.
export function relationshipResetIssue(edge, nodes, reset, kindOf) {
    const set = relationshipResetState(edge, nodes, reset);
    if (!set) return t('cards.reset.issue.noState');
    if (set.node.implementation) return t('cards.reset.issue.programEnd', { node: set.node.title ?? set.node.name ?? '' });
    if (kindOf?.(set.state.id) === 'update') return t('cards.reset.issue.update', { state: set.state.label || set.state.symbol });
    return null;
}

// Every relationship's reset that sets `stateId`, as { edge, reset }, in the order of the relationships: the read-only chips under a state
// on its node's card.
export function relationshipResetsOnState(edges, stateId) {
    const found = [];
    for (const edge of edges ?? []) {
        if (edge?.deleted) continue;
        for (const reset of edge.resets ?? []) if (Number(reset.stateId) === Number(stateId)) found.push({ edge, reset });
    }
    return found;
}

// One of a relationship's resets moved up (−1) or down (+1): the relationship's list with it swapped with the next of those `among` takes
// (all of them unless given; the line gives the others that set the same state).
export function movedRelationshipReset(resets, resetId, direction, among = () => true) {
    const list = [...(resets ?? [])];
    const index = list.findIndex((reset) => reset.id === resetId);
    if (index < 0) return list;
    const others = list.map((reset, position) => ({ reset, position })).filter((entry) => entry.position === index || among(entry.reset));
    const other = others[others.findIndex((entry) => entry.position === index) + direction];
    if (!other) return list;
    [list[index], list[other.position]] = [list[other.position], list[index]];
    return list;
}
