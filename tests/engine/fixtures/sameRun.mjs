/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An engine run of a model with a relationship array against its expanded model's, bit for bit: shared by tests/engine/relationshipArrays.mjs
// and the differential fuzzing (tests/engine/differentialFuzz.mjs), with the engine runs they make.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { decodeResultFile } from '../../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../../src/reportProtocol.mjs';

// The engine `executable` run on files in `directory`: { execute, validate, run }.
export function engineRunner(executable, directory) {
    const execute = (args, engine = executable) => new Promise((resolve, reject) => {
        const child = spawn(engine, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
    // The validation report, asserted valid unless `valid` is false.
    const validate = async (path, { valid = true } = {}) => {
        const reportPath = `${path}.report`;
        const { code, diagnostics } = await execute(['validate', path, '--report', reportPath]);
        const report = decodeValidationReport(await readFile(reportPath));
        if (valid) assert.ok(code === 0 && report.valid, `Not valid: ${diagnostics} ${report.issues.map((issue) => `${issue.code} ${JSON.stringify(issue.arguments ?? [])}`).join('; ')}`);
        return report;
    };
    const run = async (path, configuration) => {
        const configurationPath = `${path}.${configuration.name}.json`;
        const outputPath = `${path}.${configuration.name}.kjr`;
        await writeFile(configurationPath, JSON.stringify(configuration));
        const { code, diagnostics } = await execute(['run', path, '--configuration', configurationPath, '--output', outputPath]);
        assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
        return decodeResultFile(await readFile(outputPath), { checkpoints: 'all' });
    };
    return { execute, validate, run, directory, path: (name) => join(directory, name) };
}

// Every sample's time and states as the bytes of their doubles, so -0 and 0, and every last bit, count.
export function sampleDigest(result) {
    const hash = createHash('sha256');
    for (const sample of result.samples) {
        hash.update(new Uint8Array(new Float64Array([sample.time]).buffer));
        for (const state of sample.states) {
            hash.update(String(state.stateId));
            hash.update(new Uint8Array(new Float64Array([state.value]).buffer));
        }
    }
    return hash.digest('hex');
}

// Every checkpoint but its id, new at every run: its states, and the method's solver state, every switching function's latch and arming
// among it, unless the array's one-ended conditions share their functions node by node (recommendation 20, reported as the execution's
// evaluatedSwitchingFunctions), which keeps that state once per node: then all of the checkpoint but the solver state's bytes.
function checkpointsOf(result, sharing) {
    return (result.checkpoints ?? []).map(({ uuid: unusedId, solver, ...checkpoint }) => {
        if (!sharing) return { ...checkpoint, solver };
        const { state: unusedState, ...kind } = solver;
        return { ...checkpoint, solver: kind };
    });
}

// The result's header, every reset and event it lists with the reset and state it names, and the switching conditions it counts, but for
// the execution's timings and counts.
function headerOf(result) {
    const { samples: unusedSamples, checkpoints: unusedCheckpoints, execution: unusedExecution, ...header } = result;
    return header;
}

// An array's run against its expanded model's: the same bits in every sample, checkpoint and header. With `sharing`, the array's one-ended
// conditions must share their switching functions (fewer evaluated than the expanded model's).
export function assertSameRun(fromArray, fromExpanded, label, { sharing = false } = {}) {
    const shared = fromArray.execution?.evaluatedSwitchingFunctions;
    assert.equal(fromExpanded.execution?.evaluatedSwitchingFunctions, undefined, `${label}: the expanded model shares a switching function`);
    if (sharing) assert.ok(shared < fromArray.integration.switchingConditions, `${label}: no switching function is shared (${shared} of ${fromArray.integration?.switchingConditions})`);
    assert.equal(fromArray.samples.length, fromExpanded.samples.length, `${label}: the sample counts differ`);
    assert.equal(sampleDigest(fromArray), sampleDigest(fromExpanded), `${label}: the samples are not the expanded model's, bit for bit`);
    assert.deepEqual(checkpointsOf(fromArray, shared !== undefined), checkpointsOf(fromExpanded, shared !== undefined), `${label}: the checkpoints differ`);
    assert.deepEqual(headerOf(fromArray), headerOf(fromExpanded), `${label}: the result headers differ`);
}

// A run continued from a checkpoint gives the uninterrupted run's samples from it on, bit for bit, wherever the expanded model's does (a
// continued Dormand–Prince run can count its time from the checkpoint a rounding off the uninterrupted run's, 1.63 for 1.6300000000000001,
// and land its steps there: as the expanded model does, which assertSameRun compares it with). Whether the expanded model's did.
export function assertContinues(resumed, uninterrupted, resumedExpanded, uninterruptedExpanded, checkpoint, label) {
    const after = (result) => ({ samples: result.samples.filter((sample) => sample.time > checkpoint.time) });
    assert.ok(after(resumed).samples.length > 0, `${label}: nothing was run after the checkpoint`);
    if (sampleDigest(after(resumedExpanded)) !== sampleDigest(after(uninterruptedExpanded))) return false;
    assert.equal(sampleDigest(after(resumed)), sampleDigest(after(uninterrupted)), `${label}: continued from its checkpoint, the run is not the uninterrupted one, bit for bit`);
    return true;
}
