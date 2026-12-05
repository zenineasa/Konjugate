/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Resets at events (docs/proposals/resetAtEvent.md): a rule kept under the Rate state it sets, giving the state a new value at the instant a
// condition becomes true, written "when h < 0 : v⁺ = −e·v", its right-hand side reading the values just before the instant. A node keeps them
// in `resets`, written only when it has one, each
//   { id, state, stateId, when: { latex, mathJson }, fires?: "crosses", value: { latex, mathJson }, bindings, parameters }
// with the bindings its condition and value read (the node's own states, the reset's parameters, the time), as a source term's expressionModel
// has them. A file holding one lists "resets" in its top-level `requires`, so every engine that does not know them refuses it by name.
// This module reads what is typed into a reset's two fields, says its line in words, and keeps `requires`; it has no DOM.

import { bindingsRead, timeBinding, validateEquationLatex } from './equationModel.mjs';
import { formatNumber, t } from './i18n.mjs';

export const resetsRequirement = 'resets';

// Whether any of `nodes` (the canvas's definitions or a document's nodes) has a reset.
export function nodesHaveResets(nodes) {
    return (nodes ?? []).some((node) => !node?.deleted && Array.isArray(node?.resets) && node.resets.length > 0);
}

// A document's `requires` with "resets" while a node has one, and without it otherwise; every other entry kept as it was, in order.
export function requiresWithResets(previous, nodes) {
    const others = (previous ?? []).filter((entry) => entry !== resetsRequirement);
    return nodesHaveResets(nodes) ? [...others, resetsRequirement] : others;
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

function comparisons(expression, found = { ordering: 0, equality: 0, other: false }) {
    if (!Array.isArray(expression)) {
        if (expression !== 'True' && expression !== 'False') found.other = true;
        return found;
    }
    const [operator, ...operands] = expression;
    if (orderings.has(operator)) found.ordering += 1;
    else if (operator === 'Equal' || operator === 'NotEqual') found.equality += 1;
    else if (logic.has(operator)) operands.forEach((operand) => comparisons(operand, found));
    else found.other = true;
    return found;
}

// A reset's condition, typed as a Which condition is (h < 0, θ > 2π, T < 19.5 ∧ on = 1): read as the condition of a cases expression, so
// it is the reader every equation is read with. { valid, mathJson, symbols, problems, single } where `single` says it is one comparison
// (the only kind that may fire on a crossing either way). A condition with = or ≠, or none that compares by order, is not valid: it is
// never crossed over an interval.
export function readResetCondition(latex, candidates) {
    const text = String(latex ?? '').trim();
    if (!text) return { valid: false, mathJson: null, symbols: [], problems: [{ kind: 'empty', message: t('cards.reset.issue.noCondition') }], single: false };
    const wrapped = validateEquationLatex(`\\begin{cases} 1 & ${text} \\\\ 0 & \\text{otherwise} \\end{cases}`, candidates);
    if (!wrapped.valid) return { valid: false, mathJson: null, symbols: wrapped.symbols ?? [], unknownSymbols: wrapped.unknownSymbols ?? [], problems: wrapped.problems ?? [], single: false };
    const condition = Array.isArray(wrapped.mathJson) && wrapped.mathJson[0] === 'Which' ? wrapped.mathJson[1] : null;
    const found = comparisons(condition);
    if (!condition || found.other || !found.ordering || found.equality) {
        return { valid: false, mathJson: null, symbols: wrapped.symbols ?? [], problems: [{ kind: 'ordering', message: t('cards.reset.issue.ordering') }], single: false };
    }
    return { valid: true, mathJson: condition, symbols: wrapped.symbols ?? [], problems: [], single: found.ordering === 1 && orderings.has(condition[0]) && condition.length === 3 };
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
    const when = readResetCondition(condition, candidates);
    const becomes = readResetValue(value, candidates);
    const read = new Set([...bindingsRead(candidates, when).map((binding) => binding.symbol), ...bindingsRead(candidates, becomes).map((binding) => binding.symbol)]);
    const state = (definition.states ?? []).find((candidate) => candidate.id === reset.stateId);
    const { id, state: _state, stateId: _stateId, when: _when, fires, value: _value, bindings: _bindings, parameters: _parameters, ...rest } = reset;
    // Firing on a crossing either way is for one comparison only; with more it is dropped.
    const keepsFires = fires === 'crosses' && (!when.valid || when.single);
    return {
        id,
        state: state?.symbol ?? reset.state,
        stateId: reset.stateId,
        when: { latex: String(condition), mathJson: when.valid ? when.mathJson : null },
        ...(keepsFires ? { fires: 'crosses' } : {}),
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
    const base = { id, state: state.symbol, stateId: state.id, when: { latex: first?.when?.latex ?? '', mathJson: first?.when?.mathJson ?? null },
        value: { latex: '', mathJson: null }, bindings: [], parameters: [] };
    return first?.fires === 'crosses' ? { ...base, fires: 'crosses' } : base;
}

// The resets of one state, in the order they are written under it (the first one firing at an instant is the one taken).
export function stateResets(definition, stateId) {
    return (definition.resets ?? []).filter((reset) => reset.stateId === stateId);
}

// One of a state's resets moved up (−1) or down (+1) among that state's: the node's list with the two swapped, every other reset in place.
export function movedReset(resets, resetId, direction) {
    const list = [...(resets ?? [])];
    const index = list.findIndex((reset) => reset.id === resetId);
    if (index < 0) return list;
    const sameState = list.map((reset, position) => ({ reset, position })).filter((entry) => entry.reset.stateId === list[index].stateId);
    const place = sameState.findIndex((entry) => entry.position === index);
    const other = sameState[place + direction];
    if (!other) return list;
    [list[index], list[other.position]] = [list[other.position], list[index]];
    return list;
}

// ---- The line in words ----------------------------------------------------------------------------------------------------
// Generated from the math, in the reader's names: a state by its name, a parameter by its symbol (as shown), the time as t.

const precedence = { Or: 1, And: 2, Not: 3, Less: 4, LessEqual: 4, Greater: 4, GreaterEqual: 4, Equal: 4, NotEqual: 4, Add: 5, Negate: 6, Multiply: 6, Divide: 6, Power: 8 };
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

// The names a reset's line uses: each state by its name, each parameter by the symbol it is shown with, the time as written.
export function resetNames(definition, reset) {
    const names = new Map();
    for (const state of definition.states ?? []) names.set(state.symbol, state.label || state.name || state.symbol);
    for (const parameter of reset.parameters ?? []) names.set(parameter.symbol, parameter.displaySymbol || parameter.symbol);
    return (symbol) => names.get(symbol) ?? symbol;
}

function conditionWords(condition, fires, name) {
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
    // What it was, plus or minus an amount: n + 1, θ − 2π.
    if (Array.isArray(value) && value[0] === 'Add' && value.length === 3 && value.slice(1).some(isState)) {
        const other = value.slice(1).find((operand) => !isState(operand));
        if (!JSON.stringify(other).includes(JSON.stringify(stateSymbol))) {
            if (Array.isArray(other) && other[0] === 'Negate') return t('cards.reset.words.goesDownBy', { state: stateName, amount: formulaText(other[1], name) });
            return t('cards.reset.words.goesUpBy', { state: stateName, amount: formulaText(other, name) });
        }
    }
    return t('cards.reset.words.becomes', { state: stateName, value: formulaText(value, name) });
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
