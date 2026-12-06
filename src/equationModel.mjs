/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { nameLatex, readLatex, writeLatex } from './latexReader.mjs';
import { providerReferenceValue } from './selectValues.mjs';

function upperFirst(value) {
    return value ? `${value[0].toUpperCase()}${value.slice(1)}` : '';
}

function uniqueSymbol(preferred, used) {
    let symbol = preferred;
    let suffix = 2;
    while (used.has(symbol)) symbol = `${preferred}${suffix++}`;
    used.add(symbol);
    return symbol;
}

function bindingKey(binding) {
    if (binding.kind === 'time') return 'time';
    // The same encoding the provider "Reference" dropdown uses (see selectValues.mjs), so a binding's
    // key and its dropdown value can never drift apart.
    return providerReferenceValue(binding);
}

// Simulation time, available to every equation as t (renamed only if t is already taken). The
// engine reads it at the start of the substep, or at the end for an algebraic (setsValue) term.
export function timeBinding(usedSymbols = new Set(), preferred = 't') {
    const symbol = uniqueSymbol(preferred, usedSymbols);
    return { kind: 'time', symbol, label: `${symbol} (time)` };
}

// The bindings a node's own part is kept with: those of `candidates` (every state of its node, its own parameters and the
// time) that are not a state, and the states its equation (`validation`, validateEquationLatex's answer) reads. A node of
// thousands of states with hundreds of own parts (a robot with contact) would otherwise be written, at every validation and
// save, with millions of bindings nothing reads.
export function bindingsRead(candidates, validation) {
    const read = new Set(validation.symbols);
    const visit = (expression) => {
        if (typeof expression === 'string') read.add(expression);
        else if (Array.isArray(expression)) expression.slice(1).forEach(visit);
    };
    visit(validation.mathJson);
    return candidates.filter((binding) => binding.kind !== 'state' || read.has(binding.symbol));
}

export function reconcileEquationBindings(existing = [], sourceNode, targetNode, parameters = []) {
    const previous = new Map(existing.map((binding) => [bindingKey(binding), binding]));
    const used = new Set();
    const bindings = [];
    for (const [role, node] of [['source', sourceNode], ['target', targetNode]]) {
        for (const state of node?.states ?? []) {
            const candidate = {
                kind: 'state', role, nodeId: node.id, stateId: state.id,
                symbol: `${role}${upperFirst(state.symbol)}`, label: `${role}.${state.symbol}`
            };
            const prior = previous.get(bindingKey(candidate));
            candidate.symbol = uniqueSymbol(prior?.symbol ?? candidate.symbol, used);
            bindings.push(candidate);
        }
    }
    for (const parameter of parameters) {
        const candidate = {
            kind: 'parameter', parameterId: parameter.id,
            symbol: parameter.symbol, label: parameter.symbol
        };
        candidate.symbol = uniqueSymbol(candidate.symbol, used);
        bindings.push(candidate);
    }
    bindings.push(timeBinding(used, previous.get('time')?.symbol));
    return bindings;
}

// How a name is written in an equation: one letter bare, anything longer as \mathrm{...}, so the reader takes it as that name.
export function latexForBinding(binding) {
    try {
        return nameLatex(binding.symbol);
    } catch {
        return `\\mathrm{${binding.symbol}}`;
    }
}

// ---- MathJSON as LaTeX ------------------------------------------------------------------------------------------------
// Writes an executable expression as LaTeX that validateEquationLatex reads back as the same expression, so an equation
// a toolbox wrote as MathJSON alone can be shown and edited in the canvas like a typed one. Subtract and Root, which the
// engine runs but the reader never gives, are written as what they mean.
function readerShapes(expression) {
    if (!Array.isArray(expression)) return expression;
    const [operator, ...rest] = expression;
    const operands = rest.map(readerShapes);
    if (operator === 'Subtract' && operands.length === 2) return ['Add', operands[0], ['Negate', operands[1]]];
    if (operator === 'Root' && operands.length === 2) return ['Power', operands[0], ['Divide', 1, operands[1]]];
    return [operator, ...operands];
}

export function mathJsonToLatex(expression) {
    return writeLatex(readerShapes(expression));
}

// An equation's LaTeX read against `bindings` (each { symbol }): { valid, mathJson, symbols, unknownSymbols, problems, errors }, from
// Konjugate's own reader (src/latexReader.mjs). `extraSymbols` are further names that are known without being a reference (the end of the
// run, `T`, in an objective's integral); `objective` reads a tuning objective's summaries over the run.
export function validateEquationLatex(latex, bindings = [], { extraSymbols = [], objective = false, crossings = false } = {}) {
    return readLatex(latex, bindings, { extraSymbols, objective, crossings });
}
