/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/papers/spikingNeuronNetwork.kjt: the network of 1000 spiking neurons of Izhikevich (2003), "Simple model of spiking
// neurons", IEEE Transactions on Neural Networks 14(6), 1569–1572, its figure 3 and the program printed beside it: 800 excitatory neurons,
// regular spiking to chattering, and 200 inhibitory ones, fast spiking to low-threshold spiking, each with the paper's (a, b, c, d) drawn
// at random as its program draws them, every neuron's spike reaching every neuron with a weight of its own, and a noisy thalamic input
// drawn anew every millisecond.
//
// The paper's program, a loop over milliseconds, written as Konjugate's parts (Euler, node by node, a global step of 1 ms, each neuron two
// substeps of 0.5 ms):
//   fired = find(v >= 30); v(fired) = c; u(fired) = u + d    each neuron's resets, read once a millisecond (t − ⌊t⌋ < 0.25 holds only on
//                                                             the millisecond, the end of its second substep)
//   I = I + sum(S(:, fired), 2)                               one relationship array, Synapses, over every ordered pair of neurons: when
//                                                             neuron j's v rises through 30, neuron i's synaptic input s gains S(i, j),
//                                                             the member's own weight; a neuron's own spike adds its S(i, i) to its own s,
//                                                             a reset of its own (an array has no member from a node to itself)
//   I = [5 randn(Ne, 1); 2 randn(Ni, 1)]                     Thalamus, a seeded Python program drawing every neuron's current each ms
//   v = v + 0.5 (0.04 v² + 5 v + 140 − u + I), twice         v's equation, two explicit Euler substeps of 0.5 ms with u and I held
//   u = u + a (b v − u)                                       a reset of u once a millisecond, reading v as the two substeps left it
// The synaptic input s is set back to 0 each millisecond before the spikes of that millisecond add to it, so it is the paper's sum of
// S(:, fired) and is held for the next millisecond as the paper's I is. Run it with:
//   node scripts/generateSpikingNeuronNetworkExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { storeAsRelationshipArray, withRelationshipArrays } from '../src/relationshipArrays.mjs';
import { relationshipResetFromFields, resetBindingCandidates, resetFromFields } from '../src/resets.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

// The paper's numbers of neurons, its program's Ne and Ni.
export const excitatoryCount = 800;
export const inhibitoryCount = 200;

// A small, seeded generator (the Firefly Synchrony example's), so the neurons' (a, b, c, d) and the weights are the same on every computer.
export function seeded(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const exampleSeed = 1;

// To 6 significant digits, so the file reads each drawn value as typed.
const tidy = (value) => Number(value.toPrecision(6));
// A weight to 4 significant digits: a million of them at 6 would make the file half as large again, and 0.01 % of a weight is far below
// anything the network can show.
const weight = (value) => Number(value.toPrecision(4));

// The network as the paper's program draws it, from one seeded stream in its order: re = rand(Ne, 1), ri = rand(Ni, 1), then
// S = [0.5 rand(Ne + Ni, Ne), −rand(Ne + Ni, Ni)], column by column (MATLAB's order). For excitatory neuron i, (a, b) = (0.02, 0.2) and
// (c, d) = (−65, 8) + (15, −6) r_i², so r = 0 is regular spiking and r = 1 chattering; for an inhibitory one, (a, b) = (0.02, 0.25) +
// (0.08, −0.05) r_i and (c, d) = (−65, 2), from low-threshold to fast spiking. `weights[i * N + j]` is S(i, j), what a spike of neuron j
// adds to neuron i's input.
export function drawNetwork({ excitatory = excitatoryCount, inhibitory = inhibitoryCount, seed = exampleSeed } = {}) {
    const draw = seeded(seed);
    const count = excitatory + inhibitory;
    const neurons = [];
    const excitatoryDraws = Array.from({ length: excitatory }, () => tidy(draw()));
    const inhibitoryDraws = Array.from({ length: inhibitory }, () => tidy(draw()));
    for (const r of excitatoryDraws) neurons.push({ excitatory: true, r, a: 0.02, b: 0.2, c: tidy(-65 + 15 * r * r), d: tidy(8 - 6 * r * r) });
    for (const r of inhibitoryDraws) neurons.push({ excitatory: false, r, a: tidy(0.02 + 0.08 * r), b: tidy(0.25 - 0.05 * r), c: -65, d: 2 });
    const weights = new Float64Array(count * count);
    for (let j = 0; j < count; ++j) {
        for (let i = 0; i < count; ++i) weights[i * count + j] = j < excitatory ? weight(0.5 * draw()) : weight(-draw());
    }
    return { neurons, weights, count };
}

// The thalamic input's spreads, the paper's I = [5 randn(Ne, 1); 2 randn(Ni, 1)].
export const excitatorySpread = 5;
export const inhibitorySpread = 2;

// The run the example opens with: the paper's second of activity, Euler, node by node, a global step of the paper's millisecond, each
// neuron two substeps of 0.5 ms as the paper's program takes them, sampled every millisecond, the paper's resolution.
export const exampleRun = Object.freeze({ id: 70, name: 'One second, as in figure 3', globalTimeStep: 1, outputInterval: 1, targetTime: 1000 });

const sharedIds = { excitatorySpread: 12, inhibitorySpread: 13 };
const thalamusId = 30;
export const neuronId = (k) => 100000 + 20 * k;
export const neuronStateIds = (k) => ({ v: neuronId(k) + 1, u: neuronId(k) + 2, n: neuronId(k) + 3, s: neuronId(k) + 4 });
const thalamusStateId = (k) => 200000 + k;
const inputEdgeId = (k) => 400000 + 10 * k;
const synapsesId = 900000;
// Member k of Synapses is 1,000,000 + 10 k, its weight the next id and its reset the one after.
const firstSynapseId = 1000000;
const synapseIdStep = 10;
const networkId = 40;
const spikeCountId = 900001;
// Member k of Spike count is 500,000 + 10 k, its reset the next id.
const firstCountId = 500000;
const countIdStep = 10;

// The Thalamus program: one current for each neuron, the value of one of its Update states, drawn every millisecond and held until the
// next. A Python program, so the web edition runs it too; its Random stream is seeded from its place in the model.
export function thalamusSource(excitatory = excitatoryCount, inhibitory = inhibitoryCount) {
    return `from konjugate.v2 import Clock, Memory, Node, Output, Parameter, Random

EXCITATORY = ${excitatory}
INHIBITORY = ${inhibitory}


class Thalamus(Node):
    """The thalamic input of Izhikevich (2003): every millisecond, each neuron's current is drawn anew from a normal distribution with a
    mean of 0, its spread 5 for an excitatory neuron and 2 for an inhibitory one, as the paper's I = [5 randn(Ne, 1); 2 randn(Ni, 1)],
    and held until the next. The stream is seeded, so every run draws the same numbers."""

    excitatory_spread = Parameter("")
    inhibitory_spread = Parameter("")

    # One output for each neuron, current1 to current${excitatory + inhibitory}, each the value of one of this node's states.
${Array.from({ length: excitatory + inhibitory }, (_, index) => `    current${index + 1} = Output("")`).join('\n')}

    clock = Clock(1.0)  # a millisecond
    held = Memory([0.0] * (EXCITATORY + INHIBITORY))
    noise = Random()

    def evaluate(self, t, x):
        # Every output, in order.
        return tuple(x.held)

    def advance(self, step, x, m):
        m.held = [x.excitatory_spread * m.noise.normal() for _ in range(EXCITATORY)] + [
            x.inhibitory_spread * m.noise.normal() for _ in range(INHIBITORY)
        ]
`;
}

const symbolOf = (name) => name.charAt(0).toUpperCase() + name.slice(1);

function ownPart(id, stateId, latex, bindings, parameters = []) {
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return { id, state: bindings.find((binding) => binding.stateId === stateId)?.symbol, expression: latex,
        expressionModel: { latex, bindings, output: { stateId }, mathJson: read.mathJson }, parameters };
}

function nodeReset(definition, resetId, stateId, condition, value, parameters = []) {
    const made = resetFromFields(definition, { id: resetId, stateId, parameters }, { condition, value });
    if (!made.when.mathJson || made.value.mathJson === null) throw new Error(`The reset ${condition}: ${value} could not be read.`);
    const used = new Set(made.bindings.map((binding) => binding.symbol));
    made.bindings = resetBindingCandidates(definition, made).filter((binding) => used.has(binding.symbol)).map(({ label, ...binding }) => binding);
    return made;
}

// Neurons on a grid, 40 a row, excitatory first; Thalamus to the left.
const columns = 40;
function neuronPosition(index) {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return [Number((column * 2.4 - 46.8).toFixed(3)), Number((row * 2.4 - 28.8).toFixed(3)), 0];
}

// On the millisecond: true at the end of a neuron's second substep, false at the end of its first, so a reset with it fires once a
// millisecond, where the paper's program does its once-a-millisecond work.
const onTheMillisecond = 't - \\lfloor t \\rfloor < 0.25';

function neuronNode(neuron, index, ownWeight) {
    const k = index + 1;
    const id = neuronId(k);
    const ids = neuronStateIds(k);
    const v0 = -65;
    const states = [
        { id: ids.v, name: 'Membrane potential', symbol: 'v', initialValue: v0, unit: 'mV', kind: 'rate' },
        { id: ids.u, name: 'Recovery', symbol: 'u', initialValue: tidy(neuron.b * v0), unit: '', kind: 'rate' },
        { id: ids.n, name: 'Spikes', symbol: 'n', initialValue: 0, unit: '', kind: 'rate' },
        { id: ids.s, name: 'Synaptic input', symbol: 's', initialValue: 0, unit: '', kind: 'rate' }
    ];
    const state = (symbol) => ({ kind: 'state', nodeId: id, stateId: ids[symbol], symbol });
    const a = { id: id + 5, name: 'Recovery rate', symbol: 'a', value: neuron.a, unit: 'ms⁻¹', mode: 'constant' };
    const b = { id: id + 6, name: 'Sensitivity', symbol: 'b', value: neuron.b, unit: '', mode: 'constant' };
    const c = { id: id + 7, name: 'Reset potential', symbol: 'c', value: neuron.c, unit: 'mV', mode: 'constant' };
    const d = { id: id + 8, name: 'Recovery jump', symbol: 'd', value: neuron.d, unit: '', mode: 'constant' };
    const w = { id: id + 9, name: 'Own spike\'s weight', symbol: 'w', displaySymbol: 'S_{ii}', value: ownWeight, unit: '', mode: 'constant' };
    const definition = { id, states: states.map((entry) => ({ ...entry, label: entry.name })) };
    // A spike on the millisecond; or at once when v runs away, which only a step finer than the paper's lets it do: within a millisecond
    // 0.04 v² takes v from 30 to infinity, where the paper's two half steps take it to at most about 1,650 (the most in the example's
    // run), so at the paper's step the bound never fires.
    const spike = `\\left(v \\ge 30 \\land ${onTheMillisecond}\\right) \\lor v \\ge 100000`;
    const description = neuron.excitatory
        ? `Excitatory, r = ${neuron.r}: between regular spiking (r = 0) and chattering (r = 1), c = ${neuron.c} mV and d = ${neuron.d}.`
        : `Inhibitory, r = ${neuron.r}: between low-threshold spiking (r = 0) and fast spiking (r = 1), a = ${neuron.a} and b = ${neuron.b}.`;
    return {
        id, name: `Neuron ${k}`, type: neuron.excitatory ? 'Excitatory neuron' : 'Inhibitory neuron', enabled: true,
        numerics: { substepsPerGlobalStep: 2, integration: 'explicit' },
        position: neuronPosition(index), states,
        sourceTerms: [ownPart(id + 10, ids.v, '0.04 \\left(v \\cdot v\\right) + 5 v + 140 - u + s', [state('v'), state('u'), state('s')])],
        resets: [
            nodeReset(definition, id + 11, ids.v, spike, 'c', [c]),
            nodeReset(definition, id + 15, ids.u, onTheMillisecond, 'u + a \\left(b v - u\\right)', [a, b]),
            nodeReset(definition, id + 12, ids.u, spike, 'u + d', [d]),
            nodeReset(definition, id + 13, ids.n, spike, 'n + 1'),
            nodeReset(definition, id + 16, ids.s, onTheMillisecond, '0'),
            nodeReset(definition, id + 14, ids.s, spike, 's + w', [w])
        ],
        appearance: { type: 'primitive', shape: 'sphere', color: neuron.excitatory ? '#c0613f' : '#3f7fc0' },
        description
    };
}

function thalamusNode(count, excitatory) {
    const states = Array.from({ length: count }, (_, index) => ({
        id: thalamusStateId(index + 1), name: `Input to neuron ${index + 1}`, symbol: `current${index + 1}`, initialValue: 0, unit: '', kind: 'update'
    }));
    return {
        id: thalamusId, name: 'Thalamus', type: 'Noisy input', enabled: true, numerics: { substepsPerGlobalStep: 1 },
        position: [-58, 0, 0], states, sourceTerms: [],
        implementation: {
            kind: 'python', providerApiVersion: 2, source: thalamusSource(excitatory, count - excitatory),
            bindings: [
                { key: 'excitatorySpread', kind: 'parameter', sharedParameterId: sharedIds.excitatorySpread },
                { key: 'inhibitorySpread', kind: 'parameter', sharedParameterId: sharedIds.inhibitorySpread }
            ],
            outputs: states.map((entry, index) => ({ key: `current${index + 1}`, stateId: entry.id, setsValue: true }))
        },
        appearance: { type: 'primitive', shape: 'box', color: '#6f9a5a' },
        description: 'The thalamic input: every millisecond each neuron\'s current is drawn anew from a normal distribution, its spread 5 for an excitatory neuron and 2 for an inhibitory one, from a seeded stream, so every run draws the same numbers.'
    };
}

// A synapse, from neuron `source` to neuron `target`, with its weight: when the source's v rises through 30 (it spikes), the target's
// synaptic input gains the weight.
function synapse(id, source, target, weight) {
    const v = source.states[0];
    const s = target.states[3];
    const w = { id: id + 1, name: 'Weight', symbol: 'w', displaySymbol: 'S_{ij}', value: weight, unit: '', mode: 'constant' };
    const edge = {
        id, name: `Synapse ${source.name.replace('Neuron ', '')} → ${target.name.replace('Neuron ', '')}`,
        source: { nodeId: source.id, stateId: v.id }, target: { nodeId: target.id, stateId: s.id },
        directionality: 'directed', enabled: true, equation: '',
        equationModel: { latex: '', output: { role: 'target', stateId: s.id }, bindings: [], mathJson: null },
        parameters: [w], resets: [], appearance: { color: '#9a9a9a', offset: 0 }
    };
    const { reset } = relationshipResetFromFields(edge, [source, target], { id: id + 2, role: 'target', stateId: s.id },
        { condition: '\\mathrm{sourceV} \\nearrow 30', value: '\\mathrm{targetS} + \\mathrm{w}' });
    if (!reset.when.mathJson || reset.value.mathJson === null) throw new Error(`The synapse ${reset.when.latex}: ${reset.value.latex} could not be read.`);
    reset.bindings = reset.bindings.filter((binding) => binding.kind !== 'time');
    edge.resets.push(reset);
    return edge;
}

// Every ordered pair of neurons as one relationship array, Synapses: the definition as storing three neurons' synapses gives it, over
// every neuron, with each member's weight S(i, j) in its column, in the array's order (source by source, then target by target).
function synapsesArray(neuronNodes, weights, count) {
    const three = neuronNodes.slice(0, 3);
    const edges = [];
    let index = 0;
    for (let j = 0; j < 3; ++j) {
        for (let i = 0; i < 3; ++i) {
            if (i === j) continue;
            edges.push(synapse(firstSynapseId + synapseIdStep * index, three[j], three[i], weights[i * count + j]));
            ++index;
        }
    }
    const { record } = storeAsRelationshipArray({ format: 'konjugate', version: 1, nodes: three, edges }, edges.map((edge) => edge.id), { id: synapsesId, name: 'Synapses' });
    const column = new Array(count * (count - 1));
    let place = 0;
    for (let j = 0; j < count; ++j) for (let i = 0; i < count; ++i) if (i !== j) column[place++] = weights[i * count + j];
    // Members are named by the array and their neurons' places ("Synapses 3–17"), so no column of names.
    const { perMember: unusedColumns, ...rest } = record;
    return { ...rest, members: { pattern: 'orderedPairs', nodes: { list: neuronNodes.map((node) => node.id) } }, perMember: { parameters: { w: column } } };
}

// Network: what the whole network does, for a plot. All spikes N counts every neuron's spikes since the start, a step at each volley.
function networkNode() {
    const states = [{ id: networkId + 1, name: 'All spikes', symbol: 'total', displaySymbol: 'N', initialValue: 0, unit: '', kind: 'rate' }];
    return {
        id: networkId, name: 'Network', type: 'Spike count', enabled: true, numerics: { substepsPerGlobalStep: 1 },
        position: [-58, -14, 0], states, sourceTerms: [],
        appearance: { type: 'primitive', shape: 'box', color: '#8a6fb0' },
        description: 'Counts every spike of every neuron since the start: plotted, All spikes steps up at each volley, the first the tallest.'
    };
}

// A neuron's spikes counted on Network: when its v rises through 30, N gains 1.
function counted(id, neuron, network) {
    const total = network.states[0];
    const edge = {
        id, name: `Spikes of ${neuron.name.replace('Neuron ', 'neuron ')}`,
        source: { nodeId: neuron.id, stateId: neuron.states[0].id }, target: { nodeId: network.id, stateId: total.id },
        directionality: 'directed', enabled: true, equation: '',
        equationModel: { latex: '', output: { role: 'target', stateId: total.id }, bindings: [], mathJson: null },
        parameters: [], resets: [], appearance: { color: '#8a6fb0', offset: 0 }
    };
    const { reset } = relationshipResetFromFields(edge, [neuron, network], { id: id + 1, role: 'target', stateId: total.id },
        { condition: '\\mathrm{sourceV} \\nearrow 30', value: '\\mathrm{targetTotal} + 1' });
    if (!reset.when.mathJson || reset.value.mathJson === null) throw new Error(`The count ${reset.when.latex}: ${reset.value.latex} could not be read.`);
    reset.bindings = reset.bindings.filter((binding) => binding.kind !== 'time');
    edge.resets.push(reset);
    return edge;
}

// Every neuron's spikes counted on Network, one relationship array, Spike count, over the pairs (neuron, Network).
function spikeCountArray(neuronNodes, network) {
    const edges = neuronNodes.slice(0, 2).map((neuron, index) => counted(firstCountId + countIdStep * index, neuron, network));
    const { record } = storeAsRelationshipArray({ format: 'konjugate', version: 1, nodes: [...neuronNodes.slice(0, 2), network], edges }, edges.map((edge) => edge.id),
        { id: spikeCountId, name: 'Spike count' });
    const { perMember: unusedColumns, ...rest } = record;
    return { ...rest, members: { pattern: 'pairs', pairs: neuronNodes.map((neuron) => [neuron.id, network.id]) } };
}

// The thalamic current into a neuron's v.
function inputRelationship(index, thalamus, node) {
    const k = index + 1;
    const id = inputEdgeId(k);
    const from = thalamus.states[index];
    const symbol = `source${symbolOf(from.symbol)}`;
    const latex = `\\mathrm{${symbol}}`;
    const bindings = [{ kind: 'state', role: 'source', nodeId: thalamus.id, stateId: from.id, symbol }];
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return {
        id, name: `Thalamic input to neuron ${k}`, source: { nodeId: thalamus.id, stateId: from.id }, target: { nodeId: node.id, stateId: node.states[0].id },
        directionality: 'directed', enabled: true, equation: latex,
        equationModel: { latex, output: { role: 'target', stateId: node.states[0].id }, bindings, mathJson: read.mathJson },
        parameters: [], appearance: { color: '#6f9a5a', offset: 0 }
    };
}

export function spikingNeuronNetworkProject({
    excitatory = excitatoryCount, inhibitory = inhibitoryCount, seed = exampleSeed, runs = [exampleRun],
    spreads = { excitatory: excitatorySpread, inhibitory: inhibitorySpread }
} = {}) {
    const { neurons, weights, count } = drawNetwork({ excitatory, inhibitory, seed });
    const neuronNodes = neurons.map((neuron, index) => neuronNode(neuron, index, weights[index * count + index]));
    const thalamus = thalamusNode(count, excitatory);
    const network = networkNode();
    const document = {
        format: 'konjugate', version: 1, requires: ['resets', 'resetCrossings'], ownership: exampleOwnership('Spiking Neuron Network'), metadata: { units: 'SI' },
        sharedParameters: [
            { id: sharedIds.excitatorySpread, name: 'Excitatory input spread', symbol: 'sigmaE', displaySymbol: '\\sigma_E', value: spreads.excitatory, unit: '', mode: 'live',
                control: { minimum: 0, maximum: 10, step: 0.1 } },
            { id: sharedIds.inhibitorySpread, name: 'Inhibitory input spread', symbol: 'sigmaI', displaySymbol: '\\sigma_I', value: spreads.inhibitory, unit: '', mode: 'live',
                control: { minimum: 0, maximum: 10, step: 0.1 } }
        ],
        runConfigurations: runs.map((run) => ({ ...run })),
        activeRunConfigurationId: runs[0].id,
        nodes: [thalamus, network, ...neuronNodes],
        edges: neuronNodes.map((node, index) => inputRelationship(index, thalamus, node))
    };
    return withRelationshipArrays(document, [synapsesArray(neuronNodes, weights, count), spikeCountArray(neuronNodes, network)]);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'papers', 'spikingNeuronNetwork.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(spikingNeuronNetworkProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
