/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with no ports whose shared parameters are used by several terms, as the quarter-car example's subsystem S2 is when it is
// exported on its own: the live input `vIn` (the chassis speed it receives) is read by all three terms, the constant `k` by two.
// Each term holds its own copy of a shared parameter (its own id, linked by sharedParameterId), and an FMU export must still offer
// one variable for each shared parameter, not one per copy. Used by tests/fmiSharedParameterExport.test.mjs (modelDescription.xml)
// and tests/engine/fmiSharedParameterExport.mjs (the FMU built, imported back and run).

const nodeId = 1;
export const stateIds = { chassis: 11, wheel: 12, wheelSpeed: 13 };
export const sharedIds = { vIn: 40, k: 41 };
export const vInStart = 0.5;
export const globalTimeStep = 0.01;

const state = (stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
const parameterBinding = (parameterId, symbol) => ({ kind: 'parameter', parameterId, symbol });
const vInCopy = (id) => ({ id, name: 'Chassis speed', symbol: 'vIn', value: vInStart, unit: 'm/s', mode: 'constant', sharedParameterId: sharedIds.vIn });
const kCopy = (id) => ({ id, name: 'Stiffness', symbol: 'k', value: 4, unit: '1/s', mode: 'constant', sharedParameterId: sharedIds.k });

function term(id, stateSymbol, stateId, latex, mathJson, bindings, parameters) {
    return { id, state: stateSymbol, expression: latex, expressionModel: { latex, bindings, output: { stateId }, mathJson }, parameters };
}

export const sharedParameterDocument = {
    format: 'konjugate', version: 1, metadata: { projectName: 'Shared parameters in several terms', units: 'SI' },
    sharedParameters: [
        { id: sharedIds.vIn, name: 'Chassis speed', symbol: 'vIn', value: vInStart, unit: 'm/s', mode: 'live', control: { minimum: 0, maximum: 2, step: 0.1 } },
        { id: sharedIds.k, name: 'Stiffness', symbol: 'k', value: 4, unit: '1/s', mode: 'constant' }
    ],
    nodes: [{
        id: nodeId, name: 'Suspension and wheel',
        numerics: { substepsPerGlobalStep: 1 },
        states: [
            { id: stateIds.chassis, name: 'Chassis position', symbol: 'zc', initialValue: 0, unit: 'm' },
            { id: stateIds.wheel, name: 'Wheel position', symbol: 'zw', initialValue: 0, unit: 'm' },
            { id: stateIds.wheelSpeed, name: 'Wheel speed', symbol: 'vw', initialValue: 0, unit: 'm/s' }
        ],
        sourceTerms: [
            // dzc/dt = vIn - 0.1 k zc
            term(101, 'zc', stateIds.chassis, '\\mathrm{vIn} - 0.1\\cdot k\\cdot \\mathrm{zc}',
                ['Add', 'vIn', ['Negate', ['Multiply', 0.1, 'k', 'zc']]],
                [state(stateIds.chassis, 'zc'), parameterBinding(201, 'vIn'), parameterBinding(202, 'k')], [vInCopy(201), kCopy(202)]),
            // dzw/dt = vw + 0.2 vIn
            term(102, 'zw', stateIds.wheel, '\\mathrm{vw} + 0.2\\cdot \\mathrm{vIn}',
                ['Add', 'vw', ['Multiply', 0.2, 'vIn']],
                [state(stateIds.wheelSpeed, 'vw'), parameterBinding(203, 'vIn')], [vInCopy(203)]),
            // dvw/dt = k (zc - zw) - vw + vIn
            term(103, 'vw', stateIds.wheelSpeed, 'k\\cdot \\left(\\mathrm{zc} - \\mathrm{zw}\\right) - \\mathrm{vw} + \\mathrm{vIn}',
                ['Add', ['Multiply', 'k', ['Add', 'zc', ['Negate', 'zw']]], ['Negate', 'vw'], 'vIn'],
                [state(stateIds.chassis, 'zc'), state(stateIds.wheel, 'zw'), state(stateIds.wheelSpeed, 'vw'), parameterBinding(204, 'k'), parameterBinding(205, 'vIn')],
                [kCopy(204), vInCopy(205)])
        ]
    }],
    edges: [],
    runConfigurations: [{ id: 900, name: 'Fixture', globalTimeStep, outputInterval: globalTimeStep, targetTime: 2 }],
    activeRunConfigurationId: 900
};
