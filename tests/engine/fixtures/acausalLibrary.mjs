/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Circuits and pipe networks built from the component library's acausal sections (assets/componentLibrary, docs/proposals/
// algebraicConstraints.md, stage 3) as the canvas places them: a node template as a node, and a two-terminal element (a bundle with a node
// of its own) as its node and its pins between the two ends given, each equation read from the template's LaTeX by the app's own reader
// (validateEquationLatex), its conditions as the card reads them, its parameters the template's unless a placement overrides them. The result is a project document the engine
// runs, marked as a file with algebraic states is (markAlgebraicStates).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateEquationLatex } from '../../../src/equationModel.mjs';
import { markAlgebraicStates } from '../../../src/algebraicStates.mjs';
import { nodeConditionFromFields } from '../../../src/conditions.mjs';
import { exampleOwnership } from '../../../scripts/exampleOwnership.mjs';

const libraryDirectory = join(import.meta.dirname, '..', '..', '..', 'assets', 'componentLibrary');
export const libraryTemplate = (id) => JSON.parse(readFileSync(join(libraryDirectory, `${id}.json`), 'utf8'));

function read(latex, bindings) {
    const result = validateEquationLatex(latex, bindings);
    if (!result.valid) throw new Error(`${latex}: ${result.errors.join(' ')}`);
    return result.mathJson;
}

const symbolsIn = (latex) => new Set(latex.match(/\\mathrm\{([A-Za-z][A-Za-z0-9]*)\}/g)?.map((text) => text.slice(8, -1)) ?? []);

export function createLibraryCircuit(title) {
    let nextId = 1;
    const allocate = () => nextId++;
    const nodes = [];
    const edges = [];

    // A node template placed as a node: `values` overrides its parameters ({ symbol: value }) and states' start values ({ symbol: start }).
    function nodeFrom(template, { name = template.name, position = [0, 0, 0], values = {}, starts = {} } = {}) {
        const id = allocate();
        const stateIds = {};
        const states = template.states.map((entry) => {
            stateIds[entry.symbol] = allocate();
            return { id: stateIds[entry.symbol], name: entry.label, symbol: entry.symbol, initialValue: starts[entry.symbol] ?? entry.initialValue ?? 0, unit: entry.unit ?? '', kind: entry.kind ?? 'rate' };
        });
        const node = {
            id, name, type: template.name, position, numerics: { substepsPerGlobalStep: 1, integration: template.numerics?.integration ?? 'explicit' },
            states, sourceTerms: [], appearance: { type: 'primitive', shape: template.shape ?? 'box', color: template.color ?? '#5d7885' }
        };
        node.sourceTerms = (template.sourceTerms ?? []).map((term) => {
            const parameters = (term.parameters ?? []).map((parameter) => ({ id: allocate(), name: parameter.name, symbol: parameter.symbol, value: values[parameter.symbol] ?? parameter.value, unit: parameter.unit ?? '', mode: 'constant' }));
            const used = symbolsIn(term.expression);
            const bindings = [
                ...states.filter((entry) => used.has(entry.symbol)).map((entry) => ({ kind: 'state', nodeId: id, stateId: entry.id, symbol: entry.symbol })),
                ...parameters.map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol })),
                ...(/(^|[^a-zA-Z\\])t([^a-zA-Z]|$)/.test(term.expression) ? [{ kind: 'time', symbol: 't' }] : [])
            ];
            return { id: allocate(), state: term.state, expression: term.expression,
                expressionModel: { latex: term.expression, bindings, output: { stateId: stateIds[term.state] }, mathJson: read(term.expression, bindings) },
                ...(parameters.length ? { parameters } : {}) };
        });
        // Its conditions, each reading its node's states, its own parameters and the time, as the canvas places them (src/conditions.mjs).
        const conditions = (template.conditions ?? []).map((condition) => {
            const parameters = (condition.parameters ?? []).map((parameter) => ({ id: allocate(), name: parameter.name, symbol: parameter.symbol, value: values[parameter.symbol] ?? parameter.value, unit: parameter.unit ?? '', mode: 'constant' }));
            return nodeConditionFromFields(node, { id: allocate(), parameters }, { name: condition.name, left: condition.left, right: condition.right });
        });
        if (conditions.length) node.conditions = conditions;
        nodes.push(node);
        return { id, stateIds, node };
    }

    return {
        node(templateId, options) {
            return nodeFrom(libraryTemplate(templateId), options);
        },
        // A two-terminal element between `p` and `n` (placed nodes): its node, then its pins, as the canvas places it in one step.
        element(templateId, p, n, options = {}) {
            const template = libraryTemplate(templateId);
            const position = options.position ?? p.node.position.map((value, index) => (value + n.node.position[index]) / 2);
            const element = nodeFrom(template.node, { name: options.name ?? template.node.name, position, values: options.values, starts: options.starts });
            const ends = { [template.endpoints[0].id]: p, [template.endpoints[1].id]: n, [template.node.id]: element };
            for (const pin of template.edges) {
                const source = ends[pin.from];
                const target = ends[pin.to];
                const sourceSymbol = [pin.ports.source].flat()[0];
                const capital = (symbol) => `${symbol.charAt(0).toUpperCase()}${symbol.slice(1)}`;
                const bindings = [
                    { kind: 'state', role: 'source', nodeId: source.id, stateId: source.stateIds[sourceSymbol], symbol: `source${capital(sourceSymbol)}` }
                ];
                edges.push({
                    id: allocate(), name: `${element.node.name} ${pin.name.charAt(0).toLowerCase()}${pin.name.slice(1)}`,
                    source: { nodeId: source.id, stateId: source.stateIds[sourceSymbol] }, target: { nodeId: target.id, stateId: target.stateIds[pin.output.state] },
                    directionality: 'directed', enabled: true, equation: pin.latex,
                    equationModel: { latex: pin.latex, output: { role: 'target', stateId: target.stateIds[pin.output.state] }, bindings, mathJson: read(pin.latex, bindings) },
                    parameters: [], appearance: { color: template.color ?? '#9c83c4', offset: 0 }
                });
            }
            return element;
        },
        document({ runConfiguration = { name: 'Run', globalTimeStep: 0.001, outputInterval: 0.01 } } = {}) {
            const document = {
                format: 'konjugate', version: 1, ownership: exampleOwnership(title), metadata: { units: 'SI' },
                runConfigurations: [{ id: allocate(), ...runConfiguration }], nodes, edges
            };
            document.activeRunConfigurationId = document.runConfigurations[0].id;
            return markAlgebraicStates(document);
        }
    };
}
