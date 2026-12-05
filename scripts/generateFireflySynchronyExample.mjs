/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/papers/fireflySynchrony.kjt: the pulse-coupled oscillators of Mirollo and Strogatz (1990), "Synchronization of
// pulse-coupled biological oscillators", SIAM Journal on Applied Mathematics 50(6), 1645–1662, with Peskin's dynamics, their equation (1.1):
//   dx/dt = S0 − γ x,   0 ≤ x ≤ 1,
// each oscillator one node, firing when x reaches 1 and going back to 0, a node's own reset. The pulse coupling, their rule (1.2), is a
// relationship between every pair, written as resets at events (docs/proposals/resetAtEvent.md, stage 3): when one end fires, the other's x
// jumps up by ε, or, if that would take it to 1 or past, it is absorbed: it goes to 0 with the one that fired, and does not fire itself at
// that instant, the paper's own convention (p. 1656: "the oscillators that get absorbed do not fire"). Every reset reads the values just
// before the instant, so a group that fires together kicks each other oscillator by ε once (Konjugate takes the first of a state's resets
// at one instant): the non-additive pulse the paper's theorem also covers (p. 1655). Run it with:
//   node scripts/generateFireflySynchronyExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { relationshipResetFromFields, resetBindingCandidates, resetFromFields } from '../src/resets.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

// The paper's figure 5 constants: S0 = 2 and γ = 1, so each oscillator's own period is T = ln(S0 / (S0 − γ)) / γ = ln 2.
export const drive = 2;
export const leak = 1;
export const period = Math.log(drive / (drive - leak)) / leak;

// A small, seeded generator, so the starting states are the same on every computer.
export function seeded(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// N starting states drawn uniformly from [0, 1) and put in ascending order, as the paper's simulation did (p. 1653), to 6 decimals so the
// file reads them as typed.
export function startingStates(count, seed) {
    const draw = seeded(seed);
    return Array.from({ length: count }, () => Number(draw().toFixed(6))).sort((a, b) => a - b);
}

// The example's own: ten fireflies, a pulse of 0.1, and a run of 15 periods.
export const exampleCount = 10;
export const exampleSeed = 2;
export const examplePulse = 0.1;
export const exampleRun = Object.freeze({
    id: 5, name: 'Fifteen periods', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 10.4, method: 'dormandPrince54',
    tolerance: { relative: 1e-10, absolute: 1e-12 }
});

const sharedIds = { drive: 10, leak: 11, pulse: 12 };

function ownPart(id, stateId, nodeId, parameters) {
    const latex = '\\mathrm{drive} - \\mathrm{leak}\\,x';
    const bindings = [{ kind: 'state', nodeId, stateId, symbol: 'x' }, ...parameters.map((entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol }))];
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return { id, state: 'x', expression: latex, expressionModel: { latex, bindings, output: { stateId }, mathJson: read.mathJson }, parameters };
}

function nodeReset(definition, resetId, stateId, condition, value) {
    const made = resetFromFields(definition, { id: resetId, stateId, parameters: [] }, { condition, value });
    if (!made.when.mathJson || made.value.mathJson === null) throw new Error(`The reset ${condition}: ${value} could not be read.`);
    const used = new Set(made.bindings.map((binding) => binding.symbol));
    made.bindings = resetBindingCandidates(definition, made).filter((binding) => used.has(binding.symbol)).map(({ label, ...binding }) => binding);
    return made;
}

// One firefly: x rising towards S0/γ, reset to 0 when it passes 1. With `record`, a second state, Last flash, set to the time at each of its
// own firings (not at an absorption), so a run's samples give every firing time exactly: the reproduction's raster.
function fireflyNode(index, count, start, record) {
    const id = 100 + 10 * index;
    const stateId = id + 1;
    const states = [{ id: stateId, name: 'Excitation', symbol: 'x', initialValue: start, unit: '', kind: 'rate' }];
    if (record) states.push({ id: id + 2, name: 'Last flash', symbol: 'flash', initialValue: -1, unit: 's', kind: 'rate' });
    const parameters = [
        { id: id + 3, name: 'Drive', symbol: 'drive', displaySymbol: 'S_0', value: drive, unit: '', mode: 'constant', sharedParameterId: sharedIds.drive },
        { id: id + 4, name: 'Leak', symbol: 'leak', displaySymbol: '\\gamma', value: leak, unit: '', mode: 'constant', sharedParameterId: sharedIds.leak }
    ];
    const definition = { id, states: states.map((entry) => ({ ...entry, label: entry.name })) };
    const resets = [nodeReset(definition, id + 5, stateId, 'x > 1', '0')];
    if (record) resets.push(nodeReset(definition, id + 6, id + 2, 'x > 1', 't'));
    // On a circle, the first at the top, going clockwise, so the canvas draws the complete graph the coupling is.
    const angle = Math.PI / 2 - (2 * Math.PI * index) / count;
    const radius = count <= 12 ? 30 : count * 2.5;
    return {
        id, name: `Firefly ${index + 1}`, type: 'Integrate-and-fire oscillator', enabled: true, numerics: { substepsPerGlobalStep: 1 },
        position: [Number((radius * Math.cos(angle)).toFixed(3)), Number((radius * Math.sin(angle)).toFixed(3)), 0],
        states, sourceTerms: [ownPart(id + 7, stateId, id, parameters)], resets,
        appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' }
    };
}

// The pulses between two fireflies, both ways: when either fires, the other jumps up by ε, or is absorbed (goes to 0) when the jump would
// take it to 1 or past. `chain` instead writes the plain jump, x + ε, leaving a firefly taken past 1 to fire its own reset in the next round
// of the instant, a chain reaction (used only to show how that convention differs; the example does not use it).
function pulses(edgeId, source, target, chain) {
    const sourceState = source.states[0];
    const targetState = target.states[0];
    const epsilon = { id: edgeId + 1, name: 'Pulse strength', symbol: 'epsilon', displaySymbol: '\\varepsilon', value: examplePulse, unit: '', mode: 'constant', sharedParameterId: sharedIds.pulse };
    const edge = {
        id: edgeId, name: `Pulses ${source.name.replace('Firefly ', '')}–${target.name.replace('Firefly ', '')}`,
        source: { nodeId: source.id, stateId: sourceState.id }, target: { nodeId: target.id, stateId: targetState.id },
        directionality: 'directed', enabled: true, equation: '',
        equationModel: { latex: '', output: { role: 'target', stateId: targetState.id }, bindings: [], mathJson: null },
        parameters: [epsilon], resets: [], appearance: { color: '#d9b43c', offset: 0 }
    };
    const kick = (other) => (chain
        ? `\\mathrm{${other}} + \\mathrm{epsilon}`
        : `\\begin{cases} \\mathrm{${other}} + \\mathrm{epsilon} & \\mathrm{${other}} + \\mathrm{epsilon} < 1 \\\\ 0 & \\text{otherwise} \\end{cases}`);
    const nodes = [source, target];
    for (const [resetId, role, stateId, firing, other] of [
        [edgeId + 2, 'target', targetState.id, 'sourceX', 'targetX'],
        [edgeId + 3, 'source', sourceState.id, 'targetX', 'sourceX']
    ]) {
        const { reset } = relationshipResetFromFields(edge, nodes, { id: resetId, role, stateId }, { condition: `\\mathrm{${firing}} > 1`, value: kick(other) });
        if (!reset.when.mathJson || reset.value.mathJson === null) throw new Error(`The pulse ${reset.when.latex}: ${reset.value.latex} could not be read.`);
        reset.bindings = reset.bindings.filter((binding) => binding.kind !== 'time');
        edge.resets.push(reset);
    }
    return edge;
}

export function fireflySynchronyProject({
    count = exampleCount, starts = startingStates(count, exampleSeed), pulse = examplePulse, runs = [exampleRun], record = false, chain = false
} = {}) {
    const nodes = starts.map((start, index) => fireflyNode(index, starts.length, start, record));
    const edges = [];
    let edgeId = 10000;
    for (let i = 0; i < nodes.length; ++i) {
        for (let j = i + 1; j < nodes.length; ++j) {
            edges.push(pulses(edgeId, nodes[i], nodes[j], chain));
            edgeId += 10;
        }
    }
    return {
        format: 'konjugate', version: 1, requires: ['resets'], ownership: exampleOwnership('Firefly Synchrony'), metadata: { units: 'SI' },
        sharedParameters: [
            { id: sharedIds.drive, name: 'Drive', symbol: 'drive', displaySymbol: 'S_0', value: drive, unit: '', mode: 'constant' },
            { id: sharedIds.leak, name: 'Leak', symbol: 'leak', displaySymbol: '\\gamma', value: leak, unit: '', mode: 'constant' },
            { id: sharedIds.pulse, name: 'Pulse strength', symbol: 'epsilon', displaySymbol: '\\varepsilon', value: pulse, unit: '', mode: 'live',
                control: { minimum: 0, maximum: 1, step: 0.01 } }
        ],
        runConfigurations: runs.map((run) => ({ ...run })),
        activeRunConfigurationId: runs[0].id,
        nodes,
        edges
    };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'papers', 'fireflySynchrony.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(fireflySynchronyProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
