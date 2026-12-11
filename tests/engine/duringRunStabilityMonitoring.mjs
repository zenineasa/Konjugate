/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Permanent regression test for the during-run phase of
// docs/proposals/numericalStabilityDiagnostics.md, run against the real compiled engine binary
// end to end -- confirms the protobuf StabilityFindingReport field on ResultFile (not JSON, see
// protocol/engineProtocol.proto's own comment on why report-shaped data lives in real protobuf
// fields) round-trips correctly through the real `run` CLI and src/engineProtocol.mjs's decoder.
// Same exact-hand-verifiable fixture as tests/engine/postRunStabilityDiagnostics.mjs and
// engine/tests/duringRunStabilityMonitorTests.cpp: dx/dt = -21x, globalTimeStep=0.1 puts
// substeps=1 just past the |1 - stepSize·decayRate| <= 1 stability boundary.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { decodeProjectFile, encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';

function execute(command, args) {
    return new Promise((resolveExec, reject) => {
        const child = spawn(command, args, { stdio: 'inherit' });
        child.once('error', reject);
        child.once('exit', (code) => resolveExec(code));
    });
}

const decayRate = 21;
const globalTimeStep = 0.1;

function decayDocument(substeps) {
    return {
        format: 'konjugate', version: 1,
        nodes: [{
            id: 1, name: 'Decay',
            states: [{ id: 11, name: 'X', symbol: 'x', initialValue: 1 }],
            sourceTerms: [{
                id: 21, state: 'x', expression: '-\\mathrm{decayRate} \\cdot x',
                parameters: [{ id: 22, name: 'Decay rate', symbol: 'decayRate', value: decayRate, mode: 'constant' }],
                expressionModel: {
                    latex: '-\\mathrm{decayRate} \\cdot x', output: { stateId: 11 },
                    bindings: [
                        { kind: 'state', stateId: 11, symbol: 'x', label: 'x' },
                        { kind: 'parameter', parameterId: 22, symbol: 'decayRate', label: 'decayRate' }
                    ],
                    mathJson: ['Multiply', ['Negate', 'decayRate'], 'x']
                }
            }],
            numerics: { substepsPerGlobalStep: substeps }
        }],
        edges: []
    };
}

async function runOnce(executable, directory, label, document, stabilityMonitoring, timing = {}) {
    const inputPath = join(directory, `${label}.kjt`);
    const configPath = join(directory, `${label}.config.json`);
    const outputPath = join(directory, `${label}.result.bin`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configPath, JSON.stringify({
        name: label, targetTime: 2, globalTimeStep, outputInterval: globalTimeStep, ...timing,
        ...(stabilityMonitoring ? { stabilityMonitoring } : {})
    }));
    assert.equal(await execute(executable, ['run', inputPath, '--configuration', configPath, '--output', outputPath]), 0, `${label}: run must succeed.`);
    return decodeResultFile(await readFile(outputPath));
}

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

const directory = await mkdtemp(join(tmpdir(), 'konjugateDuringRunStabilityMonitoring-'));
try {
    const unmonitored = await runOnce(executable, directory, 'unmonitored', decayDocument(1), undefined);
    assert.deepEqual(unmonitored.stabilityFindings, [], 'An unmonitored run must never produce stability findings, however unstable the model.');
    console.log('✓ an unmonitored run (the default) produces no stability findings.');

    const monitored = await runOnce(executable, directory, 'monitored', decayDocument(1), { nodeIds: [1] });
    assert.ok(monitored.stabilityFindings.length >= 2, 'A monitored, genuinely unstable run should produce at least a Tier 1 and a Tier 2 finding.');
    const growthFinding = monitored.stabilityFindings.find((finding) => finding.code === 'duringRunGrowthTrend');
    const confirmingFinding = monitored.stabilityFindings.find((finding) => finding.code === 'duringRunPotentiallyUnstable');
    assert.ok(growthFinding, 'Tier 1 (duringRunGrowthTrend) should fire.');
    assert.ok(confirmingFinding, 'Tier 2 (duringRunPotentiallyUnstable) should fire, confirmed via the same assessNodeStability() the pre-run phase uses.');
    assert.equal(growthFinding.nodeId, 1);
    assert.equal(growthFinding.stateId, 11, 'A Tier 1 finding must identify the specific state, not just the node.');
    assert.equal(confirmingFinding.stateId, 0, 'A Tier 2 finding is about the node as a whole, not one state -- stateId 0 means "no state".');
    assert.ok(Number.isFinite(growthFinding.globalTime) && growthFinding.globalTime > 0,
        'globalTime must decode as a real, finite double through the protobuf field, not a JSON-string number.');
    console.log(`✓ a monitored, genuinely unstable run produces both tiers, correctly attributed (node ${growthFinding.nodeId}, state ${growthFinding.stateId}, at t=${growthFinding.globalTime}).`);

    const stable = await runOnce(executable, directory, 'stable', decayDocument(8), { nodeIds: [1] });
    assert.deepEqual(stable.stabilityFindings, [], 'A monitored but genuinely stable, well-substepped run should produce no findings.');
    console.log('✓ a monitored, stable run stays silent.');

    // Growth that a reset ends is the model's own, not a developing instability (docs/proposals/resetAtEvent.md): Izhikevich's regular
    // spiking and chattering neurons, whose potential grows each step until its firing resets it, and the bouncing ball, whose fall its
    // bounce ends, stay quiet, monitored, though their Jacobian at an upstroke is locally unstable.
    const bundled = async (path) => JSON.parse(await decodeProjectFile(await readFile(new URL(`../../examples/${path}`, import.meta.url))));
    const gallery = await bundled('papers/spikingNeuronGallery.kjt');
    const galleryRun = gallery.runConfigurations[0];
    for (const [nodeId, name] of [[100, 'regular spiking'], [300, 'chattering']]) {
        const neuron = await runOnce(executable, directory, `neuron${nodeId}`, gallery, { nodeIds: [nodeId] },
            { targetTime: galleryRun.targetTime, globalTimeStep: galleryRun.globalTimeStep, outputInterval: galleryRun.outputInterval });
        assert.deepEqual(neuron.stabilityFindings, [], `The ${name} neuron's spikes, each ended by its reset, are not instability.`);
    }
    const ball = await bundled('bouncingBall.kjt');
    const bounced = await runOnce(executable, directory, 'ball', ball, { nodeIds: ball.nodes.map((node) => node.id) }, { targetTime: 5, globalTimeStep: 0.01, outputInterval: 0.01 });
    assert.deepEqual(bounced.stabilityFindings, [], 'The ball\'s falls, each ended by its bounce, are not instability.');
    console.log('✓ growth a reset ends (Izhikevich RS and CH neurons, the bouncing ball) is not flagged.');

    // A node with a reset that never ends its growth is still flagged, both tiers, once the growth has run away.
    const guarded = decayDocument(1);
    guarded.requires = ['resets'];
    guarded.nodes[0].resets = [{ id: 31, state: 'x', stateId: 11, when: { latex: 'x > 10^{12}', mathJson: ['Greater', 'x', 1e12] }, value: { latex: '0', mathJson: 0 },
        bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'x' }], parameters: [] }];
    const runaway = await runOnce(executable, directory, 'runaway', guarded, { nodeIds: [1] }, { targetTime: 10 });
    assert.ok(runaway.stabilityFindings.some((finding) => finding.code === 'duringRunGrowthTrend'), 'Growth no reset ends is still flagged.');
    assert.ok(runaway.stabilityFindings.some((finding) => finding.code === 'duringRunPotentiallyUnstable'), 'And still confirmed by the re-check.');
    console.log('✓ a node with a reset that never ends its runaway growth is still flagged, both tiers.');

    // A program's Update state is watched when the program reads a state: here it reads its own (u = 1.5 · prev, prev bound to u), so u
    // runs away and is flagged. Only a program that reads parameters and the time alone (a noise source, as the Spiking Neuron Network's
    // Thalamus; tests/engine/spikingNeuronNetwork.mjs) has its Update states left out of the growth check.
    const doubler = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, edges: [], nodes: [{
            id: 1, name: 'Controller', position: [0, 0, 0], appearance: { type: 'primitive', shape: 'box', color: '#2f6970' }, sourceTerms: [],
            states: [{ id: 11, name: 'U', symbol: 'u', initialValue: 1, unit: '', kind: 'update' }],
            implementation: {
                kind: 'python', providerApiVersion: 2,
                source: 'from konjugate.v2 import Input, Node, Output\n\n\nclass Doubler(Node):\n    prev = Input("")\n    u = Output("")\n\n'
                    + '    def evaluate(self, t, x):\n        return self.outputs(u=1.5 * x.prev)\n',
                bindings: [{ key: 'prev', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'u', stateId: 11 }]
            }
        }]
    };
    const python = { executionMode: 'inProcess', python: { sdkPath: join(import.meta.dirname, '..', '..', 'engine', 'sdk', 'python') } };
    const fedBack = await runOnce(executable, directory, 'programRunaway', doubler, { nodeIds: [1] },
        { targetTime: 40, globalTimeStep: 1, outputInterval: 1, providers: python, execution: { backend: 'serial' } });
    const last = fedBack.samples.at(-1).states.find((state) => state.stateId === 11).value;
    assert.ok(last > 1e7, `u runs away (${last}).`);
    const programFinding = fedBack.stabilityFindings.find((finding) => finding.code === 'duringRunGrowthTrend');
    assert.ok(programFinding, 'A program feeding its Update state back into itself is flagged.');
    assert.equal(programFinding.nodeId, 1);
    assert.equal(programFinding.stateId, 11);
    console.log('✓ a program whose Update state feeds back into itself (u = 1.5 · prev) is flagged.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
