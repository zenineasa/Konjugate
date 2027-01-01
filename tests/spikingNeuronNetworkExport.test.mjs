/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The Spiking Neuron Network example's model exports as code from its packed arrays, as the app gives it to export: its Synapses array
// with a weight for each member, and its Spike count array, a list of pairs whose target (Network) has none of the source's states and
// whose sources (the neurons) have none of the target's. (Whether a model builds C++, which the app once worked out by walking it, the
// engine works out now, over a list rather than by recursion: engine/src/toolchains.cpp needsOf.)

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { stripEdgeGroups } from '../src/edgeGroups.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { spikingNeuronNetworkProject } from '../scripts/generateSpikingNeuronNetworkExample.mjs';

const exported = (document) => stripEdgeGroups(executionProjectDocument(document), { keepArrayIds: true });

test('the network exports as Python with its arrays packed, and as C++ without its Python program', () => {
    const project = spikingNeuronNetworkProject({ excitatory: 5, inhibitory: 2 });
    const python = generateStandaloneProgram(exported(structuredClone(project)), 'python');
    assert.match(python, /Spike count/);
    assert.match(python, /Synapses/);
    // C++ export writes C++ programs only: without the Thalamus, the arrays are written as C++ too.
    const withoutThalamus = structuredClone(project);
    withoutThalamus.nodes = withoutThalamus.nodes.filter((node) => node.name !== 'Thalamus');
    withoutThalamus.edges = withoutThalamus.edges.filter((edge) => edge.source?.nodeId !== 30);
    const cpp = generateStandaloneProgram(exported(withoutThalamus), 'cpp');
    assert.match(cpp, /Spike count/);
    assert.throws(() => generateStandaloneProgram(exported(structuredClone(project)), 'cpp'), /Python program/);
});
