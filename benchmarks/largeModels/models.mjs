/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The large models the harness measures (docs/proposals/largerProjects.md, stage 0), made when it runs; none is committed:
//
//   allToAll   N fireflies with every pair coupled by one pulse relationship with two resets, N(N − 1)/2 relationships: the Firefly
//              Synchrony example (scripts/generateFireflySynchronyExample.mjs) at any size, the network that prompted the proposal. Its
//              run is a number of the fireflies' periods under Dormand–Prince with a sample every 0.05 s, so its result has a checkpoint
//              at every sample, each with a switching function for every crossing.
//   allToAllArray  the same network with its pulses stored as one relationship array (docs/relationshipArrays.md, stage 1): the same
//              nodes, ids, starts and run, the N(N − 1)/2 pulses written once; made directly, never as separate relationships first.
//   distinct   about N relationships that all differ: the scaling benchmark's random thermal network
//              (benchmarks/scaling/graphScalability/graphs.mjs) of N / 4 masses, each conduction path with a conductance of its own,
//              one relationship each way; a model large because it is large, not because it repeats. A second of Euler.

import { firstPulseId, fireflySynchronyProject, period, startingStates } from '../../scripts/generateFireflySynchronyExample.mjs';
import { generateGraph, graphDocument } from '../scaling/graphScalability/graphs.mjs';
import { storeAsRelationshipArray, withRelationshipArrays } from '../../src/relationshipArrays.mjs';

export const families = ['allToAll', 'allToAllArray', 'distinct'];

// The model as a project document, the run configuration it is run with, and what it holds.
export function largeModel(family, size, { periods = 1 } = {}) {
    if (family === 'allToAll' || family === 'allToAllArray') {
        const run = {
            name: 'Large model', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: Number((periods * period).toFixed(6)),
            method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 }
        };
        const starts = startingStates(size, 2);
        if (family === 'allToAll') {
            const document = fireflySynchronyProject({ count: size, starts, runs: [{ id: 5, ...run }] });
            return { document, run, nodes: document.nodes.length, relationships: document.edges.length };
        }
        // The pulses' array as storing the first three fireflies' pulses gives it (the generator numbers every pair's pulses from
        // firstPulseId, 10 apart, in the order unorderedPairs takes them), over every firefly.
        const three = fireflySynchronyProject({ count: 3, starts: starts.slice(0, 3), runs: [{ id: 5, ...run }] });
        const { record } = storeAsRelationshipArray(three, three.edges.map((edge) => edge.id), { id: 99 });
        const nodes = fireflySynchronyProject({ count: size, starts, runs: [{ id: 5, ...run }], pulses: false });
        const array = {
            ...record, members: { pattern: 'unorderedPairs', nodes: { list: nodes.nodes.map((node) => node.id) } },
            memberIds: { ...record.memberIds, first: firstPulseId(size) }
        };
        const document = withRelationshipArrays(nodes, [array]);
        return { document, run, nodes: size, relationships: size * (size - 1) / 2, arrayed: true };
    }
    if (family === 'distinct') {
        const graph = generateGraph('random', Math.max(3, Math.round(size / 4)));
        const run = { name: 'Large model', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: 1 };
        const { document } = graphDocument(graph, run);
        return { document, run, nodes: document.nodes.length, relationships: document.edges.length };
    }
    throw new Error(`Unknown family ${family}; expected one of ${families.join(', ')}.`);
}
