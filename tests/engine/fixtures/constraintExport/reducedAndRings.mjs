/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models for tests/engine/constraintExport.mjs's stage 6 and 7 sections (docs/proposals/algebraicConstraints.md, Settled Updates solved by
// Newton; Higher index: refuse first, then reduce): the reduced pendulum with a run, a node solving its rings of Updates at once, and the
// rings code export refuses.

import { packRelationshipArrays, storeAsRelationshipArray } from '../../../../src/relationshipArrays.mjs';
import { pendulum, withSecondBob } from '../reducedModels.mjs';

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
const term = (id, symbol, stateId, mathJson, bindings) => ({ id, state: symbol, expression: symbol, expressionModel: { latex: symbol, output: { stateId }, bindings, mathJson }, parameters: [] });
const update = (id, name, symbol, initialValue = 0) => ({ id, name, symbol, initialValue, unit: '', kind: 'update' });
const run = (targetTime, globalTimeStep, outputInterval) => ({ runConfigurations: [{ id: 900, name: 'Run', targetTime, globalTimeStep, outputInterval }], activeRunConfigurationId: 900 });

// The Cartesian pendulum beside the same pendulum in its angle (fixtures/reducedModels.mjs), its condition x² + y² = L² on Rate states
// alone, so reduced; `options` as the fixture's (start, startsNear, reset, length).
export function reducedPendulum(options = {}) {
    return { document: { ...pendulum(options), ...run(1, 0.01, 0.1) } };
}

// Two reduced pendulums, the first on its rod and fixed, the second off its rod with its positions starting near: the start leaves the
// first rod, which no marked state reaches, out of its solve.
export function reducedBesideFixed() {
    return { document: { ...withSecondBob(pendulum(), { start: { x: 0.6, y: -0.6 }, startsNear: ['x', 'y'] }), ...run(1, 0.01, 0.1) } };
}

// The reduced pendulum at the bottom with a speed off its speed constraint, x, vx and vy starting near: the rod's slope in x is zero there.
export function reducedAtBottom() {
    return reducedPendulum({ start: { x: 0, y: -1, vx: 0.5, vy: 0.5 }, startsNear: ['x', 'vx', 'vy'] });
}

// A condition x = y on positions whose speeds follow x' = a sin(vx), y' = vy, with vx' = λ found: its speed level a sin(vx) - vy = 0 reads
// the term's parameter a, which an FMU exposes; vx starts near (from 0, off the speed level with vy = 0.5), so a set before the first step
// moves where the start's projection puts vx.
export function reducedWithRateParameter(a = 1) {
    const s = { x: 11, y: 12, vx: 13, vy: 14, lambda: 15 };
    const all = [{ kind: 'state', stateId: s.x, symbol: 'x' }, { kind: 'state', stateId: s.y, symbol: 'y' }, { kind: 'state', stateId: s.vx, symbol: 'vx' },
        { kind: 'state', stateId: s.vy, symbol: 'vy' }, { kind: 'state', stateId: s.lambda, symbol: 'lambda' }];
    const rate = (id, name, symbol, initialValue, near = false) => ({ id, name, symbol, initialValue, unit: '', kind: 'rate', ...(near ? { initialValueFixed: false } : {}) });
    const part = (id, symbol, stateId, mathJson, parameters = []) => ({ id, state: symbol, expression: symbol, parameters,
        expressionModel: { latex: symbol, output: { stateId }, mathJson, bindings: [...all, ...parameters.map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol }))] } });
    return { document: { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates'], edges: [],
        nodes: [{ id: 1, name: 'Slide', position: [0, 0, 0], appearance,
            states: [rate(s.x, 'X', 'x', 0), rate(s.y, 'Y', 'y', 0), rate(s.vx, 'U', 'vx', 0, true), rate(s.vy, 'V', 'vy', 0.5),
                { id: s.lambda, name: 'Push', symbol: 'lambda', initialValue: 0, unit: '', kind: 'found' }],
            sourceTerms: [
                part(31, 'x', s.x, ['Multiply', 'a', ['Sin', 'vx']], [{ id: 21, name: 'Gain', symbol: 'a', value: a, unit: '', mode: 'constant' }]),
                part(32, 'y', s.y, 'vy'), part(33, 'vx', s.vx, 'lambda'), part(34, 'vy', s.vy, ['Negate', 'vy'])],
            conditions: [{ id: 41, name: 'level', left: { latex: 'x', mathJson: 'x' }, right: { latex: 'y', mathJson: 'y' },
                bindings: [{ kind: 'state', stateId: s.x, symbol: 'x' }, { kind: 'state', stateId: s.y, symbol: 'y' }], parameters: [] }] }],
        ...run(0.05, 0.01, 0.01) } };
}

// The reduced pendulum whose vertical speed is set to 0.5 m/s whenever it swings past x = 0 (a reset on a reduced state, the states then
// moved back onto the hidden constraints).
export function reducedPendulumWithReset() {
    const reset = (s) => ({ id: 45, state: 'vy', stateId: s.vy, when: { latex: 'x<0', mathJson: ['Less', 'x', 0] }, value: { latex: '0.5', mathJson: 0.5 },
        bindings: [{ kind: 'state', stateId: s.x, symbol: 'x' }], parameters: [] });
    const { document } = reducedPendulum({ reset });
    document.requires = ['algebraicStates', 'resets'];
    return { document };
}

// The pendulum's vertical push given by a relationship array (two pulls from two nodes, -g/2 each), a part of a rate the reduction
// differentiates. A model saying its states' kinds writes an array member by member, so its members are differentiated with the rest
// (codeExport.reducedArray guards an array left packed).
export function reducedThroughArray() {
    const { document } = reducedPendulum();
    const bob = document.nodes.find((node) => node.name === 'Bob');
    const vy = bob.sourceTerms.find((item) => item.state === 'vy');
    vy.expressionModel.mathJson = ['Negate', ['Multiply', 'lambda', 'y']];
    vy.expressionModel.bindings = vy.expressionModel.bindings.filter((binding) => binding.kind === 'state');
    vy.parameters = [];
    const pulls = [1, 2].map((place) => ({ id: 80 + place, name: `Pull ${place}`, position: [0, 3 * place, 0], appearance,
        states: [{ id: 90 + place, name: 'Pull', symbol: 'p', initialValue: -4.905, unit: 'm/s^2', kind: 'rate' }], sourceTerms: [] }));
    document.nodes.push(...pulls);
    document.edges = pulls.map((node, index) => ({ id: 700 + index, name: `Push ${index + 1}`, directionality: 'directed', source: { nodeId: node.id }, target: { nodeId: bob.id }, parameters: [],
        equation: 'p', equationModel: { latex: 'p', output: { role: 'target', stateId: 14 }, mathJson: 'p', bindings: [{ symbol: 'p', kind: 'state', role: 'source', nodeId: node.id, stateId: node.states[0].id }] } }));
    return { document: packRelationshipArrays(storeAsRelationshipArray(document, document.edges.map((edge) => edge.id), { id: 9000, name: 'Push' }).document) };
}

// A settling node solving its rings at once, two of its own terms turning each other: a = b / 2 + 1, b = a (settles at a = b = 2).
export function ownCycle() {
    return { document: { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['solvedSettlingRings'],
        nodes: [{ id: 1, name: 'A', position: [0, 0, 0], appearance, updates: 'settle', numerics: { settleRings: 'solve' },
            states: [update(11, 'P', 'a'), update(12, 'Q', 'b')],
            sourceTerms: [term(31, 'a', 11, ['Add', ['Multiply', 0.5, 'b'], 1], [{ kind: 'state', stateId: 12, symbol: 'b' }]),
                term(32, 'b', 12, 'a', [{ kind: 'state', stateId: 11, symbol: 'a' }])] }],
        edges: [], ...run(3, 1, 1) } };
}

// Beside a Rate state x' = -a: a nonlinear ring a = cos b + x / 10, b = a; c = sin(c) / 2 + 1 + b / 100 reading itself; d = 2c after it.
export function mixedRings() {
    return { document: { format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['solvedSettlingRings'],
        nodes: [{ id: 1, name: 'A', position: [0, 0, 0], appearance, updates: 'settle', numerics: { settleRings: 'solve' },
            states: [{ id: 10, name: 'X', symbol: 'x', initialValue: 1, unit: '', kind: 'rate' }, update(11, 'P', 'a'), update(12, 'Q', 'b'), update(13, 'C', 'c'), update(14, 'D', 'd')],
            sourceTerms: [
                term(30, 'x', 10, ['Negate', 'a'], [{ kind: 'state', stateId: 11, symbol: 'a' }]),
                term(34, 'd', 14, ['Multiply', 2, 'c'], [{ kind: 'state', stateId: 13, symbol: 'c' }]),
                term(31, 'a', 11, ['Add', ['Cos', 'b'], ['Multiply', 0.1, 'x']], [{ kind: 'state', stateId: 12, symbol: 'b' }, { kind: 'state', stateId: 10, symbol: 'x' }]),
                term(32, 'b', 12, 'a', [{ kind: 'state', stateId: 11, symbol: 'a' }]),
                term(33, 'c', 13, ['Add', ['Multiply', 0.5, ['Sin', 'c']], 1, ['Multiply', 0.01, 'b']], [{ kind: 'state', stateId: 13, symbol: 'c' }, { kind: 'state', stateId: 12, symbol: 'b' }])] }],
        edges: [], ...run(1, 0.1, 0.1) } };
}

// The ring a = b / 2 + 1, b = a with b's term a C++ program: refused (codeExport.solvedRingProgram).
const passCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Pass final : public k::Relationship {
public:
    k::Input a{this, "a", ""};
    k::Output b{this, "b"};
    double evaluate(double, const k::Inputs& x) const override { return x[a]; }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Pass>(); }
`;
export function ringWithProgram() {
    const { document } = ownCycle();
    const node = document.nodes[0];
    node.sourceTerms[1] = { id: 32, state: 'b', parameters: [], implementation: { kind: 'cpp', providerApiVersion: 2, source: passCpp,
        bindings: [{ key: 'a', kind: 'state', nodeId: node.id, stateId: 11 }], output: { key: 'b', stateId: 12 } } };
    return { document };
}

// The ring a = b / 2 + 1, b = a with a second term onto a reading nothing of the ring: refused (codeExport.solvedRingShared).
export function ringShared() {
    const { document } = ownCycle();
    document.nodes[0].sourceTerms.push(term(35, 'a', 11, 0.25, []));
    return { document };
}
