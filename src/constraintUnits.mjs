/* Copyright © 2026 Zenin Easa Panthakkalakath */

// constraintUnitsDiffer (docs/proposals/algebraicConstraints.md, Structural analysis): an algebraic state's equation is the sum of its parts,
// so its parts must be in one unit, the residual's (a junction's voltage carries a balance of currents, in amperes). The engine checks no
// units, so the app works each part's dimensions out from its equation and the units of what it reads (src/units.mjs) and says where two
// differ, as a warning in the model check. A part whose dimensions cannot be worked out (a program, a unit the catalogue does not know, a
// power of a dimensioned value by a symbol) is left out: only parts known to differ are said. A condition's two sides (Conditions and found
// states) are checked alike, as conditionUnitsDiffer.

import { t } from './i18n.mjs';
import { parseUnit, quantityName } from './units.mjs';
import { sourceTermStateId, termsReachingStates } from './ratesAndUpdates.mjs';
import { isAlgebraicState } from './algebraicStates.mjs';
import { conditionsOf, hasConditions } from './conditions.mjs';

const any = 'any';
const dimensionless = () => parseUnit('').dimensions;
const same = (a, b) => a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 1e-12);
const dimensionlessFunctions = new Set(['Exp', 'Ln', 'Log', 'Sin', 'Cos', 'Tan', 'Sec', 'Csc', 'Cot', 'Sinh', 'Cosh', 'Tanh', 'Arcsin', 'Arccos', 'Arctan',
    'Arsinh', 'Arcosh', 'Artanh', 'Erf', 'Sign']);

// The dimensions of a MathJSON expression (an array of SI exponents), `any` for a number alone (it takes the unit it is added to), or null
// when they cannot be worked out. `unitOf(symbol)` gives a symbol's dimensions, or null.
export function expressionDimensions(expression, unitOf) {
    if (typeof expression === 'number') return any;
    if (typeof expression === 'string') {
        if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(expression) || expression === 'Pi' || expression === 'ExponentialE') return any;
        return unitOf(expression);
    }
    if (!Array.isArray(expression) || !expression.length) return null;
    const [operation, ...args] = expression;
    const each = () => args.map((argument) => expressionDimensions(argument, unitOf));
    const alike = (list) => {
        let found = any;
        for (const item of list) {
            if (item === null) return null;
            if (item === any) continue;
            if (found === any) found = item;
            else if (!same(found, item)) return null;
        }
        return found;
    };
    const asNumber = (item) => (item === any ? dimensionless() : item);
    switch (operation) {
        case 'Add': case 'Subtract': case 'Max': case 'Min': return alike(each());
        case 'Negate': case 'Abs': case 'Floor': case 'Ceil': return expressionDimensions(args[0], unitOf);
        case 'Multiply': {
            const list = each();
            if (list.some((item) => item === null)) return null;
            if (list.every((item) => item === any)) return any;
            return list.map(asNumber).reduce((total, item) => total.map((value, index) => value + item[index]));
        }
        case 'Divide': {
            const [top, bottom] = each();
            if (top === null || bottom === null) return null;
            if (top === any && bottom === any) return any;
            return asNumber(top).map((value, index) => value - asNumber(bottom)[index]);
        }
        case 'Power': case 'Sqrt': {
            const base = expressionDimensions(args[0], unitOf);
            if (base === null) return null;
            if (base === any) return any;
            const exponent = operation === 'Sqrt' ? 0.5 : (typeof args[1] === 'number' ? args[1] : Number(args[1]));
            if (base.every((value) => value === 0)) return base;
            return Number.isFinite(exponent) ? base.map((value) => value * exponent) : null;
        }
        case 'Which': return alike(args.filter((_, index) => index % 2 === 1).map((argument) => expressionDimensions(argument, unitOf)));
        default: return dimensionlessFunctions.has(operation) ? dimensionless() : null;
    }
}

// A quantity in words with its article ("a current"), as units.cannotConvert says it.
const quantityWords = (dimensions) => {
    const kind = quantityName(dimensions);
    return kind ? t(`units.kind.${kind.replace(/ (\w)/g, (match, letter) => letter.toUpperCase())}`) : t('units.kind.other');
};

// The dimensions a term's own symbols have: its bindings (a state's unit, a parameter's, the time in seconds).
function symbolUnits(model, bindings, parameters, sharedById) {
    const parameterById = new Map((parameters ?? []).map((parameter) => [parameter.id, parameter]));
    const units = new Map();
    for (const binding of bindings ?? []) {
        if (!binding?.symbol) continue;
        let unit = null;
        if (binding.kind === 'state') unit = model.stateUnit(binding.stateId);
        else if (binding.kind === 'parameter') {
            const parameter = parameterById.get(binding.parameterId) ?? sharedById.get(binding.parameterId);
            const shared = parameter?.sharedParameterId != null ? sharedById.get(parameter.sharedParameterId) : null;
            unit = (shared ?? parameter)?.unit ?? null;
        } else if (binding.kind === 'time') unit = 's';
        // A bare C is degrees Celsius, as everywhere (src/units.mjs): a charge is written in coulombs (or A·s), so one written C is said to differ.
        const parsed = unit === null || unit === undefined ? null : parseUnit(unit);
        units.set(binding.symbol, parsed ? parsed.dimensions : null);
    }
    return (symbol) => (units.has(symbol) ? units.get(symbol) : null);
}

// The model check's findings for parts of one algebraic state's equation, or a condition's two sides, in different units: [{ code, severity, message, location }].
export function constraintUnitIssues(document) {
    const nodes = document?.nodes ?? [];
    const edges = (document?.edges ?? []).filter((edge) => edge.sentinel === undefined);
    if (!nodes.some((node) => (node.states ?? []).some(isAlgebraicState) || hasConditions(node)) && !edges.some(hasConditions)) return [];
    const stateUnits = new Map();
    for (const node of nodes) for (const state of node.states ?? []) stateUnits.set(Number(state.id), state.unit ?? '');
    const model = { stateUnit: (id) => (stateUnits.has(Number(id)) ? stateUnits.get(Number(id)) : null) };
    const sharedById = new Map((document.sharedParameters ?? []).map((parameter) => [parameter.id, parameter]));
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const edgesById = new Map(edges.map((edge) => [edge.id, edge]));
    const reaching = termsReachingStates(nodes, edges);
    const issues = [];
    for (const node of nodes) {
        for (const state of node.states ?? []) {
            if (!isAlgebraicState(state)) continue;
            let first = null;
            for (const term of reaching.get(Number(state.id)) ?? []) {
                let expression;
                let units;
                let part;
                if (term.type === 'sourceTerm') {
                    const owner = nodesById.get(term.nodeId);
                    const source = (owner?.sourceTerms ?? []).find((item) => item.id === term.termId);
                    if (!source || source.implementation || sourceTermStateId(owner, source) !== state.id) continue;
                    expression = source.expressionModel?.mathJson;
                    units = symbolUnits(model, source.expressionModel?.bindings, source.parameters, sharedById);
                    part = t('engine.part.ownPart', { node: owner.name });
                } else if (term.type === 'relationship' && !term.programOutput && term.outputIndex === undefined) {
                    const edge = edgesById.get(term.edgeId);
                    if (!edge || edge.implementation) continue;
                    expression = edge.equationModel?.mathJson;
                    units = symbolUnits(model, edge.equationModel?.bindings, edge.parameters, sharedById);
                    part = t('engine.part.relationship', { name: edge.name ?? String(edge.id) });
                } else continue;
                if (expression === undefined) continue;
                const dimensions = expressionDimensions(expression, units);
                if (dimensions === null || dimensions === any) continue;
                if (!first) {
                    first = { dimensions, part };
                    continue;
                }
                if (same(first.dimensions, dimensions)) continue;
                const values = {
                    node: node.name, state: state.name ?? state.symbol, first: first.part, second: part,
                    firstQuantity: quantityWords(first.dimensions), secondQuantity: quantityWords(dimensions)
                };
                issues.push({
                    code: 'constraintUnitsDiffer', severity: 'warning', message: t('canvas.validation.constraintUnitsDiffer', values),
                    location: { kind: 'node', entityId: String(node.id), field: 'states' }
                });
                break;
            }
        }
    }
    // A condition's two sides, left = right, in one unit.
    const sidesDiffer = (owner, condition, parameters, location) => {
        const units = symbolUnits(model, condition.bindings, parameters, sharedById);
        const left = expressionDimensions(condition.left?.mathJson, units);
        const right = expressionDimensions(condition.right?.mathJson, units);
        if (left === null || right === null || left === any || right === any || same(left, right)) return;
        issues.push({
            code: 'conditionUnitsDiffer', severity: 'warning',
            message: t('canvas.validation.conditionUnitsDiffer', { owner, condition: condition.name ?? '', leftQuantity: quantityWords(left), rightQuantity: quantityWords(right) }),
            location
        });
    };
    for (const node of nodes) {
        for (const condition of conditionsOf(node)) sidesDiffer(node.name, condition, condition.parameters, { kind: 'node', entityId: String(node.id), field: 'conditions' });
    }
    for (const edge of edges) {
        for (const condition of conditionsOf(edge)) sidesDiffer(edge.name ?? String(edge.id), condition, edge.parameters, { kind: 'edge', entityId: String(edge.id), field: 'conditions' });
    }
    return issues;
}
