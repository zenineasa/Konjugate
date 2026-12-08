/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Random models with a relationship array, one for each seed, for the differential fuzzing among the standing checks (docs/standingChecks.md):
// a model drawn from the seed alone, the same on every machine, so a seed that fails is a model that can be written out and run again. Each is
// { seed, name, flat, arrayed, record } as tests/fixtures/relationshipArrayModels.mjs gives them: `flat` the model as ordinary relationships and
// `arrayed` the same model with its relationships stored as one array, as a person stores them.
//
// Two families, each varied where an array's handling branches (src/relationshipArrays.mjs, engine/src/relationshipArrays.cpp, the per-node
// sharing of engine/src/executionPlan.cpp, the export's pattern plans):
//   - pulses between integrate-and-fire oscillators (the Firefly Synchrony example's pulses: resets at crossings with a guard, or on a level),
//     on every pair or on some, the pulse strength shared or each member's own, a member changed (detached), members switched off;
//   - heat conducted along ordered pairs, k·(T_source − T_target), one-way or both ways, on every ordered pair or on some, k one value for
//     every member or each member's own.
// The run is drawn too: its method (Dormand–Prince, Runge–Kutta 4, Rodas4, BDF, or Euler node by node), its step, its output interval and
// each node's substeps.

import { latexForBinding, reconcileEquationBindings } from '../../src/equationModel.mjs';
import { expandEdgeGroup } from '../../src/edgeGroups.mjs';
import { storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import { fireflySynchronyProject } from '../../scripts/generateFireflySynchronyExample.mjs';

// Mulberry32: a 32-bit seed to numbers in [0, 1), the same sequence everywhere.
export function randomSource(seed) {
    let a = seed >>> 0;
    const next = () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
        next,
        chance: (p) => next() < p,
        integer: (low, high) => low + Math.floor(next() * (high - low + 1)),
        pick: (items) => items[Math.floor(next() * items.length)],
        number: (low, high, digits = 3) => Number((low + next() * (high - low)).toFixed(digits))
    };
}

export const fuzzedMethods = ['dormandPrince54', 'rungeKutta4', 'rodas4', 'bdf', 'nodeByNode'];

function runConfiguration(random, targetTime) {
    const method = random.pick(fuzzedMethods);
    const globalTimeStep = random.pick([0.005, 0.01, 0.02]);
    const run = { id: 5, name: 'Fuzzed', globalTimeStep, outputInterval: globalTimeStep * random.pick([1, 2, 5]), targetTime };
    if (method === 'nodeByNode') return run;
    return { ...run, method, tolerance: { relative: random.pick([1e-6, 1e-8, 1e-10]), absolute: 1e-12 } };
}

// Keeps each item with probability p, but at least `least` of them, the first ones drawn.
function someOf(random, items, p, least) {
    const kept = items.filter(() => random.chance(p));
    for (const item of items) {
        if (kept.length >= least) break;
        if (!kept.includes(item)) kept.push(item);
    }
    return items.filter((item) => kept.includes(item));
}

function pulsesModel(seed, random) {
    const count = random.integer(3, 8);
    const starts = Array.from({ length: count }, () => random.number(0, 0.99, 4));
    const chain = random.chance(0.2);
    const targetTime = random.pick([1, 1.5, 2]);
    const flat = fireflySynchronyProject({ count, starts, pulse: random.number(0.02, 0.2), runs: [runConfiguration(random, targetTime)], chain });
    const said = [`${count} oscillators`, chain ? 'pulses on a level' : 'pulses at crossings'];
    if (random.chance(0.4)) {
        flat.edges = someOf(random, flat.edges, 0.6, 2);
        said.push(`${flat.edges.length} pairs`);
    }
    if (random.chance(0.3)) {
        for (const edge of flat.edges) {
            const [epsilon] = edge.parameters;
            delete epsilon.sharedParameterId;
            epsilon.value = random.number(0.02, 0.2);
        }
        said.push('a pulse strength per member');
    }
    if (flat.edges.length > 2 && random.chance(0.25)) {
        // One member's kick written otherwise: a member unlike the others, kept on its own.
        const changed = random.pick(flat.edges);
        changed.resets[0].value = { latex: '\\mathrm{targetX} + 2\\mathrm{epsilon}', mathJson: ['Add', 'targetX', ['Multiply', 2, 'epsilon']] };
        said.push(`${changed.name} detached`);
    }
    if (random.chance(0.15)) {
        for (const edge of flat.edges) if (random.chance(0.3)) edge.enabled = false;
        said.push('some members off');
    }
    for (const node of flat.nodes) node.numerics.substepsPerGlobalStep = random.pick([1, 1, 2, 3]);
    const { document, record } = storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90000 });
    return { seed, name: `seed ${seed}: ${said.join(', ')}, ${flat.runConfigurations[0].method ?? 'Euler'}`, flat, arrayed: document, record };
}

function conductionModel(seed, random) {
    const count = random.integer(3, 6);
    const nodes = Array.from({ length: count }, (unused, index) => {
        const id = 300 + 10 * index;
        const stateId = id + 1;
        const loss = { id: id + 2, name: 'Loss', symbol: 'loss', value: random.number(0, 0.2), unit: '1/s', mode: 'constant' };
        return {
            id, name: `Body ${index + 1}`, type: 'Body', enabled: true, numerics: { substepsPerGlobalStep: random.pick([1, 1, 2]) },
            position: [10 * index, 0, 0],
            states: [{ id: stateId, name: 'Temperature', symbol: 'temperature', initialValue: random.number(5, 90, 2), unit: 'K' }],
            sourceTerms: [{
                id: id + 3, state: 'temperature', expression: '-\\mathrm{loss}\\,\\mathrm{temperature}',
                expressionModel: {
                    latex: '-\\mathrm{loss}\\,\\mathrm{temperature}', output: { stateId },
                    bindings: [{ kind: 'state', nodeId: id, stateId, symbol: 'temperature' }, { kind: 'parameter', parameterId: loss.id, symbol: 'loss' }],
                    mathJson: ['Negate', ['Multiply', 'loss', 'temperature']]
                },
                parameters: [loss]
            }],
            appearance: { type: 'primitive', shape: 'sphere', color: '#d06040' }
        };
    });
    const varied = random.chance(0.5);
    const directionality = random.pick(['directed', 'bidirectional']);
    const conductance = random.number(0.05, 0.5);
    const group = {
        id: 1, name: 'Conduction', color: '#2fb8a4', memberNodeIds: nodes.map((node) => node.id),
        definition: { parameters: [{ id: 1, name: 'Conductance', symbol: 'k', value: conductance, unit: '1/s', mode: 'constant' }], output: { symbol: 'temperature' }, equation: '' }
    };
    const bindings = reconcileEquationBindings([], nodes[0], nodes[1], group.definition.parameters);
    const symbol = (name) => latexForBinding(bindings.find((binding) => binding.symbol === name));
    group.definition.equation = `${symbol('k')}\\cdot(${symbol('sourceTemperature')}-${symbol('targetTemperature')})`;
    let nextId = 2000;
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    let edges = expandEdgeGroup({ group, nodesById, allocateId: () => (nextId += 10) }).map((edge) => {
        // Each relationship's own conductance, its id the relationship's plus one: one value for every member, or each its own.
        const parameters = edge.parameters.map((parameter) => ({ ...parameter, id: edge.id + 1, value: varied ? random.number(0.05, 0.5) : conductance }));
        const equationModel = { ...edge.equationModel, bindings: edge.equationModel.bindings.map((binding) => (binding.kind === 'parameter' ? { ...binding, parameterId: edge.id + 1 } : binding)) };
        return {
            id: edge.id, name: 'Conduction', source: { nodeId: edge.source, stateId: edge.sourceStateId ?? '' }, target: { nodeId: edge.target, stateId: edge.targetStateId ?? '' },
            directionality, enabled: true, equation: edge.equation, equationModel, parameters, appearance: { color: '#2fb8a4', offset: 0, waypoints: [] }
        };
    });
    const said = [`${count} bodies`, directionality === 'directed' ? 'one way' : 'both ways', varied ? 'k per member' : 'k shared'];
    if (random.chance(0.4)) {
        edges = someOf(random, edges, 0.5, 2);
        said.push(`${edges.length} ordered pairs`);
    }
    const flat = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [runConfiguration(random, random.pick([2, 4]))], activeRunConfigurationId: 5,
        nodes, edges, subsystems: [], edgeGroups: []
    };
    const { document, record } = storeAsRelationshipArray(flat, edges.map((edge) => edge.id), { id: 90000, name: 'Conduction' });
    return { seed, name: `seed ${seed}: ${said.join(', ')}, ${flat.runConfigurations[0].method ?? 'Euler'}`, flat, arrayed: document, record };
}

// The model a seed stands for.
export function randomArrayModel(seed) {
    const random = randomSource(seed);
    return random.chance(0.6) ? pulsesModel(seed, random) : conductionModel(seed, random);
}
