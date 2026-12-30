/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A small builder for the index reduction examples (scripts/generateIndexReductionExamples.mjs): nodes with states and their own parts,
// relationships with a part or only holding, conditions on nodes and relationships, written as the app writes them. Equations are given as
// LaTeX and read by the app's own reader, so the file holds what the canvas would write; ids are handed out in order, so building a model
// again gives the same file.

import { validateEquationLatex } from '../src/equationModel.mjs';
import { markAlgebraicStates } from '../src/algebraicStates.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

export function read(latex, bindings) {
    const result = validateEquationLatex(latex, bindings);
    if (!result.valid) throw new Error(`${latex}: ${result.errors.join(' ')}`);
    return result.mathJson;
}

// The LaTeX of a symbol as the app writes it: one letter as it is, a longer name upright.
export const symbolLatex = (symbol) => (symbol.length === 1 ? symbol : `\\mathrm{${symbol}}`);

export function createExample(title) {
    let nextId = 1;
    const allocate = () => nextId++;
    const nodes = [];
    const edges = [];

    // `uses`: symbol -> { state: [node, stateSymbol] } | { parameter: { name, value, unit, displaySymbol? } } | { time: true }. A relationship's
    // state bindings say their role (source or target) from the node they read.
    function bindingsOf(uses, ends) {
        const bindings = [];
        const parameters = [];
        for (const [symbol, use] of Object.entries(uses)) {
            if (use.time) {
                bindings.push({ kind: 'time', symbol });
            } else if (use.parameter) {
                const { name, value, unit, displaySymbol, mode = 'constant', ...rest } = use.parameter;
                const id = allocate();
                parameters.push({ id, name, symbol, ...(displaySymbol ? { displaySymbol } : {}), value, unit, mode, ...rest });
                bindings.push({ kind: 'parameter', parameterId: id, symbol });
            } else {
                const [node, stateSymbol] = use.state;
                const role = ends ? (ends.source === node ? 'source' : 'target') : undefined;
                bindings.push({ kind: 'state', ...(role ? { role } : {}), nodeId: node.id, stateId: node.stateId(stateSymbol), symbol });
            }
        }
        return { bindings, parameters };
    }

    const example = {
        allocate,
        // states: [{ symbol, name, initialValue, unit, kind?, startsNear?, absoluteTolerance? }] in the order the card lists them.
        node(name, { type, description, position = [0, 0, 0], shape = 'sphere', color = '#5d7885', states, integration }) {
            const id = allocate();
            const ids = {};
            const document = {
                id, name, ...(type ? { type } : {}), enabled: true,
                numerics: { substepsPerGlobalStep: 1, ...(integration ? { integration } : {}) }, position,
                ...(description ? { description } : {}),
                states: states.map((state) => {
                    ids[state.symbol] = allocate();
                    return {
                        id: ids[state.symbol], name: state.name, symbol: state.symbol, initialValue: state.initialValue, unit: state.unit, kind: state.kind ?? 'rate',
                        ...(state.startsNear ? { initialValueFixed: false } : {}),
                        ...(state.absoluteTolerance ? { numerics: { absoluteTolerance: state.absoluteTolerance } } : {})
                    };
                }),
                sourceTerms: [],
                appearance: { type: 'primitive', shape, color }
            };
            nodes.push(document);
            return { id, document, stateId: (symbol) => { if (!(symbol in ids)) throw new Error(`${name} has no ${symbol}`); return ids[symbol]; } };
        },
        // A node's own part into `state`.
        term(node, state, latex, uses) {
            const { bindings, parameters } = bindingsOf(uses);
            node.document.sourceTerms.push({ id: allocate(), state, expression: latex, expressionModel: { latex, bindings, output: { stateId: node.stateId(state) }, mathJson: read(latex, bindings) }, parameters });
        },
        // A relationship from `source` to `target` adding `latex` to the target's `state` (two-way: subtracted from the source's
        // `sourceState` too). With no latex it only holds (its conditions added by condition()).
        edge(name, source, target, { state, sourceState, latex = '', uses = {}, twoWay = false, description, color = '#70cfc7' }) {
            const ends = { source, target };
            const { bindings, parameters } = bindingsOf(uses, ends);
            const outputState = state ?? sourceState;
            const document = {
                id: allocate(), name, ...(description ? { description } : {}),
                source: { nodeId: source.id, stateId: source.stateId(sourceState ?? Object.keys(uses).map((key) => uses[key]).find((use) => use.state?.[0] === source)?.state[1] ?? source.document.states[0].symbol) },
                target: { nodeId: target.id, stateId: target.stateId(outputState ?? target.document.states[0].symbol) },
                directionality: twoWay ? 'bidirectional' : 'directed', enabled: true, equation: latex,
                ...(latex ? { equationModel: { latex, output: { role: 'target', stateId: target.stateId(state) }, bindings, mathJson: read(latex, bindings) } } : {}),
                parameters,
                appearance: { color, offset: 0 }
            };
            edges.push(document);
            return { id: document.id, document, ends };
        },
        // A condition, left = right, on a node (its own states, its parameters, t) or a relationship (its ends' states, its parameters, t).
        condition(owner, name, left, right, uses) {
            const { bindings, parameters } = bindingsOf(uses, owner.ends);
            const condition = { id: allocate(), name, left: { latex: left, mathJson: read(left, bindings) }, right: { latex: right, mathJson: read(right, bindings) }, bindings };
            if (owner.ends) owner.document.parameters.push(...parameters);
            else if (parameters.length) condition.parameters = parameters;
            (owner.document.conditions ??= []).push(condition);
            return condition;
        },
        document({ runConfigurations, active = 0 }) {
            const configurations = runConfigurations.map((configuration) => ({ id: allocate(), ...configuration }));
            return markAlgebraicStates({
                format: 'konjugate', version: 1, ownership: exampleOwnership(title), metadata: { units: 'SI' },
                runConfigurations: configurations, activeRunConfigurationId: configurations[active].id,
                nodes, edges
            });
        }
    };
    return example;
}

export const state = (node, symbol) => ({ state: [node, symbol] });
export const parameter = (name, value, unit, extra = {}) => ({ parameter: { name, value, unit, ...extra } });
export const time = { time: true };
