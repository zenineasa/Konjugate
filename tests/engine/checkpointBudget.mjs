/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract (docs/proposals/largerProjects.md, recommendation 17): a run whose checkpoints would pass its budget keeps one every so many
// samples, says so in its result, and gives the same numbers; continuing from where it ended, or forking from a sample without a
// checkpoint by replaying from the one before it, gives the numbers of the run that was never cut, to the bit (times to the nanosecond:
// a time reached by adding steps from a restart can differ from the same time reached from the start in its last bits). On the position-
// controlled joint under Runge–Kutta 4 (its live set-point changed at a fork) and the heated water tank under Dormand–Prince (the method's
// state in every checkpoint). Found while building this, and apart from the spacing: a model whose resets fire on located crossings (the
// Firefly Synchrony example) is not restarted to the bit from every checkpoint, spaced or not, since a located event's time reached from a
// restart can differ in its last bits; such a model is not tested here.
//   - with the default budget every sample keeps its checkpoint and the result says nothing new;
//   - with a small budget the samples are the same, the checkpoints kept are those of the full run at their times, the first and last
//     are kept, and the result says how many samples apart they are and the budget;
//   - extended from its end, the spaced run is the run made in one go;
//   - forked at a sample with no checkpoint, from the checkpoint before it, with the pulse strength changed when the run reaches that
//     sample, it is the full run forked from its own checkpoint there with the same change at its start;
//   - a growing result (version 3) spaces them the same, and its samples are the same.
//
//   node tests/engine/checkpointBudget.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { startEngineRun } from '../../src/engineAdapter.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { openResult } from '../../src/resultFile.mjs';
import { decodeResultFile as decodeResultFileV14 } from '../fixtures/olderVersions/v1.4.15/readers/engineProtocol.mjs';
import { openIndexedResult as openIndexedResultV14 } from '../fixtures/olderVersions/v1.4.15/readers/indexedResultReader.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
process.env.KONJUGATE_ENGINE_PATH = executable;
const root = fileURLToPath(new URL('../..', import.meta.url));
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const withoutUuid = ({ uuid, ...checkpoint }) => checkpoint;
const from = (samples, time) => samples.filter((sample) => sample.time >= time - 1e-9);
// Samples with their times to the nanosecond, their values exact.
const exact = (samples) => samples.map((sample) => ({ ...sample, time: Math.round(sample.time * 1e9) }));
const estimatedCheckpointBytes = (checkpoint) => {
    const solverKind = checkpoint.solver?.kind ?? '';
    const solverState = checkpoint.solver?.state ? Buffer.from(checkpoint.solver.state, 'base64').length : 0;
    let bytes = 64 + 36 + solverKind.length + solverState + 8 * ((checkpoint.states?.length ?? 0) + (checkpoint.settledFrom?.length ?? 0));
    for (const provider of checkpoint.providerStates ?? []) bytes += 16 + Buffer.from(provider.payload ?? '', 'base64').length;
    for (const memory of checkpoint.programMemory ?? []) {
        bytes += 32;
        for (const field of memory.fields ?? []) bytes += 16 + (field.name?.length ?? 0) + 8 * (field.words?.length ?? 0);
    }
    return bytes;
};
const totalCheckpointBytes = (checkpoints) => checkpoints.reduce((sum, checkpoint) => sum + estimatedCheckpointBytes(checkpoint), 0);

async function check({ file, method, budget, liveParameter = null }) {
    const content = await decodeProjectFile(await readFile(`${root}/${file}`));
    const settings = { name: 'Budget', globalTimeStep: 0.01, outputInterval: 0.05, method, tolerance: { relative: 1e-10, absolute: 1e-12 }, pacing: { mode: 'fastest' } };
    // A run to its end: its result with every checkpoint, and its file, kept until `done`.
    const run = async ({ growing = false, ...configuration }, prepare) => {
        const execution = await startEngineRun(content, { ...settings, ...configuration }, options, { retainResult: true, checkpoints: 'all', growing });
        assert.ok(execution.available, 'The engine is not available.');
        if (prepare) await prepare(execution);
        const result = await execution.completion;
        return { result, path: execution.resultPath, done: execution.cleanup };
    };
    const name = `${file} (${method})`;
    const full = await run({ targetTime: 5 });
    const underBudget = await run({ targetTime: 5, checkpointBudget: 1e9 });
    const spaced = await run({ targetTime: 5, checkpointBudget: budget });
    try {
        // The default and any run under the budget: a checkpoint at every sample, nothing new said, identical samples and checkpoints.
        assert.equal(full.result.checkpoints.length, full.result.samples.length, name);
        assert.equal(full.result.checkpointEvery, undefined, name);
        assert.equal(full.result.checkpointBudget, undefined, name);
        assert.equal(underBudget.result.checkpointEvery, undefined, name);
        assert.equal(underBudget.result.checkpointBudget, undefined, name);
        assert.deepEqual(underBudget.result.samples, full.result.samples, name);
        assert.deepEqual(underBudget.result.checkpoints.map(withoutUuid), full.result.checkpoints.map(withoutUuid), name);

        // Spaced: the same samples; its checkpoints the full run's at their times, the first and the last among them.
        const every = spaced.result.checkpointEvery;
        assert.ok(every > 1, `${name}: the checkpoints were not spaced.`);
        assert.equal(spaced.result.checkpointBudget, budget, name);
        assert.ok(totalCheckpointBytes(spaced.result.checkpoints) <= budget, `${name}: spaced checkpoints exceed budget ${budget}.`);
        assert.deepEqual(spaced.result.samples, full.result.samples, `${name}: spacing the checkpoints changed the samples.`);
        const fullAt = new Map(full.result.checkpoints.map((checkpoint) => [checkpoint.time, checkpoint]));
        for (const checkpoint of spaced.result.checkpoints) {
            assert.ok(fullAt.has(checkpoint.time), `${name}: a checkpoint at ${checkpoint.time} is not at a sample.`);
            assert.deepEqual(withoutUuid(checkpoint), withoutUuid(fullAt.get(checkpoint.time)), `${name}: the checkpoint at ${checkpoint.time} differs.`);
        }
        assert.equal(spaced.result.checkpoints[0].time, 0, name);
        assert.equal(spaced.result.checkpoints.at(-1).time, 5, `${name}: the last sample kept no checkpoint.`);
        for (let index = 0; index < spaced.result.checkpoints.length - 1; index += 1) {
            const gap = Math.round((spaced.result.checkpoints[index + 1].time - spaced.result.checkpoints[index].time) / settings.outputInterval);
            assert.ok(gap <= every, `${name}: checkpoints ${gap} samples apart, more than ${every}.`);
        }

        // Extended from its end, the spaced run is the run made in one go, carries spacing and metadata, and stays within one budget.
        const firstPart = await run({ targetTime: 3, checkpointBudget: budget });
        try {
            assert.ok(firstPart.result.checkpointEvery > 1, name);
            const last = firstPart.result.checkpoints.at(-1);
            assert.equal(last.time, 3, `${name}: the run cut short kept no checkpoint where it ended.`);
            // Short tail extension (3 -> 3.1 s) that alone fits under budget must still keep parent spacing and metadata.
            const shortTail = await run({ targetTime: 3.1, checkpointBudget: budget, startCheckpoint: last, continuesResult: firstPart.path });
            try {
                assert.ok(shortTail.result.checkpointEvery >= firstPart.result.checkpointEvery, `${name}: short tail dropped parent spacing.`);
                assert.equal(shortTail.result.checkpointBudget, budget, name);
                assert.ok(totalCheckpointBytes(shortTail.result.checkpoints) <= budget, `${name}: short tail exceeded budget.`);
            } finally {
                await shortTail.done();
            }

            // Multiple extends with the same small budget keep total checkpoint bytes within the one budget and metadata valid.
            let current = firstPart;
            const owned = [];
            try {
                for (const nextTarget of [3.5, 4, 4.5, 5]) {
                    const next = await run({
                        targetTime: nextTarget,
                        checkpointBudget: budget,
                        startCheckpoint: current.result.checkpoints.at(-1),
                        continuesResult: current.path
                    });
                    owned.push(next);
                    assert.ok(next.result.checkpointEvery >= current.result.checkpointEvery, `${name}: extend to ${nextTarget} lowered checkpointEvery.`);
                    assert.equal(next.result.checkpointBudget, budget, name);
                    const usedBytes = totalCheckpointBytes(next.result.checkpoints);
                    assert.ok(usedBytes <= budget, `${name}: extend to ${nextTarget} used ${usedBytes} bytes > budget ${budget}.`);
                    for (let index = 0; index < next.result.checkpoints.length - 1; index += 1) {
                        const gap = Math.round((next.result.checkpoints[index + 1].time - next.result.checkpoints[index].time) / settings.outputInterval);
                        assert.ok(gap <= next.result.checkpointEvery, `${name}: gap ${gap} > checkpointEvery ${next.result.checkpointEvery} at ${nextTarget}.`);
                    }
                    current = next;
                }
                assert.deepEqual(exact(current.result.samples), exact(full.result.samples), `${name}: extended several times, the run is not the run made in one go.`);
            } finally {
                await Promise.all(owned.map((item) => item.done()));
            }
        } finally {
            await firstPart.done();
        }

        // A run under the budget continued under the budget writes the same result without thinning metadata.
        const underPart = await run({ targetTime: 3 });
        try {
            const underDefault = await run({ targetTime: 5, startCheckpoint: underPart.result.checkpoints.at(-1), continuesResult: underPart.path });
            const underExplicit = await run({ targetTime: 5, checkpointBudget: 1e9, startCheckpoint: underPart.result.checkpoints.at(-1), continuesResult: underPart.path });
            try {
                assert.equal(underDefault.result.checkpointEvery, undefined, name);
                assert.equal(underDefault.result.checkpointBudget, undefined, name);
                assert.equal(underExplicit.result.checkpointEvery, undefined, name);
                assert.equal(underExplicit.result.checkpointBudget, undefined, name);
                assert.equal(underExplicit.result.checkpoints.length, underExplicit.result.samples.length, name);
                assert.deepEqual(underExplicit.result.samples, underDefault.result.samples, name);
                assert.deepEqual(underExplicit.result.checkpoints.map(withoutUuid), underDefault.result.checkpoints.map(withoutUuid), name);
            } finally {
                await Promise.all([underDefault.done(), underExplicit.done()]);
            }
        } finally {
            await underPart.done();
        }

        // Forked at a sample with no checkpoint, from the checkpoint before it: unchanged, the run it came from; with a live parameter
        // changed when the run reaches the sample, the full run forked from its own checkpoint there with the change at its start.
        const kept = new Set(spaced.result.checkpoints.map((checkpoint) => checkpoint.time));
        const forkTime = spaced.result.samples.map((sample) => sample.time).find((time) => time > 1.5 && !kept.has(time));
        assert.ok(forkTime !== undefined, `${name}: every sample after 1.5 s has a checkpoint.`);
        const before = spaced.result.checkpoints.filter((checkpoint) => checkpoint.time <= forkTime).at(-1);
        assert.ok(before.time < forkTime, name);
        // The one "Fork here" reads from the result's file: the last at or before the sample.
        const spacedReader = await openResult(spaced.path);
        try {
            assert.deepEqual(await spacedReader.readCheckpoint(forkTime, { atOrBefore: true }), before, `${name}: the checkpoint before ${forkTime} read from the file.`);
        } finally {
            await spacedReader.close();
        }
        const unchanged = await run({ targetTime: 5, checkpointBudget: budget, startCheckpoint: before });
        try {
            assert.deepEqual(exact(from(unchanged.result.samples, before.time)), exact(from(full.result.samples, before.time)), `${name}: replayed from the checkpoint before, the run is not the run that was never cut.`);
        } finally {
            await unchanged.done();
        }
        if (liveParameter !== null) {
            const reference = await run({ targetTime: 5, startCheckpoint: fullAt.get(forkTime), startPaused: true }, async (execution) => {
                await execution.setParameterValue(liveParameter, 0.3);
                await execution.setExecutionState('running');
            });
            const replayed = await run({ targetTime: 5, checkpointBudget: budget, startCheckpoint: before, startPaused: true }, async (execution) => {
                await execution.setParameterValue(liveParameter, 0.3, { applyAt: forkTime });
                await execution.setExecutionState('running');
            });
            try {
                assert.notDeepEqual(exact(from(reference.result.samples, forkTime)), exact(from(full.result.samples, forkTime)), `${name}: the change made no difference to compare.`);
                assert.deepEqual(exact(from(replayed.result.samples, forkTime)), exact(from(reference.result.samples, forkTime)), `${name}: forked by replaying from the checkpoint before, the run is not the fork from its own checkpoint.`);
                const beforeChange = (samples) => exact(from(samples, before.time).filter((sample) => sample.time < forkTime - 1e-9));
                assert.deepEqual(beforeChange(replayed.result.samples), beforeChange(full.result.samples), `${name}: before the change, the replay is not the run it came from.`);
            } finally {
                await Promise.all([reference.done(), replayed.done()]);
            }
        }

        // A growing result spaces them the same, and extending a growing thinned result carries spacing and budget.
        const growing = await run({ targetTime: 5, checkpointBudget: budget, growing: true });
        try {
            const reader = await openResult(growing.path);
            try {
                assert.equal(reader.metadata.checkpointEvery, every, name);
                assert.equal(reader.metadata.checkpointBudget, budget, name);
                assert.deepEqual(await reader.readSamples(), full.result.samples, name);
                assert.equal((await reader.readCheckpoint(Infinity)).time, 5, name);
                const nearest = await reader.readCheckpoint(forkTime);
                assert.ok(kept.has(nearest.time), `${name}: a growing result kept a checkpoint at ${nearest.time}, which the version 2 result did not.`);
                assert.equal((await reader.readCheckpoint(forkTime, { atOrBefore: true })).time, before.time, `${name}: a growing result's checkpoint before ${forkTime}.`);
            } finally {
                await reader.close();
            }
        } finally {
            await growing.done();
        }
        const growingPart = await run({ targetTime: 3, checkpointBudget: budget, growing: true });
        try {
            const growingPartReader = await openResult(growingPart.path);
            const partLast = await growingPartReader.readCheckpoint(Infinity);
            const partEvery = growingPartReader.metadata.checkpointEvery;
            await growingPartReader.close();
            assert.ok(partEvery > 1, name);
            const growingExt1 = await run({ targetTime: 4, checkpointBudget: budget, growing: true, startCheckpoint: partLast, continuesResult: growingPart.path });
            try {
                const ext1Reader = await openResult(growingExt1.path);
                const ext1Last = await ext1Reader.readCheckpoint(Infinity);
                const ext1Every = ext1Reader.metadata.checkpointEvery;
                await ext1Reader.close();
                assert.ok(ext1Every >= partEvery, name);
                const growingExt2 = await run({ targetTime: 5, checkpointBudget: budget, growing: true, startCheckpoint: ext1Last, continuesResult: growingExt1.path });
                try {
                    const ext2Reader = await openResult(growingExt2.path);
                    try {
                        assert.ok(ext2Reader.metadata.checkpointEvery >= ext1Every, name);
                        assert.equal(ext2Reader.metadata.checkpointBudget, budget, name);
                        const ext2Samples = await ext2Reader.readSamples();
                        assert.deepEqual(exact(ext2Samples), exact(full.result.samples), name);
                        const seenCheckpoints = new Map();
                        for (const sample of ext2Samples) {
                            const cp = await ext2Reader.readCheckpoint(sample.time, { atOrBefore: true });
                            if (cp) seenCheckpoints.set(cp.uuid, cp);
                        }
                        const ext2Checkpoints = [...seenCheckpoints.values()];
                        assert.ok(totalCheckpointBytes(ext2Checkpoints) <= budget, `${name}: growing extend exceeded budget.`);
                    } finally {
                        await ext2Reader.close();
                    }
                } finally {
                    await growingExt2.done();
                }
            } finally {
                await growingExt1.done();
            }
        } finally {
            await growingPart.done();
        }

        // v1.4.15's reader opens the thinned result, reads its samples and metadata, and continues from the nearest kept checkpoint without failing.
        const v14Decoded = decodeResultFileV14(await readFile(spaced.path));
        assert.equal(v14Decoded.checkpointEvery, every, name);
        assert.equal(v14Decoded.checkpointBudget, budget, name);
        assert.equal(v14Decoded.samples.length, full.result.samples.length, name);
        const v14Reader = await openIndexedResultV14(spaced.path);
        try {
            const v14Samples = await v14Reader.readSamples();
            assert.deepEqual(v14Samples, full.result.samples.map(({ time, states }) => ({ time, states })), `${name}: v1.4.15 samples differ.`);
            const v14Nearest = v14Reader.metadata.checkpoints.reduce((closest, candidate) => (
                Math.abs(candidate.time - forkTime) < Math.abs(closest.time - forkTime) ? candidate : closest
            ));
            assert.ok(kept.has(v14Nearest.time), name);
            const v14Continued = await run({ targetTime: 5, startCheckpoint: v14Nearest });
            try {
                assert.equal(v14Continued.result.samples[0].time, v14Nearest.time, name);
                if (method === 'rungeKutta4') {
                    assert.deepEqual(exact(from(v14Continued.result.samples, v14Nearest.time)), exact(from(full.result.samples, v14Nearest.time)),
                        `${name}: continued from v1.4.15's nearest checkpoint, the numbers differ.`);
                } else {
                    assert.ok(v14Continued.result.samples.at(-1).time === 5, `${name}: v1.4.15 continuation did not finish.`);
                }
            } finally {
                await v14Continued.done();
            }
        } finally {
            await v14Reader.close();
        }
        return `${name} keeps ${spaced.result.checkpoints.length} of ${full.result.checkpoints.length} checkpoints, ${every} apart, within ${budget} bytes`;
    } finally {
        await Promise.all([full.done(), underBudget.done(), spaced.done()]);
    }
}

const kept = [
    await check({ file: 'examples/positionControlledJoint.kjt', method: 'rungeKutta4', budget: 2000, liveParameter: 21 }),
    await check({ file: 'examples/heatedWaterTank.kjt', method: 'dormandPrince54', budget: 3000 })
];
console.log(`✓ checkpoint budget: ${kept.join('; ')}, and say so; the same samples; extended from the end and forked from the checkpoint before a sample, the same to the bit as the run never cut; a growing result spaced the same`);
