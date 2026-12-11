/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Spiking Neuron Network example's model (scripts/generateSpikingNeuronNetworkExample.mjs), at 72 neurons, whose Synapses array has
// 5,112 members each with a weight of its own (a perMember column):
//   - it validates and runs exactly as the same model with its arrays expanded into ordinary relationships, every sample to the bit,
//     and so does a run continued from a checkpoint halfway: the members' own values read from their column when the array is compiled
//     once, validation checking one member of each kind of ends whole, and Euler's record of which resets hold kept as runs (version 2,
//     written above 4,096 resets);
//   - its result lists the first thousand of its resets, with how many there are, how many are a relationship's and the latest substep;
//   - its membrane potentials are those of the paper's own program (Izhikevich 2003, written out below) on the same neurons, weights and
//     thalamic currents, every one to the bit, its synaptic inputs summed in the order Konjugate adds them.
//   node tests/engine/spikingNeuronNetwork.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentForEngine } from '../../src/components.mjs';
import { decodeProjectFile, encodeProjectFile } from '../../src/projectFile.mjs';
import { expandRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { drawNetwork, neuronStateIds, spikingNeuronNetworkProject } from '../../scripts/generateSpikingNeuronNetworkExample.mjs';
import { assertContinues, assertSameRun, engineRunner, sampleDigest } from './fixtures/sameRun.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
// The Thalamus is a Python program: the engine's Python finds the SDK as tests/engine/exampleDigests.mjs gives it.
process.env.PYTHONPATH = process.env.KONJUGATE_PYTHON_SDK ?? join(import.meta.dirname, '..', '..', 'engine', 'sdk', 'python');

const excitatory = 57;
const inhibitory = 15;
const count = excitatory + inhibitory;
const run = { id: 70, name: 'network', globalTimeStep: 1, outputInterval: 1, targetTime: 200 };

// The paper's program: per millisecond, the thalamic currents I (here the run's own, as its Thalamus drew them), the neurons at 30 or
// more reset (v = c, u = u + d) and their weights added to every neuron's input, v moved by two half steps of 0.5 ms, u by one of 1 ms.
// The synaptic input is summed as Konjugate adds it: a neuron's own spike's weight first, then the others' in the array's order.
function paperProgram(noise, steps) {
    const { neurons, weights } = drawNetwork({ excitatory, inhibitory });
    const v = new Float64Array(count).fill(-65);
    const u = Float64Array.from(neurons, (neuron) => Number((neuron.b * -65).toPrecision(6)));
    const potentials = [];
    for (let t = 1; t <= steps; ++t) {
        const fired = [];
        for (let i = 0; i < count; ++i) if (v[i] >= 30) fired.push(i);
        for (const j of fired) { v[j] = neurons[j].c; u[j] += neurons[j].d; }
        const synaptic = new Float64Array(count);
        for (let i = 0; i < count; ++i) {
            let sum = fired.includes(i) ? 0 + weights[i * count + i] : 0;
            for (const j of fired) if (j !== i) sum += weights[i * count + j];
            synaptic[i] = sum;
        }
        for (let i = 0; i < count; ++i) {
            const current = noise[t - 1][i];
            for (let half = 0; half < 2; ++half) v[i] += 0.5 * ((0.04 * (v[i] * v[i]) + 5 * v[i] + 140 - u[i] + synaptic[i]) + current);
            u[i] = u[i] + neurons[i].a * (neurons[i].b * v[i] - u[i]);
        }
        potentials.push(Float64Array.from(v));
    }
    return potentials;
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateSpikingNetwork-'));
const { validate, run: runEngine } = engineRunner(executable, directory);
try {
    const project = spikingNeuronNetworkProject({ excitatory, inhibitory, runs: [run] });
    const file = `${JSON.stringify(project, null, 4)}\n`;
    const arrayPath = join(directory, 'array.kjt');
    const expandedPath = join(directory, 'expanded.kjt');
    await writeFile(arrayPath, await encodeProjectFile(contentForEngine(file)));
    await writeFile(expandedPath, await encodeProjectFile(contentForEngine(`${JSON.stringify(expandRelationshipArrays(JSON.parse(file)), null, 4)}\n`)));
    const members = count * (count - 1);
    assert.ok(members > 4096, 'Enough resets for Euler\'s record to be kept as runs.');

    const arrayReport = await validate(arrayPath);
    const expandedReport = await validate(expandedPath);
    assert.deepEqual(arrayReport.issues, expandedReport.issues, 'Validation says the same of the array as of its expanded model.');

    const fromArray = await runEngine(arrayPath, run);
    const fromExpanded = await runEngine(expandedPath, run);
    assertSameRun(fromArray, fromExpanded, 'the network');
    const mid = Math.floor(fromArray.checkpoints.length / 2);
    const continued = await runEngine(arrayPath, { ...run, name: 'continued', startCheckpoint: fromArray.checkpoints[mid] });
    const continuedExpanded = await runEngine(expandedPath, { ...run, name: 'continued', startCheckpoint: fromExpanded.checkpoints[mid] });
    assertSameRun(continued, continuedExpanded, 'the network continued');
    assertContinues(continued, fromArray, continuedExpanded, fromExpanded, fromArray.checkpoints[mid], 'the network');
    console.log(`✓ ${count} neurons, ${members} synapses with a weight each: the expanded model's bits, continued from a checkpoint too`);

    // Every neuron's six resets, then a reset for each member of both arrays.
    const resets = fromArray.resetsAtSubsteps;
    assert.equal(resets.resets.length, 1000);
    assert.equal(resets.count, 6 * count + members + count);
    assert.equal(resets.relationshipResets, members + count);
    assert.equal(resets.latestSubstep, 1);
    assert.deepEqual(fromExpanded.resetsAtSubsteps.resets, resets.resets);
    console.log(`✓ the result lists 1000 of its ${resets.count} resets and says how many there are`);

    // Monitored as the app runs it, every node watched: the Thalamus's currents, set by its program each step, are no instability.
    const monitored = await runEngine(arrayPath, { ...run, name: 'monitored', stabilityMonitoring: { nodeIds: project.nodes.map((node) => node.id) } });
    assert.deepEqual(monitored.stabilityFindings ?? [], [], 'No finding of a growth trend in a program\'s values or the neurons.');
    assert.equal(sampleDigest(monitored), sampleDigest(fromArray), 'Monitoring changes no sample.');
    console.log('✓ monitored as the app runs it: no stability finding, the same bits');

    // The shipped example itself, all 1,000 neurons, monitored as the app runs it for its first 100 ms: its Thalamus reads only its two
    // spreads, so the currents it sets are not watched, and nothing in it is flagged.
    const shipped = JSON.parse(await decodeProjectFile(await readFile(new URL('../../examples/papers/spikingNeuronNetwork.kjt', import.meta.url))));
    const shippedPath = join(directory, 'shipped.kjt');
    await writeFile(shippedPath, await encodeProjectFile(contentForEngine(`${JSON.stringify(shipped, null, 4)}\n`)));
    const shippedRun = shipped.runConfigurations[0];
    const shippedMonitored = await runEngine(shippedPath, { ...shippedRun, name: 'shippedMonitored', targetTime: 100,
        stabilityMonitoring: { nodeIds: shipped.nodes.map((node) => node.id) } });
    assert.deepEqual(shippedMonitored.stabilityFindings ?? [], [], 'The shipped example, monitored, has no stability finding.');
    console.log(`✓ the shipped example (${shipped.nodes.length} nodes), monitored for 100 ms: no stability finding`);

    const place = new Map(fromArray.samples[0].states.map((state, index) => [state.stateId, index]));
    const noise = fromArray.samples.map((sample) => Array.from({ length: count }, (_, i) => sample.states[place.get(200001 + i)].value));
    const potentials = paperProgram(noise, run.targetTime);
    let spikes = 0;
    for (let t = 1; t <= run.targetTime; ++t) {
        for (let i = 0; i < count; ++i) {
            const paper = potentials[t - 1][i];
            // A neuron at 30 or more is reset at that instant in Konjugate, at the next millisecond's start in the paper's program.
            if (paper >= 30) { ++spikes; continue; }
            assert.equal(fromArray.samples[t].states[place.get(neuronStateIds(i + 1).v)].value, paper, `Neuron ${i + 1}'s v at ${t} ms`);
        }
    }
    assert.ok(spikes > 50, `The network spiked (${spikes}).`);
    console.log(`✓ every membrane potential is the paper's program's, to the bit, over ${run.targetTime} ms and ${spikes} spikes`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
