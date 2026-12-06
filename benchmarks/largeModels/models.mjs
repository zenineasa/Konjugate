/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The large models the harness measures (docs/proposals/largerProjects.md, stage 0), made when it runs; none is committed:
//
//   allToAll   N fireflies with every pair coupled by one pulse relationship with two resets, N(N − 1)/2 relationships: the Firefly
//              Synchrony example (scripts/generateFireflySynchronyExample.mjs) at any size, the network that prompted the proposal. Its
//              run is a number of the fireflies' periods under Dormand–Prince with a sample every 0.05 s, so its result has a checkpoint
//              at every sample, each with a switching function for every crossing.
//   distinct   about N relationships that all differ: the scaling benchmark's random thermal network
//              (benchmarks/scaling/graphScalability/graphs.mjs) of N / 4 masses, each conduction path with a conductance of its own,
//              one relationship each way; a model large because it is large, not because it repeats. A second of Euler.

import { fireflySynchronyProject, period, startingStates } from '../../scripts/generateFireflySynchronyExample.mjs';
import { generateGraph, graphDocument } from '../scaling/graphScalability/graphs.mjs';

export const families = ['allToAll', 'distinct'];

// The model as a project document, the run configuration it is run with, and what it holds.
export function largeModel(family, size, { periods = 1 } = {}) {
    if (family === 'allToAll') {
        const run = {
            name: 'Large model', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: Number((periods * period).toFixed(6)),
            method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 }
        };
        const document = fireflySynchronyProject({ count: size, starts: startingStates(size, 2), runs: [{ id: 5, ...run }] });
        return { document, run, nodes: document.nodes.length, relationships: document.edges.length };
    }
    if (family === 'distinct') {
        const graph = generateGraph('random', Math.max(3, Math.round(size / 4)));
        const run = { name: 'Large model', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: 1 };
        const { document } = graphDocument(graph, run);
        return { document, run, nodes: document.nodes.length, relationships: document.edges.length };
    }
    throw new Error(`Unknown family ${family}; expected one of ${families.join(', ')}.`);
}
