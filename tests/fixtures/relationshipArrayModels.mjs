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

// Every pulse disabled: the fireflies' own resets only, with nothing of the array's to compile or apply.
export function disabledFireflies() {
    const flat = fireflySynchronyProject({ count: 6, runs: [shortRun(2)] });
    flat.edges.forEach((edge) => { edge.enabled = false; });
    return arrayed('fireflies, every pulse disabled', flat, allOf(flat));
}

export const arrayModels = () => [allToAllFireflies(), sparseFireflies(), perMemberFireflies(), detachedFireflies(), chainFireflies(), disabledFireflies(), conductionGroup()];
