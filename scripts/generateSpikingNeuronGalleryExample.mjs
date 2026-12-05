/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/papers/spikingNeuronGallery.kjt: the gallery of firing patterns of Izhikevich (2003), "Simple model of spiking neurons",
// IEEE Transactions on Neural Networks 14(6), 1569–1572, its figure 2: one node per neuron type, each the paper's two equations
//   v' = 0.04 v² + 5 v + 140 − u + I,   u' = a (b v − u)
// with the paper's (a, b, c, d), and its after-spike reset written as resets at events (docs/proposals/resetAtEvent.md): when v ≥ 30,
// v⁺ = c and u⁺ = u + d, both reading the values just before the instant, as the paper's "v ← c, u ← u + d" does. A third reset counts
// the spikes. The paper's units are kept: v in mV and time in ms, one millisecond written as a second.
//
// Each neuron starts at rest under its holding current and is given a step of current at 10 ms, as the figure's insets show: I = 10 for
// the five cortical types (the figure's caption), and for the thalamo-cortical and resonator neurons the currents that give the levels
// and patterns the figure draws, which the paper does not state (examples/papers/spikingNeuronGallery.md, Simplifications). The step's
// current is Live on every neuron, so a person can steer each one in the desktop app. Its equations are read by the app's own reader, so
// the file holds what the canvas would write. Run it with:
//   node scripts/generateSpikingNeuronGalleryExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { resetBindingCandidates, resetFromFields } from '../src/resets.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

// The time of the step of current, in ms, the same on every neuron.
export const stepTime = 10;

// The run the example keeps draws figure 2 as the paper drew it: Euler, node by node, at 0.25 ms, each neuron semi-implicit (v moved
// first, then u from the new v), its resets applied at the end of each step. The figure is not the exact solution of the equations; this
// is the method and step that reproduce it (the guide's Expected behaviour). The equations' own spike times come from `exactRun`, which
// the guide has a person choose in the Run dialog: Runge–Kutta 4 at 0.1 ms, each spike's instant located and both resets applied there.
export const asDrawnRun = Object.freeze({ id: 90, name: 'As drawn in figure 2', globalTimeStep: 0.25, outputInterval: 0.25, targetTime: 220 });
export const exactRun = Object.freeze({ id: 91, name: 'Exact spike times', globalTimeStep: 0.1, outputInterval: 0.1, targetTime: 220, method: 'rungeKutta4' });

// The resting potential under a constant current I: the lower root of 0.04 v² + (5 − b) v + 140 + I = 0, where v' = 0 and u = b v.
export function restingPotential(b, current) {
    const linear = 5 - b;
    return (-linear - Math.sqrt(linear * linear - 4 * 0.04 * (140 + current))) / (2 * 0.04);
}

// To 12 significant digits, so that a value the file holds reads as the number it stands for (−70, not −69.99999999999997).
const tidy = (value) => Number(value.toPrecision(12));

// The holding current that keeps v at `potential` at rest.
const holdingCurrent = (b, potential) => tidy(-(0.04 * potential * potential + (5 - b) * potential + 140));

// The neurons, in the figure's order: its first row, then its second. `hold` is the current before the step, `current` the step's
// current from 10 ms on; `pulse` (the resonator's) is a brief extra current that switches it from rest to spiking.
export const neurons = Object.freeze([
    { key: 'RS', name: 'Regular spiking (RS)', a: 0.02, b: 0.2, c: -65, d: 8, hold: 0, current: 10,
        description: 'Regular spiking, the most common excitatory neuron of the cortex: a few closely spaced spikes, then ever longer intervals (spike frequency adaptation). Deep reset c = −65 mV and a large jump of u, d = 8.' },
    { key: 'IB', name: 'Intrinsically bursting (IB)', a: 0.02, b: 0.2, c: -55, d: 4, hold: 0, current: 10,
        description: 'Intrinsically bursting excitatory neuron: a burst of spikes, then single spikes. A high reset, c = −55 mV, and d = 4: u builds up during the burst and switches it to spiking.' },
    { key: 'CH', name: 'Chattering (CH)', a: 0.02, b: 0.2, c: -50, d: 2, hold: 0, current: 10,
        description: 'Chattering excitatory neuron: repeated bursts of closely spaced spikes. A very high reset, c = −50 mV, and a moderate jump of u, d = 2.' },
    { key: 'FS', name: 'Fast spiking (FS)', a: 0.1, b: 0.2, c: -65, d: 2, hold: 0, current: 10,
        description: 'Fast spiking inhibitory interneuron: a fast regular train with hardly any adaptation. Fast recovery, a = 0.1.' },
    { key: 'TC1', name: 'Thalamo-cortical, from −63 mV (TC)', a: 0.02, b: 0.25, c: -65, d: 0.05, hold: holdingCurrent(0.25, -63), current: 1.1,
        description: 'Thalamo-cortical neuron held at −63 mV and depolarised: tonic spiking. b = 0.25 and a tiny jump of u, d = 0.05.' },
    { key: 'TC2', name: 'Thalamo-cortical, from −87 mV (TC)', a: 0.02, b: 0.25, c: -65, d: 0.05, hold: holdingCurrent(0.25, -87), current: 0,
        description: 'The same thalamo-cortical neuron held at −87 mV by a negative current, then released: a rebound burst, then rest.' },
    { key: 'RZ', name: 'Resonator (RZ)', a: 0.1, b: 0.26, c: -65, d: 2, hold: 0, current: 0.2,
        pulse: { current: 5, start: stepTime + 112, length: 5 },
        description: 'Resonator: a step it answers with damped oscillations below threshold, then a brief pulse that switches it to repetitive spiking, where it stays (rest and spiking are both stable). a = 0.1, b = 0.26.' },
    { key: 'LTS', name: 'Low-threshold spiking (LTS)', a: 0.02, b: 0.25, c: -65, d: 2, hold: 0, current: 10,
        description: 'Low-threshold spiking inhibitory interneuron: a fast train with noticeable adaptation. A low threshold, b = 0.25.' }
]);

const symbolLatex = (symbol) => (symbol.length === 1 ? symbol : `\\mathrm{${symbol}}`);

function ownPart(nodeId, id, stateId, state, latex, bindings, parameters = []) {
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return { id, state, expression: latex, expressionModel: { latex, bindings, output: { stateId }, mathJson: read.mathJson }, parameters };
}

function neuronNode(neuron, index) {
    const base = 100 * (index + 1);
    const id = base;
    const ids = { v: base + 1, u: base + 2, n: base + 3 };
    const v0 = tidy(restingPotential(neuron.b, neuron.hold));
    const states = [
        { id: ids.v, name: 'Membrane potential', symbol: 'v', initialValue: v0, unit: 'mV', kind: 'rate' },
        { id: ids.u, name: 'Recovery', symbol: 'u', initialValue: tidy(neuron.b * v0), unit: '', kind: 'rate' },
        { id: ids.n, name: 'Spikes', symbol: 'n', initialValue: 0, unit: '', kind: 'rate' }
    ];
    const state = (symbol) => ({ kind: 'state', nodeId: id, stateId: ids[symbol], symbol });
    const parameter = (entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol });
    const time = { kind: 'time', symbol: 't' };

    const current = { id: base + 10, name: 'Input current', symbol: 'current', displaySymbol: 'I', value: neuron.current, unit: '', mode: 'live',
        control: { minimum: Math.min(-30, neuron.current), maximum: 20, step: 0.1 } };
    const hold = { id: base + 11, name: 'Holding current', symbol: 'holdingCurrent', displaySymbol: 'I_0', value: neuron.hold, unit: '', mode: 'constant' };
    const onset = { id: base + 12, name: 'Step time', symbol: 'stepTime', displaySymbol: 't_{\\mathrm{on}}', value: stepTime, unit: 'ms', mode: 'constant' };
    const voltageParameters = [current, hold, onset];
    let input = `\\begin{cases} \\mathrm{holdingCurrent} & t < \\mathrm{stepTime} \\\\ \\mathrm{current} & \\text{otherwise} \\end{cases}`;
    if (neuron.pulse) {
        const pulse = { id: base + 13, name: 'Pulse current', symbol: 'pulse', value: neuron.pulse.current, unit: '', mode: 'constant' };
        const start = { id: base + 14, name: 'Pulse time', symbol: 'pulseTime', displaySymbol: 't_{\\mathrm{p}}', value: neuron.pulse.start, unit: 'ms', mode: 'constant' };
        const length = { id: base + 15, name: 'Pulse length', symbol: 'pulseLength', displaySymbol: '\\Delta t_{\\mathrm{p}}', value: neuron.pulse.length, unit: 'ms', mode: 'constant' };
        voltageParameters.push(pulse, start, length);
        input += ` + \\begin{cases} \\mathrm{pulse} & t \\ge \\mathrm{pulseTime} \\land t < \\mathrm{pulseTime} + \\mathrm{pulseLength} \\\\ 0 & \\text{otherwise} \\end{cases}`;
    }
    const a = { id: base + 20, name: 'Recovery rate', symbol: 'a', value: neuron.a, unit: 'ms⁻¹', mode: 'constant' };
    const b = { id: base + 21, name: 'Sensitivity', symbol: 'b', value: neuron.b, unit: '', mode: 'constant' };

    const definition = { id, states: states.map((entry) => ({ ...entry, label: entry.name })) };
    const reset = (resetId, stateId, value, parameters = []) => {
        const made = resetFromFields(definition, { id: resetId, stateId, parameters }, { condition: 'v \\ge 30', value });
        if (!made.when.mathJson || made.value.mathJson === null) throw new Error(`The reset ${value} could not be read.`);
        const used = new Set(made.bindings.map((binding) => binding.symbol));
        made.bindings = resetBindingCandidates(definition, made).filter((binding) => used.has(binding.symbol)).map(({ label, ...binding }) => binding);
        return made;
    };
    const c = { id: base + 31, name: 'Reset potential', symbol: 'c', value: neuron.c, unit: 'mV', mode: 'constant' };
    const d = { id: base + 33, name: 'Recovery jump', symbol: 'd', value: neuron.d, unit: '', mode: 'constant' };

    // Two by two, in the figure's reading order: four neurons a row would not leave their names room on the canvas.
    const row = Math.floor(index / 2);
    const column = index % 2;
    return {
        id, name: neuron.name, type: 'Izhikevich neuron', enabled: true, numerics: { substepsPerGlobalStep: 1, integration: 'semiImplicit' },
        position: [column * 22 - 11, 12.75 - row * 8.5, 0], states,
        sourceTerms: [
            ownPart(id, base + 4, ids.v, 'v', `0.04 v^2 + 5 v + 140 - u + ${input}`,
                [state('v'), state('u'), ...voltageParameters.map(parameter), time], voltageParameters),
            ownPart(id, base + 5, ids.u, 'u', 'a \\left(b v - u\\right)', [state('v'), state('u'), parameter(a), parameter(b)], [a, b])
        ],
        resets: [reset(base + 30, ids.v, 'c', [c]), reset(base + 32, ids.u, 'u + d', [d]), reset(base + 34, ids.n, 'n + 1')],
        appearance: { type: 'primitive', shape: 'sphere', color: index < 4 ? '#c0613f' : '#3f7fc0' },
        description: neuron.description
    };
}

export function spikingNeuronGalleryProject({ runs = [asDrawnRun] } = {}) {
    return {
        format: 'konjugate', version: 1, requires: ['resets'], ownership: exampleOwnership('Spiking Neuron Gallery'), metadata: { units: 'SI' },
        runConfigurations: runs.map((run) => ({ ...run })),
        activeRunConfigurationId: runs[0].id,
        nodes: neurons.map(neuronNode),
        edges: []
    };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'papers', 'spikingNeuronGallery.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(spikingNeuronGalleryProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
