/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Spiking Neuron Network example's model exports as code from its packed arrays, as the app gives it to export: its Synapses array
// with a weight for each member, and its Spike count array, a list of pairs whose target (Network) has none of the source's states and
// whose sources (the neurons) have none of the target's. And the engine's start walks a model holding a million-number column without
// overflowing the stack.

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { stripEdgeGroups } from '../src/edgeGroups.mjs';
import { documentCompilesCpp } from '../src/engineAdapter.mjs';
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

test('a model with a column of a million values is walked without overflowing the stack', () => {
    const column = new Array(1_000_000).fill(0.25);
    assert.equal(documentCompilesCpp({ relationshipArrays: [{ perMember: { parameters: { w: column } } }] }), false);
    assert.equal(documentCompilesCpp({ relationshipArrays: [{ perMember: { parameters: { w: column } } }], nodes: [{ implementation: { kind: 'cpp', source: '' } }] }), true);
});
