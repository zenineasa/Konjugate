/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models for index reduction's checks (tests/engine/indexReduction.mjs): a Cartesian pendulum beside the same pendulum in its angle.

export const appearance = { type: 'primitive', shape: 'sphere', color: '#2f6970' };

// A node's own part into the state `symbol` (id `stateId`); its parameters both bound and held, as the file keeps them.
export function term(id, symbol, stateId, latex, mathJson, bindings, parameters = []) {
    const all = [...bindings, ...parameters.map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol }))];
    return { id, state: symbol, expression: latex, expressionModel: { latex, output: { stateId }, bindings: all, mathJson }, parameters };
}
const parameter = (id, name, symbol, value, unit) => ({ id, name, symbol, value, unit, mode: 'constant' });

// A pendulum in Cartesian coordinates (node Bob) beside the same pendulum in its angle (node Angle), started horizontal at rest. `startsNear`:
// true marks its speeds starts near, 'positions' its positions, an array of symbols ('x', 'vy', ...) those states.
export function pendulum({ length = 1, gravity = 9.81, start = {}, startsNear = false, reset = null } = {}) {
    const s = { x: 11, y: 12, vx: 13, vy: 14, lambda: 15 };
    const bindings = [
        { kind: 'state', stateId: s.x, symbol: 'x' }, { kind: 'state', stateId: s.y, symbol: 'y' },
        { kind: 'state', stateId: s.vx, symbol: 'vx' }, { kind: 'state', stateId: s.vy, symbol: 'vy' },
        { kind: 'state', stateId: s.lambda, symbol: 'lambda' }
    ];
    const rate = (id, name, symbol, value, unit) => ({ id, name, symbol, initialValue: value, unit, kind: 'rate',
        ...((startsNear === true && (symbol === 'vx' || symbol === 'vy')) || (startsNear === 'positions' && (symbol === 'x' || symbol === 'y'))
            || (Array.isArray(startsNear) && startsNear.includes(symbol))
            ? { initialValueFixed: false } : {}) });
    const bob = {
        id: 1, name: 'Bob', position: [0, 0, 0], appearance,
        states: [rate(s.x, 'X position', 'x', start.x ?? length, 'm'), rate(s.y, 'Y position', 'y', start.y ?? 0, 'm'),
            rate(s.vx, 'X velocity', 'vx', start.vx ?? 0, 'm/s'), rate(s.vy, 'Y velocity', 'vy', start.vy ?? 0, 'm/s'),
            { id: s.lambda, name: 'Tension', symbol: 'lambda', initialValue: 0, unit: '1/s^2', kind: 'found' }],
        sourceTerms: [
            term(31, 'x', s.x, 'vx', 'vx', bindings), term(32, 'y', s.y, 'vy', 'vy', bindings),
            term(33, 'vx', s.vx, '-\\lambda x', ['Negate', ['Multiply', 'lambda', 'x']], bindings),
            term(34, 'vy', s.vy, '-g-\\lambda y', ['Add', ['Negate', 'g'], ['Negate', ['Multiply', 'lambda', 'y']]], bindings,
                [parameter(21, 'Gravity', 'g', gravity, 'm/s^2')])
        ],
        conditions: [{ id: 41, name: 'rod', left: { latex: 'x^2+y^2', mathJson: ['Add', ['Power', 'x', 2], ['Power', 'y', 2]] },
            right: { latex: 'length^2', mathJson: ['Power', 'length', 2] },
            bindings: [{ kind: 'state', stateId: s.x, symbol: 'x' }, { kind: 'state', stateId: s.y, symbol: 'y' }, { kind: 'parameter', parameterId: 22, symbol: 'length' }],
            parameters: [parameter(22, 'Length', 'length', length, 'm')] }],
        ...(reset ? { resets: [reset(s)] } : {})
    };
    const angleBindings = [{ kind: 'state', stateId: 51, symbol: 'theta' }, { kind: 'state', stateId: 52, symbol: 'omega' }];
    const angle = {
        id: 2, name: 'Angle', position: [3, 0, 0], appearance,
        states: [{ id: 51, name: 'Angle', symbol: 'theta', initialValue: Math.PI / 2, unit: 'rad', kind: 'rate' },
            { id: 52, name: 'Angular velocity', symbol: 'omega', initialValue: 0, unit: 'rad/s', kind: 'rate' }],
        sourceTerms: [term(71, 'theta', 51, '\\omega', 'omega', angleBindings),
            term(72, 'omega', 52, '-\\frac{g}{L}\\sin\\theta', ['Negate', ['Divide', ['Multiply', 'g', ['Sin', 'theta']], 'length']], angleBindings,
                [parameter(61, 'Gravity', 'g', gravity, 'm/s^2'), parameter(62, 'Length', 'length', length, 'm')])]
    };
    return { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates'], nodes: [bob, angle], edges: [] };
}

// A second Cartesian pendulum (node `name`, every id of Bob's moved by `offset`) added to `document`, started at `start`, the states named in
// `startsNear` marked so.
export function withSecondBob(document, { offset = 100, name = 'Second bob', start = {}, startsNear = [] } = {}) {
    const second = JSON.parse(JSON.stringify(pendulum({ start, startsNear }).nodes[0]));
    const shift = (value) => value + offset;
    second.id = 3;
    second.name = name;
    second.position = [0, 3, 0];
    for (const state of second.states) state.id = shift(state.id);
    const moveBindings = (bindings) => { for (const binding of bindings) { if (binding.stateId) binding.stateId = shift(binding.stateId); if (binding.parameterId) binding.parameterId = shift(binding.parameterId); } };
    for (const term of second.sourceTerms) {
        term.id = shift(term.id);
        term.expressionModel.output.stateId = shift(term.expressionModel.output.stateId);
        moveBindings(term.expressionModel.bindings);
        for (const parameter of term.parameters) parameter.id = shift(parameter.id);
    }
    for (const condition of second.conditions) {
        condition.id = shift(condition.id);
        moveBindings(condition.bindings);
        for (const parameter of condition.parameters) parameter.id = shift(parameter.id);
    }
    document.nodes.push(second);
    return document;
}

