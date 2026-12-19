/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the assistant's resets do when run (docs/proposals/assistantDriftCheck.md, stage 1): the recorded reference answers of the evaluation's
// reset cases (evals/assistant/reference.json), applied by the assistant's own operations to the models those cases start from, run by the
// engine:
//   - the falling ball bounces at the floor at the instant it reaches it, keeping 80% of its speed;
//   - when Neuron A reaches its threshold it is set to 0 and the synapse kicks Neuron B by 0.2 at the same instant;
//   - the stomach receives 10 mg every 8 hours, at 8 h and 16 h, and not at the start.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEvalBase } from '../../evals/assistant/assistantEvalFiles.mjs';
import { applyAssistantProposal } from '../../src/assistantOperations.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

const { responses } = JSON.parse(await readFile(new URL('../../evals/assistant/reference.json', import.meta.url), 'utf8'));
const directory = await mkdtemp(join(tmpdir(), 'konjugateAssistantResets-'));

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// The case's model with its reference answer applied, run under `configuration`: the result, and the applied document.
async function runCase(caseId, modelId, configuration) {
    const { document } = applyAssistantProposal(await loadEvalBase(modelId), responses[caseId]);
    const modelPath = join(directory, `${caseId}.kjt`);
    const configurationPath = join(directory, `${caseId}.json`);
    const outputPath = join(directory, `${caseId}.kjr`);
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({ name: caseId, ...configuration }));
    const { code, diagnostics } = await execute(['run', modelPath, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, `${caseId} must run: ${diagnostics}`);
    return { result: decodeResultFile(await readFile(outputPath)), document };
}
const resetEvents = (result) => result.integration.eventList.filter((event) => event.resetId !== undefined);

try {
    {
        const { result, document } = await runCase('bounceBallRestitution', 'fallingBall', { method: 'dormandPrince54', targetTime: 1, globalTimeStep: 2 ** -6, outputInterval: 2 ** -6, tolerance: { relative: 1e-10, absolute: 1e-12 } });
        const velocity = document.nodes[0].states.find((state) => state.symbol === 'velocity');
        const [first] = resetEvents(result);
        const landing = Math.sqrt(2 * 2 / 9.81);
        assert.ok(Math.abs(first.time - landing) < 1e-6, `The ball reaches the floor at ${landing} s, not ${first.time} s.`);
        assert.equal(first.stateId, velocity.id);
        assert.ok(Math.abs(first.after + 0.8 * first.before) < 1e-9, `It keeps 80% of its speed: ${first.before} → ${first.after}.`);
        assert.ok(first.before < -6 && first.after > 4.9, 'It falls onto the floor and leaves it upwards.');
    }
    {
        const { result, document } = await runCase('pulseCoupledNeurons', 'twoNeurons', { method: 'dormandPrince54', targetTime: 0.05, globalTimeStep: 2 ** -10, outputInterval: 2 ** -10, tolerance: { relative: 1e-10, absolute: 1e-12 } });
        const voltageA = document.nodes[0].states[0].id;
        const voltageB = document.nodes[1].states.find((state) => state.symbol === 'voltage').id;
        const events = resetEvents(result);
        const threshold = 0.02 * Math.log(6);
        const fired = events.find((event) => event.stateId === voltageA);
        const kicked = events.find((event) => event.stateId === voltageB);
        assert.ok(fired && kicked, 'Neuron A fires and Neuron B is kicked.');
        assert.ok(Math.abs(fired.time - threshold) < 1e-6, `Neuron A reaches 1 at ${threshold} s, not ${fired.time} s.`);
        assert.equal(kicked.time, fired.time, 'The kick arrives at the instant Neuron A fires.');
        assert.equal(fired.after, 0);
        assert.ok(Math.abs(kicked.after - kicked.before - 0.2) < 1e-12, `Neuron B is kicked by 0.2: ${kicked.before} → ${kicked.after}.`);
    }
    {
        const { result } = await runCase('periodicDose', 'drugDose', { method: 'dormandPrince54', targetTime: 60000, globalTimeStep: 60, outputInterval: 600, tolerance: { relative: 1e-9, absolute: 1e-9 } });
        const doses = resetEvents(result);
        assert.deepEqual(doses.map((event) => Math.round(event.time)), [28800, 57600], 'A dose at 8 h and at 16 h, none at the start.');
        for (const dose of doses) assert.ok(Math.abs(dose.after - dose.before - 10) < 1e-9, `Each dose adds 10 mg: ${dose.before} → ${dose.after}.`);
    }
    console.log('assistantResets: the assistant\'s reset answers bounce, fire and dose as asked.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
