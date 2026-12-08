/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models with relationship arrays (src/relationshipArrays.mjs), each made from a flat model by storing some of its relationships as an
// array, as a person does: { name, flat, arrayed, record } with `flat` the model as ordinary relationships and `arrayed` the same model
// with the array (unpacked, as the app holds it). Shared by the document tests (tests/relationshipArrays.test.mjs) and the engine's
// (tests/engine/relationshipArrays.mjs), which runs each both ways and compares the results bit for bit.

import { latexForBinding, reconcileEquationBindings } from '../../src/equationModel.mjs';
import { expandEdgeGroup } from '../../src/edgeGroups.mjs';
import { storeAsRelationshipArray, storeGroupAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import { fireflySynchronyProject } from '../../scripts/generateFireflySynchronyExample.mjs';

// A short run of each model: long enough for its fireflies to flash and kick each other many times.
const shortRun = (targetTime) => ({ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.01, targetTime, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } });

const allOf = (document) => document.edges.map((edge) => edge.id);

function arrayed(name, flat, edgeIds, options = {}) {
    const { document, record } = storeAsRelationshipArray(flat, edgeIds, { id: 90000, ...options });
    return { name, flat, arrayed: document, record };
}

// Every pair of ten fireflies coupled by pulses (kicks at crossings, x_A ↗ 1), as the bundled example; one unorderedPairs array.
export function allToAllFireflies(count = 10, targetTime = 3) {
    const flat = fireflySynchronyProject({ count, runs: [shortRun(targetTime)] });
    return arrayed('fireflies, all to all', flat, allOf(flat));
}

// Twelve fireflies coupled only along a ring and three chords: a sparse list of pairs.
export function sparseFireflies() {
    const flat = fireflySynchronyProject({ count: 12, runs: [shortRun(3)] });
    const name = (i, j) => `Pulses ${i}–${j}`;
    const kept = new Set([...Array.from({ length: 11 }, (unused, i) => name(i + 1, i + 2)), name(1, 12), name(1, 7), name(3, 9), name(5, 11)]);
    flat.edges = flat.edges.filter((edge) => kept.has(edge.name));
    return arrayed('fireflies, a sparse list of pairs', flat, allOf(flat));
}

// Each pair's pulse its own strength, not the shared one: a parameter column.
export function perMemberFireflies() {
    const flat = fireflySynchronyProject({ count: 8, runs: [shortRun(3)] });
    flat.edges.forEach((edge, index) => {
        const [epsilon] = edge.parameters;
        delete epsilon.sharedParameterId;
        epsilon.value = Number((0.04 + 0.007 * index).toFixed(3));
    });
    return arrayed('fireflies, a pulse strength per pair', flat, allOf(flat));
}

// One pair's pulses changed alone (a stronger kick, written differently) and one pair removed: two detached members.
export function detachedFireflies() {
    const flat = fireflySynchronyProject({ count: 9, runs: [shortRun(3)] });
    const changed = flat.edges.find((edge) => edge.name === 'Pulses 2–5');
    changed.resets[0].value = { latex: '\\mathrm{targetX} + 2\\mathrm{epsilon}', mathJson: ['Add', 'targetX', ['Multiply', 2, 'epsilon']] };
    flat.edges = flat.edges.filter((edge) => edge.name !== 'Pulses 4–7');
    return arrayed('fireflies, two members detached', flat, allOf(flat));
}

// Pulses on a level, x_A > 1, with no guard: a reset that is not a crossing, so kicks chain within an instant.
export function chainFireflies() {
    const flat = fireflySynchronyProject({ count: 7, runs: [shortRun(2)], chain: true });
    return arrayed('fireflies, pulses on a level', flat, allOf(flat));
}

// Heat flowing between five bodies, a relationship group's ordered pairs written as an equation (docs/edgeGroups.md), stored as an array.
// Its conductance is a number in the equation: a group's members share its parameters' ids, which the engine's validation refuses as
// duplicates today, with or without arrays.
export function conductionGroup() {
    const nodes = [20, 35, 50, 65, 80].map((start, index) => {
        const id = 100 + 10 * index;
        const stateId = id + 1;
        const own = { id: id + 2, name: 'Loss', symbol: 'loss', value: 0.05 * (index + 1), unit: '1/s', mode: 'constant' };
        return {
            id, name: `Body ${index + 1}`, type: 'Body', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [10 * index, 0, 0],
            states: [{ id: stateId, name: 'Temperature', symbol: 'temperature', initialValue: start, unit: 'K' }],
            sourceTerms: [{
                id: id + 3, state: 'temperature', expression: '-\\mathrm{loss}\\,\\mathrm{temperature}',
                expressionModel: {
                    latex: '-\\mathrm{loss}\\,\\mathrm{temperature}', output: { stateId },
                    bindings: [{ kind: 'state', nodeId: id, stateId, symbol: 'temperature' }, { kind: 'parameter', parameterId: own.id, symbol: 'loss' }],
                    mathJson: ['Negate', ['Multiply', 'loss', 'temperature']]
                },
                parameters: [own]
            }],
            appearance: { type: 'primitive', shape: 'sphere', color: '#d06040' }
        };
    });
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const bindings = reconcileEquationBindings([], nodes[0], nodes[1], []);
    const symbol = (name) => latexForBinding(bindings.find((binding) => binding.symbol === name));
    const group = {
        id: 600, name: 'Conduction', color: '#2fb8a4', memberNodeIds: nodes.map((node) => node.id),
        definition: { parameters: [], output: { symbol: 'temperature' }, equation: `0.3\\cdot(${symbol('sourceTemperature')}-${symbol('targetTemperature')})`, implementation: null }
    };
    let nextId = 1000;
    const edges = expandEdgeGroup({ group, nodesById, allocateId: () => nextId++ }).map((edge) => ({
        id: edge.id, groupId: edge.groupId, name: edge.title,
        source: { nodeId: edge.source, stateId: edge.sourceStateId ?? '' }, target: { nodeId: edge.target, stateId: edge.targetStateId ?? '' },
        directionality: edge.directionality, enabled: true, equation: edge.equation, equationModel: edge.equationModel,
        parameters: edge.parameters, appearance: { color: '#2fb8a4', offset: 0, waypoints: [] }
    }));
    const flat = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: 4, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } }],
        activeRunConfigurationId: 5, nodes, edges, subsystems: [], edgeGroups: [group]
    };
    const { document, record } = storeGroupAsRelationshipArray(flat, group.id, { id: 90000 });
    return { name: 'a relationship group of equations', flat, arrayed: document, record };
}

// Heat flowing between three bodies along every ordered pair, k·(T_source − T_target), its conductance k a parameter of each relationship's own:
// stored as one array, k the array's own parameter (one value for every member), for fitting it (tests/mcpServer.test.mjs). Not among
// arrayModels: its members' parameters are their own, not a group's.
export function diffusionArray(conductance = 0.2) {
    const nodes = [40, 25, 10].map((start, index) => {
        const id = 300 + 10 * index;
        return {
            id, name: `Body ${index + 1}`, type: 'Body', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [10 * Math.cos(index * 2.1), 10 * Math.sin(index * 2.1), 0],
            states: [{ id: id + 1, name: 'Temperature', symbol: 'temperature', initialValue: start, unit: 'K' }], sourceTerms: [],
            appearance: { type: 'primitive', shape: 'sphere', color: '#d06040' }
        };
    });
    const group = {
        id: 1, name: 'Diffusion', color: '#2fb8a4', memberNodeIds: nodes.map((node) => node.id),
        definition: { parameters: [{ id: 1, name: 'Conductance', symbol: 'k', value: conductance, unit: '1/s', mode: 'constant' }], output: { symbol: 'temperature' }, equation: '' }
    };
    const bindings = reconcileEquationBindings([], nodes[0], nodes[1], group.definition.parameters);
    const symbol = (name) => latexForBinding(bindings.find((binding) => binding.symbol === name));
    group.definition.equation = `${symbol('k')}\\cdot(${symbol('sourceTemperature')}-${symbol('targetTemperature')})`;
    let nextId = 2000;
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const edges = expandEdgeGroup({ group, nodesById, allocateId: () => (nextId += 10) }).map((edge) => {
        // Each relationship's own conductance, its id the relationship's plus one.
        const parameters = edge.parameters.map((parameter) => ({ ...parameter, id: edge.id + 1 }));
        const equationModel = { ...edge.equationModel, bindings: edge.equationModel.bindings.map((binding) => (binding.kind === 'parameter' ? { ...binding, parameterId: edge.id + 1 } : binding)) };
        return {
            id: edge.id, name: 'Diffusion', source: { nodeId: edge.source, stateId: edge.sourceStateId ?? '' }, target: { nodeId: edge.target, stateId: edge.targetStateId ?? '' },
            directionality: 'directed', enabled: true, equation: edge.equation, equationModel, parameters, appearance: { color: '#2fb8a4', offset: 0, waypoints: [] }
        };
    });
    const flat = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.1, targetTime: 10, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } }],
        activeRunConfigurationId: 5, nodes, edges, subsystems: [], edgeGroups: []
    };
    return arrayed('three bodies diffusing, k the array\'s own', flat, allOf(flat), { id: 90000, name: 'Diffusion' });
}

// Four bodies conducting heat along every ordered pair, each pair's relationship a version 2 program (`kind`, `source`: a conduction program,
// examples/providers/conduction.cpp or .py) with a conductance and a capacity of its own, stored as one array whose definition is the program
// (tests/engine/arrayPrograms.mjs, and the code editor's scenario). Not among arrayModels: running it needs the program toolchains.
// `directionality`: the members' (a two-way member's far end is the same program, negated); `varied`: each member's conductance its own,
// a column of the array's; `keep(from, to)`: the pairs that are members (by the bodies' places), the rest left out; `seeded`: the member from
// body `seeded[0]` to body `seeded[1]` with a seed of its own, unlike the others, so written out on its own.
export function programArray(kind, source, { directionality = 'directed', varied = false, keep = () => true, seeded = null } = {}) {
    const nodes = [330, 310, 295, 280].map((initialValue, index) => ({
        id: 100 + 10 * index, name: `Body ${index + 1}`, position: [12 * Math.cos(index * Math.PI / 2), 12 * Math.sin(index * Math.PI / 2), 0],
        states: [{ id: 101 + 10 * index, name: 'Temperature', symbol: 'temperature', initialValue, unit: 'K' }], sourceTerms: []
    }));
    const edges = [];
    let id = 2000;
    for (const from of nodes) {
        for (const to of nodes) {
            if (from === to) continue;
            id += 10;
            if (!keep(nodes.indexOf(from), nodes.indexOf(to))) continue;
            edges.push({
                id, name: 'Conduction', source: { nodeId: from.id, stateId: from.states[0].id }, target: { nodeId: to.id, stateId: to.states[0].id },
                directionality, equation: '',
                parameters: [
                    { id: id + 1, name: 'Conductance', symbol: 'conductance', value: varied ? 3 + ((id / 10) % 5) : 4, unit: 'W/K', mode: 'constant' },
                    { id: id + 2, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }
                ],
                implementation: {
                    kind, providerApiVersion: 2, source,
                    ...(seeded && nodes.indexOf(from) === seeded[0] && nodes.indexOf(to) === seeded[1] ? { seed: 7 } : {}),
                    bindings: [
                        { key: 'hot', kind: 'state', nodeId: from.id, stateId: from.states[0].id },
                        { key: 'cold', kind: 'state', nodeId: to.id, stateId: to.states[0].id },
                        { key: 'conductance', kind: 'parameter', parameterId: id + 1 },
                        { key: 'capacity', kind: 'parameter', parameterId: id + 2 }
                    ],
                    output: { role: 'target', key: 'warming', stateId: to.states[0].id }
                }
            });
        }
    }
    const flat = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.1, targetTime: 3 }], activeRunConfigurationId: 5,
        nodes, edges, subsystems: [], edgeGroups: []
    };
    return arrayed(`four bodies, a ${kind} program on every pair`, flat, allOf(flat), { id: 90000, name: 'Conduction' });
}

// A conduction that remembers the heat it has passed, stirred by a Random drawn as it advances, its memory started from its instance's number
// and what it belongs to (Setup's instanceId and owner): each member's instance must be started, numbered, seeded and advanced as the
// expanded model's relationship's is, or the numbers differ. `clock`: advanced at a clock's ticks (every 0.05 s) instead of every step.
export function stirredProgram(kind, { clock = false } = {}) {
    if (kind === 'python') {
        return `from konjugate.v2 import Clock, Input, Memory, Output, Parameter, Random, Relationship


class Stirred(Relationship):
    hot = Input("K")
    cold = Input("K")
    conductance = Parameter("W/K")
    capacity = Parameter("J/K")
    warming = Output("K/s")
    passed = Memory(0.0)
    noise = Random()
${clock ? '    clock = Clock(0.05)\n' : ''}
    def initialize(self, setup, m):
        m.passed = 0.001 * setup.instance_id + (0.5 if setup.owner.startswith("relationship Body 3") else 0.0)

    def evaluate(self, t, x):
        return x.conductance * (x.hot - x.cold) / (x.capacity * (1.0 + 0.01 * x.passed))

    def advance(self, step, x, m):
        m.passed = x.passed + step.size * abs(x.hot - x.cold) * (1.0 + 0.1 * m.noise.uniform())
`;
    }
    return `#include <konjugate/sdk/v2/program.hpp>

#include <cmath>
#include <memory>

namespace k = konjugate::sdk::v2;

class Stirred final : public k::Relationship {
public:
    k::Input hot{this, "hot", "K"};
    k::Input cold{this, "cold", "K"};
    k::Parameter conductance{this, "conductance", "W/K"};
    k::Parameter capacity{this, "capacity", "J/K"};
    k::Output warming{this, "warming", "K/s"};
    k::Memory<double> passed{this, "passed", 0.0};
    k::Memory<k::Random> noise{this, "noise"};
${clock ? '    k::Clock clock{this, 0.05};\n' : ''}
    void initialize(const k::Setup& setup, k::MemoryWriter& m) override {
        m[passed] = 0.001 * static_cast<double>(setup.instanceId) + (setup.owner.starts_with("relationship Body 3") ? 0.5 : 0.0);
    }
    double evaluate(double, const k::Inputs& x) const override {
        return x[conductance] * (x[hot] - x[cold]) / (x[capacity] * (1.0 + 0.01 * x[passed]));
    }
    void advance(const k::Step& step, const k::Inputs& x, k::MemoryWriter& m) const override {
        m[passed] = x[passed] + step.size * std::abs(x[hot] - x[cold]) * (1.0 + 0.1 * m[noise].uniform());
    }
};

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Stirred>(); }
`;
}

// Every pulse disabled: the fireflies' own resets only, with nothing of the array's to compile or apply.
export function disabledFireflies() {
    const flat = fireflySynchronyProject({ count: 6, runs: [shortRun(2)] });
    flat.edges.forEach((edge) => { edge.enabled = false; });
    return arrayed('fireflies, every pulse disabled', flat, allOf(flat));
}

export const arrayModels = () => [allToAllFireflies(), sparseFireflies(), perMemberFireflies(), detachedFireflies(), chainFireflies(), disabledFireflies(), conductionGroup()];
