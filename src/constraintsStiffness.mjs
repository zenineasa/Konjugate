/* Copyright © 2026 Zenin Easa Panthakkalakath */

// `constraintsMakeStiff` (docs/proposals/algebraicConstraints.md, Entry points and Stability): before a run, when an explicit method's
// steps are limited by what a model's algebraic states leave. The engine's stability pass already judges the dynamics the constraints leave
// (the reduced Jacobian, stage 2), and says the model is stiff, or unstable at its step, naming the state that moves fastest. Where the
// model has algebraic states, its method is not Stiff, and that state is one the constraints meet (a Rate state an algebraic state's
// equation reads, or whose equation reads one), the app says it in the constraints' words, naming those states, and offers Use Stiff.
// The engine's finding is replaced, not repeated. A model whose fastest state the constraints do not meet keeps the engine's finding, and
// so does one whose fastest state cannot be told: the engine names it by its symbol only, which the library's elements share (every
// capacitor's voltageAcross, every inductor's current), so it counts as met only where every Rate state with that symbol is met, and
// a finding naming no state is kept as it is.

import { t } from './i18n.mjs';
import { conditionsOf, conditionStateReads, isInstantState } from './conditions.mjs';

// The engine's findings this speaks for: stiff (Adaptive, or fixed steps), or unstable at its fixed step where a smaller one would hold it.
// A model that grows whatever the step is not a matter of method, and keeps its own finding.
const stiffFindings = new Map([['numericsStiffModel', new Set(['adaptive', 'fixed'])], ['numericsPotentiallyUnstable', new Set(['fixed', 'fixedSteps'])]]);
// The names the Run dialog gives the explicit methods, as the engine's findings give them (`method`).
const methodKeys = new Set(['adaptive', 'dormandPrince54Fixed', 'tsit5Fixed', 'rungeKutta4']);

// An issue's arguments ([{ name, text | number }], as the engine gives them) by name: the first of each.
const argumentsByName = (list) => {
    const byName = {};
    for (const argument of Array.isArray(list) ? list : []) if (argument?.name && !(argument.name in byName)) byName[argument.name] = argument.text ?? argument.number;
    return byName;
};

const enabled = (entity) => entity && entity.enabled !== false && entity.deleted !== true;

// Each part of the model: the states it writes and the states it reads.
function partsOf(document) {
    const parts = [];
    const nodes = (document?.nodes ?? []).filter(enabled);
    const nodeIds = new Set(nodes.map((node) => node.id));
    const read = (model) => (model?.bindings ?? []).filter((binding) => binding.kind === 'state').map((binding) => Number(binding.stateId));
    for (const node of nodes) {
        for (const term of node.sourceTerms ?? []) {
            const state = (node.states ?? []).find((candidate) => candidate.symbol === term.state) ?? null;
            if (state) parts.push({ writes: [Number(state.id)], reads: read(term.expressionModel) });
        }
        // A condition writes no state; whatever it reads is met by the constraints.
        for (const condition of conditionsOf(node)) parts.push({ writes: [], reads: conditionStateReads(condition), condition: true });
    }
    for (const edge of document?.edges ?? []) {
        if (!enabled(edge) || edge.sentinel !== undefined || !nodeIds.has(edge.source?.nodeId) || !nodeIds.has(edge.target?.nodeId)) continue;
        const models = [edge.equationModel, ...(edge.equations ?? []).map((entry) => entry.equationModel)].filter(Boolean);
        for (const model of models) {
            const role = model.output?.role ?? 'target';
            const writes = [Number(model.output?.stateId ?? edge[role]?.stateId)];
            if (edge.directionality === 'bidirectional') writes.push(Number((role === 'target' ? edge.source : edge.target)?.stateId));
            parts.push({ writes: writes.filter(Number.isFinite), reads: read(model) });
        }
        for (const condition of conditionsOf(edge)) parts.push({ writes: [], reads: conditionStateReads(condition), condition: true });
    }
    return parts;
}

// Every Rate state of the model's enabled nodes: [{ id, symbol }].
const rateStates = (document) => (document?.nodes ?? []).filter(enabled).flatMap((node) => (node.states ?? [])
    .filter((state) => !isInstantState(state) && (state.kind ?? 'rate') === 'rate').map((state) => ({ id: Number(state.id), symbol: state.symbol })));

// The Rate states the model's balances, found states and conditions meet: [{ node, state, symbol }], in the model's order.
export function statesMeetingConstraints(document) {
    const nodes = (document?.nodes ?? []).filter(enabled);
    const algebraic = new Set();
    const rate = new Map();
    for (const node of nodes) for (const state of node.states ?? []) {
        if (isInstantState(state)) algebraic.add(Number(state.id));
        else if ((state.kind ?? 'rate') === 'rate') rate.set(Number(state.id), { id: Number(state.id), node: node.name, state: state.name ?? state.symbol, symbol: state.symbol });
    }
    const parts = partsOf(document);
    if (!algebraic.size && !parts.some((part) => part.condition)) return [];
    const meeting = new Set();
    for (const part of parts) {
        if (part.condition) part.reads.forEach((id) => { if (rate.has(id)) meeting.add(id); });
        const writesAlgebraic = part.writes.some((id) => algebraic.has(id));
        const readsAlgebraic = part.reads.some((id) => algebraic.has(id));
        if (writesAlgebraic) part.reads.forEach((id) => { if (rate.has(id)) meeting.add(id); });
        if (readsAlgebraic || writesAlgebraic) part.writes.forEach((id) => { if (rate.has(id)) meeting.add(id); });
    }
    return [...rate.keys()].filter((id) => meeting.has(id)).map((id) => rate.get(id));
}

// The engine's issues with its stiffness findings said as `constraintsMakeStiff` where the constraints make the model stiff.
// `stiff`: whether the active run configuration's method is Stiff (then nothing is said: the engine says nothing of the kind either).
export function withConstraintStiffness(document, issues, { stiff = false } = {}) {
    if (stiff || !(issues ?? []).length) return issues ?? [];
    const meeting = statesMeetingConstraints(document);
    if (!meeting.length) return issues;
    let said = false;
    return issues.flatMap((issue) => {
        const variants = stiffFindings.get(issue.code);
        const argumentsOf = argumentsByName(issue.arguments);
        if (!variants || !variants.has(argumentsOf.variant) || issue.location?.kind === 'node') return [issue];
        const symbol = String(argumentsOf.named) === 'true' ? argumentsOf.symbol ?? '' : '';
        if (!symbol) return [issue];
        const withSymbol = rateStates(document).filter((entry) => entry.symbol === symbol);
        if (!withSymbol.length || withSymbol.some((entry) => !meeting.some((met) => met.id === entry.id))) return [issue];
        if (said) return [];
        said = true;
        // The engine names the fastest state by its symbol: named here only where one of the states met has it.
        const fastest = withSymbol.length === 1 ? meeting.find((entry) => entry.id === withSymbol[0].id) : null;
        const shown = meeting.slice(0, 3).map((entry) => t('canvas.validation.constraintsMakeStiffState', entry));
        const method = argumentsOf.method && methodKeys.has(argumentsOf.method) ? argumentsOf.method : 'adaptive';
        return [{
            code: 'constraintsMakeStiff',
            severity: 'warning',
            message: t('canvas.validation.constraintsMakeStiff', { states: shown.join(', '), more: Math.max(0, meeting.length - shown.length), method,
                fastest: fastest ? t('canvas.validation.constraintsMakeStiffState', fastest) : '', named: fastest ? 'true' : 'false' }),
            // Where the engine's finding was: the run configuration, whose method it is.
            location: { ...issue.location }
        }];
    });
}
