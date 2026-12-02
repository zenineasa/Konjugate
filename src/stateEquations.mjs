/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A state's equation as a person reads it (docs/proposals/unifiedEntityEditors.md): the short names nodes go by in each
// other's equations, a relationship's part written in its reader's names, states nothing changes folded into one line,
// and several own parts on one state made one. No DOM, so `npm test` runs it; what is stored is never changed by reading.
//
// A name is renamed where the LaTeX reader (src/latexReader.mjs) reads it, so a letter inside a longer name, a function or a \text is
// never taken for one, and the rest of the formula stays as it was typed. Text the reader cannot read (half typed) is renamed by its
// spelling instead, as the closest thing to right.

import { readLatex, renameNames } from './latexReader.mjs';

const symbolLatex = (symbol) => (String(symbol).length === 1 ? String(symbol) : `\\mathrm{${symbol}}`);
const scopeOf = (...lists) => lists.flat().filter((item) => item && typeof item.symbol === 'string' && item.symbol).map((item) => ({ symbol: item.symbol }));

// The name a piece of LaTeX written in a name's place reads as: y_{\mathrm{A}} is y_A, \omega is omega, e is e.
function nameOf(latex) {
    const text = String(latex).trim();
    if (/^[A-Za-z]$/.test(text)) return text;
    const read = readLatex(text, [], { locate: true });
    if (typeof read.mathJson === 'string') return read.mathJson;
    return read.names?.length === 1 ? read.names[0].name : null;
}

// `latex` with the names in `replacements` (name → the LaTeX written in its place) rewritten, read with `scope` (each { symbol }) in
// scope; by spelling where it cannot be read.
function renameWith(latex, replacements, scope) {
    const renames = new Map();
    for (const [symbol, written] of replacements) {
        const name = nameOf(written);
        if (name === null) return renameSymbolsTextually(latex, replacements);
        renames.set(symbol, { name, latex: written });
    }
    return renameNames(latex, renames, scope) ?? renameSymbolsTextually(latex, replacements);
}
const nodeName = (node) => node.name ?? node.title ?? '';

// A node's short name from its name: a last word that is one letter or a number (Ground pivot A → A, Pump 2 → 2), else the
// initials of its words (Battery module → BM), else its first letter.
export function derivedShortName(name) {
    const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return 'N';
    const last = words.at(-1);
    if (words.length > 1 && /^([A-Za-z]|\d+)$/.test(last)) return last.toUpperCase();
    if (words.length > 1) return words.map((word) => word[0].toUpperCase()).join('');
    return words[0][0].toUpperCase();
}

// Every node's short name, by id: the one a person gave it, else derived, made unique in the model by adding the next letter
// of its name, then a number (two "Battery module"s: BM and BMa, or BM2).
export function shortNames(nodes) {
    const names = new Map();
    const taken = new Set();
    for (const node of nodes) if (node.shortName) taken.add(node.shortName);
    for (const node of nodes) {
        if (node.shortName) {
            names.set(node.id, node.shortName);
            continue;
        }
        let name = derivedShortName(nodeName(node));
        const letters = nodeName(node).replace(/[^A-Za-z]/g, '').toLowerCase();
        for (let extra = 1; taken.has(name) && extra < letters.length; extra += 1) name = `${derivedShortName(nodeName(node))}${letters[extra]}`;
        for (let number = 2; taken.has(name); number += 1) name = `${derivedShortName(nodeName(node))}${number}`;
        taken.add(name);
        names.set(node.id, name);
    }
    return names;
}

// LaTeX with the symbols in `replacements` (symbol → LaTeX) written their new way, wherever the reader reads them, with `bindings`
// (each { symbol }) the other names in scope: which letters make one name and which several depends on them.
export function renameSymbols(latex, replacements, bindings = []) {
    if (!latex || !replacements.size) return latex ?? '';
    return renameWith(String(latex), replacements, scopeOf(bindings));
}

// By spelling, for text the reader cannot read: wherever written as \mathrm{…}, \operatorname{…} or \text{…}, or bare when one letter
// long. One pass, token by token: a named symbol whole, a command kept, a lone letter renamed only when it is a symbol.
function renameSymbolsTextually(latex, replacements) {
    return String(latex).replace(/\\(mathrm|operatorname|text)\{([^{}]*)\}|(\\[A-Za-z]+)|([A-Za-z])/g, (whole, _command, symbol, command, letter) => {
        if (symbol !== undefined) return replacements.get(symbol) ?? whole;
        if (command !== undefined) return whole;
        return replacements.get(letter) ?? whole;
    });
}

// How a relationship's state reference reads to whoever is reading: the reader node's own states bare (y), every other node's
// with its short name (y_A). `reader` is a node id, or null when the reader is the relationship itself (every state named).
export function stateInReaderNames(symbol, nodeId, reader, names) {
    if (nodeId === reader) return symbolLatex(symbol);
    return `${symbolLatex(symbol)}_{\\mathrm{${names.get(nodeId) ?? '?'}}}`;
}

// A relationship's stored LaTeX (`latex`, with `bindings` naming source.x as sourceX) written in its reader's names. `edge`
// gives the two ends (`source`, `target` as node ids, or `{ nodeId }`), `nodes` their states.
export function relationshipLatexInReaderNames(latex, bindings, edge, nodes, reader, names, parameters = []) {
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const endId = (role) => (typeof edge[role] === 'object' && edge[role] !== null ? edge[role].nodeId : edge[role]);
    const replacements = new Map();
    for (const binding of bindings ?? []) {
        if (binding.kind !== 'state' || !binding.symbol) continue;
        const nodeId = binding.nodeId ?? endId(binding.role);
        const state = nodesById.get(nodeId)?.states?.find((candidate) => Number(candidate.id) === Number(binding.stateId));
        if (!state) continue;
        replacements.set(binding.symbol, stateInReaderNames(state.symbol, nodeId, reader, names));
    }
    for (const [symbol, shown] of displaySymbols(parameters)) replacements.set(symbol, shown);
    return renameSymbols(latex, replacements, scopeOf(bindings, parameters));
}

// A parameter's display symbol, by its symbol, for each parameter that has one (ω for angularVelocity).
export function displaySymbols(parameters) {
    return new Map((parameters ?? []).filter((parameter) => typeof parameter.displaySymbol === 'string' && parameter.displaySymbol.trim()).map((parameter) => [parameter.symbol, parameter.displaySymbol.trim()]));
}

// LaTeX with each parameter's display symbol written back as its symbol (\omega → \mathrm{angularVelocity}), wherever the reader
// reads it, with `bindings` the other names in scope.
export function displaySymbolsToStored(latex, parameters, bindings = []) {
    const shown = new Map();
    for (const [symbol, display] of displaySymbols(parameters)) {
        const name = nameOf(display);
        if (name === null) return displaySymbolsToStoredTextually(latex, parameters);
        if (name !== symbol) shown.set(name, { name: symbol, latex: symbolLatex(symbol) });
    }
    if (!shown.size || !String(latex ?? '').trim()) return String(latex ?? '');
    return renameNames(String(latex), shown, scopeOf(bindings, parameters)) ?? displaySymbolsToStoredTextually(latex, parameters);
}

// By spelling, for text the reader cannot read: a command not followed by a letter, or the display symbol exactly as written,
// wherever it stands on its own.
function displaySymbolsToStoredTextually(latex, parameters) {
    let stored = String(latex ?? '');
    for (const [symbol, shown] of displaySymbols(parameters)) {
        const escaped = shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(/^\\[A-Za-z]+$/.test(shown) ? `${escaped}(?![A-Za-z])` : `(?<![A-Za-z\\\\])${escaped}(?![A-Za-z])`, 'g');
        stored = stored.replace(pattern, symbol.length === 1 ? symbol : `\\mathrm{${symbol}}`);
    }
    return stored;
}

// The lines a node's Equations tab shows, in the node's order: each state on its own, except states nothing changes
// (`unchanged(state)`), which fold together while they come one after another with the same start value and unit.
export function foldStates(states, unchanged) {
    const lines = [];
    for (const state of states) {
        const previous = lines.at(-1);
        if (unchanged(state) && previous?.folded && previous.states[0].initialValue === state.initialValue && (previous.states[0].unit ?? '') === (state.unit ?? '')) {
            previous.states.push(state);
        } else {
            lines.push(unchanged(state) ? { folded: true, states: [state] } : { folded: false, states: [state] });
        }
    }
    return lines;
}

// Several names as one: a shared last word written once (X velocity, Y velocity → X, Y velocity), else each after the first
// in lower case unless it is an abbreviation (Roll, Pitch, Yaw → Roll, pitch, yaw).
export function foldedName(names) {
    if (names.length === 1) return names[0];
    const split = names.map((name) => String(name).trim().split(/\s+/));
    const tail = split[0].slice(1).join(' ');
    if (tail && split.every((words) => words.length === split[0].length && words.slice(1).join(' ') === tail)) {
        return `${split.map((words) => words[0]).join(', ')} ${tail}`;
    }
    return names.map((name, index) => (index && /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name)).join(', ');
}

// Several of a node's own parts on one state, made one: their LaTeX added (each bracketed when it has a sum of its own), their
// references together, and their parameters together, one that clashes with another's symbol (but is not the same) given a
// new one, written into its part's LaTeX. `terms`: [{ latex, bindings, parameters }]. Returns { latex, bindings, parameters }.
export function mergeOwnParts(terms) {
    const parameters = [];
    const bindings = [];
    const pieces = [];
    for (const term of terms) {
        const renames = new Map();
        const renamed = new Map();
        for (const parameter of term.parameters ?? []) {
            const same = parameters.find((existing) => existing.symbol === parameter.symbol);
            if (same && same.value === parameter.value && (same.unit ?? '') === (parameter.unit ?? '') && same.mode === parameter.mode) continue;
            if (!same) {
                parameters.push(structuredClone(parameter));
                continue;
            }
            let number = 2;
            while (parameters.some((existing) => existing.symbol === `${parameter.symbol}${number}`)) number += 1;
            const symbol = `${parameter.symbol}${number}`;
            renames.set(parameter.symbol, symbolLatex(symbol));
            renamed.set(parameter.symbol, symbol);
            parameters.push({ ...structuredClone(parameter), symbol, name: `${parameter.name} (${number})` });
        }
        for (const binding of term.bindings ?? []) {
            const symbol = renamed.get(binding.symbol) ?? binding.symbol;
            if (!bindings.some((existing) => existing.symbol === symbol)) bindings.push({ ...structuredClone(binding), symbol });
        }
        const latex = renameSymbols(String(term.latex ?? '').trim(), renames, scopeOf(term.bindings, term.parameters));
        if (!latex || latex === '0') continue;
        pieces.push(terms.length > 1 && /[+-]/.test(latex.replace(/^[+-]/, '')) ? `\\left(${latex}\\right)` : latex);
    }
    return { latex: pieces.length ? pieces.join('+') : '0', bindings, parameters };
}

// The other way: LaTeX a person typed in a reader's names (y_B − y_A on a relationship's card) written back in the stored
// names its bindings give (targetY − sourceY), so what is stored never changes form. Each state reference is matched however
// it is written -- y_B, y_{B}, \mathrm{y}_{\mathrm{B}} -- and a bare one only when it is the reader node's own (reader not null).
export function readerLatexToStored(latex, bindings, edge, nodes, reader, names, parameters = []) {
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const endId = (role) => (typeof edge[role] === 'object' && edge[role] !== null ? edge[role].nodeId : edge[role]);
    // Each state as the reader names it (y, y_A), and each display symbol (omega), to the name it is stored by.
    const renames = new Map();
    for (const binding of bindings ?? []) {
        if (binding.kind !== 'state' || !binding.symbol) continue;
        const nodeId = binding.nodeId ?? endId(binding.role);
        const state = nodesById.get(nodeId)?.states?.find((candidate) => Number(candidate.id) === Number(binding.stateId));
        if (!state) continue;
        const shown = nodeId === reader ? state.symbol : `${state.symbol}_${names.get(nodeId) ?? ''}`;
        if (shown !== binding.symbol) renames.set(shown, { name: binding.symbol, latex: `\\mathrm{${binding.symbol}}` });
    }
    let readable = true;
    for (const [symbol, display] of displaySymbols(parameters)) {
        const name = nameOf(display);
        if (name === null) readable = false;
        else if (name !== symbol && !renames.has(name)) renames.set(name, { name: symbol, latex: symbolLatex(symbol) });
    }
    const scope = scopeOf((bindings ?? []).filter((binding) => binding.kind !== 'state'), parameters);
    const read = readable && String(latex ?? '').trim() ? renameNames(String(latex), renames, scope) : null;
    return read ?? readerLatexToStoredTextually(latex, bindings, edge, nodes, reader, names, parameters);
}

// By spelling, for text the reader cannot read: each state reference matched however it is written -- y_B, y_{B},
// \mathrm{y}_{\mathrm{B}} -- and a bare one only when it is the reader node's own (reader not null).
function readerLatexToStoredTextually(latex, bindings, edge, nodes, reader, names, parameters) {
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const endId = (role) => (typeof edge[role] === 'object' && edge[role] !== null ? edge[role].nodeId : edge[role]);
    const stored = new Map();
    for (const binding of bindings ?? []) {
        if (binding.kind !== 'state' || !binding.symbol) continue;
        const nodeId = binding.nodeId ?? endId(binding.role);
        const state = nodesById.get(nodeId)?.states?.find((candidate) => Number(candidate.id) === Number(binding.stateId));
        if (!state) continue;
        stored.set(`${state.symbol}|${nodeId === reader ? '' : names.get(nodeId) ?? ''}`, binding.symbol);
    }
    const symbol = String.raw`(?:\\(?:mathrm|operatorname|text)\{([A-Za-z][A-Za-z0-9]*)\}|([A-Za-z]))`;
    const subscript = String.raw`(?:\{\s*(?:\\(?:mathrm|text)\{([A-Za-z0-9]+)\}|([A-Za-z0-9]+))\s*\}|([A-Za-z0-9]))`;
    const pattern = new RegExp(String.raw`(\\[A-Za-z]+(?![A-Za-z]))(?<!\\(?:mathrm|operatorname|text))|${symbol}(?:\s*_\s*${subscript})?`, 'g');
    return displaySymbolsToStoredTextually(latex, parameters).replace(pattern, (whole, command, named, letter, braced, bracedPlain, single) => {
        if (command) return whole;
        const name = named ?? letter;
        const short = braced ?? bracedPlain ?? single ?? '';
        const target = stored.get(`${name}|${short}`);
        return target ? `\\mathrm{${target}}` : whole;
    });
}

// Whether LaTeX is a sum or difference: a + or − outside every bracket, after any sign it starts with.
function isSum(latex) {
    const text = String(latex).trim().replace(/^[+-]\s*/, '');
    let depth = 0;
    for (const character of text) {
        if ('{(['.includes(character)) depth += 1;
        else if ('})]'.includes(character)) depth = Math.max(0, depth - 1);
        else if (depth === 0 && (character === '+' || character === '-')) return true;
    }
    return false;
}

// How one part of a state's equation is shown after the parts before it: the + or − that stands between them, outside the
// part, and the part's LaTeX without it. A part that is one term starting with a minus gives that minus as its sign
// (−ω(y − y_A), not + −ω(y − y_A)); a sum keeps its own signs, bracketed when the whole of it is taken away (`negated`, the
// other end of a relationship running both ways). Only what is shown: nothing stored is read differently.
export function signedPart(latex, { negated = false } = {}) {
    let body = String(latex ?? '').trim();
    let minus = negated;
    if (/^[+-]/.test(body) && !isSum(body)) {
        if (body[0] === '-') minus = !minus;
        body = body.slice(1).trim();
    }
    if (negated && minus && (isSum(body) || /^[+-]/.test(body))) body = `\\left(${body}\\right)`;
    return { sign: minus ? '−' : '+', latex: body };
}

const greekLetters = new Set(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega']);
const parameterSymbolPattern = /^[a-z][A-Za-z0-9]*$/;

// The symbols an equation uses that nothing defines and that can be made parameters as they are written (k, damping, k2, ω):
// those a parameter's symbol may be, not already one of `taken`, each once.
export function symbolsToAddAsParameters(unknownSymbols, taken = []) {
    const known = new Set(taken);
    return [...new Set(unknownSymbols ?? [])].filter((symbol) => parameterSymbolPattern.test(symbol) && !known.has(symbol));
}

// A new parameter for a symbol an equation already uses: a readable name from it (damping ratio → "Damping ratio", one letter
// → "Parameter k", a Greek letter → its name), the value 1, constant, and a Greek letter written as one (\omega).
export function parameterForSymbol(symbol) {
    const greek = greekLetters.has(symbol);
    const words = symbol.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
    const name = !greek && /^[a-z]\d*$/.test(symbol) ? `Parameter ${symbol}` : words[0].toUpperCase() + words.slice(1);
    return { name, symbol, value: 1, unit: '', mode: 'constant', ...(greek ? { displaySymbol: `\\${symbol}` } : {}) };
}
