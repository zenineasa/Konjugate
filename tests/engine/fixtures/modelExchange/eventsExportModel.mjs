/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model for the Model Exchange export's events (tests/engine/fmiModelExchangeExportEvents.mjs): a clock x' = 1 from 0 and a global step of
// 0.25 s, with
//   - atStep += 1 when x ↗ 0.5, a crossing on a global step's end, and seen, an Update reading atStep (the engine applies the reset first);
//   - offStep += 1 when x ↗ 0.6, a crossing between steps;
//   - gate, an Update jumping from 0 to 2 once x > 0.3, with gateCrossed += 1 when gate ↗ 1 (a jump: never) and gateLevelled += 1 when
//     gate > 1 (once);
//   - two inputs (live parameters): inputCrossed += 1 when p ↗ 1 (a host's jump of p: never), inputLevel += 1 when q ≥ 1;
//   - above += 1 when x > 0.9 (a strict level, for an indicator exactly on zero);
//   - stamp, an Update set to the time t (the run's start time at its start).

const stateBinding = (stateId, symbol) => ({ kind: 'state', nodeId: 1, stateId, symbol });
const timeBinding = { kind: 'time', symbol: 't' };
const term = (id, state, stateId, mathJson, bindings) => ({ id, state, expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters: [] });
const reset = (id, state, stateId, when, value, bindings, parameters = []) => ({ id, state, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings, parameters });
const live = (id, symbol) => ({ id, name: symbol, symbol, value: 0, unit: '', mode: 'live' });
const counter = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'rate' });
const count = (id, state, stateId, when, bindings, parameters) => reset(id, state, stateId, when, ['Add', state, 1], [...bindings, stateBinding(stateId, state)], parameters);

export const eventsStateIds = { x: 2, atStep: 3, offStep: 4, gate: 5, gateCrossed: 6, gateLevelled: 7, inputCrossed: 8, inputLevel: 9, stamp: 10, seen: 11, above: 12 };

export function eventsDocument({ globalTimeStep = 0.25, targetTime = 1, xStart = 0 } = {}) {
    const x = stateBinding(2, 'x');
    return {
        format: 'konjugate', version: 1, requires: ['resets', 'resetCrossings'], metadata: { projectName: 'Events', units: 'SI' },
        nodes: [{
            id: 1, name: 'Events', updates: 'settle', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' },
            states: [
                { id: 2, name: 'X', symbol: 'x', initialValue: xStart, unit: '', kind: 'rate' },
                counter(3, 'At step', 'atStep'), counter(4, 'Off step', 'offStep'),
                { id: 5, name: 'Gate', symbol: 'gate', initialValue: 0, unit: '', kind: 'update' },
                counter(6, 'Gate crossed', 'gateCrossed'), counter(7, 'Gate levelled', 'gateLevelled'),
                counter(8, 'Input crossed', 'inputCrossed'), counter(9, 'Input level', 'inputLevel'),
                { id: 10, name: 'Stamp', symbol: 'stamp', initialValue: 0, unit: '', kind: 'update' },
                { id: 11, name: 'Seen', symbol: 'seen', initialValue: 0, unit: '', kind: 'update' },
                counter(12, 'Above', 'above')
            ],
            sourceTerms: [
                term(20, 'x', 2, 1, []),
                term(21, 'gate', 5, ['Which', ['Greater', 'x', 0.3], 2, 'True', 0], [x]),
                term(22, 'stamp', 10, 't', [timeBinding]),
                term(23, 'seen', 11, 'atStep', [stateBinding(3, 'atStep')])
            ],
            resets: [
                count(30, 'atStep', 3, ['RisesThrough', 'x', 0.5], [x]),
                count(31, 'offStep', 4, ['RisesThrough', 'x', 0.6], [x]),
                count(32, 'gateCrossed', 6, ['RisesThrough', 'gate', 1], [stateBinding(5, 'gate')]),
                count(33, 'gateLevelled', 7, ['Greater', 'gate', 1], [stateBinding(5, 'gate')]),
                count(34, 'inputCrossed', 8, ['RisesThrough', 'p', 1], [{ kind: 'parameter', parameterId: 40, symbol: 'p' }], [live(40, 'p')]),
                count(35, 'inputLevel', 9, ['GreaterEqual', 'q', 1], [{ kind: 'parameter', parameterId: 41, symbol: 'q' }], [live(41, 'q')]),
                count(36, 'above', 12, ['Greater', 'x', 0.9], [x])
            ]
        }],
        edges: [],
        runConfigurations: [{ id: 900, name: 'Events', globalTimeStep, outputInterval: globalTimeStep, targetTime, method: 'rungeKutta4' }], activeRunConfigurationId: 900
    };
}
